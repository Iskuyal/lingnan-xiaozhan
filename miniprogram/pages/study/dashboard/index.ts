/**
 * 学习效率看板、月度热力图与自定义习惯打卡页（设计图 plancraft-national-2026-12 / 01 屏）。
 *
 * 边界：
 * - 默认纯本机 0 云调用聚合专注、计划打卡、习惯打卡与作业完成度；
 * - 可选「用 AI 深化复盘」严格遵守本机 AI 隐私开关，仅发送聚合数字，不发任何笔记与课表原文；
 * - 习惯删除进入本机 30 天回收站，支持漏签补签（仅限最近 30 天内且不超未来日期）。
 */
import { shanghaiToday } from '../../../services/dates/index';
import {
  EfficiencySnapshot,
  ReportPeriod,
  buildEfficiencyAiPrompt,
  buildEfficiencySnapshot,
} from '../../../services/study/dashboard';
import {
  HABIT_CATEGORIES,
  HabitCategory,
  HabitDayChip,
  HabitItem,
  addHabit,
  habitCategoryLabel,
  habitStreakOf,
  loadHabits,
  recentHabitChips,
  removeHabit,
  toggleHabitDate,
} from '../../../services/study/habits';
import { pushToRecycleBin } from '../../../services/recycle-bin';
import { isAiEnabled, isStudyContextAttached } from '../../../services/ai-privacy';
import { callAi, chatEvent, failureText, transportMessage } from '../../../services/ai';
import { loadLiteMode } from '../../../data/campus-directory';
import { dashboardShare } from '../../../services/share';

type MainTab = 'dashboard' | 'habits';

interface HabitViewRow {
  id: string;
  title: string;
  category: HabitCategory;
  categoryLabel: string;
  rangeText: string;
  streak: number;
  totalCount: number;
  checkedToday: boolean;
  chips: HabitDayChip[];
}

interface Query {
  tab?: string;
  today?: string;
}

interface TapEvent {
  currentTarget: {
    dataset: {
      tab?: string;
      period?: string;
      date?: string;
      id?: string;
      cat?: string;
    };
  };
}

interface InputEvent {
  detail: { value: string };
}

Page({
  data: {
    liteMode: false,
    activeTab: 'dashboard' as MainTab,
    period: 'week' as ReportPeriod,
    offset: 0,
    today: '',
    snapshot: buildEfficiencySnapshot({ period: 'week', today: '2026-12-24' }) as EfficiencySnapshot,
    selectedDayText: '',
    aiEnabled: true,
    aiStudyContext: true,
    aiLoading: false,
    aiText: '',
    aiError: '',
    habits: [] as HabitViewRow[],
    habitCategories: HABIT_CATEGORIES,
    formOpen: false,
    formTitle: '',
    formCategory: 'study' as HabitCategory,
    formStartDate: '',
    formEndDate: '',
    formError: '',
  },
  fixedToday: '',

  onLoad(query: Query = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const tab: MainTab = query.tab === 'habits' ? 'habits' : 'dashboard';
    this.setData({ activeTab: tab, formStartDate: this.todayText() });
    this.reload();
  },

  onShow() {
    this.reload();
  },

  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },

  reload() {
    const today = this.todayText();
    const snapshot = buildEfficiencySnapshot({
      period: this.data.period,
      offset: this.data.offset,
      today,
    });
    const todayStat = snapshot.dailyMap[today];
    const selectedDayText = todayStat
      ? `${today.slice(5)}：专注 ${todayStat.focusMinutes} 分钟 · 计划打卡 ${todayStat.planCheckIns} 段 · 习惯打卡 ${todayStat.habitCheckIns} 项`
      : `${today.slice(5)}：暂无专注与打卡记录，点击热力图任意日期查看明细`;
    const habits: HabitViewRow[] = loadHabits().map((item: HabitItem) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      categoryLabel: habitCategoryLabel(item.category),
      rangeText: item.endDate !== '' ? `${item.startDate} 至 ${item.endDate}` : `${item.startDate} 起长期`,
      streak: habitStreakOf(item, today),
      totalCount: Object.keys(item.logs).length,
      checkedToday: Object.prototype.hasOwnProperty.call(item.logs, today),
      chips: recentHabitChips(item, today),
    }));
    this.setData({
      liteMode: loadLiteMode(),
      today,
      snapshot,
      selectedDayText,
      aiEnabled: isAiEnabled(),
      aiStudyContext: isStudyContextAttached(),
      habits,
    });
  },

  onSwitchTab(event: TapEvent) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'dashboard' && tab !== 'habits') return;
    this.setData({ activeTab: tab });
  },

  onSwitchPeriod(event: TapEvent) {
    const period = event.currentTarget.dataset.period;
    if (period !== 'day' && period !== 'week' && period !== 'month') return;
    this.setData({ period, offset: 0, aiText: '', aiError: '' });
    this.reload();
  },

  onPrevPeriod() {
    this.setData({ offset: this.data.offset - 1, aiText: '', aiError: '' });
    this.reload();
  },

  onNextPeriod() {
    if (this.data.offset >= 0) return;
    this.setData({ offset: this.data.offset + 1, aiText: '', aiError: '' });
    this.reload();
  },

  onTapHeatCell(event: TapEvent) {
    const date = event.currentTarget.dataset.date ?? '';
    if (date === '') return;
    const stat = this.data.snapshot.dailyMap[date];
    const text = stat
      ? `${date}：专注 ${stat.focusMinutes} 分钟（${stat.focusSessions} 次）· 计划打卡 ${stat.planCheckIns} 段 · 习惯打卡 ${stat.habitCheckIns} 项`
      : `${date}：当日无专注或打卡记录`;
    this.setData({ selectedDayText: text });
  },

  async onRequestAiReview() {
    if (this.data.aiLoading) return;
    const enabled = isAiEnabled();
    const includeStats = isStudyContextAttached();
    this.setData({ aiEnabled: enabled, aiStudyContext: includeStats, aiLoading: true, aiError: '' });
    const prompt = buildEfficiencyAiPrompt(this.data.snapshot, includeStats);
    try {
      const result = await callAi(chatEvent('study-efficiency-review', prompt.system, [{ role: 'user', text: prompt.user }]));
      if (!result.ok) {
        this.setData({ aiLoading: false, aiError: failureText(result) });
        return;
      }
      this.setData({ aiLoading: false, aiText: result.text.trim(), aiError: '' });
    } catch (error) {
      this.setData({ aiLoading: false, aiError: transportMessage(error) });
    }
  },

  onOpenHabitForm() {
    this.setData({
      formOpen: true,
      formTitle: '',
      formCategory: 'study',
      formStartDate: this.todayText(),
      formEndDate: '',
      formError: '',
    });
  },

  onCloseHabitForm() {
    this.setData({ formOpen: false, formError: '' });
  },

  stopTap() {},

  onFormTitleInput(event: InputEvent) {
    this.setData({ formTitle: event.detail.value, formError: '' });
  },

  onPickCategory(event: TapEvent) {
    const cat = event.currentTarget.dataset.cat;
    if (cat !== 'study' && cat !== 'english' && cat !== 'fitness' && cat !== 'life') return;
    this.setData({ formCategory: cat, formError: '' });
  },

  onStartDateChange(event: InputEvent) {
    this.setData({ formStartDate: event.detail.value, formError: '' });
  },

  onEndDateChange(event: InputEvent) {
    this.setData({ formEndDate: event.detail.value, formError: '' });
  },

  onClearEndDate() {
    this.setData({ formEndDate: '', formError: '' });
  },

  onSaveHabit() {
    try {
      addHabit({
        title: this.data.formTitle,
        category: this.data.formCategory,
        startDate: this.data.formStartDate || this.todayText(),
        endDate: this.data.formEndDate,
      });
      this.setData({ formOpen: false, formError: '' });
      this.reload();
      wx.showToast({ title: '已创建习惯', icon: 'success' });
    } catch (error) {
      this.setData({ formError: error instanceof Error ? error.message : '创建失败' });
    }
  },

  onToggleHabitToday(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    const res = toggleHabitDate(id, this.todayText(), { today: this.todayText() });
    if (!res.ok) {
      wx.showToast({ title: res.error, icon: 'none' });
      return;
    }
    this.reload();
    wx.showToast({ title: res.checked ? '今日已打卡' : '已取消今日打卡', icon: 'none' });
  },

  onToggleHabitChip(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    const date = event.currentTarget.dataset.date ?? '';
    if (id === '' || date === '') return;
    const res = toggleHabitDate(id, date, { today: this.todayText() });
    if (!res.ok) {
      wx.showToast({ title: res.error, icon: 'none' });
      return;
    }
    this.reload();
    wx.showToast({
      title: res.checked ? (res.backfill ? `已补签 ${date.slice(5)}` : '今日已打卡') : `已取消 ${date.slice(5)} 记录`,
      icon: 'none',
    });
  },

  onDeleteHabit(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    const row = this.data.habits.find((item) => item.id === id);
    if (!row) return;
    wx.showModal({
      title: '移入本机回收站？',
      content: `习惯「${row.title}」删除后将在回收站保留 30 天，可随时恢复。`,
      confirmText: '移入回收站',
      success: (res: { confirm?: boolean }) => {
        if (res.confirm !== true) return;
        const removed = removeHabit(id);
        if (removed !== null) {
          pushToRecycleBin({
            kind: 'habit',
            title: removed.title,
            subtitle: `${habitCategoryLabel(removed.category)} · 已打卡 ${Object.keys(removed.logs).length} 次`,
            payload: removed,
          });
          this.reload();
          wx.showToast({ title: '已移入回收站', icon: 'none' });
        }
      },
    });
  },

  openFocus() {
    wx.navigateTo({ url: '/pages/study/focus/index' });
  },

  openPoster() {
    wx.navigateTo({ url: '/pages/poster/index?mode=achievement' });
  },

  openAiPrivacy() {
    wx.navigateTo({ url: '/pages/campus/ai-trust/index' });
  },

  onShareAppMessage() {
    return dashboardShare();
  },
});
