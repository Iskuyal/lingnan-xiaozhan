/**
 * 失物招领 · 认领与交接数据层。
 *
 * 归属永远由发布者人工判断;这里的「受控比较」只提示核验回答是否与
 * 发布者的私密特征相符,不下定论、不回传特征原文(框架第 11.2 节)。
 *
 * 并发口径(阶段二):申请与帖子的状态推进都用条件更新 + 写后重读,
 * 不用内存里的旧快照做判定——旧快照会让「双方都确认了却停在 accepted」。
 */
import { ClaimInput, ClaimRecord, LostFoundResponse, PostRecord } from './types';
import { validateClaim } from './validate';
import { canTransitionClaim, canTransitionPost, isClaimActive, isPostActive } from './state';
import { record } from './audit';
import { fail, ok } from './posts';

const CLAIMS = 'lost_found_claims';
const POSTS = 'lost_found_posts';
const PRIVATE = 'lost_found_post_private';
/** 活跃申请槽位:同帖同人只允许一条,靠 _id 唯一性做原子占位。 */
const CLAIM_SLOTS = 'lost_found_claim_slots';

interface Db {
  collection(name: string): any;
}

function newId(prefix: string, now: number): string {
  return `${prefix}-${now}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readClaim(db: Db, claimId: string): Promise<(ClaimRecord & { _id: string }) | null> {
  try {
    const doc = await db.collection(CLAIMS).doc(claimId).get();
    return doc.data as ClaimRecord & { _id: string };
  } catch {
    return null;
  }
}

async function readPost(db: Db, postId: string): Promise<Record<string, unknown> | null> {
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    return doc.data as Record<string, unknown>;
  } catch {
    return null;
  }
}

function slotIdOf(postId: string, claimantOpenId: string): string {
  // 云数据库的 _id 不允许出现某些字符,这里用一段确定性摘要,不去猜平台转义规则。
  return `slot-${hashOf(`${postId}#${claimantOpenId}`)}`;
}

function hashOf(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

function claimView(claim: ClaimRecord, includeEvidence = false, post: Record<string, unknown> | null = null): Record<string, unknown> {
  const view: Record<string, unknown> = {
    claimId: claim.claimId,
    postId: claim.postId,
    status: claim.status,
    relation: claim.relation,
    // 核验回答是私密原文:只在发布者视角返回(他要靠它核验),认领人视角清空。
    evidence: includeEvidence ? claim.evidence : '',
    reviewerNote: claim.reviewerNote,
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
    claimantConfirmedAt: claim.claimantConfirmedAt,
    ownerConfirmedAt: claim.ownerConfirmedAt,
  };
  if (post !== null) {
    // 我的认领列表要能显示帖子摘要,但不能把私密字段带出去——这里只挑三个公开字段。
    view.postTitle = typeof post.title === 'string' ? post.title : '';
    view.postStatus = typeof post.status === 'string' ? post.status : '';
    view.postCategory = typeof post.category === 'string' ? post.category : '';
  }
  return view;
}

const DAILY_CLAIM_LIMIT = 10;

export async function submitClaim(
  db: Db,
  openid: string,
  postId: string,
  input: ClaimInput,
  ctx: { now: number },
  options: { clientToken?: string } = {},
): Promise<LostFoundResponse> {
  const check = validateClaim(input);
  if (!check.ok) return fail('invalid_request', check.reason);
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  const post = await readPost(db, postId);
  if (post === null || post.deleted === true) return fail('not_found', '帖子不存在或已删除');
  if (post.ownerOpenId === openid) return fail('forbidden', '不能认领自己的帖子');
  if (!isPostActive(post.status as never)) return fail('conflict', '该帖子已不再接受认领');

  // 先看槽位:同帖同人已经有一条活跃申请时,按情况分流——同一次提交的重放回 ok,
  // 「需补充」允许本人补充,其余一律拒绝并告知已有申请编号(便于页面回显进度)。
  const existing = await findActiveClaim(db, postId, openid);
  if (existing !== null) {
    if (clientToken !== '' && existing.clientToken === clientToken) {
      return ok({ claimId: existing.claimId, claim: claimView(existing, false), duplicate: true });
    }
    if (existing.status === 'needs_more_info') return supplementClaim(db, existing, input, ctx);
    return fail('conflict', '你已有一条进行中的认领申请', { existingClaimId: existing.claimId });
  }

  // 每日认领限流:防止穷举探测与刷申请(框架 T6)。放在活跃申请判定之后,
  // 这样重复提交不会被记成「用掉一次额度」。
  const myClaims = await db.collection(CLAIMS).where({ claimantOpenId: openid }).get();
  const dayStart = new Date(ctx.now).setHours(0, 0, 0, 0);
  const todayClaims = (myClaims.data as ClaimRecord[]).filter((claim) => claim.createdAt >= dayStart).length;
  if (todayClaims >= DAILY_CLAIM_LIMIT) {
    return fail('conflict', '今天认领申请已达上限(' + String(DAILY_CLAIM_LIMIT) + ' 次)');
  }

  // 受控比较:只比对「证据是否包含私密特征原文」;结果只进审计,不回传调用方——
  // 向认领人返回布尔等于给出穷举探测隐藏特征的 oracle(框架第 4 节边界)。
  let traitsMatched = false;
  try {
    const privateDoc = await db.collection(PRIVATE).doc(postId).get();
    const traits = String((privateDoc.data as Record<string, unknown>).verificationTraits ?? '');
    const evidence = (input.evidence as string).trim();
    traitsMatched = traits !== '' && evidence.includes(traits);
  } catch {
    traitsMatched = false;
  }

  const claimId = newId('claim', ctx.now);
  const claim: ClaimRecord = {
    claimId,
    postId,
    claimantOpenId: openid,
    clientToken,
    relation: (input.relation as string).trim(),
    evidence: (input.evidence as string).trim(),
    status: 'pending',
    reviewerNote: '',
    version: 1,
    claimantConfirmedAt: null,
    ownerConfirmedAt: null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };

  // 槽位用 _id 唯一性做原子占位:两个并发请求只有一个能写进去,另一个会拿到重复键。
  const slotId = slotIdOf(postId, openid);
  try {
    await db.collection(CLAIM_SLOTS).add({ data: { _id: slotId, slotId, postId, claimantOpenId: openid, claimId, createdAt: ctx.now } });
  } catch {
    // 占位失败说明另一个请求刚刚抢到:读它的申请,按同一套分流规则回答,
    // 绝不再写第二条认领。
    const winner = await findActiveClaim(db, postId, openid);
    if (winner !== null) {
      if (clientToken !== '' && winner.clientToken === clientToken) {
        return ok({ claimId: winner.claimId, claim: claimView(winner, false), duplicate: true });
      }
      if (winner.status === 'needs_more_info') return supplementClaim(db, winner, input, ctx);
      return fail('conflict', '你已有一条进行中的认领申请', { existingClaimId: winner.claimId });
    }
    return fail('conflict', '提交太频繁，请稍后重试');
  }

  try {
    await db.collection(CLAIMS).add({ data: { ...claim, _id: claimId } });
  } catch {
    await releaseSlot(db, slotId);
    return fail('internal', '申请没有提交成功，请重试');
  }
  // 帖子状态按迁移表走:只有 open/matching 可进 verifying(状态机唯一实现处)。
  await advancePost(db, postId, 'verifying', ctx.now);
  await record(db, { actorOpenId: openid, action: 'submitClaim', postId, claimId, summary: '申请:' + (traitsMatched ? '特征相符' : '特征未命中') });
  return ok({ claimId, claim: claimView(claim, false), duplicate: false });
}

/** 同一帖同一人的活跃申请(没有就返回 null)。 */
async function findActiveClaim(db: Db, postId: string, openid: string): Promise<(ClaimRecord & { _id: string }) | null> {
  const result = await db.collection(CLAIMS).where({ postId, claimantOpenId: openid }).get();
  const active = (result.data as (ClaimRecord & { _id: string })[]).filter((claim) => isClaimActive(claim.status));
  if (active.length === 0) return null;
  active.sort((a, b) => b.createdAt - a.createdAt);
  return active[0];
}

async function supplementClaim(
  db: Db,
  claim: ClaimRecord & { _id: string },
  input: ClaimInput,
  ctx: { now: number },
): Promise<LostFoundResponse> {
  const evidence = (input.evidence as string).trim();
  const relation = (input.relation as string).trim();
  // 条件更新:仍是 needs_more_info 才允许补充,防止与发布者的处理动作互相覆盖。
  const updated = await db.collection(CLAIMS).where({ claimId: claim.claimId, status: 'needs_more_info' }).update({
    data: { evidence, relation, status: 'pending', version: claim.version + 1, updatedAt: ctx.now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    return fail('conflict', '状态已变化，请刷新后重试');
  }
  const fresh = await readClaim(db, claim.claimId);
  await record(db, { actorOpenId: claim.claimantOpenId, action: 'submitClaim', postId: claim.postId, claimId: claim.claimId, summary: '补充核验信息' });
  return ok({ claimId: claim.claimId, claim: claimView(fresh ?? claim, false) });
}

async function releaseSlot(db: Db, slotId: string): Promise<void> {
  try {
    await db.collection(CLAIM_SLOTS).doc(slotId).remove();
  } catch {
    // 占位残留只影响「这条帖这个人能不能再申请」,由后台清理;不改变本次返回。
  }
}

/** 帖子状态推进:按迁移表判定,条件更新避免覆盖别人的终态。 */
async function advancePost(db: Db, postId: string, to: 'verifying' | 'resolved', now: number): Promise<boolean> {
  const post = await readPost(db, postId);
  if (post === null) return false;
  if (!canTransitionPost(post.status as never, to)) return false;
  const updated = await db.collection(POSTS).where({ postId, status: post.status, version: post.version }).update({
    data: { status: to, version: (post.version as number) + 1, updatedAt: now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) return false;
  return true;
}

export async function reviewClaim(
  db: Db,
  openid: string,
  claimId: string,
  toStatus: string,
  note: string,
  ctx: { now: number },
): Promise<LostFoundResponse> {
  const claim = await readClaim(db, claimId);
  if (claim === null) return fail('not_found', '申请不存在');
  const post = await readPost(db, claim.postId);
  if (post === null || post.ownerOpenId !== openid) return fail('forbidden', '只有发布者可以处理认领申请');
  if (!canTransitionClaim(claim.status, toStatus)) return fail('conflict', `申请状态不允许从 ${claim.status} 变为 ${toStatus}`);
  const reviewerNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const updated = await db.collection(CLAIMS).where({ claimId, status: claim.status, version: claim.version }).update({
    data: { status: toStatus, reviewerNote, version: claim.version + 1, updatedAt: ctx.now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    return fail('conflict', '申请状态已变化，请刷新后重试');
  }
  claim.status = toStatus as ClaimRecord['status'];
  claim.reviewerNote = reviewerNote;
  claim.version += 1;
  claim.updatedAt = ctx.now;
  // 帖子状态同样按迁移表走,不允许把已结案/已关闭的帖子拨回 verifying(状态机一致性)。
  if (toStatus === 'accepted' || toStatus === 'needs_more_info') {
    await advancePost(db, claim.postId, 'verifying', ctx.now);
  }
  await record(db, { actorOpenId: openid, action: 'reviewClaim', postId: claim.postId, claimId, summary: `处理:${toStatus}` });
  return ok({ claim: claimView(claim, true) });
}

export async function cancelClaim(db: Db, openid: string, claimId: string, ctx: { now: number }): Promise<LostFoundResponse> {
  const claim = await readClaim(db, claimId);
  if (claim === null) return fail('not_found', '申请不存在');
  const post = await readPost(db, claim.postId);
  const isParty = claim.claimantOpenId === openid || (post !== null && post.ownerOpenId === openid);
  if (!isParty) return fail('forbidden', '只有申请双方可以取消');
  if (!canTransitionClaim(claim.status, 'cancelled')) return fail('conflict', '当前状态不可取消');
  const updated = await db.collection(CLAIMS).where({ claimId, status: claim.status, version: claim.version }).update({
    data: { status: 'cancelled', version: claim.version + 1, updatedAt: ctx.now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    return fail('conflict', '申请状态已变化，请刷新后重试');
  }
  await releaseSlot(db, slotIdOf(claim.postId, claim.claimantOpenId));
  claim.status = 'cancelled';
  claim.version += 1;
  claim.updatedAt = ctx.now;
  await record(db, { actorOpenId: openid, action: 'cancelClaim', postId: claim.postId, claimId, summary: '取消申请' });
  const ownerView = post !== null && post.ownerOpenId === openid;
  return ok({ claim: claimView(claim, ownerView) });
}

/** 条件更新的最大重试次数:两个请求同时改同一行时,重读一次基本就够。 */
const CONFIRM_ATTEMPTS = 4;

export async function confirmHandover(
  db: Db,
  openid: string,
  postId: string,
  claimId: string,
  ctx: { now: number },
): Promise<LostFoundResponse> {
  let lastConflict = false;
  for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt += 1) {
    const claim = await readClaim(db, claimId);
    if (claim === null || claim.postId !== postId) return fail('not_found', '申请不存在');
    const post = await readPost(db, postId);
    if (post === null) return fail('not_found', '帖子不存在');
    const isOwner = post.ownerOpenId === openid;
    if (claim.claimantOpenId !== openid && !isOwner) return fail('forbidden', '只有申请双方可以确认交接');
    // 幂等也须先鉴权；认领人重试仍只得到认领人视图。
    if (claim.status === 'completed') return ok({ claim: claimView(claim, isOwner) });
    if (claim.status !== 'accepted') return fail('conflict', '只有已通过的申请可以确认交接');
    // 帖子已关闭/已被别人结案时,确认必须被拒——否则关闭与确认会两边都成功。
    if (!isPostActive(post.status as never)) return fail('conflict', '帖子状态已变化，请刷新后重试');

    const now = ctx.now + attempt;
    // 同一方重复确认:已写过就不再写,保持时间戳与版本不变(幂等重放)。
    const alreadyConfirmed = isOwner ? claim.ownerConfirmedAt !== null : claim.claimantConfirmedAt !== null;
    let current = claim;
    if (!alreadyConfirmed) {
      const patch: Record<string, unknown> = { version: claim.version + 1, updatedAt: now };
      if (isOwner) patch.ownerConfirmedAt = now;
      else patch.claimantConfirmedAt = now;
      const updated = await db.collection(CLAIMS).where({ claimId, status: 'accepted', version: claim.version }).update({ data: patch });
      if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
        // 另一个请求先写了:重读后再判定,不拿旧快照下结论。
        lastConflict = true;
        continue;
      }
      const fresh = await readClaim(db, claimId);
      if (fresh === null) return fail('not_found', '申请不存在');
      current = fresh;
    }

    const bothConfirmed = current.ownerConfirmedAt !== null && current.claimantConfirmedAt !== null;
    if (!bothConfirmed) {
      await record(db, { actorOpenId: openid, action: 'confirmHandover', postId, claimId, summary: '单方确认交接' });
      return ok({ claim: claimView(current, isOwner) });
    }

    // 双方都确认了:先推进帖子(条件更新),成功后再把申请标 completed。
    // 顺序反过来会在帖子已被关闭时留下「申请已结案、帖子已关闭」的矛盾状态。
    const postAdvanced = await advancePost(db, postId, 'resolved', now);
    if (!postAdvanced) {
      const latestPost = await readPost(db, postId);
      if (latestPost !== null && latestPost.status === 'resolved') {
        // 别的请求已经推过帖子:继续结案申请。
      } else {
        lastConflict = true;
        continue;
      }
    }
    const completed = await db.collection(CLAIMS).where({ claimId, status: 'accepted' }).update({
      data: { status: 'completed', version: current.version + 1, updatedAt: now },
    });
    if (completed === undefined || completed.stats === undefined || completed.stats.updated !== 1) {
      lastConflict = true;
      continue;
    }
    const finalClaim = await readClaim(db, claimId);
    await record(db, { actorOpenId: openid, action: 'confirmHandover', postId, claimId, summary: '双方确认,结案' });
    return ok({ claim: claimView(finalClaim ?? current, isOwner) });
  }
  if (lastConflict) return fail('conflict', '状态已变化，请刷新后重试');
  return fail('conflict', '确认没有完成，请刷新后重试');
}

/**
 * 我的认领:认领人重新进入时的稳定入口(设计 27 屏,修阶段一 D1)。
 *
 * 只返回本人申请;核验回答原文不回声(服务端投影为空),帖子只带标题/状态/类别三个
 * 公开字段,便于列表直接渲染。终态申请保留在列表里,否则用户会以为申请丢了。
 */
export async function getMyClaims(db: Db, openid: string): Promise<LostFoundResponse> {
  if (typeof openid !== 'string' || openid.trim() === '') return fail('forbidden', '无法取得用户身份');
  const result = await db.collection(CLAIMS).where({ claimantOpenId: openid }).get();
  const rows = (result.data as (ClaimRecord & { _id: string })[]).slice();
  const posts = new Map<string, Record<string, unknown>>();
  for (const claim of rows) {
    if (posts.has(claim.postId)) continue;
    const post = await readPost(db, claim.postId);
    if (post !== null && post.deleted !== true) posts.set(claim.postId, post);
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  const claims = rows
    .filter((claim) => posts.has(claim.postId))
    .map((claim) => claimView(claim, false, posts.get(claim.postId) ?? null));
  return ok({ claims });
}

export async function listClaimsForPost(db: Db, openid: string, postId: string): Promise<LostFoundResponse> {
  const post = await readPost(db, postId);
  if (post === null) return fail('not_found', '帖子不存在');
  if (post.ownerOpenId !== openid) return fail('forbidden', '只有发布者可以查看认领申请');
  const result = await db.collection(CLAIMS).where({ postId }).get();
  const rows = (result.data as ClaimRecord[]).sort((a, b) => b.createdAt - a.createdAt);
  return ok({ claims: rows.map((row) => claimView(row, true)) });
}

export type { PostRecord };
