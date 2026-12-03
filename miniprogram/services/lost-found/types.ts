/**
 * 失物招领 · 小程序端类型(与 cloudfunctions/lost-found/types.ts 的公开契约同步)。
 *
 * 小程序不引用云函数目录,这里复制公开形状;私密核验特征只在
 * `isOwner` 视图中出现,任何页面渲染前不得把它放进列表/卡片。
 */

export type PostType = 'lost' | 'found';

export type PostStatus =
  | 'draft' | 'open' | 'matching' | 'verifying' | 'resolved' | 'closed' | 'suspended';

export type ClaimStatus =
  | 'pending' | 'needs_more_info' | 'accepted' | 'rejected' | 'cancelled' | 'completed' | 'disputed';

export const POST_CATEGORIES = ['校园卡', '证件', '电子设备', '钥匙', '其他'] as const;

/**
 * 模糊时段(只到半天)。
 *
 * `all` 是「全部时段」查询值,也是未指定时的落库值;其余四项对应设计 14 屏
 * 「上午 / 中午 / 下午 / 晚上」四枚胶囊。与 `TIME_SLOT_OPTIONS` 分开是因为
 * 前者是数据取值域、后者是界面糖:胶囊文案需要中文标签。
 */
export const POST_TIME_SLOTS = ['all', 'morning', 'noon', 'afternoon', 'evening'] as const;
export type TimeSlot = typeof POST_TIME_SLOTS[number];

/** 界面胶囊:顺序即渲染顺序。 */
export const TIME_SLOT_OPTIONS: { value: TimeSlot; label: string }[] = [
  { value: 'all', label: '全部时段' },
  { value: 'morning', label: '上午' },
  { value: 'noon', label: '中午' },
  { value: 'afternoon', label: '下午' },
  { value: 'evening', label: '晚上' },
];

/** 公开地点只到楼宇或片区(设计 14 屏的「区域」胶囊)。 */
export const LOCATION_AREAS = ['一教', '图书馆', '食堂', '宿舍区'] as const;
export type LocationArea = typeof LOCATION_AREAS[number];

/** 日期窗口:近 7 天 / 今天 / 更早。 */
export const DATE_RANGE_OPTIONS: { value: 'recent' | 'today' | 'earlier'; label: string }[] = [
  { value: 'recent', label: '近 7 天' },
  { value: 'today', label: '今天' },
  { value: 'earlier', label: '更早' },
];

export interface TimeRange {
  start: string;
  end: string;
}

/** 公开帖子视图(服务端 publicView 的形状)。 */
export interface PostView {
  postId: string;
  /** 乐观锁版本,编辑时回传。 */
  version: number;
  type: PostType;
  category: string;
  title: string;
  description: string;
  images: string[];
  timeRange: TimeRange;
  timeSlot: TimeSlot;
  locationArea: string;
  status: PostStatus;
  closeReason: string;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  /** 仅本人视图存在;私密核验特征,页面只在「我的帖子」标注「仅你可见」时展示。 */
  verificationTraits?: string;
  isOwner?: boolean;
}

export interface ClaimView {
  claimId: string;
  postId: string;
  status: ClaimStatus;
  relation: string;
  evidence: string;
  reviewerNote: string;
  createdAt: number;
  updatedAt: number;
  claimantConfirmedAt: number | null;
  ownerConfirmedAt: number | null;
  /** 「我的认领」列表用:帖子摘要只有公开三项,不带私密特征与作者身份。 */
  postTitle?: string;
  postStatus?: string;
  postCategory?: string;
}

/**
 * 已通过之后能做什么——由确认字段决定,不看 claim 状态。
 *
 * 三个分支的 claim.status 都是 accepted,差别只在谁已经确认过:
 * - 双方都未确认 → 可以确认;
 * - 仅对方已确认 → 还可以确认(这是最后一次点击);
 * - 仅自己已确认 → 只读,再点不会推进流程。
 */
export type HandoverAction = 'confirm' | 'readonly';

export function handoverAction(claim: ClaimView, role: 'owner' | 'claimant'): HandoverAction {
  if (claim.status !== 'accepted') return 'readonly';
  const mine = role === 'owner' ? claim.ownerConfirmedAt : claim.claimantConfirmedAt;
  return mine === null ? 'confirm' : 'readonly';
}

export interface MatchView {
  matchId: string;
  sourcePostId: string;
  candidatePostId: string;
  ruleVersion: string;
  modelVersion: string;
  promptVersion: string;
  rank: number;
  similarities: string[];
  conflicts: string[];
  uncertainties: string[];
  confidenceBand: 'low' | 'medium' | 'high';
  needsHumanVerification: boolean;
  feedback: 'helpful' | 'irrelevant' | 'misleading' | '';
  expiresAt: number;
  createdAt: number;
  /** 候选帖公开摘要（仅白名单公开字段，由服务端在读候选时附带）。 */
  candidateBrief?: string;
}

/** 云函数统一返回(与 lost-found/index.ts 的 LostFoundResponse 对齐)。 */
export interface LostFoundResult {
  ok: boolean;
  failureClass:
    | 'invalid_request'
    | 'forbidden'
    | 'not_found'
    | 'conflict'
    | 'content_rejected'
    | 'model_unavailable'
    | 'quota_exhausted'
    | 'internal'
    | '';
  message: string;
  data: Record<string, unknown>;
}

/**
 * 确认类核对结果里的结案快照(服务端 `checkWrite` 的 `data.settlement`)。
 *
 * 为什么单独成型:**「这一笔确认落过库」与「结案已经收尾」是两件事**。确认路径要写
 * 五个地方(自己那半时间戳 / 帖子 resolved / 申请 completed / 同帖其它申请 / 槽位),
 * 中断会留下「两个时间戳都在、申请仍 accepted、帖子仍 verifying」的半结案态。
 * 此刻核对报 `committed` 只回答了前一件事——页面若一律当成「已收尾」去清编号、放锁,
 * 结案就永远不会落地,而且再也没有入口把它补完。
 */
export interface SettlementSnapshot {
  /** 申请与帖子都读到了。`false` 表示这次判不出来,页面必须按「仍不明」处理。 */
  known: boolean;
  claimStatus: string;
  postStatus: string;
  resolvedClaimId: string;
  bothConfirmed: boolean;
  /** 申请 completed 且帖子 resolved 且结案申请就是本条——三者缺一都不算。 */
  closedOut: boolean;
}

/** 从核对结果里取结案快照;没有、或形状不对时给 `null`(按「判不出来」处理)。 */
export function settlementOfResult(result: LostFoundResult): SettlementSnapshot | null {
  const raw = result.data.settlement;
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  return {
    known: source.known === true,
    claimStatus: typeof source.claimStatus === 'string' ? source.claimStatus : '',
    postStatus: typeof source.postStatus === 'string' ? source.postStatus : '',
    resolvedClaimId: typeof source.resolvedClaimId === 'string' ? source.resolvedClaimId : '',
    bothConfirmed: source.bothConfirmed === true,
    closedOut: source.closedOut === true,
  };
}

/**
 * 可补完的确认操作(半结案恢复项)。
 *
 * 为什么必须由服务端给:半结案只能**带原编号**重放 `confirmHandover`。编号原本只活在页面
 * 内存里(`clientToken` / `pendingWrite`),退出重进就没了——「补完结案」按钮还在,点了却读不到
 * 编号,一次服务端调用都发不出去。所以恢复项由服务端按本侧从业务行认回来,页面只负责
 * 把它绑进待核对快照。
 *
 * 四元组(操作类型 / 编号 / 帖子 / 申请)一起给,是为了让「恢复」不可能变成「另一次操作」:
 * 换新编号会撞「本侧已确认」的幂等分支——看着像成功,其实什么都没推进,原编号还从此查不到。
 */
export interface PendingRecovery {
  kind: 'confirm';
  clientToken: string;
  postId: string;
  claimId: string;
  side: 'owner' | 'claimant';
  claimStatus: string;
  postStatus: string;
  bothConfirmed: boolean;
}

/** 取 `data.recoveries`;形状不对的项直接丢掉,不让半份数据进页面状态。 */
export function recoveriesOf(result: LostFoundResult): PendingRecovery[] {
  const raw = result.data.recoveries;
  if (!Array.isArray(raw)) return [];
  const list: PendingRecovery[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    if (source.kind !== 'confirm') continue;
    if (typeof source.clientToken !== 'string' || source.clientToken === '') continue;
    if (typeof source.postId !== 'string' || source.postId === '') continue;
    if (typeof source.claimId !== 'string' || source.claimId === '') continue;
    list.push({
      kind: 'confirm',
      clientToken: source.clientToken,
      postId: source.postId,
      claimId: source.claimId,
      side: source.side === 'owner' ? 'owner' : 'claimant',
      claimStatus: typeof source.claimStatus === 'string' ? source.claimStatus : '',
      postStatus: typeof source.postStatus === 'string' ? source.postStatus : '',
      bothConfirmed: source.bothConfirmed === true,
    });
  }
  return list;
}

/**
 * 这次拒绝是不是「已经按最新事实对齐过结案」。
 *
 * 对账(会写库)在拒绝**之前**跑过:帖子可能已退出结案、也可能已补完结案。取消本身没落库,
 * 所以不能带 `settledByServer`(那表示「这次动作生效了」),但它也不是「什么都没发生」——
 * 页面必须把「帖子状态已变」说出来并让人刷新,而不是把原因说成「结果不明」。
 */
export function isReconciled(result: LostFoundResult): boolean {
  return result.ok === false && result.data.reconciled === true;
}
