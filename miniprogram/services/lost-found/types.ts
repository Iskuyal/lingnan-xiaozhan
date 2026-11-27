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
}

/** 云函数统一返回(与 lost-found/index.ts 的 LostFoundResponse 对齐)。 */
export interface LostFoundResult {
  ok: boolean;
  failureClass: 'invalid_request' | 'forbidden' | 'not_found' | 'conflict' | 'internal' | '';
  message: string;
  data: Record<string, unknown>;
}
