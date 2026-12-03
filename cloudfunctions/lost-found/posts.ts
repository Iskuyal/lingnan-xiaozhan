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
  ClaimStatus,
  LostFoundResponse,
  POST_TIME_SLOTS,
  PostInput,
  PostRecord,
  PostPrivateRecord,
  PostTimeSlot,
} from './types';
import { validTimeRange, validateList, validatePost } from './validate';
import { canTransitionPost, isPostActive, settlementView } from './state';
import { hasContactToken, ownerHashOf } from './security';
import { ModerationGate, gateTexts } from './moderation';
import { record } from './audit';
import { WriteHandoff, WriteIntent, abandonWrite, abortWrite, backfillReceipt, beginWrite, completeWrite, unknownFailure } from './writes';

const POSTS = 'lost_found_posts';
const PRIVATE = 'lost_found_post_private';
const CLAIMS = 'lost_found_claims';

interface Db {
  collection(name: string): any;
}

const DB_PAGE_SIZE = 100;
const DB_MAX_BATCHES = 20;

/**
 * 分批读取符合条件的集合文档，绕开云数据库单次 get() 默认 100 条的静默截断；
 * 测试用最小内存桩不含 skip/limit 时自动退回单次 get()。
 */
export async function fetchAllWhere<T>(db: Db, collectionName: string, condition: Record<string, unknown>): Promise<T[]> {
  const baseQuery = db.collection(collectionName).where(condition);
  if (typeof baseQuery.skip !== 'function' || typeof baseQuery.limit !== 'function') {
    const result = await baseQuery.get();
    return Array.isArray(result.data) ? (result.data as T[]) : [];
  }
  const rows: T[] = [];
  for (let batch = 0; batch < DB_MAX_BATCHES; batch += 1) {
    const result = await db.collection(collectionName).where(condition).skip(batch * DB_PAGE_SIZE).limit(DB_PAGE_SIZE).get();
    const chunk = Array.isArray(result.data) ? (result.data as T[]) : [];
    rows.push(...chunk);
    if (chunk.length < DB_PAGE_SIZE) break;
  }
  return rows;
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
    // 结案申请编号:候选人据此判断「这一帖已经由谁结案」,不必再猜。
    resolvedClaimId: typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '',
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

/**
 * 三态读:区分「明确不存在」与「这次读没成功」。
 *
 * 为什么必须分开:发布时公开表 `add` 报错并不等于没写进去(响应可能只是丢了),
 * 所以要按自己编号回查。回查若把读失败也吞成 `null`,就会把「无法确认」当成
 * 「确认没写」——于是删掉刚写的私密行、清掉占位、报失败,而库里其实已有公开帖。
 * 公开与私密不再配对,同编号重试还会再写一条。
 */
type PostRead =
  | { state: 'found'; post: PostRecord & { _id: string } }
  | { state: 'missing' }
  | { state: 'error' };

async function readPostStrict(db: Db, postId: string): Promise<PostRead> {
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    const value = doc === null || doc === undefined ? undefined : doc.data;
    if (value === null || value === undefined || typeof value !== 'object') return { state: 'missing' };
    return { state: 'found', post: value as PostRecord & { _id: string } };
  } catch (error) {
    return isMissingDocumentError(error) ? { state: 'missing' } : { state: 'error' };
  }
}

/** 云数据库「文档不存在」的异常句式;其余(网络/超时/5xx/权限)一律按读失败。 */
function isMissingDocumentError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const typed = error as { message?: unknown; errMsg?: unknown };
  const text = `${typeof typed.message === 'string' ? typed.message : ''} ${typeof typed.errMsg === 'string' ? typed.errMsg : ''}`;
  return /does not exist|not exist|不存在|DOCUMENT_NOT_FOUND/i.test(text);
}

/** 供 claims/matches 复用的公开视图（字段白名单只在这一处维护）。 */
export { publicView as publicPostView };

const DAILY_POST_LIMIT = 10;

/** 同一天内本人已创建(含草稿)的帖子数——原型阶段的轻量限流(框架 T6)。 */
async function postsCreatedToday(db: Db, openid: string, now: number): Promise<number> {
  const rows = await fetchAllWhere<PostRecord>(db, POSTS, { ownerOpenId: openid });
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  return rows.filter((post) => post.createdAt >= dayStart && !post.deleted).length;
}

function hashOf(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

export async function createPost(
  db: Db,
  openid: string,
  input: PostInput,
  ctx: { now: number },
  status: 'open' | 'draft' = 'open',
  options: { clientToken?: string; moderation?: ModerationGate } = {},
): Promise<LostFoundResponse> {
  if (status !== 'open' && status !== 'draft') return fail('invalid_request', '状态非法');

  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  if (await postsCreatedToday(db, openid, ctx.now) >= DAILY_POST_LIMIT) {
    return fail('conflict', '今天发布已达上限(' + String(DAILY_POST_LIMIT) + ' 条)');
  }
  const check = validatePost(input, ownerHashOf(openid));
  if (!check.ok) return fail('invalid_request', check.reason);
  // 内容安全在字段校验之后:联系方式这类「格式问题」先由正则给出可直接修改的提示,
  // 违规内容才走 `content_rejected`。两者都成立才放行,不是二选一。
  const unsafe = await gateTexts(options.moderation, openid, [
    (input.title as string).trim(),
    (input.description as string).trim(),
  ]);
  if (unsafe !== null) return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });
  const postId = newId('post', ctx.now);
  const now = ctx.now;

  // 写入记账:先查回执(重放直接回摘要),再抢占位(挡住并发重复写)。
  // 占位与回执分属两个集合——业务写失败时只清占位,「已提交」的证据不会被一起删掉。
  let write: WriteHandoff | null = null;
  const intent: WriteIntent = { kind: 'create', ownerOpenId: openid, clientToken, postId: '', claimId: '', createdAt: now };
  if (clientToken !== '') {
    const begun = await beginWrite(db, 'create', openid, clientToken, {}, { now });
    if (begun.state === 'replay' && begun.receipt !== null) {
      // 重放但回执缺失（上次回执那一步失败过）:补上,让回执重新成为可读副本。
      if (begun.record !== null) await backfillReceipt(db, begun.key, begun.record);
      const replayId = begun.receipt.postIdResult ?? '';
      const existing = replayId === '' ? null : await readPost(db, replayId);
      if (existing !== null) {
        return ok({ postId: existing.postId, post: publicView(existing), duplicate: true });
      }
      // 回执在但帖读不到(被物理删除):按已提交返回编号,不重写。
      return ok({ postId: replayId, duplicate: true });
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
    write = { key: begun.key, intent };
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
    if (write !== null) await abortWrite(db, write.key);
    return fail('internal', '发布没有完成，内容没有保存，请重试');
  }
  try {
    await db.collection(POSTS).add({ data: { ...post, _id: postId, writeKind: 'create' } });
  } catch {
    // 公开表报错不等于没写进去:响应丢失时数据已经到了库里,只是调用方没收到回执。
    // 直接当失败会留下「一条已经存在的帖 + 一个被清掉的占位」,同编号重试再写第二条。
    // 所以先按自己的编号回查一次。
    const written = await readPostStrict(db, postId);
    if (written.state === 'error') {
      // 回查读失败:结果不明。**不动**私密行、**不动**占位——删掉任何一样都可能
      // 把一条已经写进去的帖变成半成品。交给核对按原编号回答。
      //
      // 这里必须显式带 `data.state: 'unknown'`:页面据它分辨「结果待核实」与
      // 「未提交 · 需修改」。只给 `internal` 会被渲染成后者,用户改完直接重交,
      // 正好撞上可能已经落库的那一次。
      if (write !== null) await abandonWrite(db, write.key);
      return unknownFailure('internal', '发布结果暂时无法确认，请先核对，不要重复提交');
    }
    if (written.state === 'missing') {
      // 公开表确实没写:把刚写的私密行清掉,不留半成品。
      await removeQuietly(db, PRIVATE, postId);
      if (write !== null) await abortWrite(db, write.key);
      return fail('internal', '发布没有完成，内容没有保存，请重试');
    }
  }
  // 业务表写成功 → 先标记占位、再落回执。标记把「已提交 + 结果摘要」写进占位,
  // 因此即便回执那一步失败或进程立刻退出,同编号的后续请求仍能认出这是重放。
  if (write !== null) await completeWrite(db, write.key, write.intent, { postId, status });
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
  options: { clientToken?: string; moderation?: ModerationGate } = {},
): Promise<LostFoundResponse> {
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  // **先校验权限与存在性,再占位。**
  //
  // 起点把 `beginWrite` 放在最前面,于是任何调用者——非帖主、拿错 postId 的调用——
  // 都会先往 `lost_found_write_intents` 写一行占位再被拒。被拒的请求不该留下任何
  // 记账痕迹,更不该占用一个编号:用户随后用同一串编号正常编辑时,会被那次失败尝试
  // 留下的占位当成重放或冲突。
  //
  // 前置的只有这两项(都是只读的)。**版本与字段校验必须留在重放分支之后**:
  // 重放时客户端手里的版本已经旧了,按版本先判会把一次已落库的编辑报成「已被修改」,
  // 那正是「靠编号识别、不靠 version 猜」要避免的。
  const post = await readPost(db, postId);
  if (post === null || post.deleted) return fail('not_found', '帖子不存在或已删除');
  if (post.ownerOpenId !== openid) return fail('forbidden', '只能编辑自己的帖子');

  let write: WriteHandoff | null = null;

  // 编辑/发布/补充的写入记账:写完但响应丢失时,重放靠回执认出「这是同一次编辑」,
  // 而不是拿版本号猜——重放时客户端手里的版本已经旧了,按版本判必然报「已被修改」。
  // 目标(postId)进键:同一串编号用在两篇不同的帖上不会互相顶掉。
  const intent: WriteIntent = { kind: 'update', ownerOpenId: openid, clientToken, postId, claimId: '', createdAt: ctx.now };
  if (clientToken !== '') {
    const begun = await beginWrite(db, 'update', openid, clientToken, { postId }, { now: ctx.now });
    if (begun.state === 'replay' && begun.receipt !== null) {
      if (begun.record !== null) await backfillReceipt(db, begun.key, begun.record);
      const replayId = begun.receipt.postIdResult ?? postId;
      const existing = await readPost(db, replayId);
      if (existing !== null) return ok({ post: publicView(existing), duplicate: true });
      return ok({ postId: replayId, duplicate: true });
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
    write = { key: begun.key, intent };
  }

  const release = async (): Promise<void> => {
    if (write !== null) await abortWrite(db, write.key);
  };

  if (!isPostActive(post.status) && post.status !== 'draft') {
    await release();
    return fail('conflict', '当前状态的帖子不可编辑');
  }
  if (typeof input.version !== 'number' || input.version !== post.version) {
    await release();
    return fail('conflict', '帖子已被修改,请刷新后重试');
  }
  // 内容安全同样在占位之后、写库之前:被拒的编辑不该留下占位,而「改完再交」是正常路径。
  const editTexts: string[] = [];
  if (input.title !== undefined) editTexts.push(String(input.title).trim());
  if (input.description !== undefined) editTexts.push(String(input.description).trim());
  if (editTexts.length > 0) {
    const unsafe = await gateTexts(options.moderation, openid, editTexts);
    if (unsafe !== null) {
      await release();
      return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });
    }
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
      // 业务行上也留一份操作编号与类型:两个记账写入都失败时,
      // 核对仍然能靠它认出「这一次编辑确实落过库」。
      lastWriteToken: clientToken,
      lastWriteKind: 'update',
    },
  });
  if (written === undefined || written.stats === undefined || written.stats.updated !== 1) {
    // 条件更新没命中只说明「版本已经变了」——这次编辑到底有没有落库,判不出来。
    // 按「结果未知」回答,页面才能进待核实而不是让人改完重交。
    if (write !== null) await abandonWrite(db, write.key);
    return unknownFailure('conflict', '状态已变化，请刷新后重试');
  }
  if (write !== null) await completeWrite(db, write.key, write.intent, { postId, status: post.status });
  await record(db, { actorOpenId: openid, action: 'updatePost', postId, summary: post.status === 'draft' ? '编辑草稿' : '编辑帖子' });
  return ok({ post: publicView(post), duplicate: false });
}

export async function closePost(
  db: Db,
  openid: string,
  postId: string,
  reason: string,
  ctx: { now: number },
  options: { moderation?: ModerationGate } = {},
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
  // 关闭原因同样公开,因此同样过内容安全;空原因（未填写）没有可检内容。
  if (trimmed !== '') {
    const unsafe = await gateTexts(options.moderation, openid, [trimmed]);
    if (unsafe !== null) {
      return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });
    }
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
  const view = publicView(await withSettlementView(db, post));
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

/**
 * 读路径上的结算校正:帖子声称的结案申请必须确实已结案。
 *
 * 写路径由 `reconcileSettlement` 把不一致修掉,但读的那一瞬间可能还没修
 * （另一个请求正在中间、或这条数据是旧实现留下的）。读不能为了「显示得对」
 * 去写库,所以这里只把**显示**降级:`resolved` 变成 `verifying` 并清掉结案编号。
 *
 * 为什么值得做:发布者看到「已结案」会停止交接,认领人看到「已取消/已拒绝」
 * 会以为自己没拿到——两边对同一件物品得到相反结论,是真会引发纠纷的那种错。
 */
async function withSettlementView(db: Db, post: PostRecord & { _id: string }): Promise<PostRecord & { _id: string }> {
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (post.status !== 'resolved' || resolvedClaimId === '') return post;
  let claimStatus: ClaimStatus | null = null;
  try {
    const doc = await db.collection(CLAIMS).doc(resolvedClaimId).get();
    const status = (doc.data as { status?: unknown } | undefined)?.status;
    claimStatus = typeof status === 'string' ? status as ClaimStatus : null;
  } catch {
    // 读不到结案申请:不轻易把「已结案」推翻——读失败不是「不存在」。
    return post;
  }
  const settled = settlementView(post.status, resolvedClaimId, claimStatus);
  if (!settled.downgraded) return post;
  return { ...post, status: settled.status, resolvedClaimId: settled.resolvedClaimId };
}

export async function getMyPosts(db: Db, openid: string): Promise<LostFoundResponse> {
  const all = await fetchAllWhere<PostRecord & { _id: string }>(db, POSTS, { ownerOpenId: openid });
  const rows = all.filter((post) => !post.deleted);
  rows.sort((a, b) => b.createdAt - a.createdAt);
  return ok({ posts: rows.map(publicView) });
}

/**
 * 用户请求删除(软删除 + 审计;私密记录删除计划留 LF-5)。
 *
 * 走条件更新而不是无条件 `doc().update()`:无条件写会和「最后一方确认」并发,
 * 出现「帖子已删、申请却结案成功」。软删除不清 `resolvedClaimId`——结案事实
 * 是历史,删掉会让「这一帖由哪条申请结案」失去答案。
 */
export async function deletePost(db: Db, openid: string, postId: string, ctx: { now: number }): Promise<LostFoundResponse> {
  const post = await readPost(db, postId);
  if (post === null || post.deleted) return fail('not_found', '帖子不存在或已删除');
  if (post.ownerOpenId !== openid) return fail('forbidden', '只能删除自己的帖子');
  const updated = await db.collection(POSTS).where({ postId, version: post.version, status: post.status }).update({
    data: { deleted: true, version: post.version + 1, updatedAt: ctx.now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    return fail('conflict', '状态已变化，请刷新后重试');
  }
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

  const all = await fetchAllWhere<PostRecord & { _id: string }>(db, POSTS, { deleted: false });
  let rows = all.filter((post) => isPostActive(post.status));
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
