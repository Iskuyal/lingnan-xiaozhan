/**
 * 失物招领 · 小程序端服务封装。
 *
 * 只经 cloudfunctions/lost-found 云函数访问;身份由服务端取(不传任何身份字段);
 * 失败文案以服务端 message 为准,传输失败走 services/cloud.ts 的约定。
 */
import { requireCloud, transportMessage as sharedTransportMessage } from '../cloud';
import {
  ClaimView,
  LostFoundResult,
  MatchView,
  PostType,
  PostView,
  TimeRange,
  TimeSlot,
} from './types';

export { POST_CATEGORIES, POST_TIME_SLOTS, TIME_SLOT_OPTIONS, LOCATION_AREAS, DATE_RANGE_OPTIONS } from './types';
export { settlementOfResult, recoveriesOf, isReconciled } from './types';
export type { SettlementSnapshot, PendingRecovery } from './types';

export const LOST_FOUND_FUNCTION = 'lost-found';

const FAILURE_FALLBACK: Record<string, string> = {
  invalid_request: '信息填写不完整或格式不对，请检查后重试',
  forbidden: '没有权限执行这个操作',
  not_found: '内容不存在或已被删除',
  conflict: '状态已变化，请刷新后重试',
  content_rejected: '这段内容没有通过内容安全检测，请修改后再发布',
  model_unavailable: '内容安全检测超时，请稍后重试；已填写的内容不会丢失',
  quota_exhausted: '内容安全检测今日配额已用尽，请次日再试或联系维护者切换审核通道',
  internal: '服务开小差了，请稍后重试',
};

/** 云函数返回的业务结果;调用未到达云端时抛错,由 transportMessage 转文案。 */
async function call(action: string, data: Record<string, unknown>): Promise<LostFoundResult> {
  requireCloud();
  const response = await wx.cloud.callFunction({ name: LOST_FOUND_FUNCTION, data: { action, ...data } });
  const result = response === null || response === undefined ? undefined : response.result;
  if (result === null || result === undefined || typeof result !== 'object') {
    throw new Error('失物招领服务返回了无法识别的结果');
  }
  const source = result as Record<string, unknown>;
  return {
    ok: source.ok === true,
    failureClass: typeof source.failureClass === 'string'
      ? (source.failureClass as LostFoundResult['failureClass'])
      : '',
    message: typeof source.message === 'string' ? source.message : '',
    data: source.data !== null && source.data !== undefined && typeof source.data === 'object'
      ? source.data as Record<string, unknown>
      : {},
  };
}

export function userMessage(result: LostFoundResult): string {
  if (result.ok) return '';
  if (result.message !== '') return result.message;
  const known = FAILURE_FALLBACK[result.failureClass];
  return known !== undefined ? known : FAILURE_FALLBACK.internal;
}

export function transportMessage(error: unknown): string {
  return sharedTransportMessage(error, {
    service: '失物招领服务',
    logLabel: '失物招领调用失败',
    fallback: '失物招领服务暂时不可用，请稍后重试',
  });
}

/** 读取数组形状的数据字段(服务端没给/形状不对时给空数组,不让页面崩)。 */
function asArray<T>(value: unknown, shape: (item: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const rows: T[] = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object') continue;
    const row = shape(item as Record<string, unknown>);
    if (row !== null) rows.push(row);
  }
  return rows;
}

function asPost(item: Record<string, unknown>): PostView | null {
  if (typeof item.postId !== 'string' || typeof item.title !== 'string') return null;
  return {
    postId: item.postId,
    version: typeof item.version === 'number' ? item.version : 1,
    type: item.type === 'lost' || item.type === 'found' ? item.type : 'lost',
    category: typeof item.category === 'string' ? item.category : '',
    title: item.title,
    description: typeof item.description === 'string' ? item.description : '',
    images: Array.isArray(item.images) ? item.images.filter((one): one is string => typeof one === 'string') : [],
    timeRange: item.timeRange !== null && typeof item.timeRange === 'object'
      ? item.timeRange as TimeRange
      : { start: '', end: '' },
    timeSlot: isTimeSlot(item.timeSlot) ? item.timeSlot : 'all',
    locationArea: typeof item.locationArea === 'string' ? item.locationArea : '',
    status: typeof item.status === 'string' ? item.status as PostView['status'] : 'open',
    closeReason: typeof item.closeReason === 'string' ? item.closeReason : '',
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
    closedAt: typeof item.closedAt === 'number' ? item.closedAt : null,
    verificationTraits: typeof item.verificationTraits === 'string' ? item.verificationTraits : undefined,
    isOwner: item.isOwner === true,
  };
}

function isTimeSlot(value: unknown): value is TimeSlot {
  return value === 'all' || value === 'morning' || value === 'noon' || value === 'afternoon' || value === 'evening';
}

function asClaim(item: Record<string, unknown>): ClaimView | null {
  if (typeof item.claimId !== 'string') return null;
  return {
    claimId: item.claimId,
    postId: typeof item.postId === 'string' ? item.postId : '',
    status: typeof item.status === 'string' ? item.status as ClaimView['status'] : 'pending',
    relation: typeof item.relation === 'string' ? item.relation : '',
    evidence: typeof item.evidence === 'string' ? item.evidence : '',
    reviewerNote: typeof item.reviewerNote === 'string' ? item.reviewerNote : '',
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
    claimantConfirmedAt: typeof item.claimantConfirmedAt === 'number' ? item.claimantConfirmedAt : null,
    ownerConfirmedAt: typeof item.ownerConfirmedAt === 'number' ? item.ownerConfirmedAt : null,
    postTitle: typeof item.postTitle === 'string' ? item.postTitle : undefined,
    postStatus: typeof item.postStatus === 'string' ? item.postStatus : undefined,
    postCategory: typeof item.postCategory === 'string' ? item.postCategory : undefined,
  };
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function asMatch(item: Record<string, unknown>): MatchView | null {
  if (typeof item.matchId !== 'string') return null;
  return {
    matchId: item.matchId,
    sourcePostId: typeof item.sourcePostId === 'string' ? item.sourcePostId : '',
    candidatePostId: typeof item.candidatePostId === 'string' ? item.candidatePostId : '',
    ruleVersion: typeof item.ruleVersion === 'string' ? item.ruleVersion : '',
    modelVersion: typeof item.modelVersion === 'string' ? item.modelVersion : '',
    promptVersion: typeof item.promptVersion === 'string' ? item.promptVersion : '',
    rank: typeof item.rank === 'number' ? item.rank : 0,
    similarities: asStrings(item.similarities),
    conflicts: asStrings(item.conflicts),
    uncertainties: asStrings(item.uncertainties),
    confidenceBand: item.confidenceBand === 'low' || item.confidenceBand === 'medium' || item.confidenceBand === 'high'
      ? item.confidenceBand
      : 'low',
    needsHumanVerification: item.needsHumanVerification === true,
    feedback: item.feedback === 'helpful' || item.feedback === 'irrelevant' || item.feedback === 'misleading'
      ? item.feedback
      : '',
    expiresAt: typeof item.expiresAt === 'number' ? item.expiresAt : 0,
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
  };
}

export interface PostInput {
  type: PostType;
  category: string;
  title: string;
  description: string;
  timeRange: TimeRange;
  timeSlot: TimeSlot;
  locationArea: string;
  images: string[];
  verificationTraits: string;
  agree: boolean;
  /** 发布(open)或存草稿(draft);默认发布。 */
  status?: 'open' | 'draft';
}

/**
 * 发布编号:网络中断后的重试靠它认出「这是同一次发布」。
 *
 * 什么时候算同一次:调用方在提交前生成一次,重试时复用;成功之后必须丢掉。
 * 用时间 + 随机后缀而不是纯随机,便于排查时从日志认出一条请求链。
 */
export function newClientToken(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createPost(input: PostInput, clientToken = ''): Promise<LostFoundResult> {
  const payload: Record<string, unknown> = { input, status: input.status ?? 'open' };
  if (clientToken !== '') payload.clientToken = clientToken;
  return call('createPost', payload);
}

export interface PostUpdateInput {
  title: string;
  description: string;
  timeRange: TimeRange;
  timeSlot?: TimeSlot;
  locationArea: string;
  version: number;
  /** 草稿转发布时传 open。 */
  status?: 'open';
}

/**
 * 编辑帖子。
 *
 * `clientToken` 让「写完但响应丢了」的重放被认出来:重放时客户端手里的 `version`
 * 已经旧了,只按版本判会得到「帖子已被修改」,用户会以为这次编辑没成功。
 */
export async function updatePost(postId: string, input: PostUpdateInput, clientToken = ''): Promise<LostFoundResult> {
  const payload: Record<string, unknown> = { postId, input };
  if (clientToken !== '') payload.clientToken = clientToken;
  return call('updatePost', payload);
}

export async function feedbackMatch(matchId: string, feedback: 'helpful' | 'irrelevant' | 'misleading'): Promise<LostFoundResult> {
  return call('feedbackMatch', { matchId, feedback });
}

export async function closePost(postId: string, reason: string): Promise<LostFoundResult> {
  return call('closePost', { postId, reason });
}

export async function getPost(postId: string): Promise<LostFoundResult> {
  return call('getPost', { postId });
}

export async function getMyPosts(): Promise<LostFoundResult> {
  return call('getMyPosts', {});
}

export type DateRangeFilter = 'recent' | 'today' | 'earlier';

export interface ListFilter {
  type?: PostType;
  category?: string;
  locationArea?: string;
  dateRange?: DateRangeFilter;
  timeSlot?: TimeSlot;
  page?: number;
  pageSize?: number;
}

export async function listPosts(input: ListFilter): Promise<LostFoundResult> {
  return call('listPosts', { input });
}

export async function submitClaim(postId: string, input: { relation: string; evidence: string }, clientToken = ''): Promise<LostFoundResult> {
  const payload: Record<string, unknown> = { postId, input };
  if (clientToken !== '') payload.clientToken = clientToken;
  return call('submitClaim', payload);
}

export interface WriteCheckInput {
  kind: 'create' | 'update' | 'claim' | 'review' | 'confirm';
  clientToken: string;
  postId?: string;
  claimId?: string;
}

/** 写入结果的三种状态:`committed` 已落库、`absent` 确定没写、`unknown` 仍不明。 */
export type WriteState = 'committed' | 'absent' | 'unknown';

/**
 * 按原操作编号核对写入结果。
 *
 * 这是「这次写入到底有没有落地」的唯一可信来源。页面不该用「列表里有没有相似帖子」
 * 去猜——同标题的旧草稿、同帖的旧申请都会让猜测给出错答案。
 */
export async function checkWrite(input: WriteCheckInput): Promise<LostFoundResult> {
  return call('checkWrite', {
    kind: input.kind,
    clientToken: input.clientToken,
    postId: input.postId ?? '',
    claimId: input.claimId ?? '',
  });
}

/** 从核对结果里取状态;形状不对时按 `unknown` 处理(不明就继续锁)。 */
export function writeStateOf(result: LostFoundResult): WriteState {
  const state = result.data.state;
  if (state === 'committed' || state === 'absent' || state === 'unknown') return state;
  return 'unknown';
}

/**
 * 这次失败是「结果未知」还是「确定没写」。
 *
 * 判据是服务端给的 `data.state`,不看 `failureClass`:两者都用 `conflict`,
 * 区别只在「服务端知不知道那一次写没写进去」。`state === 'unknown'` 是服务端
 * 明确表态「我也不确定」——此时页面必须进「结果待核实」并锁住重试;
 * 其余失败都是写入前就被拒,内容确定没落库,改完可以直接重交。
 *
 * 为什么值得单独成函数:三处写路径(发布 / 审核与确认 / 卡片确认)都要判同一件事,
 * 各写一份必然漂移,而漂移的后果是「把未知当确定」——那正是重复写入的来源。
 */
export function isUnknownFailure(result: LostFoundResult): boolean {
  return result.ok === false && result.data.state === 'unknown';
}

/**
 * 这次拒绝是不是「**同时写了库**」。
 *
 * 设计 25 屏的两副失败面孔只覆盖两种情形:结果未知(先刷新)与写入前被拒(改完重交)。
 * 还有第三种:服务端在拒绝这个动作的同时**推进了别的状态**——「取消一条已通过申请」
 * 撞上「双方确认都在」时会先把结案补完(帖子 resolved、申请 completed),再回来告诉你
 * 不能取消。它既不是结果未知,也不是「内容没写库」。
 *
 * 把它渲染成「未提交 · 需修改」会直接说谎:用户会以为改动没生效、还该去改内容重交,
 * 而库里其实已经结案了。服务端用 `data.settledByServer` 明确表态,页面据此走「已按结案
 * 处理,刷新看最新状态」这一支。
 */
export function isSettledByServer(result: LostFoundResult): boolean {
  return result.ok === false && result.data.settledByServer === true;
}

export async function reviewClaim(claimId: string, toStatus: string, note: string, clientToken = ''): Promise<LostFoundResult> {
  const payload: Record<string, unknown> = { claimId, toStatus, note };
  if (clientToken !== '') payload.clientToken = clientToken;
  return call('reviewClaim', payload);
}

export async function confirmHandover(postId: string, claimId: string, clientToken = ''): Promise<LostFoundResult> {
  const payload: Record<string, unknown> = { postId, claimId };
  if (clientToken !== '') payload.clientToken = clientToken;
  return call('confirmHandover', payload);
}

export async function listMatches(postId: string): Promise<LostFoundResult> {
  return call('listMatches', { postId });
}

/**
 * 写入客户端发起的 AI 重排结果（Track A3）。
 *
 * 服务端只做鉴权、校验与零泄漏检查后落库——模型调用在客户端完成，
 * 因为 `lost-found` 云函数内部互调 `ai` 会丢掉云调用票据（-501001）。
 */
export async function persistMatchRerank(
  postId: string,
  rerank: { modelVersion: string; promptVersion: string; explanations: unknown[] },
): Promise<LostFoundResult> {
  return call('persistMatchRerank', { postId, rerank: { ...rerank } });
}

export async function listClaimsForPost(postId: string): Promise<LostFoundResult> {
  return call('listClaimsForPost', { postId });
}

/** 我的认领:认领人重进查状态的唯一入口(设计 27 屏)。 */
export async function getMyClaims(): Promise<LostFoundResult> {
  return call('getMyClaims', {});
}

/**
 * 可补完的确认操作(半结案恢复)。
 *
 * 退出重进之后页面上没有任何内存编号,而「补完结案」必须带**原编号**重放——所以编号
 * 只能由服务端按本侧从业务行认回来。只读接口。
 */
export async function pendingRecovery(): Promise<LostFoundResult> {
  return call('listPendingRecoveries', {});
}

export async function deletePost(postId: string): Promise<LostFoundResult> {
  return call('deletePost', { postId });
}

/** AI 拍照脱敏起草：申请本人临时起草图的上传路径（形状由服务端定）。 */
export async function prepareDraftPhoto(fileName: string): Promise<LostFoundResult> {
  return call('prepareDraftPhoto', { fileName });
}

/**
 * 删除本次起草用的临时云图。
 *
 * **永不抛错**：清理是收尾动作，失败只影响「云存储里多一张临时图」，
 * 不该把一次成功的起草变成失败。真正的删除判据在服务端（只认本人前缀）。
 */
export async function discardDraftPhoto(fileID: string): Promise<LostFoundResult> {
  if (typeof fileID !== 'string' || fileID === '') {
    return { ok: false, failureClass: 'invalid_request', message: '缺少临时图片标识', data: {} };
  }
  try {
    return await call('discardDraftPhoto', { fileID });
  } catch (error) {
    return { ok: false, failureClass: 'internal', message: transportMessage(error), data: {} };
  }
}

/** 上传起草照片到服务端给的相对路径；成功后回传 fileID。 */
export function uploadDraftPhoto(cloudPath: string, filePath: string): Promise<string> {
  requireCloud();
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: (result) => {
        const fileID = result === null || result === undefined ? '' : result.fileID;
        if (typeof fileID !== 'string' || fileID === '') {
          reject(new Error('上传完成但没有拿到云存储 fileID，请重试'));
          return;
        }
        resolve(fileID);
      },
      fail: (error) => reject(error),
    });
  });
}

/** 取 data.posts(列表接口)。 */
export function postsOf(result: LostFoundResult): PostView[] {
  return asArray(result.data.posts, asPost);
}

/** 取 data.post(详情接口)。 */
export function postOf(result: LostFoundResult): PostView | null {
  const item = result.data.post;
  if (item === null || typeof item !== 'object') return null;
  return asPost(item as Record<string, unknown>);
}

export function claimsOf(result: LostFoundResult): ClaimView[] {
  return asArray(result.data.claims, asClaim);
}

export function matchesOf(result: LostFoundResult): MatchView[] {
  return asArray(result.data.matches, asMatch);
}

/** 展示用:帖子类型文案与徽标。 */
export const POST_TYPE_LABEL: Record<PostType, string> = { lost: '丢失', found: '拾获' };

export const POST_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  open: '待匹配',
  matching: '匹配中',
  verifying: '待核验',
  resolved: '已结案',
  closed: '已关闭',
  suspended: '已暂停',
};

export const CLAIM_STATUS_LABEL: Record<string, string> = {
  pending: '待核验',
  needs_more_info: '需补充',
  accepted: '已通过',
  rejected: '已拒绝',
  cancelled: '已取消',
  completed: '已完成',
  disputed: '争议中',
};
