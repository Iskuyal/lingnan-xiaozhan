/**
 * 问岭南 · 纯本机 AI 场景分诊器（设计稿 experience-upgrade-2026-12 / 01 屏 + 国赛收口扩充）。
 *
 * 边界：
 * 1. 只做本机关键词分诊与页面跳转，不调用云函数、不消耗 AI 额度；
 * 2. 带过去的原话只做输入框预填，真正发起 AI 请求仍由用户在目标页主动点击确认；
 * 3. 首页固定 6 枚快捷芯片只放全员可用的公共入口（不含受控门禁失物招领），避免未受邀用户点入暂未开放态；
 *    输入失物相关关键词时仍可分诊到失物招领页，受控门禁继续由服务端与页面守卫决定。
 */
export type TriageTarget =
  | 'timetable'
  | 'timetable-tools'
  | 'advancement'
  | 'departments'
  | 'plan'
  | 'defense'
  | 'lost-found'
  | 'poster'
  | 'focus'
  | 'calendar'
  | 'fitness'
  | 'news'
  | 'dashboard'
  | 'tasks'
  | 'notes'
  | 'data-hub';

export interface TriageDecision {
  target: TriageTarget;
  route: string;
  label: string;
  prefill: string;
  hint: string;
}

export interface TriageScenario {
  key: TriageTarget;
  label: string;
  route: string;
}

export const TRIAGE_SCENARIOS: readonly TriageScenario[] = [
  { key: 'timetable', label: '调课与查课', route: '/pages/timetable/index' },
  { key: 'departments', label: '学生部门问答', route: '/pages/departments/index' },
  { key: 'advancement', label: '专升本政策', route: '/pages/advancement/index' },
  { key: 'plan', label: '排备考计划', route: '/pages/goals/plan/index' },
  { key: 'defense', label: '答辩陪练', route: '/pages/defense/index' },
  { key: 'timetable-tools', label: '约自习与绩点', route: '/pages/timetable/tools/index' },
];

const RULES: readonly { target: TriageTarget; route: string; label: string; pattern: RegExp }[] = [
  {
    target: 'dashboard',
    route: '/pages/study/dashboard/index',
    label: '学习效率看板与习惯打卡',
    pattern: /效率看板|热力图|周报|月报|习惯打卡|补签|连续学习/u,
  },
  {
    target: 'tasks',
    route: '/pages/study/tasks/index',
    label: '跨课程作业与四象限',
    pattern: /四象限|全部作业|作业清单|作业总览|截止清单|ddl汇总/iu,
  },
  {
    target: 'notes',
    route: '/pages/study/notes/index',
    label: '轻量课堂笔记',
    pattern: /课堂笔记|写笔记|课程笔记|笔记转待办/u,
  },
  {
    target: 'data-hub',
    route: '/pages/campus/data-hub/index',
    label: '回收站与报告导出',
    pattern: /回收站|误删|恢复记录|导出报告|导出markdown|学习报告/iu,
  },
  {
    target: 'poster',
    route: '/pages/poster/index',
    label: '生成分享海报',
    pattern: /壁纸|海报|分享图|课表图|成就卡|战报/u,
  },
  {
    target: 'focus',
    route: '/pages/study/focus/index',
    label: '学习专注计时',
    pattern: /番茄钟|专注|计时|倒计时|自习计时/u,
  },
  {
    target: 'timetable-tools',
    route: '/pages/timetable/tools/index',
    label: '课表工具箱',
    pattern: /约自习|共同空档|空档口令|绩点|gpa|学分试算|算学分/iu,
  },
  {
    target: 'fitness',
    route: '/pages/fitness/index',
    label: '体测估算',
    pattern: /体测|bmi|肺活量|50米|立定跳远|引体向上|仰卧起坐|坐位体前屈|800米|1000米/iu,
  },
  {
    target: 'news',
    route: '/pages/news/index',
    label: '校园资讯',
    pattern: /校园资讯|校园新闻|官网动态|学校新闻|通知公告|看资讯/u,
  },
  {
    target: 'lost-found',
    route: '/pages/lost-found/index',
    label: '失物招领',
    pattern: /失物|招领|丢了|丢失|捡到|拾获|找东西|钥匙|校园卡|饭卡|学生证|保温杯|水杯|耳机|雨伞/u,
  },
  {
    target: 'defense',
    route: '/pages/defense/index',
    label: '项目讲解与答辩练习',
    pattern: /答辩|项目讲解|陪练|三轮|追问|复盘|路演/u,
  },
  {
    target: 'advancement',
    route: '/pages/advancement/index',
    label: '升学与实习问答',
    pattern: /专升本|插本|三二分段|升学|转段|实习|报考|预报名|缴费/u,
  },
  {
    target: 'departments',
    route: '/pages/departments/index',
    label: '学生部门问答',
    pattern: /团委|学生会|社团|青协|志愿者|自律委|部门|组织|招新/u,
  },
  {
    target: 'plan',
    route: '/pages/goals/plan/index',
    label: '备考学习计划',
    pattern: /学习计划|备考|复习|刷题|排计划|安排时间|目标日/u,
  },
  {
    target: 'calendar',
    route: '/pages/calendar/index',
    label: '校历与考试日期',
    pattern: /校历|什么时候考|考试时间|考试日期|四六级|cet|计算机等级|ncre|普通话/iu,
  },
  {
    target: 'plan',
    route: '/pages/goals/plan/index',
    label: '备考学习计划',
    pattern: /四级|六级/u,
  },
  {
    target: 'timetable',
    route: '/pages/timetable/index',
    label: '课表助手',
    pattern: /调课|换教室|补课|停课|几节课|课表|上课|下课|空档|哪节|没课/u,
  },
];

const NO_PREFILL_TARGETS: readonly TriageTarget[] = [
  'poster',
  'focus',
  'timetable-tools',
  'fitness',
  'news',
  'calendar',
  'dashboard',
  'tasks',
  'notes',
  'data-hub',
];

/** 按用户输入原话在本机判定目标模块；空白输入默认落到课表助手且不预填。 */
export function classifyTriage(raw: string): TriageDecision {
  const prefill = typeof raw === 'string' ? raw.trim().slice(0, 120) : '';
  if (prefill === '') {
    return {
      target: 'timetable',
      route: '/pages/timetable/index',
      label: '课表助手',
      prefill: '',
      hint: '前往课表助手，可继续输入查课或调课问题',
    };
  }
  for (const rule of RULES) {
    if (rule.pattern.test(prefill)) {
      const route = rule.target === 'timetable-tools' && /绩点|gpa|学分/iu.test(prefill)
        ? '/pages/timetable/tools/index?tab=gpa'
        : rule.route;
      return {
        target: rule.target,
        route,
        label: rule.label,
        prefill: NO_PREFILL_TARGETS.includes(rule.target) ? '' : prefill,
        hint: `已匹配到「${rule.label}」，进入后可自行确认是否调用 AI`,
      };
    }
  }
  return {
    target: 'timetable',
    route: '/pages/timetable/index',
    label: '课表助手',
    prefill,
    hint: '已带入课表助手，可在页面内确认后再发送',
  };
}

/** 构造带预填参数的子页 URL；无预填时返回纯路由。 */
export function triageRouteUrl(decision: TriageDecision): string {
  if (
    decision.prefill === ''
    || decision.target === 'timetable'
    || decision.target === 'lost-found'
    || decision.target === 'defense'
    || NO_PREFILL_TARGETS.includes(decision.target)
  ) {
    return decision.route;
  }
  return `${decision.route}?q=${encodeURIComponent(decision.prefill)}`;
}
