import { addGoal, loadGoals, nearestGoal } from '../../services/goals/index';
import { loadPlan, planCheckInSummary } from '../../services/goals/plan';
import { shanghaiToday } from '../../services/dates/index';
import { isValidStartDate } from '../../services/timetable/semester';
import { Course } from '../../services/timetable/types';
import { TimetableSettings, emptySettings, loadSettings, sectionTimeAt } from '../../services/timetable/settings';
import { listCourses } from '../../services/timetable/index';
import { TodayBrief, TimelineRow, buildTodayBrief } from '../../services/timetable/brief';
import { sectionCountdownBadge } from '../../services/timetable/now';
import { WEEKDAY_SHORT } from '../../services/timetable/view';
import { openTimetable, openUiTab } from '../../ui/navigation';
import { homeShare } from '../../services/share';
import { TRIAGE_SCENARIOS, TriageTarget, classifyTriage, triageRouteUrl } from '../../services/triage';
import { buildDemoTimetable, clearDemoTimetable, isDemoTimetableActive } from '../../services/timetable/demo';
import { loadLiteMode } from '../../data/campus-directory';
import { LocalSearchHit, saveTimetableSearchCache, searchLocalRecords } from '../../services/search';
import { QuickActionProposal, parseQuickLocalProposal } from '../../services/ai-privacy';
import { addCourseTodo } from '../../services/timetable/notes';
import { GENERAL_COURSE_ID } from '../../services/study/notes';

/** 只声明页面用到的事件字段，避免依赖 typings 内部结构。 */
interface TapEvent {
  currentTarget: { dataset: { id?: string; route?: string; target?: string; layer?: string } };
}

interface InputEvent {
  detail: { value: string };
}

type LoadState = 'loading' | 'ready' | 'error';

/**
 * 首屏红色卡片（设计图 01「下一节课」）。
 *
 * 四种状态各自成立，不互相顶替：
 * - class：有课且有作息，给时刻、地点与教师；
 * - unknown-times：有课但没填作息（设计图 53），只按节次看，不说「正在上」；
 * - empty：今天真没有课（或无课表），给导入与手工添加（设计图 36）；
 * - error：课表读取失败，既不说「没课」也不说「上完了」。
 */
interface HeroView {
  mode: 'class' | 'unknown-times' | 'empty' | 'error' | 'loading';
  /** 课程行 key（`课程id:起始节`）；非课程状态为空串。点卡片时用它打开课程详情。 */
  key: string;
  label: string;
  isRunning: boolean;
  countdownText: string;
  timeRange: string;
  title: string;
  meta: string;
  sectionText: string;
  footNote: string;
}

interface PlanStrip {
  hasPlan: boolean;
  title: string;
  meta: string;
  doneCount: number;
  totalCount: number;
  percent: number;
  allDone: boolean;
  nextBlockId: string;
  nextTitle: string;
  nextSub: string;
}

interface UpcomingGoalStrip {
  hasGoal: boolean;
  name: string;
  date: string;
  badge: string;
  linkedPlan: boolean;
}

interface SearchLayer {
  key: string;
  label: string;
  target: TriageTarget;
}

interface TriagePreview {
  target: TriageTarget;
  layerKey: string;
  title: string;
  reason: string;
}

const SEARCH_LAYERS: SearchLayer[] = [
  { key: 'timetable', label: '课表与空档', target: 'timetable' },
  { key: 'notice', label: '贴调课通知', target: 'timetable' },
  { key: 'departments', label: '学生部门', target: 'departments' },
  { key: 'tools', label: '校历与绩点', target: 'timetable-tools' },
];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * 课表读不到时的简报：不给假的「今天没课」，说清是没读到。
 * 与 services/timetable/brief 的约定一致——读取失败不等于无课。
 */
function emptyBrief(settings: TimetableSettings, today: string, clockMinutes: number): TodayBrief {
  return {
    ...buildTodayBrief({ courses: [], settings, today, clockMinutes, goals: [] }),
    headline: '正在读取今日课表',
    sentences: ['读取完成后显示今天的课程与空闲时段。'],
    emptyMessage: '正在读取，请稍候。',
  };
}

/** 现在几点几分（设备本地时间，与课表页 localMinutes 同口径）。 */
function localClockMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/** 从行的 key（`课程id:起始节`）解析起止节次，供下课时刻与精确分钟倒计时共用。 */
function sectionBoundsOf(row: TimelineRow, courses: Course[]): { start: number; end: number } | null {
  const [id, startText] = row.key.split(':');
  const start = Number(startText);
  const course = courses.find((item) => item.id === id);
  if (course === undefined || !Number.isInteger(start) || start <= 0) return null;
  const ranges = course.sectionRanges.length > 0
    ? course.sectionRanges
    : [{ start: course.startSection, end: course.endSection }];
  const range = ranges.find((item) => item.start === start);
  return range === undefined ? null : { start: range.start, end: range.end };
}

/** 卡片上的「10:10 — 11:45」：任一端缺失就整段不显示，不给半截时刻。 */
function heroTimeRange(row: TimelineRow, courses: Course[], settings: TimetableSettings): string {
  const bounds = sectionBoundsOf(row, courses);
  if (row.timeText === '' || bounds === null) return '';
  const raw = settings.sectionTimes[bounds.end - 1];
  if (raw === undefined || typeof raw.end !== 'string' || raw.end === '') return '';
  return `${row.timeText} — ${raw.end}`;
}

/** 今日卡片：先取「正在上」，再取「下一节」，都没有就按有无作息落到另外两种状态。 */
function buildHero(options: {
  state: LoadState; brief: TodayBrief; courses: Course[]; settings: TimetableSettings; hasTimes: boolean; clockMinutes?: number;
}): HeroView {
  const { state, brief, courses, settings, hasTimes, clockMinutes } = options;
  if (state === 'loading') {
    return { mode: 'loading', key: '', label: '下一节课', isRunning: false, countdownText: '', timeRange: '', title: '正在读取今天的安排', meta: '', sectionText: '', footNote: '' };
  }
  if (state === 'error') {
    return {
      mode: 'error', key: '', label: '今日课表', isRunning: false, countdownText: '', timeRange: '', title: '今天的课表暂时没读到',
      meta: '读取失败不等于今天没课，稍后返回首页会重新读取。', sectionText: '', footNote: '',
    };
  }
  const classes = brief.rows.filter((row) => row.kind === 'course');
  const current = classes.find((row) => row.isNow);
  const next = classes.find((row) => row.isNext);
  if (courses.length === 0) {
    return {
      mode: 'empty', key: '', label: '新的一天', isRunning: false, countdownText: '', timeRange: '', title: '这里还没有课表',
      meta: '导入后，就能按周看课程、查询和核对自己的安排。', sectionText: '', footNote: '',
    };
  }
  if (!brief.hasCourses) {
    return {
      mode: 'class', key: '', label: '今天的安排', isRunning: false, countdownText: '', timeRange: '', title: '今天没有课',
      meta: '已导入的课程仍在周课表里，可以查看其他日期。', sectionText: '', footNote: '',
    };
  }
  if (!hasTimes || classes.some(row => !heroTimeRange(row, courses, settings))) {
    return {
      mode: 'unknown-times', key: '', label: '今天的安排', isRunning: false, countdownText: '', timeRange: '', title: '先按节次看',
      meta: '先展示今天的课程，不判断哪节正在上；填好作息后这里会显示几点上课与精确倒计时。', sectionText: '', footNote: '',
    };
  }
  const row = current ?? next;
  if (row === undefined) {
    return {
      mode: 'class', key: '', label: '今天的课', isRunning: false, countdownText: '', timeRange: '', title: '今天的课已经上完',
      meta: '剩下的时间自己安排；明天的课照常在课表里。', sectionText: '', footNote: '',
    };
  }
  const isRunning = current !== undefined;
  const bounds = sectionBoundsOf(row, courses);
  const countdownText = bounds !== null && typeof clockMinutes === 'number'
    ? sectionCountdownBadge(isRunning ? 'current' : 'next', bounds.start, bounds.end, settings, clockMinutes)
    : '';
  return {
    mode: 'class',
    key: row.key,
    label: isRunning ? '正在上课' : '下一节课',
    isRunning,
    countdownText,
    timeRange: heroTimeRange(row, courses, settings),
    title: row.title,
    meta: row.detail,
    sectionText: row.sectionText,
    footNote: countdownText !== '' ? '时刻与倒计时来自已填写的作息' : '时刻来自已填写的作息',
  };
}

function hasCourseTimes(courses: Course[], settings: TimetableSettings): boolean {
  return courses.length > 0 && courses.every(course => {
    const ranges = course.sectionRanges.length ? course.sectionRanges : [{ start: course.startSection, end: course.endSection }];
    return ranges.every(range => sectionTimeAt(settings, range.start) && sectionTimeAt(settings, range.end));
  });
}

function groupTimeline(rows: TimelineRow[], expandedKeys: string[]) {
  const groups = new Map<string, TimelineRow[]>();
  for (const row of rows) {
    const signature = row.kind === 'course' ? JSON.stringify([row.title, row.sectionText]) : row.key;
    const group = groups.get(signature);
    if (group) group.push(row);
    else groups.set(signature, [row]);
  }
  return [...groups.values()].map(items => ({
    ...items[0], items, count: items.length, expanded: expandedKeys.includes(items[0].key),
  }));
}

Page({
  expandedKeys: [] as string[],
  data: {
    timeline: groupTimeline([], []),
    setup: { hasStart: false, hasCourses: false, hasTimes: false },
    liteMode: false,
    brief: emptyBrief(emptySettings(), '2026-01-01', 0),
    state: 'loading' as LoadState,
    demoMode: false,
    hero: buildHero({ state: 'loading', brief: emptyBrief(emptySettings(), '2026-01-01', 0), courses: [], settings: emptySettings(), hasTimes: false }),
    dateTile: { month: 'JAN', day: '1' },
    greetLine: '把今天安排好。',
    triageText: '',
    triageFocused: false,
    triagePreview: null as TriagePreview | null,
    searchHits: [] as LocalSearchHit[],
    quickProposal: null as QuickActionProposal | null,
    searchLayers: SEARCH_LAYERS,
    triageScenarios: TRIAGE_SCENARIOS,
    upcomingGoal: { hasGoal: false, name: '', date: '', badge: '', linkedPlan: false } as UpcomingGoalStrip,
    planStrip: {
      hasPlan: false,
      title: '',
      meta: '',
      doneCount: 0,
      totalCount: 0,
      percent: 0,
      allDone: false,
      nextBlockId: '',
      nextTitle: '',
      nextSub: '',
    } as PlanStrip,
  },
  /** 测试可注入固定时刻，避免「今天」随真实时钟漂移。 */
  fixedToday: '',
  fixedClock: -1,
  triageBlurTimer: 0 as ReturnType<typeof setTimeout> | 0,
  countdownTimer: 0 as ReturnType<typeof setInterval> | 0,
  lastEffectiveCourses: [] as Course[],
  lastEffectiveSettings: emptySettings() as TimetableSettings,
  onLoad(query: { today?: string; clock?: string } = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const clock = Number(query.clock);
    this.fixedClock = typeof query.clock === 'string' && Number.isFinite(clock) ? clock : -1;
    this.setData({ liteMode: loadLiteMode(), dateTile: dateTileOf(this.todayText()) });
    this.loadPlanStrip();
    this.loadUpcomingGoal();
    return this.loadToday();
  },
  /**
   * 目标日与课表都存在本机/云端、随时会变，所以每次显示都重算简报：
   * 从目标日页返回就能看到倒计时更新，不用手动刷新。
   */
  onShow() {
    this.setData({ liteMode: loadLiteMode(), dateTile: dateTileOf(this.todayText()) });
    this.loadPlanStrip();
    this.loadUpcomingGoal();
    this.startCountdownTimer();
    return this.loadToday();
  },
  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },
  clockMinutes(): number {
    return this.fixedClock >= 0 ? this.fixedClock : localClockMinutes();
  },
  /**
   * 今日简报：课表读不到时降级成「只有目标日与日期」的版本，
   * 不把失败说成「今天没课」——没读到和没有是两件事。
   */
  loadToday() {
    const today = this.todayText();
    const clock = this.clockMinutes();
    return loadSettings()
      .then((settings) => listCourses().then((feed) => ({ settings, courses: feed.courses })))
      .then(({ settings, courses }) => {
        let effectiveSettings = settings;
        let effectiveCourses = courses;
        let demoMode = false;
        if (courses.length > 0) {
          if (isDemoTimetableActive()) clearDemoTimetable();
          saveTimetableSearchCache(courses);
        } else if (isDemoTimetableActive()) {
          const demo = buildDemoTimetable();
          effectiveSettings = demo.settings;
          effectiveCourses = demo.courses;
          demoMode = true;
        }
        this.lastEffectiveCourses = effectiveCourses;
        this.lastEffectiveSettings = effectiveSettings;
        const brief = buildTodayBrief({ courses: effectiveCourses, settings: effectiveSettings, today, clockMinutes: clock, goals: loadGoals() });
        this.setData({
          brief,
          timeline: groupTimeline(brief.rows, this.expandedKeys),
          setup: { hasStart: isValidStartDate(effectiveSettings.startDate), hasCourses: effectiveCourses.length > 0, hasTimes: hasCourseTimes(effectiveCourses, effectiveSettings) },
          state: 'ready',
          demoMode,
          hero: buildHero({ state: 'ready', brief, courses: effectiveCourses, settings: effectiveSettings, hasTimes: brief.hasTimes, clockMinutes: clock }),
          greetLine: brief.hasCourses && brief.hasTimes ? '把今天安排好。' : brief.hasCourses ? '先按节次看。' : '从自己的课表开始。',
        });
      })
      .catch(() => {
        const settings = emptySettings();
        const brief = buildTodayBrief({ courses: [], settings, today, clockMinutes: clock, goals: loadGoals() });
        this.setData({
          brief: {
            ...brief,
            headline: '今日课表暂时没读到',
            sentences: ['暂时无法确认今天有哪些课，稍后返回首页会重新读取。', ...brief.sentences.filter((line) => line.includes('距「') || line.includes('今天就是「'))],
            emptyMessage: '请检查网络，或进入我的课表重新读取。',
          },
          state: 'error',
          demoMode: false,
          hero: buildHero({ state: 'error', brief, courses: [], settings, hasTimes: false }),
          greetLine: '稍后再看今天的安排。',
        });
      });
  },
  loadUpcomingGoal() {
    const today = this.todayText();
    const parts = today.split('-').map(Number);
    const nowMs = parts.length === 3 && parts.every(Number.isFinite)
      ? Date.UTC(parts[0], parts[1] - 1, parts[2]) + 4 * 60 * 60 * 1000
      : Date.now();
    const row = nearestGoal(loadGoals(), nowMs);
    if (row === null) {
      this.setData({ upcomingGoal: { hasGoal: false, name: '', date: '', badge: '', linkedPlan: false } });
      return;
    }
    const plan = loadPlan();
    const linkedPlan = plan !== null && (plan.goalId === row.id || (plan.goalName === row.name && plan.goalDate === row.date));
    this.setData({
      upcomingGoal: {
        hasGoal: true,
        name: row.name,
        date: row.date,
        badge: row.kind === 'today' ? '就在今天' : `还剩 ${row.days} 天`,
        linkedPlan,
      },
    });
  },
  loadPlanStrip() {
    const plan = loadPlan();
    if (plan === null) {
      this.setData({
        planStrip: {
          hasPlan: false, title: '', meta: '', doneCount: 0, totalCount: 0,
          percent: 0, allDone: false, nextBlockId: '', nextTitle: '', nextSub: '',
        },
      });
      return;
    }
    const summary = planCheckInSummary(plan);
    const checkIns = plan.checkIns ?? {};
    const pending = plan.blocks.find((block) => !(typeof checkIns[block.id] === 'number' && checkIns[block.id] > 0));
    const nextBlock = pending ?? plan.blocks[0];
    this.setData({
      planStrip: {
        hasPlan: true,
        title: plan.goalName,
        meta: `${summary.doneCount} / ${summary.totalCount} 段 · ${summary.percent}%`,
        doneCount: summary.doneCount,
        totalCount: summary.totalCount,
        percent: summary.percent,
        allDone: summary.allDone,
        nextBlockId: nextBlock ? nextBlock.id : '',
        nextTitle: summary.allDone
          ? '本周计划已全部打卡'
          : (nextBlock ? `待完成：${nextBlock.topic}` : '继续本周备考计划'),
        nextSub: summary.allDone
          ? `共完成 ${summary.doneMinutes} 分钟 · 可生成成就海报`
          : (nextBlock ? `周${WEEKDAY_SHORT[nextBlock.weekday - 1] ?? ''} 第 ${nextBlock.startSection}–${nextBlock.endSection} 节空档 · ${nextBlock.minutes} 分钟` : ''),
      },
    });
  },
  clearTriageBlurTimer() {
    if (this.triageBlurTimer) {
      clearTimeout(this.triageBlurTimer);
      this.triageBlurTimer = 0;
    }
  },
  startCountdownTimer() {
    this.clearCountdownTimer();
    if (this.fixedClock >= 0 || typeof setInterval !== 'function') return;
    this.countdownTimer = setInterval(() => {
      this.refreshHeroClock();
    }, 60000);
  },
  clearCountdownTimer() {
    if (this.countdownTimer) {
      if (typeof clearInterval === 'function') clearInterval(this.countdownTimer);
      this.countdownTimer = 0;
    }
  },
  refreshHeroClock() {
    if (this.data.state !== 'ready') return;
    const today = this.todayText();
    const clock = this.clockMinutes();
    const brief = buildTodayBrief({
      courses: this.lastEffectiveCourses,
      settings: this.lastEffectiveSettings,
      today,
      clockMinutes: clock,
      goals: loadGoals(),
    });
    this.setData({
      dateTile: dateTileOf(today),
      timeline: groupTimeline(brief.rows, this.expandedKeys),
      brief,
      hero: buildHero({
        state: 'ready',
        brief,
        courses: this.lastEffectiveCourses,
        settings: this.lastEffectiveSettings,
        hasTimes: brief.hasTimes,
        clockMinutes: clock,
      }),
    });
  },
  onHide() {
    this.clearTriageBlurTimer();
    this.clearCountdownTimer();
  },
  onUnload() {
    this.clearTriageBlurTimer();
    this.clearCountdownTimer();
  },
  onTriageFocus() {
    this.clearTriageBlurTimer();
    this.setData({ triageFocused: true });
  },
  onTriageBlur() {
    this.clearTriageBlurTimer();
    if (this.data.triageText.trim() !== '') return;
    // 延后收起，避免空输入点选芽点时 bindblur 先于 bindtap 触发导致节点被卸载。
    this.triageBlurTimer = setTimeout(() => {
      this.triageBlurTimer = 0;
      if (this.data.triageText.trim() === '') {
        this.setData({ triageFocused: false });
      }
    }, 180);
  },
  onTriageClear() {
    this.clearTriageBlurTimer();
    this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
  },
  onTriageInput(event: InputEvent) {
    const value = event.detail.value.slice(0, 120);
    const trimmed = value.trim();
    if (trimmed !== '') this.clearTriageBlurTimer();
    const preview = trimmed === ''
      ? null
      : (() => {
        const decision = classifyTriage(trimmed);
        const layerKey = decision.target === 'timetable'
          ? (/调课|停课|补课|改到|通知/u.test(trimmed) ? 'notice' : 'timetable')
          : decision.target === 'departments'
            ? 'departments'
            : (decision.target === 'timetable-tools' || decision.target === 'calendar' ? 'tools' : '');
        return { target: decision.target, layerKey, title: decision.label, reason: decision.hint };
      })();
    const searchHits = trimmed === ''
      ? []
      : searchLocalRecords(trimmed, { courses: this.lastEffectiveCourses, limit: 6 });
    const quickProposal = trimmed === '' ? null : parseQuickLocalProposal(trimmed, this.todayText());
    this.setData({ triageText: value, triagePreview: preview, searchHits, quickProposal });
  },
  onTapSearchHit(event: TapEvent) {
    const route = event.currentTarget.dataset.route ?? '';
    if (route === '') return;
    this.clearTriageBlurTimer();
    this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
    if (route === '/pages/campus/index') {
      openUiTab('campus').catch(() => { wx.navigateTo({ url: route }); });
      return;
    }
    wx.navigateTo({ url: route });
  },
  onConfirmQuickProposal() {
    const proposal = this.data.quickProposal;
    if (proposal === null) return;
    this.clearTriageBlurTimer();
    try {
      if (proposal.kind === 'goal') {
        addGoal({ name: proposal.title, date: proposal.date, countToday: false });
        this.loadUpcomingGoal();
        this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
        wx.showToast({ title: `已添加目标日「${proposal.title}」`, icon: 'success' });
        return;
      }
      const res = addCourseTodo(GENERAL_COURSE_ID, proposal.title, proposal.date);
      if (!res.ok) {
        wx.showToast({ title: res.error, icon: 'none' });
        return;
      }
      this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
      wx.showToast({ title: '已写入本机作业待办', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error instanceof Error ? error.message : '写入失败', icon: 'none' });
    }
  },
  onTriageSubmit() {
    this.clearTriageBlurTimer();
    const decision = classifyTriage(this.data.triageText);
    this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
    if (decision.target === 'timetable') {
      return openTimetable(decision.prefill === '' ? { kind: 'assistant' } : { kind: 'assistant', text: decision.prefill }).catch(() => {
        wx.showToast({ title: '课表页暂时打不开，稍后再试', icon: 'none' });
      });
    }
    wx.navigateTo({ url: triageRouteUrl(decision) });
    return Promise.resolve();
  },
  onTriageScenario(event: TapEvent) {
    const target = event.currentTarget.dataset.target as TriageTarget | undefined;
    const layer = event.currentTarget.dataset.layer;
    if (!target) return Promise.resolve();
    this.clearTriageBlurTimer();
    this.setData({ triageText: '', triageFocused: false, triagePreview: null, searchHits: [], quickProposal: null });
    if (layer === 'notice') {
      return openTimetable({ kind: 'notice' }).catch(() => {
        wx.showToast({ title: '课表页暂时打不开，稍后再试', icon: 'none' });
      });
    }
    if (target === 'timetable') {
      return this.askTimetable();
    }
    const found = TRIAGE_SCENARIOS.find((item) => item.key === target);
    if (found) wx.navigateTo({ url: found.route });
    return Promise.resolve();
  },
  openFocus() {
    const blockId = this.data.planStrip.nextBlockId;
    const url = blockId !== ''
      ? `/pages/study/focus/index?blockId=${encodeURIComponent(blockId)}`
      : '/pages/study/focus/index';
    wx.navigateTo({ url });
  },
  openPoster() {
    wx.navigateTo({ url: '/pages/poster/index?mode=timetable' });
  },
  retryToday() {
    return this.loadToday();
  },
  /** 问课表：只打开课表页的助手并结束在这一步，不自动发问题、不调模型。 */
  askTimetable() {
    return openTimetable({ kind: 'assistant' }).catch(() => {
      wx.showToast({ title: '课表页暂时打不开，稍后再试', icon: 'none' });
    });
  },
  openTimetable() {
    return openUiTab('timetable').catch(() => {
      wx.showToast({ title: '课表页暂时打不开，稍后再试', icon: 'none' });
    });
  },
  onTimelineTap(event: TapEvent) {
    const row = this.data.timeline.find(item => item.key === event.currentTarget.dataset.id);
    if (row && row.count > 1) this.toggleGroup(event);
    else this.openCourse(event);
  },
  toggleGroup(event: TapEvent) {
    const key = event.currentTarget.dataset.id;
    if (!key) return;
    this.expandedKeys = this.expandedKeys.includes(key)
      ? this.expandedKeys.filter((id: string) => id !== key) : [...this.expandedKeys, key];
    this.setData({ timeline: groupTimeline(this.data.brief.rows, this.expandedKeys) });
  },
  manageCourses() {
    wx.navigateTo({ url: '/pages/timetable/manage/index' });
  },
  openImport() {
    wx.navigateTo({ url: '/pages/timetable/import/index' });
  },
  /** 手工添加走课表编辑页既有的新增模式（不带 id 即新增）。 */
  openManualCourse() {
    wx.navigateTo({ url: '/pages/timetable/edit/index' });
  },
  openTimetableSettings() {
    wx.navigateTo({ url: '/pages/timetable/settings/index' });
  },
  openGoals() {
    wx.navigateTo({ url: '/pages/goals/index' });
  },
  openPlan() {
    wx.navigateTo({ url: '/pages/goals/plan/index' });
  },
  openNews() {
    wx.navigateTo({ url: '/pages/news/index' });
  },
  /** 时间线里点课程：打开该课程的详情编辑页（与课表页同一入口，不复制逻辑）。 */
  openCourse(event: TapEvent) {
    const key = event.currentTarget.dataset.id;
    if (typeof key !== 'string' || key === '' || key.startsWith('free:')) return;
    const id = key.split(':')[0];
    if (id === '') return;
    wx.navigateTo({ url: `/pages/timetable/edit/index?scope=saved&id=${encodeURIComponent(id)}` });
  },
  onShareAppMessage() {
    return homeShare();
  },
  onShareTimeline() {
    return { title: homeShare().title, query: '' };
  },
});

/** 日期角标：月份用大写英文缩写（设计图 01 的 NOV / 11），日取两位内数字。 */
function dateTileOf(today: string): { month: string; day: string } {
  const parts = today.split('-');
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day)) {
    return { month: '—', day: '—' };
  }
  return { month: MONTHS[month - 1], day: String(day) };
}
