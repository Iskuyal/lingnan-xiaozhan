/**
 * 校历与考试（Issue #91；岭南红 UI 第二轮 C 分支按设计稿 25 重做）。
 *
 * 页面只做三件事：把 `services/calendar` 算好的行渲染出来、把「为什么没有日期」说清楚、
 * 把官方原文链接复制给学生核对。不抓取、不推断、不沿用往年。
 *
 * 数据诚实性（本页最容易被审的地方）：
 * - 有日期的 5 条只来自 `events.ts` 里已核对的官方公告，页面不改写、不补日期；
 * - 没有官方日期的事项用**文字 + 颜色**同时表达不确定：大字写「日期待公布 / 日期以本校为准 /
 *   暂无官方日期」，标签用中性色或警示色，并在卡片内写明为什么不给日期；
 * - 自检（`validateEvents`）不通过时页面显式提示，而不是静默照常显示。
 *
 * 测试注入：`onLoad({ today: 'YYYY-MM-DD' })` 固定「今天」，倒计时文案不随真实日期漂移。
 */
import {
  CalendarEventStatus,
  CalendarGroup,
  CalendarRow,
  DataProblem,
  VERIFIED_AT,
  groupEvents,
  dataSummary,
  validateEvents,
  CALENDAR_EVENTS,
} from '../../services/calendar/index';
import { noonOf } from '../../services/dates/index';
import { GoalDay, MAX_NAME_LENGTH, addGoal, loadGoals } from '../../services/goals/index';
import { openUiTab } from '../../ui/navigation';
import { calendarShare } from '../../services/share';
import { loadLiteMode } from '../../data/campus-directory';

interface TapEvent {
  currentTarget: { dataset: { url?: string; id?: string; name?: string } };
}

interface Query {
  today?: string;
}

interface Summary {
  published: number;
  total: number;
  verifiedAt: string;
}

/** 状态色调：只是在文案之外再给一层视觉提示，文字本身已经说清楚。 */
export type ToolsCalendarTone = 'live' | 'warn' | 'plain';

/** 页面渲染用的行：服务层字段 + 展示派生文案与本机目标日联动状态。 */
export interface ToolsCalendarRow extends CalendarRow {
  /** 没有官方日期时的大字提示；有确定日期时为空字符串。 */
  dateHint: string;
  /** 为什么没有日期 / 这个状态怎么读；有确定日期且未结束时为空字符串。 */
  guard: string;
  tone: ToolsCalendarTone;
  /** 仅已公布且未过期的官方考试日期允许一键加入本机目标日。 */
  canAddGoal: boolean;
  /** 本机目标日里是否已存在同日同名条目。 */
  inGoals: boolean;
  /** 已存在时对应的本机目标日 id，用于直达 AI 排计划。 */
  goalId: string;
}

export interface ToolsCalendarGroup {
  category: CalendarGroup['category'];
  label: string;
  rows: ToolsCalendarRow[];
}

const TONE: Record<CalendarEventStatus, ToolsCalendarTone> = {
  published: 'live',
  pending: 'warn',
  'per-school': 'warn',
  ended: 'plain',
  'link-only': 'plain',
};

/** 没有日期时的大字：三类不确定语义分别说清，不用「待定」这类含糊词。 */
const DATE_HINT: Record<CalendarEventStatus, string> = {
  published: '',
  ended: '',
  pending: '日期待公布',
  'per-school': '日期以本校为准',
  'link-only': '暂无官方日期',
};

/** 状态说明：与 events.ts 的字段含义一一对应，不添加数据里没有的结论。 */
const GUARD: Record<CalendarEventStatus, string> = {
  published: '',
  ended: '',
  pending: '尚无可核实的官方日期；不沿用往年安排。',
  'per-school': '报名时间由各考点自行规定，本页不给全国统一截止日期。',
  'link-only': '这里只给官方入口，没有可核对的日期。',
};

function calendarGoalName(title: string): string {
  return title.trim().slice(0, MAX_NAME_LENGTH);
}

function decorate(groups: CalendarGroup[], goals: GoalDay[]): ToolsCalendarGroup[] {
  return groups.map((group) => ({
    category: group.category,
    label: group.label,
    rows: group.rows.map((row) => {
      const canAddGoal = row.status === 'published' && row.days !== null && row.days >= 0;
      const targetName = calendarGoalName(row.title);
      const existing = canAddGoal
        ? goals.find((goal) => goal.date === row.date && goal.name === targetName)
        : undefined;
      return {
        ...row,
        dateHint: DATE_HINT[row.status],
        guard: GUARD[row.status],
        tone: TONE[row.status],
        canAddGoal,
        inGoals: existing !== undefined,
        goalId: existing === undefined ? '' : existing.id,
      };
    }),
  }));
}

export interface CertTemplate {
  id: string;
  title: string;
  goalName: string;
  subtitle: string;
  sourceLabel: string;
}

/** 高职高频考证关注清单：不编造 2027 年具体考期，仅提供一键带名称新建本机目标日。 */
export const CERT_TEMPLATES: ReadonlyArray<CertTemplate> = [
  {
    id: 'cert-zsb',
    title: '广东普通专升本（专插本）',
    goalName: '广东普通专升本',
    subtitle: '2027 考期待公布 · 广东省教育考试院',
    sourceLabel: 'eea.gd.gov.cn',
  },
  {
    id: 'cert-pretco',
    title: '高等学校英语应用能力（A/B 级）',
    goalName: '英语应用能力 A/B 级',
    subtitle: '考期以本校教务处及省考试院通知为准',
    sourceLabel: 'lnc.edu.cn/jwc',
  },
  {
    id: 'cert-cet',
    title: '全国大学英语四、六级（CET）',
    goalName: '大学英语四六级',
    subtitle: '2027 考期待公布 · 中国教育考试网',
    sourceLabel: 'cet.neea.edu.cn',
  },
  {
    id: 'cert-ncre2',
    title: '全国计算机等级考试（二级）',
    goalName: '计算机二级考试',
    subtitle: '2027 考期待公布 · 中国教育考试网',
    sourceLabel: 'ncre.neea.edu.cn',
  },
  {
    id: 'cert-mandarin',
    title: '普通话水平测试',
    goalName: '普通话水平测试',
    subtitle: '按测试站批次滚动开放 · 无全省统一日期',
    sourceLabel: 'bm.cltt.org',
  },
  {
    id: 'cert-1plusx',
    title: '1+X 职业技能等级证书',
    goalName: '1+X 职业技能证书',
    subtitle: '各专业批次不同 · 以学院与教务处通知为准',
    sourceLabel: 'lnc.edu.cn/jwc',
  },
];

Page({
  data: {
    groups: [] as ToolsCalendarGroup[],
    summary: { published: 0, total: 0, verifiedAt: VERIFIED_AT } as Summary,
    problems: [] as DataProblem[],
    hasProblems: false,
    upcomingPublishedCount: 0,
    allPublishedEnded: false,
    certTemplates: CERT_TEMPLATES,
    liteMode: false,
  },
  /** 测试注入的「现在」；null 表示用真实时间。 */
  fixedNow: null as number | null,
  onLoad(query?: Query) {
    const today = query !== undefined && query !== null ? query.today : undefined;
    const noon = typeof today === 'string' ? noonOf(today) : null;
    if (noon !== null) this.fixedNow = noon;
    this.reload();
  },
  onShow() {
    this.reload();
  },
  now(): number {
    return this.fixedNow === null ? Date.now() : this.fixedNow;
  },
  reload() {
    const problems = validateEvents(CALENDAR_EVENTS);
    const goals = loadGoals();
    const groups = decorate(groupEvents(CALENDAR_EVENTS, this.now()), goals);
    const summary = dataSummary(CALENDAR_EVENTS);
    let upcomingPublishedCount = 0;
    for (const group of groups) {
      for (const row of group.rows) {
        if (row.canAddGoal) upcomingPublishedCount += 1;
      }
    }
    const allPublishedEnded = summary.published > 0 && upcomingPublishedCount === 0;
    this.setData({
      groups,
      summary,
      problems,
      hasProblems: problems.length > 0,
      upcomingPublishedCount,
      allPublishedEnded,
      liteMode: loadLiteMode(),
    });
  },
  /** 当已公布的官方日期全部结束时，允许学生直接新建一个本机目标日，不猜测 2027 年官方日期。 */
  openCustomGoal() {
    wx.navigateTo({ url: '/pages/goals/edit/index' });
  },
  /** 一键带名称跳转新建本机目标日，由学生在官方公布后自行填写日期，绝不预填虚构考期。 */
  onAddCertTemplate(event: TapEvent) {
    const name = (event.currentTarget.dataset.name ?? '').trim().slice(0, MAX_NAME_LENGTH);
    if (name === '') {
      this.openCustomGoal();
      return;
    }
    wx.navigateTo({ url: `/pages/goals/edit/index?name=${encodeURIComponent(name)}` });
  },
  /** 一键设为本机目标日：仅对已公布且未过期的官方日期开放；已存在则直达排计划。 */
  onAddGoal(event: TapEvent) {
    const id = event.currentTarget.dataset.id;
    if (id === undefined || id === '') return;
    let found: ToolsCalendarRow | null = null;
    for (const group of this.data.groups) {
      const match = group.rows.find((row) => row.id === id);
      if (match !== undefined) {
        found = match;
        break;
      }
    }
    if (found === null || !found.canAddGoal) return;
    if (found.inGoals && found.goalId !== '') {
      wx.navigateTo({ url: `/pages/goals/plan/index?id=${encodeURIComponent(found.goalId)}` });
      return;
    }
    try {
      addGoal({ name: calendarGoalName(found.title), date: found.date, countToday: false }, this.now());
      this.reload();
      wx.showToast({ title: '已设为目标日', icon: 'success' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (typeof wx.showModal === 'function') {
        wx.showModal({ title: '未能加入目标日', content: message, showCancel: false });
      } else {
        wx.showToast({ title: message, icon: 'none' });
      }
    }
  },
  /** 复制官方原文链接：与首页「复制官网链接」同一套反馈文案。 */
  onCopySource(event: TapEvent) {
    const url = event.currentTarget.dataset.url;
    if (url === undefined || url === '') return;
    wx.setClipboardData({
      data: url,
      success: () => wx.showToast({ title: '原文链接已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  /**
   * 回「今天」主入口。栈里还有上一页就直接返回（保留配图与滚动位置给上一页）；
   * 只剩本页时走公共导航切「今天」tab，让底栏高亮跟着变——reLaunch 到 tab 页虽然也能显示，
   * 但那不是 tab 切换语义。宿主没有 switchTab 时退回 reLaunch，两条路都不是死按钮。
   */
  goHome() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    openUiTab('today').catch(() => {
      wx.reLaunch({ url: '/pages/home/index' });
    });
  },
  onShareAppMessage() {
    return calendarShare();
  },
  onShareTimeline() {
    return { title: calendarShare().title, query: '' };
  },
});
