/**
 * 失物招领云函数类型契约（LF-3 非 AI 基线）。
 *
 * 状态机与字段口径见 docs/domain/lost-found.md 与 docs/tasks/lost-found-framework.md；
 * 私密核验特征只在 private 集合出现,任何公开返回值都不得携带。
 */

export type PostType = 'lost' | 'found';

export type PostStatus =
  | 'draft'
  | 'open'
  | 'matching'
  | 'verifying'
  | 'resolved'
  | 'closed'
  | 'suspended';

export type ClaimStatus =
  | 'pending'
  | 'needs_more_info'
  | 'accepted'
  | 'rejected'
  | 'cancelled'
  | 'completed'
  | 'disputed';

/** 物品类别白名单(待拍板项,与设计图一致)。 */
export const POST_CATEGORIES = ['校园卡', '证件', '电子设备', '钥匙', '其他'] as const;
export type PostCategory = typeof POST_CATEGORIES[number];

/** 公开的模糊时间范围(只到日期,不含时刻)。 */
export interface TimeRange {
  start: string;
  end: string;
}

/**
 * 模糊时段(只到半天,不含时刻)。
 *
 * 单独成字段而不是塞进 timeRange:设计 14 屏把「日期」与「时段」做成两组独立胶囊,
 * 合并进日期字符串会让筛选与服务端校验同时变得含糊。`all` 表示未指定。
 */
export const POST_TIME_SLOTS = ['all', 'morning', 'noon', 'afternoon', 'evening'] as const;
export type PostTimeSlot = typeof POST_TIME_SLOTS[number];

/** 创建/编辑帖子的输入(未收敛,校验后转成 PostRecord)。 */
export interface PostInput {
  type?: unknown;
  category?: unknown;
  title?: unknown;
  description?: unknown;
  timeRange?: unknown;
  timeSlot?: unknown;
  locationArea?: unknown;
  images?: unknown;
  verificationTraits?: unknown;
  agree?: unknown;
}

/** 认领申请输入。 */
export interface ClaimInput {
  relation?: unknown;
  evidence?: unknown;
}

/** 帖子公开记录(集合 lost_found_posts)。 */
export interface PostRecord {
  postId: string;
  ownerOpenId: string;
  /** 客户端生成的发布编号:同一账号内唯一,用于网络中断后的幂等重试。 */
  clientToken: string;
  type: PostType;
  category: PostCategory;
  title: string;
  description: string;
  images: string[];
  timeRange: TimeRange;
  /** 模糊时段,与 timeRange 一起构成「日期 + 时段」。 */
  timeSlot: PostTimeSlot;
  locationArea: string;
  status: PostStatus;
  closeReason: string;
  version: number;
  deleted: boolean;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  /**
   * 唯一结案申请。
   *
   * 一帖只对应一条结案申请——多条 `accepted` 申请都可能走到「最后一方确认」,
   * 帖子只有一个 `resolved`,谁先写进去谁就是唯一结案申请。这个字段是那条事实的
   * 权威记录:其它已通过申请必须被关闭,并且只有 `resolvedClaimId === 本条申请`
   * 才算终态一致、才允许返回成功。
   */
  resolvedClaimId?: string;
}

/** 帖子私密记录(集合 lost_found_post_private,仅发布者与授权云函数访问)。 */
export interface PostPrivateRecord {
  postId: string;
  ownerOpenId: string;
  verificationTraits: string;
  /** 授权记录与删除计划(LF-5 填充;LF-3 只保留字段)。 */
  consentAt: number;
  deletePlanAt: number | null;
}

/** 候选(集合 lost_found_matches):规则召回版本与 AI 解释版本分开存。 */
export interface MatchRecord {
  matchId: string;
  sourcePostId: string;
  candidatePostId: string;
  /** 规则召回(LF-3)与 AI 重排(LF-4)都会写这一行,按版本字段区分。 */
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

/** 认领申请(集合 lost_found_claims)。 */
export interface ClaimRecord {
  claimId: string;
  postId: string;
  claimantOpenId: string;
  /** 客户端生成的提交编号:同一账号 + 同一帖内唯一,用于「写成功但响应丢失」后的重放。 */
  clientToken: string;
  relation: string;
  evidence: string;
  status: ClaimStatus;
  /** 发布者要求补充的内容 / 拒绝原因。 */
  reviewerNote: string;
  version: number;
  claimantConfirmedAt: number | null;
  ownerConfirmedAt: number | null;
  /**
   * 本侧确认那次操作的编号。
   *
   * 为什么分字段而不是共用 `lastWriteToken`:确认是**两笔独立写入**(A 一条、B 一条),
   * 而共享位置只有一个——B 确认会覆盖 A 的编号,A 那一笔的时间戳还在库里、
   * 业务表上却再也查不到,核对只能报 `unknown`。分开之后两笔互不覆盖。
   * 半结案恢复也靠它:退出重进后页面从这里认回「原来那次确认」的编号。
   */
  claimantConfirmToken?: string;
  ownerConfirmToken?: string;
  createdAt: number;
  updatedAt: number;
}

/** 审计事件(集合 lost_found_audit_events,不存图片/提示词/密钥)。 */
export interface AuditEvent {
  eventId: string;
  actorOpenId: string;
  action: string;
  postId: string;
  claimId: string;
  summary: string;
  createdAt: number;
}

/** 云函数支持的动作。 */
export type LostFoundAction =
  | 'createPost'
  | 'updatePost'
  | 'closePost'
  | 'getPost'
  | 'getMyPosts'
  | 'listPosts'
  | 'submitClaim'
  | 'reviewClaim'
  | 'confirmHandover'
  | 'cancelClaim'
  | 'listClaimsForPost'
  | 'getMyClaims'
  /** 可补完的确认操作（半结案恢复）:按本侧给出操作类型 / 编号 / 帖子 / 申请。 */
  | 'listPendingRecoveries'
  | 'listMatches'
  | 'feedbackMatch'
  /** 写入客户端发起的 AI 重排结果（服务端只校验与落库，不自己调模型）。 */
  | 'persistMatchRerank'
  | 'reportPost'
  | 'deletePost'
  /** 按原操作编号核对写入结果(占位/回执分离后的唯一可信路径)。 */
  | 'checkWrite'
  /** AI 拍照脱敏起草：申请本人临时起草图的云存储路径（不写任何集合）。 */
  | 'prepareDraftPhoto'
  /** AI 拍照脱敏起草：用后删除临时起草图（只认本人的 lost-found-drafts 路径）。 */
  | 'discardDraftPhoto';

/** 统一返回值:不抛裸异常,失败带分类与文案(与 ai/timetable 云函数约定一致)。 */
export interface LostFoundResponse {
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
