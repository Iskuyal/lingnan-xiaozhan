/**
 * 失物招领 · 帖子数据层。
 *
 * 依赖注入 db(测试传内存桩,生产由入口注入云数据库);
 * 权限校验在数据层内完成(越权由测试锁定),私密特征只在本人读取时返回。
 *
 * 写入幂等(阶段二修订):发布与编辑都用**可核对的客户端编号**。
 * 编号先做原子占位(`lost_found_write_tokens` 集合的 _id 唯一性),
 * 再写业务表——「先查一遍再写」在并发下两个请求都查不到,会各写一条。
 */
import {
  LostFoundResponse,
  POST_TIME_SLOTS,
  PostInput,
  PostRecord,
  PostPrivateRecord,
  PostTimeSlot,
} from './types';
import { validTimeRange, validateList, validatePost } from './validate';
import { canTransitionPost, isPostActive } from './state';
import { hasContactToken, ownerHashOf } from './security';
import { record } from './audit';

const POSTS = 'lost_found_posts';
const PRIVATE = 'lost_found_post_private';
const WRITE_TOKENS = 'lost_found_write_tokens';

interface Db {
  collection(name: string): any;
}

export function ok(data: Record<string, unknown> = {}): LostFoundResponse {
  return { ok: true, failureClass: '', message: '', data };
}

export function fail(
  failureClass: LostFoundResponse['failureClass'],
  message: string,
  data: Record<string, unknown> = {},
): LostFoundResponse {
  return { ok: false, failureClass, message, data };
}

function newId(prefix: string, now: number): string {
  return `${prefix}-${now}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 公开视图:只含公开字段;`version` 一并返回供客户端编辑时回传乐观锁。 */
function publicView(post: PostRecord): Record<string, unknown> {
  return {
    postId: post.postId,
    version: post.version,
    type: post.type,
    category: post.category,
    title: post.title,
    description: post.description,
    images: post.images,
    timeRange: post.timeRange,
    timeSlot: post.timeSlot,
    locationArea: post.locationArea,
    status: post.status,
    closeReason: post.closeReason,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    closedAt: post.closedAt,
  };
}

async function readPost(db: Db, postId: string): Promise<(PostRecord & { _id: string }) | null> {
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    return doc.data as PostRecord & { _id: string };
  } catch {
    return null;
  }
}

/** 供 claims/matches 复用的公开视图（字段白名单只在这一处维护）。 */
export { publicView as publicPostView };

const DAILY_POST_LIMIT = 10;

/** 同一天内本人已创建(含草稿)的帖子数——原型阶段的轻量限流(框架 T6)。 */
async function postsCreatedToday(db: Db, openid: string, now: number): Promise<number> {
  const result = await db.collection(POSTS).where({ ownerOpenId: openid }).get();
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  return (result.data as PostRecord[]).filter((post) => post.createdAt >= dayStart && !post.deleted).length;
}

function tokenIdOf(kind: string, openid: string, clientToken: string): string {
  // 编号是「账号内 + 操作类型内」唯一:同一个串先存草稿再发布是两次操作,不能互相顶掉。
  return `token-${hashOf(`${kind}#${openid}#${clientToken}`)}`;
}

function hashOf(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

interface WriteToken {
  kind: string;
  ownerOpenId: string;
  clientToken: string;
  postId: string;
  createdAt: number;
}

async function readWriteToken(db: Db, tokenId: string): Promise<WriteToken | null> {
  try {
    const doc = await db.collection(WRITE_TOKENS).doc(tokenId).get();
    return doc.data as WriteToken;
  } catch {
    return null;
  }
}

/** 释放占位:业务表没写成功时清掉,否则重试会永远被当成重放。 */
async function releaseWriteToken(db: Db, tokenId: string): Promise<void> {
  try {
    await db.collection(WRITE_TOKENS).doc(tokenId).remove();
  } catch {
    // 残留只让这一次操作变成「重放」,由后台清理;不改变本次返回。
  }
}

export async function createPost(
  db: Db,
  openid: string,
  input: PostInput,
  ctx: { now: number },
  status: 'open' | 'draft' = 'open',
  options: { clientToken?: string } = {},
): Promise<LostFoundResponse> {
  if (status !== 'open' && status !== 'draft') return fail('invalid_request', '状态非法');

  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  if (await postsCreatedToday(db, openid, ctx.now) >= DAILY_POST_LIMIT) {
    return fail('conflict', '今天发布已达上限(' + String(DAILY_POST_LIMIT) + ' 条)');
  }
  const check = validatePost(input, ownerHashOf(openid));
  if (!check.ok) return fail('invalid_request', check.reason);
  const postId = newId('post', ctx.now);
  const now = ctx.now;

  // 原子占位:同一个编号只有一个请求能写进去。第二个请求拿到重复键,
  // 读占位记录 → 读那条已存在的帖 → 如实回 duplicate。
  let tokenId = '';
  if (clientToken !== '') {
    tokenId = tokenIdOf('create', openid, clientToken);
    try {
      await db.collection(WRITE_TOKENS).add({
        data: { _id: tokenId, kind: 'create', ownerOpenId: openid, clientToken, postId, createdAt: now },
      });
    } catch {
      const slot = await readWriteToken(db, tokenId);
      if (slot !== null) {
        const existing = await readPost(db, slot.postId);
        if (existing !== null && !existing.deleted) {
          return ok({ postId: existing.postId, post: publicView(existing), duplicate: true });
        }
      }
      return fail('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
  }

  const post: PostRecord = {
    postId,
    ownerOpenId: openid,
    clientToken,
    type: input.type as 'lost' | 'found',
    category: input.category as PostRecord['category'],
    title: (input.title as string).trim(),
    description: (input.description as string).trim(),
    images: (input.images as string[] | undefined) ?? [],
    timeRange: input.timeRange as PostRecord['timeRange'],
    timeSlot: normalizeTimeSlot(input.timeSlot),
    locationArea: (input.locationArea as string).trim(),
    status,
    closeReason: '',
    version: 1,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
  };
  const privateRecord: PostPrivateRecord = {
    postId,
    ownerOpenId: openid,
    verificationTraits: typeof input.verificationTraits === 'string' ? input.verificationTraits.trim() : '',
    consentAt: now,
    deletePlanAt: null,
  };
  // 先写私密表再写公开表:公开表是「这条帖存在」的唯一证据,列表与详情都读它。
  // 顺序反过来时,私密表失败会留下一条能被列表读到的孤儿帖(阶段一 D3-6 复现)。
  try {
    await db.collection(PRIVATE).add({ data: { ...privateRecord, _id: postId } });
  } catch {
    if (tokenId !== '') await releaseWriteToken(db, tokenId);
    return fail('internal', '发布没有完成，内容没有保存，请重试');
  }
  try {
    await db.collection(POSTS).add({ data: { ...post, _id: postId } });
  } catch {
    // 公开表写失败:把刚写的私密行清掉,不留半成品。
    await removeQuietly(db, PRIVATE, postId);
    if (tokenId !== '') await releaseWriteToken(db, tokenId);
    return fail('internal', '发布没有完成，内容没有保存，请重试');
  }
  await record(db, { actorOpenId: openid, action: 'createPost', postId, summary: `${post.type}·${post.category}` });
  return ok({ postId, post: publicView(post), duplicate: false });
}

function normalizeTimeSlot(value: unknown): PostTimeSlot {
  if (typeof value === 'string' && (POST_TIME_SLOTS as readonly string[]).includes(value)) return value as PostTimeSlot;
  return 'all';
}

async function removeQuietly(db: Db, collection: string, id: string): Promise<void> {
  try {
    await db.collection(collection).doc(id).remove();
  } catch {
    // 补偿失败不改变返回值:调用方已经拿到「没成功」,残留由后台清理。
  }
}

export async function updatePost(
  db: Db,
  openid: string,
  postId: string,
  input: {
    title?: string;
    description?: string;
    timeRange?: unknown;
    timeSlot?: unknown;
    locationArea?: string;
    version?: unknown;
    status?: 'open';
  },
  ctx: { now: number },
  options: { clientToken?: string } = {},
): Promise<LostFoundResponse> {
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';
  let tokenId = '';

  // 编辑/补充的编号占位:写完但响应丢失时,重放靠它认出「这是同一次编辑」,
  // 而不是拿版本号猜——重放时客户端手里的版本已经旧了,按版本判必然报「已被修改」。
  if (clientToken !== '') {
    tokenId = tokenIdOf('update', openid, clientToken);
    try {
      await db.collection(WRITE_TOKENS).add({
        data: { _id: tokenId, kind: 'update', ownerOpenId: openid, clientToken, postId, createdAt: ctx.now },
      });
    } catch {
      const slot = await readWriteToken(db, tokenId);
      const existing = slot === null ? null : await readPost(db, slot.postId);
      if (slot !== null && existing !== null && slot.postId === postId) {
        return ok({ post: publicView(existing), duplicate: true });
      }
      return fail('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
  }

  const release = async (): Promise<void> => {
    if (tokenId !== '') await releaseWriteToken(db, tokenId);
  };

  const post = await readPost(db, postId);
  if (post === null || post.deleted) {
    await release();
    return fail('not_found', '帖子不存在或已删除');
  }
  if (post.ownerOpenId !== openid) {
    await release();
    return fail('forbidden', '只能编辑自己的帖子');
  }
  if (!isPostActive(post.status) && post.status !== 'draft') {
    await release();
    return fail('conflict', '当前状态的帖子不可编辑');
  }
  if (typeof input.version !== 'number' || input.version !== post.version) {
    await release();
    return fail('conflict', '帖子已被修改,请刷新后重试');
  }
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || input.title.trim() === '' || input.title.trim().length > 30) {
      await release();
      return fail('invalid_request', '标题非法');
    }
    post.title = input.title.trim();
  }
  if (input.description !== undefined) {
    if (typeof input.description !== 'string' || input.description.trim() === '' || input.description.trim().length > 500) {
      await release();
      return fail('invalid_request', '描述非法');
    }
    // 编辑同样过联系方式校验:先发干净文案再改成手机号是绕过路径之一(框架 T2)。
    if (hasContactToken(input.description)) {
      await release();
      return fail('invalid_request', '描述中包含联系方式,请勿公开');
    }
    post.description = input.description.trim();
  }
  if (input.timeRange !== undefined) {
    if (!validTimeRange(input.timeRange)) {
      await release();
      return fail('invalid_request', '时间范围非法');
    }
    post.timeRange = input.timeRange as PostRecord['timeRange'];
  }
  if (input.timeSlot !== undefined) {
    if (typeof input.timeSlot !== 'string' || !(POST_TIME_SLOTS as readonly string[]).includes(input.timeSlot)) {
      await release();
      return fail('invalid_request', '时段非法');
    }
    post.timeSlot = input.timeSlot as PostTimeSlot;
  }
  if (input.locationArea !== undefined) {
    if (typeof input.locationArea !== 'string' || input.locationArea.trim() === '' || input.locationArea.trim().length > 60) {
      await release();
      return fail('invalid_request', '地点区域非法');
    }
    post.locationArea = input.locationArea.trim();
  }
  // 草稿发布:仅 draft → open 合法(状态机迁移表)。
  if (input.status === 'open' && post.status === 'draft') {
    if (!canTransitionPost('draft', 'open')) {
      await release();
      return fail('conflict', '状态不允许发布');
    }
    post.status = 'open';
  }
  post.version += 1;
  post.updatedAt = ctx.now;
  const written = await db.collection(POSTS).where({ postId, version: input.version }).update({
    data: {
      title: post.title,
      description: post.description,
      timeRange: post.timeRange,
      timeSlot: post.timeSlot,
      locationArea: post.locationArea,
      status: post.status,
      version: post.version,
      updatedAt: post.updatedAt,
    },
  });
  if (written === undefined || written.stats === undefined || written.stats.updated !== 1) {
    await release();
    return fail('conflict', '帖子已被修改,请刷新后重试');
  }
  await record(db, { actorOpenId: openid, action: 'updatePost', postId, summary: post.status === 'draft' ? '编辑草稿' : '编辑帖子' });
  return ok({ post: publicView(post), duplicate: false });
}

export async function closePost(
  db: Db,
  openid: string,
  postId: string,
  reason: string,
  ctx: { now: number },
): Promise<LostFoundResponse> {
  const post = await readPost(db, postId);
  if (post === null || post.deleted) return fail('not_found', '帖子不存在或已删除');
  if (post.ownerOpenId !== openid) return fail('forbidden', '只能关闭自己的帖子');
  if (!canTransitionPost(post.status, 'closed')) return fail('conflict', '当前状态不可关闭');
  const trimmed = typeof reason === 'string' ? reason.trim().slice(0, 100) : '';
  // 关闭原因会和帖子一起公开:先发干净帖再写成手机号,是绕过 T2 的旁路(阶段一 D5)。
  // 拒绝时不回显用户写的号码——那等于把敏感串又抄进响应与日志。
  if (trimmed !== '' && hasContactToken(trimmed)) {
    return fail('invalid_request', '关闭原因里包含联系方式，请改成不含联系方式的说法');
  }
  // 条件更新:以读到的 version 为条件,别人先改了(例如并发确认结案)就不覆盖。
  const updated = await db.collection(POSTS).where({ postId, version: post.version, status: post.status }).update({
    data: {
      status: 'closed',
      closeReason: trimmed,
      closedAt: ctx.now,
      version: post.version + 1,
      updatedAt: ctx.now,
    },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    return fail('conflict', '状态已变化，请刷新后重试');
  }
  post.status = 'closed';
  post.closeReason = trimmed;
  post.closedAt = ctx.now;
  post.version += 1;
  await record(db, { actorOpenId: openid, action: 'closePost', postId, summary: `关闭:${trimmed}` });
  return ok({ post: publicView(post) });
}

export async function getPost(db: Db, openid: string, postId: string): Promise<LostFoundResponse> {
  const post = await readPost(db, postId);
  if (post === null || post.deleted) return fail('not_found', '帖子不存在或已删除');
  // 草稿只有作者能读。listPosts 用 isPostActive 排除了草稿,详情却不判状态,
  // 于是「列表看不到、详情直达能读」——同一份数据两个口径(阶段一 D2)。
  if (post.status === 'draft' && post.ownerOpenId !== openid) {
    return fail('forbidden', '这条内容还没有公开');
  }
  const view = publicView(post);
  if (post.ownerOpenId === openid) {
    try {
      const privateDoc = await db.collection(PRIVATE).doc(postId).get();
      view.verificationTraits = (privateDoc.data as PostPrivateRecord).verificationTraits;
      view.isOwner = true;
    } catch {
      view.isOwner = true;
      view.verificationTraits = '';
    }
  } else {
    view.isOwner = false;
  }
  return ok({ post: view });
}

export async function getMyPosts(db: Db, openid: string): Promise<LostFoundResponse> {
  const result = await db.collection(POSTS).where({ ownerOpenId: openid }).get();
  const rows = (result.data as (PostRecord & { _id: string })[]).filter((post) => !post.deleted);
  rows.sort((a, b) => b.createdAt - a.createdAt);
  return ok({ posts: rows.map(publicView) });
}

/** 用户请求删除(软删除 + 审计;私密记录删除计划留 LF-5)。 */
export async function deletePost(db: Db, openid: string, postId: string, ctx: { now: number }): Promise<LostFoundResponse> {
  const post = await readPost(db, postId);
  if (post === null || post.deleted) return fail('not_found', '帖子不存在或已删除');
  if (post.ownerOpenId !== openid) return fail('forbidden', '只能删除自己的帖子');
  await db.collection(POSTS).doc(postId).update({ data: { deleted: true, updatedAt: ctx.now } });
  await record(db, { actorOpenId: openid, action: 'deletePost', postId, summary: '用户请求删除' });
  return ok({ postId });
}

/** 列表筛选:类型、类别、区域、日期窗口、时段(设计 14 屏的四组胶囊)。 */
export interface ListInput {
  type?: unknown;
  category?: unknown;
  locationArea?: unknown;
  dateRange?: unknown;
  timeSlot?: unknown;
  page?: number;
  pageSize?: number;
}

function dayString(offsetDays: number, now: number): string {
  const date = new Date(now);
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function listPosts(db: Db, input: ListInput): Promise<LostFoundResponse> {
  const type = input.type === 'lost' || input.type === 'found' ? input.type : undefined;
  const category = typeof input.category === 'string' && input.category !== '' ? input.category : undefined;
  const locationArea = typeof input.locationArea === 'string' && input.locationArea !== '' ? input.locationArea : undefined;
  const listCheck = validateList(input);
  if (!listCheck.ok) return fail('invalid_request', listCheck.reason);
  const dateRange = input.dateRange === 'today' || input.dateRange === 'earlier' ? input.dateRange : 'recent';
  const timeSlot = typeof input.timeSlot === 'string' && (POST_TIME_SLOTS as readonly string[]).includes(input.timeSlot)
    ? input.timeSlot as PostTimeSlot
    : 'all';
  const page = typeof input.page === 'number' ? input.page : 0;
  const pageSize = typeof input.pageSize === 'number' ? input.pageSize : 20;

  const now = Date.now();
  const today = dayString(0, now);
  const weekAgo = dayString(-6, now);

  const result = await db.collection(POSTS).where({ deleted: false }).get();
  let rows = (result.data as (PostRecord & { _id: string })[]).filter((post) => isPostActive(post.status));
  if (type !== undefined) rows = rows.filter((post) => post.type === type);
  if (category !== undefined) rows = rows.filter((post) => post.category === category);
  if (locationArea !== undefined) rows = rows.filter((post) => post.locationArea === locationArea);
  if (timeSlot !== 'all') rows = rows.filter((post) => post.timeSlot === timeSlot);
  // 日期窗口按帖子声明的时间范围判定:与窗口有交集就算命中。
  if (dateRange === 'today') {
    rows = rows.filter((post) => post.timeRange.start <= today && today <= post.timeRange.end);
  } else if (dateRange === 'recent') {
    rows = rows.filter((post) => post.timeRange.start <= today && post.timeRange.end >= weekAgo);
  } else {
    rows = rows.filter((post) => post.timeRange.end < weekAgo);
  }
  rows.sort((a, b) => b.createdAt - a.createdAt);
  const start = page * pageSize;
  return ok({ posts: rows.slice(start, start + pageSize).map(publicView), total: rows.length });
}
