import { loadGoals, nearestGoal } from '../../services/goals/index';
import { loadPlan, planCheckInSummary } from '../../services/goals/plan';
import { focusStatsOf, loadFocusHistory } from '../../services/goals/focus';
import { shanghaiToday } from '../../services/dates/index';
import { WEEKDAY_SHORT } from '../../services/timetable/view';
import { studyShare } from '../../services/share';
import { loadLiteMode } from '../../data/campus-directory';
import { buildEfficiencySnapshot } from '../../services/study/dashboard';
import { buildUnifiedTasks } from '../../services/study/quadrants';
import { loadClassNotes } from '../../services/study/notes';

/**
 * 学习聚合页（设计图 11 + experience-upgrade-2026-12 / 02 屏）：
 * 最近目标日与本周打卡/专注进度在上，专注计时与海报瓷砖居中，四个学习工具在下。
 */
interface GoalHero {
  hasGoal: boolean;
  name: string;
  dateText: string;
  days: string;
  unit: string;
  footNote: string;
}

interface PlanLine {
  hasPlan: boolean;
  meta: string;
  doneCount: number;
  totalCount: number;
  percent: number;
  nextLabel: string;
  nextBlockId: string;
}

interface TapEvent {
  currentTarget: { dataset: { route?: string } };
}

const EMPTY_HERO: GoalHero = {
  hasGoal: false,
  name: '先写一个目标日',
  dateText: '',
  days: '',
  unit: '',
  footNote: '去添加目标日',
};

/** '2026-12-19' → '12月19日'；形态不对就原样退回，不编日期。 */
function dateTextOf(date: string): string {
  const parts = date.split('-');
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(month) || !Number.isInteger(day)) return date;
  return `${month}月${day}日`;
}

Page({
  data: {
    liteMode: false,
    hero: { ...EMPTY_HERO } as GoalHero,
    plan: {
      hasPlan: false, meta: '', doneCount: 0, totalCount: 0, percent: 0, nextLabel: '', nextBlockId: '',
    } as PlanLine,
    focusWeekMinutes: 0,
    streakDays: 0,
    pendingTaskCount: 0,
    classNoteCount: 0,
  },
  onLoad() {
    this.setData({ liteMode: loadLiteMode() });
  },
  /** 目标日与计划都在本机，每次显示都重算：从目标日页或专注页返回就能看到进度更新。 */
  onShow() {
    this.setData({ liteMode: loadLiteMode() });
    this.loadGoal();
    this.loadPlanLine();
    this.loadFocusLine();
    this.loadStudyExtras();
  },
  loadStudyExtras() {
    const today = shanghaiToday();
    const snap = buildEfficiencySnapshot({ period: 'week', today });
    const pendingTaskCount = buildUnifiedTasks(today).filter((item) => !item.done).length;
    const classNoteCount = loadClassNotes().length;
    this.setData({
      streakDays: snap.currentStreakDays,
      pendingTaskCount,
      classNoteCount,
    });
  },
  loadFocusLine() {
    const stats = focusStatsOf(loadFocusHistory(), shanghaiToday());
    this.setData({ focusWeekMinutes: stats.weekMinutes });
  },
  loadGoal() {
    const row = nearestGoal(loadGoals());
    if (row === null) {
      this.setData({ hero: { ...EMPTY_HERO } });
      return;
    }
    this.setData({
      hero: {
        hasGoal: true,
        name: row.name,
        dateText: dateTextOf(row.date),
        days: row.kind === 'today' ? '今天' : String(row.days),
        unit: row.kind === 'today' ? '' : '天后',
        footNote: '进入本周计划',
      },
    });
  },
  loadPlanLine() {
    const plan = loadPlan();
    if (plan === null) {
      this.setData({
        plan: { hasPlan: false, meta: '', doneCount: 0, totalCount: 0, percent: 0, nextLabel: '', nextBlockId: '' },
      });
      return;
    }
    const summary = planCheckInSummary(plan);
    const checkIns = plan.checkIns ?? {};
    const pending = plan.blocks.find((block) => !(typeof checkIns[block.id] === 'number' && checkIns[block.id] > 0));
    const nextLabel = summary.allDone
      ? '本周计划已全部打卡'
      : (pending ? `下一段：周${WEEKDAY_SHORT[pending.weekday - 1] ?? ''} · ${pending.topic}` : `本周 ${plan.blocks.length} 段安排`);
    this.setData({
      plan: {
        hasPlan: true,
        meta: `本周已完成 ${summary.doneCount} / ${summary.totalCount} 段`,
        doneCount: summary.doneCount,
        totalCount: summary.totalCount,
        percent: summary.percent,
        nextLabel,
        nextBlockId: pending ? pending.id : '',
      },
    });
  },
  openFocus() {
    const id = this.data.plan.nextBlockId;
    const url = id !== ''
      ? `/pages/study/focus/index?blockId=${encodeURIComponent(id)}`
      : '/pages/study/focus/index';
    wx.navigateTo({ url });
  },
  openPoster() {
    wx.navigateTo({ url: '/pages/poster/index?mode=achievement' });
  },
  /** 红色卡片：有目标日就进目标日页（那里才有计划入口），没有就给添加。 */
  openGoals() {
    wx.navigateTo({ url: '/pages/goals/index' });
  },
  openPlan() {
    wx.navigateTo({ url: '/pages/goals/plan/index' });
  },
  openHero() {
    if (this.data.plan.hasPlan) this.openPlan();
    else this.openGoals();
  },
  /** 工具条目只做既有页面的跳转，不在这里另造一套计划或排程逻辑。 */
  openTool(event: TapEvent) {
    const route = event.currentTarget.dataset.route;
    if (typeof route !== 'string' || route === '') return;
    wx.navigateTo({ url: route });
  },
  onShareAppMessage() {
    return studyShare();
  },
});
