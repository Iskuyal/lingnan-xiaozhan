/**
 * 失物招领状态机（纯函数,迁移表是 docs/domain/lost-found.md 第 2 节的唯一实现处）。
 *
 * 两条独立迁移表：
 * - `canTransitionPost` / `canTransitionClaim` 是**全量**迁移表,数据层写库时用;
 * - `REVIEW_TARGETS` 是**审核动作**能产生的目标状态,只含处理申请那四个。
 *   结案（`completed`）不在里面:它只能由双方确认交接产生。
 *   把两者分开而不是靠调用点自觉,是因为「发布者一次审核就结案」这种错
 *   正是从「迁移表允许 accepted → completed」长出来的。
 */
import { ClaimStatus, PostStatus } from './types';

const POST_TRANSITIONS: Record<PostStatus, PostStatus[]> = {
  draft: ['open', 'closed'],
  open: ['matching', 'verifying', 'closed', 'suspended'],
  matching: ['open', 'verifying', 'closed', 'suspended'],
  verifying: ['open', 'resolved', 'closed', 'suspended'],
  resolved: ['closed'],
  closed: [],
  suspended: ['open', 'closed'],
};

const CLAIM_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  pending: ['needs_more_info', 'accepted', 'rejected', 'cancelled'],
  needs_more_info: ['pending', 'rejected', 'cancelled'],
  accepted: ['completed', 'cancelled', 'disputed'],
  rejected: [],
  cancelled: [],
  completed: [],
  disputed: ['completed', 'cancelled'],
};

/** 审核动作（发布者处理申请）能产生的目标状态:只处理申请,不结案。 */
const REVIEW_TARGETS: ClaimStatus[] = ['needs_more_info', 'pending', 'accepted', 'rejected', 'cancelled'];

const POST_STATUSES: PostStatus[] = Object.keys(POST_TRANSITIONS) as PostStatus[];
const CLAIM_STATUSES: ClaimStatus[] = Object.keys(CLAIM_TRANSITIONS) as ClaimStatus[];

export function isPostStatus(value: string): value is PostStatus {
  return (POST_STATUSES as string[]).includes(value);
}

export function isClaimStatus(value: string): value is ClaimStatus {
  return (CLAIM_STATUSES as string[]).includes(value);
}

export function canTransitionPost(from: string, to: string): boolean {
  if (!isPostStatus(from) || !isPostStatus(to)) return false;
  return POST_TRANSITIONS[from].includes(to);
}

export function canTransitionClaim(from: string, to: string): boolean {
  if (!isClaimStatus(from) || !isClaimStatus(to)) return false;
  return CLAIM_TRANSITIONS[from].includes(to);
}

/**
 * 审核动作的合法性:既是全量迁移表允许的,又必须落在「处理申请」的目标集合里。
 * 两者都要,是因为 `disputed → cancelled` 这类迁移在全量表里合法、却不是审核动作。
 */
export function canReviewClaimTo(from: string, to: string): boolean {
  if (!isClaimStatus(to)) return false;
  if (!REVIEW_TARGETS.includes(to)) return false;
  return canTransitionClaim(from, to);
}

/** 帖子是否还参与匹配/接受认领(终态与暂停态都不参与)。 */
export function isPostActive(status: PostStatus): boolean {
  return status === 'open' || status === 'matching' || status === 'verifying';
}

/** 认领是否还在流转中(非终态)。 */
export function isClaimActive(status: ClaimStatus): boolean {
  return status === 'pending' || status === 'needs_more_info' || status === 'accepted' || status === 'disputed';
}

/** 认领是否已到终态(终态要释放槽位,并允许本人重新申请)。 */
export function isClaimTerminal(status: ClaimStatus): boolean {
  return status === 'rejected' || status === 'cancelled' || status === 'completed';
}

/**
 * 结算视图:帖子声明的结案申请必须确实已结案,否则不能对外显示「已结案」。
 *
 * 为什么是纯函数:`posts.getPost` 与 `claims` 的写路径都要用同一个口径,
 * 而读路径不该为了「显示得对」去写库。写路径另有 `reconcileSettlement` 把不一致修掉;
 * 这里只负责「修掉之前也别显示错」。
 *
 * 判定:
 * - 帖子不是 resolved,或没记结案申请 → 原样返回;
 * - 结案申请不存在、或不是 completed → 降级为 `verifying` 并清掉结案申请编号。
 *   降级到 `verifying` 而不是 `open`:这条帖上通常还有申请在流转,声称「可认领」
 *   会让别人在有人等着核验时插队。
 */
export function settlementView(
  status: string,
  resolvedClaimId: string,
  claimStatus: ClaimStatus | null,
): { status: PostStatus; resolvedClaimId: string; downgraded: boolean } {
  const postStatus = isPostStatus(status) ? status : 'open';
  if (postStatus !== 'resolved') return { status: postStatus, resolvedClaimId, downgraded: false };
  if (resolvedClaimId === '') return { status: postStatus, resolvedClaimId, downgraded: false };
  if (claimStatus === 'completed') return { status: postStatus, resolvedClaimId, downgraded: false };
  return { status: 'verifying', resolvedClaimId: '', downgraded: true };
}
