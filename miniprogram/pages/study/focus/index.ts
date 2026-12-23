import { shanghaiToday } from '../../../services/dates/index';
import {
  StudyPlan,
  loadPlan,
  planCheckInSummary,
  savePlan,
  toggleBlockCheckIn,
} from '../../../services/goals/plan';
import {
  FOCUS_PRESETS,
  focusStatsOf,
  formatClock,
  loadFocusHistory,
  progressPercent,
  FocusSessionRecord,
  saveFocusSession,
  removeFocusSession,
} from '../../../services/goals/focus';
import { focusShare } from '../../../services/share';

interface Query {
  blockId?: string;
  topic?: string;
  today?: string;
}

interface TapEvent {
  currentTarget: { dataset: { minutes?: number } };
}

interface FocusToast {
  recordId: string;
  displaced: FocusSessionRecord | null;
  minutes: number;
  checkedPlanNow: boolean;
  checkedAt: number;
  checkedPlanKey: string;
  blockId: string;
  title: string;
  sub: string;
}

/** 新计划可能复用同一个节次编号。撤销只认当时的目标与学习段。 */
function checkInKey(plan: StudyPlan, blockId: string): string {
  const block = plan.blocks.find(item => item.id === blockId);
  return block ? JSON.stringify([plan.createdAt, plan.goalId, plan.goalName, plan.goalDate, plan.today, block]) : '';
}

Page({
  data: {
    presets: FOCUS_PRESETS,
    durationMinutes: 45,
    totalSeconds: 45 * 60,
    remainingSeconds: 45 * 60,
    clockText: '45:00',
    ringDeg: 0,
    elapsedMinutes: 0,
    running: false,
    finished: false,
    boundBlockId: '',
    boundLabel: '',
    boundAlreadyChecked: false,
    todayMinutes: 0,
    weekMinutes: 0,
    planProgressText: '未排计划',
    focusToast: null as FocusToast | null,
  },
  fixedToday: '',
  customTopic: '',
  timerId: 0 as ReturnType<typeof setInterval> | 0,
  endAtMs: 0,

  onLoad(query: Query = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const wantedId = typeof query.blockId === 'string' ? query.blockId.trim() : '';
    const rawTopic = typeof query.topic === 'string' ? query.topic.trim() : '';
    let customTopic = '';
    if (rawTopic !== '') {
      try {
        customTopic = decodeURIComponent(rawTopic).trim().slice(0, 40);
      } catch {
        customTopic = rawTopic.slice(0, 40);
      }
    }
    this.customTopic = customTopic;
    this.bindPlanBlock(wantedId, customTopic);
    this.refreshStats();
  },

  onShow() {
    this.refreshStats();
    if (this.data.running && this.endAtMs > 0) {
      this.syncFromWallClock();
    }
  },

  onUnload() {
    this.stopTimer();
  },

  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },

  bindPlanBlock(wantedId: string, customTopic = '') {
    if (wantedId === '' && customTopic !== '') {
      this.applyDuration(45);
      this.setData({
        boundBlockId: '',
        boundLabel: `带入主题：${customTopic}`,
        boundAlreadyChecked: false,
      });
      return;
    }
    const plan = loadPlan();
    if (plan === null || plan.blocks.length === 0) {
      this.applyDuration(45);
      this.setData({ boundBlockId: '', boundLabel: '', boundAlreadyChecked: false });
      return;
    }
    const checkIns = plan.checkIns ?? {};
    const exact = wantedId !== '' ? plan.blocks.find((block) => block.id === wantedId) : undefined;
    const pending = plan.blocks.find((block) => !(typeof checkIns[block.id] === 'number' && checkIns[block.id] > 0));
    const picked = exact ?? pending;
    if (picked === undefined) {
      this.applyDuration(45);
      this.setData({ boundBlockId: '', boundLabel: `${plan.goalName} · 本周计划已全部完成`, boundAlreadyChecked: true });
      return;
    }
    const minutes = picked.minutes >= 15 && picked.minutes <= 180 ? picked.minutes : 45;
    const alreadyChecked = typeof checkIns[picked.id] === 'number' && checkIns[picked.id] > 0;
    this.applyDuration(minutes);
    this.setData({
      boundBlockId: picked.id,
      boundLabel: `绑定计划：${plan.goalName} · ${picked.topic} · ${picked.minutes} 分钟`,
      boundAlreadyChecked: alreadyChecked,
    });
  },

  refreshStats() {
    const stats = focusStatsOf(loadFocusHistory(), this.todayText());
    const plan = loadPlan();
    const summary = plan === null ? null : planCheckInSummary(plan);
    const checked = Boolean(plan && this.data.boundBlockId && plan.checkIns && plan.checkIns[this.data.boundBlockId]);
    this.setData({
      todayMinutes: stats.todayMinutes,
      weekMinutes: stats.weekMinutes,
      planProgressText: summary === null ? '自由专注' : `${summary.doneCount}/${summary.totalCount}`,
      boundAlreadyChecked: checked,
    });
  },

  applyDuration(minutes: number) {
    const safe = Number.isInteger(minutes) && minutes >= 1 && minutes <= 180 ? minutes : 45;
    const totalSeconds = safe * 60;
    this.setData({
      durationMinutes: safe,
      totalSeconds,
      remainingSeconds: totalSeconds,
      clockText: formatClock(totalSeconds),
      ringDeg: 0,
      elapsedMinutes: 0,
      finished: false,
    });
  },

  onPickPreset(event: TapEvent) {
    const minutes = Number(event.currentTarget.dataset.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) return;
    this.stopTimer();
    this.setData({ focusToast: null });
    this.applyDuration(minutes);
  },

  keepScreen(on: boolean) {
    if (typeof wx !== 'undefined' && typeof wx.setKeepScreenOn === 'function') {
      wx.setKeepScreenOn({ keepScreenOn: on });
    }
  },

  stopTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = 0;
    }
    this.endAtMs = 0;
    this.keepScreen(false);
    if (this.data.running) {
      this.setData({ running: false });
    }
  },

  syncFromWallClock() {
    if (!this.data.running || this.endAtMs <= 0) return;
    const remaining = Math.max(0, Math.ceil((this.endAtMs - Date.now()) / 1000));
    const total = this.data.totalSeconds;
    const pct = progressPercent(total, remaining);
    const elapsedMinutes = Math.max(0, Math.floor((total - remaining) / 60));
    this.setData({
      remainingSeconds: remaining,
      clockText: formatClock(remaining),
      ringDeg: Math.round((pct / 100) * 360),
      elapsedMinutes,
    });
    if (remaining <= 0) {
      this.onCompleteAndCheckIn();
    }
  },

  onToggleRun() {
    if (this.data.running) {
      this.stopTimer();
      return;
    }
    if (this.data.remainingSeconds <= 0) {
      this.applyDuration(this.data.durationMinutes);
    }
    this.endAtMs = Date.now() + this.data.remainingSeconds * 1000;
    this.keepScreen(true);
    this.setData({ running: true, finished: false, focusToast: null });
    this.timerId = setInterval(() => {
      this.syncFromWallClock();
    }, 1000);
  },

  onReset() {
    this.stopTimer();
    this.setData({ focusToast: null });
    this.applyDuration(this.data.durationMinutes);
  },

  /** 完成本次专注：按实际经过分钟写入本机记录（不足 1 分钟按 1 分钟计，绝不虚记全额），若绑定计划则同步打卡。 */
  onCompleteAndCheckIn() {
    if (this.data.finished) return;
    const elapsedSeconds = Math.max(0, this.data.totalSeconds - this.data.remainingSeconds);
    const minutes = elapsedSeconds >= 60
      ? Math.min(180, Math.round(elapsedSeconds / 60))
      : 1;
    this.stopTimer();

    const nowMs = Date.now();
    let recordId = '';
    let displaced: FocusSessionRecord | null = null;
    try {
      const saved = saveFocusSession({
        date: this.todayText(),
        minutes,
        blockId: this.data.boundBlockId,
        topic: this.data.boundLabel || '自由专注',
        finishedAt: nowMs,
      });
      recordId = saved.entry.id;
      displaced = saved.displaced ?? null;
    } catch (error) {
      wx.showModal({ title: '保存失败', content: error instanceof Error ? error.message : String(error), showCancel: false });
      return;
    }

    let checkedPlanNow = false;
    let checkedPlanKey = '';
    if (this.data.boundBlockId !== '') {
      const plan: StudyPlan | null = loadPlan();
      if (plan !== null) {
        const already = Boolean(plan.checkIns && plan.checkIns[this.data.boundBlockId]);
        const key = checkInKey(plan, this.data.boundBlockId);
        if (!already && key !== '') {
          const updated = toggleBlockCheckIn(plan, this.data.boundBlockId, nowMs);
          try {
            savePlan(updated);
            checkedPlanNow = true;
            checkedPlanKey = key;
          } catch {
            // 专注记录已落盘，计划打卡失败时不覆盖专注记录
          }
        }
      }
    }

    this.setData({
      remainingSeconds: 0,
      clockText: '00:00',
      ringDeg: 360,
      finished: true,
      focusToast: {
        recordId,
        displaced,
        minutes,
        checkedPlanNow,
        checkedAt: checkedPlanNow ? nowMs : 0,
        checkedPlanKey,
        blockId: this.data.boundBlockId,
        title: checkedPlanNow ? `已记录本次专注 ${minutes} 分钟并打卡` : `已记录本次专注 ${minutes} 分钟`,
        sub: '仅存本机，可立即撤销',
      },
    });
    this.refreshStats();
  },

  /** Arrive 悬浮撤销：移除刚写入的专注记录并还原本次顺带勾选的计划段。 */
  onUndoFocusToast() {
    const toast = this.data.focusToast;
    if (toast === null) return;
    let previousPlan: StudyPlan | null = null;
    try {
      if (toast.checkedPlanNow && toast.blockId !== '') {
        const plan = loadPlan();
        // 展示时允许降级为空。撤销时无法核实原打卡，不能先删专注或报告成功。
        if (plan === null) throw new Error('无法读取原计划，请重试');
        if (toast.checkedPlanKey && checkInKey(plan, toast.blockId) === toast.checkedPlanKey
          && plan.checkIns?.[toast.blockId] === toast.checkedAt) {
          savePlan(toggleBlockCheckIn(plan, toast.blockId));
          previousPlan = plan;
        }
      }
      if (toast.recordId !== '') {
        removeFocusSession(toast.recordId, toast.displaced ?? undefined);
      }
    } catch (error) {
      if (previousPlan !== null) {
        try {
          savePlan(previousPlan);
        } catch {
          wx.showToast({ title: '打卡未能还原，请重试撤销', icon: 'none' });
          return;
        }
      }
      wx.showToast({ title: error instanceof Error ? error.message : '撤销失败', icon: 'none' });
      return;
    }
    this.setData({ focusToast: null });
    this.applyDuration(this.data.durationMinutes);
    this.refreshStats();
    wx.showToast({ title: '已撤销本次记录', icon: 'none' });
  },

  openPlan() {
    wx.navigateTo({ url: '/pages/goals/plan/index' });
  },

  openPoster() {
    wx.navigateTo({ url: '/pages/poster/index?mode=achievement' });
  },

  onShareAppMessage() {
    return focusShare();
  },
});
