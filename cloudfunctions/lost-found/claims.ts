/**
 * 失物招领 · 认领与交接数据层。
 *
 * 归属永远由发布者人工判断;这里的「受控比较」只提示核验回答是否与
 * 发布者的私密特征相符,不下定论、不回传特征原文(框架第 11.2 节)。
 *
 * 并发口径(阶段二修订):
 * - 申请与帖子的状态推进都用条件更新 + 写后重读,不用内存里的旧快照做判定;
 * - 审核动作只处理申请(`canReviewClaimTo`),结案只由双方确认产生;
 * - 申请进入终态就释放槽位,否则被驳回的人再也申请不了;
 * - 第二方确认时**先把申请标 completed、再推进帖子**,两步都能靠重试自愈
 *   (顺序反过来会在申请写入失败后留下「帖子 resolved、申请 accepted」的不可恢复态)。
 */
import { ClaimInput, ClaimRecord, LostFoundResponse, PostRecord } from './types';
import { validateClaim } from './validate';
import { canReviewClaimTo, canTransitionPost, isClaimActive, isClaimTerminal, isPostActive } from './state';
import { ModerationGate, gateTexts } from './moderation';
import { record } from './audit';
import { fail, ok } from './posts';
import { WriteHandoff, WriteIntent, abandonWrite, abortWrite, backfillReceipt, beginWrite, completeWrite, releaseIntent, settleIntent, unknownFailure } from './writes';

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

/**
 * 读申请,区分三态。
 *
 * 与 `writes.ts` 的 `readRecord` 同一口径:数据库读失败不是「不存在」。
 * 这个区分在结算路径上是关键——对账靠「结案申请还在不在」决定要不要作废结案,
 * 把读失败当成「申请消失了」会直接推翻一个真实的结案。
 */
type ClaimRead =
  | { state: 'found'; claim: ClaimRecord & { _id: string } }
  | { state: 'missing' }
  | { state: 'error' };

async function readClaimStrict(db: Db, claimId: string): Promise<ClaimRead> {
  try {
    const doc = await db.collection(CLAIMS).doc(claimId).get();
    const value = doc === null || doc === undefined ? undefined : doc.data;
    if (value === null || value === undefined || typeof value !== 'object') return { state: 'missing' };
    return { state: 'found', claim: value as ClaimRecord & { _id: string } };
  } catch (error) {
    return isMissingDocumentError(error) ? { state: 'missing' } : { state: 'error' };
  }
}

/** 云数据库「文档不存在」的异常句式;其余（网络/超时/5xx/权限）一律按读失败。 */
function isMissingDocumentError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const typed = error as { message?: unknown; errMsg?: unknown };
  const text = `${typeof typed.message === 'string' ? typed.message : ''} ${typeof typed.errMsg === 'string' ? typed.errMsg : ''}`;
  return /does not exist|not exist|不存在|DOCUMENT_NOT_FOUND/i.test(text);
}

/**
 * 读帖子,区分三态。
 *
 * 与 `readClaimStrict` 同一口径:数据库读失败不是「帖子不存在」。这个区分在取消与
 * 结案收尾上是生死攸关的——把读失败当成 `null`:
 *
 * - `settlementOf(null, …)` 会判成 `'free'`,取消入口据此放行,把一条申请改成
 *   `cancelled`,而帖子仍停在 `resolved + resolvedClaimId = 本条`;
 * - `postAfter` 的二次确认会被整段跳过(条件是 `postAfter !== null`),于是「对账后
 *   帖子又被写回 resolved」这条交错完全看不见。
 *
 * 两处都会产出「帖子宣布由一条已取消的申请结案」的空事实,而它恰恰是整套仲裁要防的。
 */
type PostRead =
  | { state: 'found'; post: Record<string, unknown> }
  | { state: 'missing' }
  | { state: 'error' };

async function readPostStrict(db: Db, postId: string): Promise<PostRead> {
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    const value = doc === null || doc === undefined ? undefined : doc.data;
    if (value === null || value === undefined || typeof value !== 'object') return { state: 'missing' };
    return { state: 'found', post: value as Record<string, unknown> };
  } catch (error) {
    return isMissingDocumentError(error) ? { state: 'missing' } : { state: 'error' };
  }
}

/**
 * 两态读帖,保留给「读失败与不存在同解」的只读路径。
 *
 * **不要**在取消、对账、结案收尾上用它:那几处的判据必须是「读到了什么」,
 * 而不是「读不到就当没有」。写路径一律用 `readPostStrict`。
 */
async function readPost(db: Db, postId: string): Promise<Record<string, unknown> | null> {
  const read = await readPostStrict(db, postId);
  return read.state === 'found' ? read.post : null;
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
  options: { clientToken?: string; moderation?: ModerationGate } = {},
): Promise<LostFoundResponse> {
  const check = validateClaim(input);
  if (!check.ok) return fail('invalid_request', check.reason);
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  const post = await readPost(db, postId);
  if (post === null || post.deleted === true) return fail('not_found', '帖子不存在或已删除');
  // 只有拾获帖接受认领:丢失帖用来登记并发现拾获候选（计划第「首轮场景」节）。
  // 放在这里而不是只靠页面隐藏按钮——页面条件与深链都可以绕开。
  if (post.type !== 'found') return fail('invalid_request', '丢失帖不接受认领,请从候选里找拾获信息');
  if (post.ownerOpenId === openid) return fail('forbidden', '不能认领自己的帖子');
  if (!isPostActive(post.status as never)) return fail('conflict', '该帖子已不再接受认领');

  // 内容安全放在权限与状态判定之后:被拒的请求不该消耗检测配额,也不该给出
  // 「内容违规」这种与权限无关的误导性结论。关系说明与核验回答都要检——
  // 前者会公开在帖子下,后者只有帖主能看到,但两者都由用户撰写。
  const unsafe = await gateTexts(options.moderation, openid, [
    String(input.relation ?? '').trim(),
    String(input.evidence ?? '').trim(),
  ]);
  if (unsafe !== null) return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });

  // 写入记账放在所有校验之后:校验失败根本不算一次写入,不该留下占位。
  // 先查回执(重放直接回摘要),再抢占位(挡住并发重复写)。
  // 这一步必须在「找活跃申请」之前——否则重放会先撞上「已有一条进行中」。
  let write: WriteHandoff | null = null;
  if (clientToken !== '') {
    const begun = await beginWrite(db, 'claim', openid, clientToken, { postId }, { now: ctx.now });
    if (begun.state === 'replay' && begun.receipt !== null) {
      if (begun.record !== null) await backfillReceipt(db, begun.key, begun.record);
      const replayClaimId = begun.receipt.claimIdResult ?? '';
      const replayClaim = replayClaimId === '' ? null : await readClaim(db, replayClaimId);
      if (replayClaim !== null) {
        return ok({ claimId: replayClaim.claimId, claim: claimView(replayClaim, false), duplicate: true });
      }
      return ok({ claimId: replayClaimId, claim: null, duplicate: true });
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
    write = {
      key: begun.key,
      intent: { kind: 'claim', ownerOpenId: openid, clientToken, postId, claimId: '', createdAt: ctx.now },
    };
  }

  // 先看槽位:同帖同人已经有一条活跃申请时,按情况分流——「需补充」允许本人补充,
  // 其余一律拒绝并告知已有申请编号(便于页面回显进度)。
  const existing = await findActiveClaim(db, postId, openid);
  if (existing !== null) {
    if (write !== null) await abortWrite(db, write.key);
    const replay = await replayOrSupplement(db, existing, input, ctx, clientToken, options.moderation);
    if (replay !== null) return replay;
    return fail('conflict', '你已有一条进行中的认领申请', { existingClaimId: existing.claimId });
  }

  // 每日认领限流:防止穷举探测与刷申请(框架 T6)。放在活跃申请判定之后,
  // 这样重复提交不会被记成「用掉一次额度」。
  const myClaims = await db.collection(CLAIMS).where({ claimantOpenId: openid }).get();
  const dayStart = new Date(ctx.now).setHours(0, 0, 0, 0);
  const todayClaims = (myClaims.data as ClaimRecord[]).filter((claim) => claim.createdAt >= dayStart).length;
  if (todayClaims >= DAILY_CLAIM_LIMIT) {
    if (write !== null) await abortWrite(db, write.key);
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
    if (write !== null) await abortWrite(db, write.key);
    const winner = await findActiveClaim(db, postId, openid);
    if (winner !== null) {
      const replay = await replayOrSupplement(db, winner, input, ctx, clientToken);
      if (replay !== null) return replay;
      return fail('conflict', '你已有一条进行中的认领申请', { existingClaimId: winner.claimId });
    }
    return fail('conflict', '提交太频繁，请稍后重试');
  }

  try {
    await db.collection(CLAIMS).add({ data: { ...claim, _id: claimId } });
  } catch {
    // `add` 报错不等于没写进去:响应丢失时申请已经到了库里,只是调用方没收到回执。
    // 直接当失败会留下「一条已经存在的申请 + 一个被清掉的槽位」,同编号重试再写第二条。
    // 所以先按自己的编号回查一次。
    const written = await readClaimStrict(db, claimId);
    if (written.state === 'error') {
      // 回查读失败:结果不明。**不动**槽位、**不动**占位——删掉任何一样都可能
      // 把一条已经写进去的申请变成孤儿。交给核对按原编号回答。
      if (write !== null) await abandonWrite(db, write.key);
      return unknownFailure('internal', '申请结果暂时无法确认，请先核对，不要重复提交');
    }
    if (written.state === 'missing') {
      // 申请确实没写进去:释放刚占的槽位,让本人还能重新申请。
      await releaseSlot(db, slotId);
      if (write !== null) await abortWrite(db, write.key);
      return fail('internal', '申请没有提交成功，请重试');
    }
  }
  // 帖子状态按迁移表走:只有 open/matching 可进 verifying(状态机唯一实现处)。
  await advancePost(db, postId, 'verifying', ctx.now);
  if (write !== null) await completeWrite(db, write.key, write.intent, { postId, claimId, status: 'pending' });
  await record(db, { actorOpenId: openid, action: 'submitClaim', postId, claimId, summary: '申请:' + (traitsMatched ? '特征相符' : '特征未命中') });
  return ok({ claimId, claim: claimView(claim, false), duplicate: false });
}

/**
 * 已有活跃申请时的分流。
 *
 * 返回 null 表示「这次提交既不是重放,也不是补充」,由调用方给出冲突。
 *
 * 判据是**操作编号 + 这次操作是否已经落地**,两条都要:
 * - 编号相同、且申请已不在 `needs_more_info` → 那次补充已经写进去了(现在是 pending
 *   或被再次要求补充后的状态)，重放回 ok、不写库；
 * - 编号相同、但申请仍是 `needs_more_info` → 那次补充并没有落地(或被发布者重新要求
 *   补充)，这次是一次新的补充，必须真的写；
 * - 编号不同、且是 `needs_more_info` → 新的补充。
 *
 * 只凭编号判断会把「复用旧编号的新补充」当成重放而静默丢掉；只凭状态判断会把
 * 「补充完但响应丢了」的重放撞上条件更新失败。
 */
async function replayOrSupplement(
  db: Db,
  existing: ClaimRecord & { _id: string },
  input: ClaimInput,
  ctx: { now: number },
  clientToken: string,
  moderationGate?: ModerationGate,
): Promise<LostFoundResponse | null> {
  const sameToken = clientToken !== '' && existing.clientToken === clientToken;
  if (sameToken && existing.status !== 'needs_more_info') {
    return ok({ claimId: existing.claimId, claim: claimView(existing, false), duplicate: true });
  }
  if (existing.status === 'needs_more_info') {
    return supplementClaim(db, existing, input, ctx, clientToken, moderationGate);
  }
  return null;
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
  clientToken = '',
  moderationGate?: ModerationGate,
): Promise<LostFoundResponse> {
  const evidence = (input.evidence as string).trim();
  const relation = (input.relation as string).trim();
  // 补充是一次新的用户文本提交,因此要重新过内容安全——首次申请检过不代表这次也干净。
  const unsafe = await gateTexts(moderationGate, claim.claimantOpenId, [relation, evidence]);
  if (unsafe !== null) {
    return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });
  }
  // 补充也是一次可核对的写入:它有自己的目标(这条帖 + 这条申请),
  // 所以按四元组独立记账——首次申请与补充用同一串编号也不会互相顶掉。
  let write: WriteHandoff | null = null;
  if (clientToken !== '') {
    const begun = await beginWrite(db, 'claim', claim.claimantOpenId, clientToken, { postId: claim.postId, claimId: claim.claimId }, { now: ctx.now });
    if (begun.state === 'replay' && begun.receipt !== null) {
      if (begun.record !== null) await backfillReceipt(db, begun.key, begun.record);
      const fresh = await readClaim(db, begun.receipt.claimIdResult ?? claim.claimId);
      return ok({ claimId: claim.claimId, claim: claimView(fresh ?? claim, false), duplicate: true });
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次提交还在处理中，请稍后刷新核对');
    }
    write = {
      key: begun.key,
      intent: { kind: 'claim', ownerOpenId: claim.claimantOpenId, clientToken, postId: claim.postId, claimId: claim.claimId, createdAt: ctx.now },
    };
  }
  // 条件更新:仍是 needs_more_info 才允许补充,防止与发布者的处理动作互相覆盖。
  // 编号一起落库:补充的重放要靠它认出来,否则「写完但响应丢了」的重试会撞上面这条条件。
  const updated = await db.collection(CLAIMS).where({ claimId: claim.claimId, status: 'needs_more_info' }).update({
    data: {
      evidence,
      relation,
      status: 'pending',
      clientToken: clientToken === '' ? claim.clientToken : clientToken,
      version: claim.version + 1,
      updatedAt: ctx.now,
    },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    if (write !== null) await abortWrite(db, write.key);
    // 条件更新没命中只说明「现在不是 needs_more_info」——那次补充到底有没有落库,
    // 这一次调用判断不出来。按「结果未知」回答,页面才能进待核实而不是让人改完重交。
    return unknownFailure('conflict', '状态已变化，请刷新后重试');
  }
  if (write !== null) await completeWrite(db, write.key, write.intent, { postId: claim.postId, claimId: claim.claimId, status: 'pending' });
  const fresh = await readClaim(db, claim.claimId);
  await record(db, { actorOpenId: claim.claimantOpenId, action: 'submitClaim', postId: claim.postId, claimId: claim.claimId, summary: '补充核验信息' });
  return ok({ claimId: claim.claimId, claim: claimView(fresh ?? claim, false), duplicate: false });
}

async function releaseSlot(db: Db, slotId: string): Promise<void> {
  try {
    await db.collection(CLAIM_SLOTS).doc(slotId).remove();
  } catch {
    // 占位残留只影响「这条帖这个人能不能再申请」,由后台清理;不改变本次返回。
  }
}

/** 帖子状态推进:按迁移表判定,条件更新避免覆盖别人的终态。 */
async function advancePost(db: Db, postId: string, to: 'verifying' | 'open' | 'resolved', now: number): Promise<boolean> {
  const post = await readPost(db, postId);
  if (post === null) return false;
  if (!canTransitionPost(post.status as never, to)) return false;
  const updated = await db.collection(POSTS).where({ postId, status: post.status, version: post.version }).update({
    data: { status: to, version: (post.version as number) + 1, updatedAt: now },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) return false;
  return true;
}

/**
 * 申请进入终态后的帖子收敛。
 *
 * - 终态是 rejected / cancelled 且同帖已无活跃申请:帖子回到 open,别人才能继续认领;
 * - 终态是 completed:帖子进 resolved(由确认路径单独处理,不在这里)。
 *
 * 只做「回到 open」这一半:把帖子拨回可认领是安全的,拨到别的状态不安全。
 */
async function settlePostAfterClaimClosed(db: Db, postId: string, now: number): Promise<void> {
  const remaining = await db.collection(CLAIMS).where({ postId }).get();
  const stillActive = (remaining.data as ClaimRecord[]).filter((claim) => isClaimActive(claim.status));
  if (stillActive.length > 0) return;
  await advancePost(db, postId, 'open', now);
}

export async function reviewClaim(
  db: Db,
  openid: string,
  claimId: string,
  toStatus: string,
  note: string,
  ctx: { now: number },
  options: { clientToken?: string; moderation?: ModerationGate } = {},
): Promise<LostFoundResponse> {
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  // **先校验,再占位。**
  //
  // 起点把 `beginWrite` 放在最前面,于是任何调用者——非帖主、拿不存在申请编号的调用——
  // 都会先往 `lost_found_write_intents` 写一行占位再被拒。被拒的请求不该留下任何
  // 记账痕迹,更不该占用一个编号。校验本身是只读的:申请在、帖子在、调用者是帖主。
  //
  // 状态合法性(`canReviewClaimTo` 与帖子活跃度)仍留在占位之后:它们以读到的快照
  // 为条件,而条件更新的结果才是最终判据。
  // 入口读同样是三态:这里占位还没抢,读失败与「不存在」混为一谈会把一次抖动报成
  // `not_found`,用户以为申请没了。
  const claimRead = await readClaimStrict(db, claimId);
  if (claimRead.state === 'error') return fail('internal', '暂时无法读取这条申请，请稍后重试');
  if (claimRead.state === 'missing') return fail('not_found', '申请不存在');
  const claim = claimRead.claim;
  const postReadEntry = await readPostStrict(db, claim.postId);
  // 读帖失败同理:报 `forbidden` 等于告诉帖主「你不是帖主」,而他明明是。
  if (postReadEntry.state === 'error') return fail('internal', '暂时无法核对帖子状态，请稍后重试');
  if (postReadEntry.state === 'missing') return fail('not_found', '帖子不存在');
  const post = postReadEntry.post;
  if (post.ownerOpenId !== openid) {
    return fail('forbidden', '只有发布者可以处理认领申请');
  }

  // 处理备注会连同申请一起展示给认领人,因此它同样是公开文本:先过内容安全再占位。
  // 空备注（通过时常见的「无说明」）没有可检内容,不消耗检测配额。
  const rawNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  if (rawNote !== '') {
    const unsafe = await gateTexts(options.moderation, openid, [rawNote]);
    if (unsafe !== null) {
      return fail(unsafe.failureClass as LostFoundResponse['failureClass'], unsafe.message, { moderationChecked: unsafe.checked });
    }
  }

  let write: WriteHandoff | null = null;
  if (clientToken !== '') {
    const begun = await beginWrite(db, 'review', openid, clientToken, { claimId }, { now: ctx.now });
    if (begun.state === 'replay' && begun.receipt !== null) {
      if (begun.record !== null) await backfillReceipt(db, begun.key, begun.record);
      const fresh = await readClaim(db, begun.receipt.claimIdResult ?? claimId);
      if (fresh !== null) return ok({ claim: claimView(fresh, true), duplicate: true });
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次处理还在进行中，请稍后刷新核对');
    }
    write = {
      key: begun.key,
      intent: { kind: 'review', ownerOpenId: openid, clientToken, postId: '', claimId, createdAt: ctx.now },
    };
  }
  const release = async (): Promise<void> => {
    if (write !== null) await abortWrite(db, write.key);
  };

  // 审核动作只能处理申请:结案（completed）不在这里,它只由双方确认交接产生。
  if (!canReviewClaimTo(claim.status, toStatus)) {
    await release();
    return fail('conflict', `申请状态不允许从 ${claim.status} 变为 ${toStatus}`);
  }
  // 帖子已结案/已关闭时不能再通过申请:否则会给一条已完成的帖重新拉回 verifying。
  if (toStatus === 'accepted' && !isPostActive(post.status as never)) {
    await release();
    return fail('conflict', '帖子已不再接受处理,请刷新后重试');
  }

  // **`accepted → cancelled` 必须走与 `cancelClaim` 同一套仲裁。**
  //
  // 「发布者取消一条已通过的申请」在语义上与 `cancelClaim` 的发布者分支是同一件事:
  // 双方确认都已落库时,这条申请事实上已经结案;帖子已宣告由它结案时,把它改成
  // `cancelled` 会留下「帖子宣布由一条已取消的申请结案」的空事实。
  // 审核动作不该成为绕过这套判据的旁路 —— 它只是另一个入口,不是另一套规则。
  //
  // 写入句柄一并交进去:这条路同样是一次「带编号的写入」,落库之后必须把回执记完,
  // 否则断线后核对只能报 `absent`。收尾由 `cancelClaimAfterReconcile` 判定
  // （成功即 `completeWrite`;条件更新没命中即 `abandonWrite` 并报未知）。
  if (toStatus === 'cancelled' && claim.status === 'accepted') {
    return await cancelAcceptedClaim(db, openid, claim, ctx, write);
  }

  const reviewerNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const updated = await db.collection(CLAIMS).where({ claimId, status: claim.status, version: claim.version }).update({
    data: {
      status: toStatus,
      reviewerNote,
      version: claim.version + 1,
      updatedAt: ctx.now,
      // 业务行留一份操作编号与类型:两个记账写入都失败时,核对靠它认出这次审核确实落过库。
      lastWriteToken: clientToken,
      lastWriteKind: 'review',
      // **操作者也要留痕。** 编号只是「这段文字」,它不回答「是谁处理的」。
      // 回查时按这个字段绑定帖主,非帖主拿同一串编号就问不出 `committed`。
      lastWriteActorOpenId: openid,
    },
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    // 条件更新没命中只说明「状态变了」——这次审核到底有没有落库,判不出来。
    if (write !== null) await abandonWrite(db, write.key);
    return unknownFailure('conflict', '状态已变化，请刷新后重试');
  }
  claim.status = toStatus as ClaimRecord['status'];
  claim.reviewerNote = reviewerNote;
  claim.version += 1;
  claim.updatedAt = ctx.now;
  // 帖子状态同样按迁移表走,不允许把已结案/已关闭的帖子拨回 verifying(状态机一致性)。
  if (toStatus === 'accepted' || toStatus === 'needs_more_info') {
    await advancePost(db, claim.postId, 'verifying', ctx.now);
  }
  if (isClaimTerminal(claim.status)) {
    await releaseSlot(db, slotIdOf(claim.postId, claim.claimantOpenId));
    await settlePostAfterClaimClosed(db, claim.postId, ctx.now);
  }
  if (write !== null) {
    // 回执只补结果摘要:`write.intent` 里的目标必须保持申请占位时的原样——
    // 它是键的一部分,改写目标会让回执落在另一个键上,核对就查不到了。
    await completeWrite(db, write.key, write.intent, { postId: claim.postId, claimId, status: toStatus });
  }
  await record(db, { actorOpenId: openid, action: 'reviewClaim', postId: claim.postId, claimId, summary: `处理:${toStatus}` });
  return ok({ claim: claimView(claim, true), duplicate: false });
}

/**
 * 帖子是否已经以**本条申请**为结案申请宣布了结案。
 *
 * 这是「取消与最后一方确认竞争」的判定依据。确认路径是「帖子先写 resolved +
 * resolvedClaimId,再写申请 completed」,两步之间帖子已经对外宣布了结案。
 * 此刻若直接允许取消,就会留下「帖子宣布由 claim-X 结案,而 claim-X 是 cancelled」,
 * 一个谁都不认的空事实——这正是 eae28a2 能产出的不一致。
 *
 * 但「帖子这么写了」不等于「结案事实成立」:结案成立的条件是**双方都确认过**。
 * 只确认了一方时帖子若已写成 resolved,那是中断留下的假事实,取消仍然该赢,
 * 帖子必须退出结案。两条分支靠 `settledInFact` 分开。
 */
function settlementOf(
  post: Record<string, unknown> | null,
  claim: ClaimRecord & { _id: string },
  claimId: string,
): 'settling' | 'owned' | 'free' {
  const resolvedBy = post !== null && typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  const postResolved = post !== null && post.status === 'resolved';
  if (postResolved && resolvedBy === claimId) {
    return claim.status === 'completed' ? 'owned' : 'settling';
  }
  return 'free';
}

/** 结案事实上是否成立:双方都确认过。中断留下的半边确认不算。 */
function settledInFact(claim: ClaimRecord): boolean {
  return claim.ownerConfirmedAt !== null && claim.claimantConfirmedAt !== null;
}

/**
 * 结算对账:把帖子的 `resolved` 与申请的 `completed` 对齐。
 *
 * 为什么需要它:`attemptConfirm` 的两段条件更新之间不是一个原子区,
 * 任何一段之后中断、或被别的请求插进来,都会留下三种缺口:
 *
 * 1. 帖子 resolved + 结案申请还没 completed,而**双方确认真实存在** → 补完申请;
 * 2. 帖子 resolved + 结案申请是 cancelled/rejected,或双方确认只有一方 → 结案
 *    事实不成立,**把帖子退出结案**并清掉 `resolvedClaimId`;
 * 3. 帖子没结案却带着 `resolvedClaimId` → 清掉,否则后续请求读到「已结案」的假事实。
 *
 * 三个分支都写成幂等:跑一遍修不好、跑第二遍结果一样,不会越修越坏。
 */
export async function reconcileSettlement(db: Db, postId: string, now: number): Promise<boolean> {
  const read = await readPostStrict(db, postId);
  // 读失败与「帖子不存在」在这里必须分开:不存在是确定的(`false`,没有可修的),
  // 读失败是「这次没判出来」。两者都返回 `false` 是因为调用方对二者的处理相同
  // （不许据此推翻结案),差别只在于读失败不能顺带清掉 `resolvedClaimId`。
  if (read.state === 'error') return false;
  if (read.state === 'missing') return false;
  const post = read.post;
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';

  if (post.status !== 'resolved') {
    if (resolvedClaimId !== '') return await clearResolvedClaimId(db, post, now);
    return true;
  }
  if (resolvedClaimId === '') return true;

  const claimRead = await readClaimStrict(db, resolvedClaimId);
  // 读失败**不是**「结案申请消失了」。这条分支尤其要紧:这里的一句 `null`
  // 会把一个已经成立的结案退回 `verifying`——一次数据库抖动就推翻真实的结案,
  // 双方都会看到「其实没交接过」。读不到就不动,留给下一次对账。
  // 返回 false 是给调用方的信号:**这次没判出来**,不能据此推翻结案。
  if (claimRead.state === 'error') return false;
  if (claimRead.state === 'missing') {
    // 结案申请确实不见了:这个结案没有主体,退回可流转态。
    // 退回写失败同样算「这次没修好」,必须如实报 false——否则调用方会以为帖子
    // 已经退出结案,接着把申请改成 cancelled,留下指向已取消申请的空事实。
    return await rollbackSettlement(db, post, now);
  }
  const claim = claimRead.claim;
  if (claim.status === 'completed') return true;

  if (claim.status === 'accepted' && settledInFact(claim)) {
    // 分支 1:双方确认都在,只是申请没写完 → 补完。
    const done = await db.collection(CLAIMS).where({ claimId: claim.claimId, status: 'accepted' }).update({
      data: { status: 'completed', version: claim.version + 1, updatedAt: now },
    });
    if (done !== undefined && done.stats !== undefined && done.stats.updated === 1) {
      await releaseSlot(db, slotIdOf(claim.postId, claim.claimantOpenId));
      await closeOtherClaims(db, claim.postId, claim.claimId, now);
    }
    return true;
  }

  // 分支 2:结案事实不成立 → 帖子退出结案。
  return await rollbackSettlement(db, post, now);
}

/**
 * 把「双方确认都已落库、帖子还没跟上」的结案补完。
 *
 * 与 `reconcileSettlement` 的分支 1 是同一件事的另一个方向:前者从**帖子**出发
 * （帖子已 resolved）,这里从**申请**出发（申请 accepted 且双方都已确认）。
 *
 * 为什么需要它:确认路径把「自己那半时间戳」与「帖子 resolved」写成两次独立的条件
 * 更新。帖子那一步失败、或被别人改了,就会停在「事实成立、帖子还没结案」。
 * 这个中间态里**取消必须输**,可赢的一方也不能一直空着:结案要真的落到帖子上,
 * 否则双方都看不到结案,下一次取消又会重复同一次判定。
 */
async function completeSettlementFromClaim(
  db: Db,
  claim: ClaimRecord & { _id: string },
  now: number,
): Promise<boolean> {
  const written = await ensurePostResolved(db, claim.postId, claim.claimId, now);
  if (!written) return false;
  const done = await db.collection(CLAIMS).where({ claimId: claim.claimId, status: 'accepted' }).update({
    data: { status: 'completed', version: claim.version + 1, updatedAt: now },
  });
  if (done !== undefined && done.stats !== undefined && done.stats.updated === 1) {
    await releaseSlot(db, slotIdOf(claim.postId, claim.claimantOpenId));
  }
  await closeOtherClaims(db, claim.postId, claim.claimId, now);
  return true;
}

/** 清掉帖子上的结案申请 ID（帖子本身状态不动）。返回是否真的写成功。 */
async function clearResolvedClaimId(db: Db, post: Record<string, unknown>, now: number): Promise<boolean> {
  try {
    const updated = await db.collection(POSTS).where({
      postId: post.postId, status: post.status, version: post.version,
    }).update({
      data: { resolvedClaimId: '', version: (post.version as number) + 1, updatedAt: now },
    });
    // 命中 0 行同样是没修好:别人先改了版本,这次清空根本没发生。
    return updated !== undefined && updated.stats !== undefined && updated.stats.updated === 1;
  } catch {
    // 清不掉不影响本次返回:下一次对账还会再试。
    return false;
  }
}

/**
 * 把帖子从 `resolved` 退回 `verifying`,并清掉结案申请 ID。返回是否真的写成功。
 *
 * 退回 `verifying` 而不是 `open` 是有意的:结案作废时通常还有申请在流转,
 * 一律拨到 `open` 会让「待核验」的事实消失,别人也能在有人等着核验时插队认领。
 * 真的没有活跃申请了,`settlePostAfterClaimClosed` 会再把它拨到 `open`。
 *
 * **必须回报成败。** 起点把它写成 `void` 并吞掉一切异常:于是「想把帖子退出结案、
 * 但没退成」和「已经退出了」在调用方眼里完全一样。取消入口据此继续往下走,把申请
 * 改成 `cancelled`——库里就留下「帖子 resolved + resolvedClaimId 指向一条已取消的
 * 申请」,一个谁都不认的空事实。
 */
async function rollbackSettlement(db: Db, post: Record<string, unknown>, now: number): Promise<boolean> {
  try {
    const updated = await db.collection(POSTS).where({
      postId: post.postId, status: 'resolved', version: post.version,
    }).update({
      data: { status: 'verifying', resolvedClaimId: '', version: (post.version as number) + 1, updatedAt: now },
    });
    return updated !== undefined && updated.stats !== undefined && updated.stats.updated === 1;
  } catch {
    // 失败要让调用方知道:这一次没修好,不能据此推进行为。
    return false;
  }
}

export async function cancelClaim(db: Db, openid: string, claimId: string, ctx: { now: number }): Promise<LostFoundResponse> {
  const claimRead = await readClaimStrict(db, claimId);
  // 读失败不是「申请不存在」:一次抖动就报 not_found,用户会以为自己的申请没了。
  if (claimRead.state === 'error') return fail('internal', '暂时无法读取这条申请，请稍后重试');
  if (claimRead.state === 'missing') return fail('not_found', '申请不存在');
  const claim = claimRead.claim;
  // **读帖失败不是「帖子上没有结案事实」。**
  //
  // 起点这里把异常吞成 `null`,于是 `settlementOf(null, …)` 一律判成 `'free'`,
  // 取消据此放行:申请被改成 `cancelled`,而帖子仍停在
  // `resolved + resolvedClaimId = 本条` —— 一个谁都不认的空事实,正是整套仲裁要防的。
  // 读不到就返回 `internal`,把判断留给下一次。
  const postRead = await readPostStrict(db, claim.postId);
  if (postRead.state === 'error') return fail('internal', '暂时无法核对交接结果，请稍后重试');
  const post = postRead.state === 'found' ? postRead.post : null;
  const isParty = claim.claimantOpenId === openid || (post !== null && post.ownerOpenId === openid);
  if (!isParty) return fail('forbidden', '只有申请双方可以取消');

  // 结案事实成立时,取消不得赢——判据是**双方确认都在**,不是「帖子写成了 resolved」。
  //
  // 确认路径先写申请自己的半边时间戳,再写帖子。于是「两个时间戳都已落库、帖子还停在
  // verifying」是一个真实且常见的中间态:此刻结案事实上已经成立,只是帖子还没跟上。
  // 只看帖子写法会把它判成「可取消」,取消随即夺走一个已经成立的结案,
  // 留下的帖子若不退出结案就指向一条已取消的申请。
  if (claim.status === 'accepted' && settledInFact(claim)) {
    // 结案成立:把落库的事实补完到帖子上,然后明确告知不能取消。
    const completed = await completeSettlementFromClaim(db, claim, ctx.now);
    // 补完失败时不能报「已结案」把用户打发走:那一刻帖子和申请都没有对齐,
    // 用户看到的应该是「暂时无法核对,稍后重试」,而不是一个看起来结案的界面。
    if (!completed) return fail('internal', '暂时无法核对交接结果，请稍后重试');
    const after = await readClaim(db, claimId);
    const postAfterRead = await readPostStrict(db, claim.postId);
    // 读彻底失败时连「要不要给发布者视图」都判不出来:按非帖主投影,不泄露私密原文。
    if (postAfterRead.state === 'error') {
      // **这一步之前已经写了库**(`completeSettlementFromClaim` 把结案补完了)。
      // 读帖失败只影响「能不能给发布者视图」,不影响「库已经变了」这个事实——
      // 响应必须照旧带 `settledByServer`,否则页面把它渲染成「未提交 · 需修改」,
      // 用户会以为取消没生效、还该去改内容重交,而库里其实已经结案。
      return fail('conflict', '双方已确认交接,这条申请不能再取消', {
        settledByServer: true,
        claim: after === null ? undefined : claimView(after, false),
      });
    }
    const postAfter = postAfterRead.state === 'found' ? postAfterRead.post : null;
    const ownerView = postAfter !== null && postAfter.ownerOpenId === openid;
    return fail('conflict', '双方已确认交接,这条申请不能再取消', {
      // **这次拒绝同时写了库。** 上面那一步已经把结案补完（帖子 resolved、申请 completed），
      // 拒绝只是「取消没生效」。页面据此不能套用「未提交 · 需修改」那张脸——那张脸的含义是
      // 「内容确定没写库，改完直接重交」，而这里既写进库了、也没有内容可改。
      settledByServer: true,
      claim: after === null ? undefined : claimView(after, ownerView),
    });
  }

  if (!canReviewClaimTo(claim.status, 'cancelled')) return fail('conflict', '当前状态不可取消');

  // 结案已成事实时,取消不得赢——只看申请自己状态是不够的:确认路径的中间态就是
  // 「帖子已宣布结案、申请还是 accepted」。
  const settlement = settlementOf(post, claim, claimId);
  if (settlement !== 'free') {
    // 先把这块地对齐:真实的结案补完,不成立的结案作废。
    const reconciled = await reconcileSettlement(db, claim.postId, ctx.now);
    // 对账没读成不等于结案不成立。它说的是「这次没判出来」——此时帖子可能仍写着
    // `resolved + resolvedClaimId = 本条`,放行取消就会让帖子指向一条已取消的申请。
    // 宁可这次判不出来让用户重试,也不能拿一次读失败去推翻结案。
    if (reconciled !== true) return fail('internal', '暂时无法核对交接结果，请稍后重试');
    // **对账之后的二次读申请同样必须三态。**
    //
    // 两态读把瞬时失败吞成 `null`,下面 `after === null` 就会命中「申请状态已变化」——
    // 一次数据库抖动被说成一个业务结论,而这次取消其实什么都没写。
    const afterRead = await readClaimStrict(db, claimId);
    if (afterRead.state === 'error') {
      // **但上面的对账可能已经改了帖。** 与 `cancelAcceptedClaim` 同一口径:
      // 假结案被退回可流转态、或真实的结案被补完,都是这一轮写进库的确定事实。
      // 只报「结果不明」会让页面把一次**已经发生的状态变更**说成「什么都没发生」,
      // 用户重读时突然发现帖子已不在结案态,却没有任何解释。
      return fail('internal', '这次取消没有提交。原帖的结案状态已按最新事实对齐（可能已退出结案、也可能已补完结案），请刷新后重试', {
        reconciled: true,
        state: 'unknown',
      });
    }
    const after = afterRead.state === 'found' ? afterRead.claim : null;
    // **对账之后的二次确认同样必须区分读失败。**
    //
    // 起点用 `postAfter !== null` 做条件:读失败时整段检查被跳过,于是「对账后又有人
    // 把帖子写回 resolved + 本条」这条交错完全看不见,取消照样得手。读失败是
    // 「这次没判出来」,不能当成「帖子没结案」。
    const postAfterRead = await readPostStrict(db, claim.postId);
    if (postAfterRead.state === 'error') {
      // 取消本身没落库(确定没写),但对账已经动过帖子:同样要把这次状态变更说出来。
      return fail('internal', '这次取消没有提交。原帖的结案状态已按最新事实对齐（可能已退出结案、也可能已补完结案），请刷新后重试', {
        reconciled: true,
        state: 'unknown',
        claim: after === null ? undefined : claimView(after, false),
      });
    }
    const postAfter = postAfterRead.state === 'found' ? postAfterRead.post : null;
    const ownerView = postAfter !== null && postAfter.ownerOpenId === openid;
    if (after !== null && after.status === 'completed') {
      // 对账已经把结案补完(写库了),这里拒绝的只是「取消」。带上标记,页面不得
      // 渲染成「未提交 · 需修改」——那张脸意味着「内容确定没写库,改完直接重交」。
      return fail('conflict', '双方已确认交接,这条申请不能再取消', {
        settledByServer: true,
        claim: claimView(after, ownerView),
      });
    }
    if (after === null || after.status !== 'accepted') {
      return fail('conflict', '申请状态已变化，请刷新后重试', { claim: after === null ? undefined : claimView(after, ownerView) });
    }
    // **对账报成功，但重读到的帖子仍写着「由本条结案」时不得继续取消。**
    //
    // `reconcileSettlement` 的 `true` 只说「我刚才判过一遍」,不保证这一态已经落定:
    // 中间可能有人又把帖子写回了 `resolved + resolvedClaimId = 本条`。此刻放行取消,
    // 库里就留下「帖子宣布由一条已取消的申请结案」——正是整套仲裁要防的空事实。
    // 返回 `internal` 让用户重试,而不是拿一次成功的对账去赌。
    if (postAfter !== null && postAfter.status === 'resolved') {
      const resolvedBy = typeof postAfter.resolvedClaimId === 'string' ? postAfter.resolvedClaimId : '';
      if (resolvedBy === claimId) {
        return fail('internal', '暂时无法核对交接结果，请稍后重试', {
          claim: claimView(after, ownerView),
        });
      }
    }
    // 对账后这条申请仍是 accepted、帖子也已退出结案:取消接着正常走。
    return await cancelClaimAfterReconcile(db, openid, after, postAfter, ctx);
  }

  return await cancelClaimAfterReconcile(db, openid, claim, post, ctx);
}

/**
 * 取消一条**已通过**申请的共享仲裁（`cancelClaim` 与 `reviewClaim(cancelled)` 共用）。
 *
 * 为什么必须共用:两条路做的事情完全一样——都是「把这条 `accepted` 申请收成
 * `cancelled`」。`reviewClaim` 只是另一个入口,不是另一套规则。只给 `cancelClaim`
 * 加判据,审核入口就成了绕过整套结案事实与对账仲裁的旁路。
 *
 * 判定顺序与 `cancelClaim` 完全一致:
 * 1. 双方确认都在(结案事实成立)→ 补完并拒绝;
 * 2. 帖子已宣告由本条结案 → 对账;对账没成功、或重读仍指向本条 → `internal` 让用户重试;
 * 3. 上面都不是 → 正常取消。
 */
async function cancelAcceptedClaim(
  db: Db,
  openid: string,
  claim: ClaimRecord & { _id: string },
  ctx: { now: number },
  write: WriteHandoff | null = null,
): Promise<LostFoundResponse> {
  // 读帖同样是三态:读失败时 `settlementOf(null, …)` 会判成 `'free'`,直接放行取消,
  // 而帖子可能仍写着由本条结案。这条路是「审核取消」唯一会写库的入口,不能靠猜。
  const postRead = await readPostStrict(db, claim.postId);
  if (postRead.state === 'error') {
    // 明确未写:这一笔可以按「没发生过」收掉。
    if (write !== null) await abortWrite(db, write.key);
    return fail('internal', '暂时无法核对交接结果，请稍后重试');
  }
  const post = postRead.state === 'found' ? postRead.post : null;
  const ownerView = post !== null && post.ownerOpenId === openid;

  if (settledInFact(claim)) {
    const completed = await completeSettlementFromClaim(db, claim, ctx.now);
    if (!completed) {
      // 补完失败:这一次审核取消没有落库(它本来就不该落),确定未写。
      if (write !== null) await abortWrite(db, write.key);
      return fail('internal', '暂时无法核对交接结果，请稍后重试');
    }
    const after = await readClaim(db, claim.claimId);
    if (write !== null) await abortWrite(db, write.key);
    // 这一步已经写了库(`completeSettlementFromClaim`):拒绝的只是「取消」。
    return fail('conflict', '双方已确认交接,这条申请不能再取消', {
      settledByServer: true,
      claim: after === null ? undefined : claimView(after, ownerView),
    });
  }

  const settlement = settlementOf(post, claim, claim.claimId);
  if (settlement === 'free') {
    return await cancelClaimAfterReconcile(db, openid, claim, post, ctx, write);
  }

  const reconciled = await reconcileSettlement(db, claim.postId, ctx.now);
  if (reconciled !== true) {
    // 对账没判出来时什么都没写:确定未写,清掉占位让同编号能重来。
    if (write !== null) await abortWrite(db, write.key);
    return fail('internal', '暂时无法核对交接结果，请稍后重试');
  }
  // 对账后重读申请同样是三态:两态读失败会让下面 `after === null` 命中
  // 「申请状态已变化」,而这次取消其实什么都没写——一次抖动被说成业务结论。
  const afterRead = await readClaimStrict(db, claim.claimId);
  if (afterRead.state === 'error') {
    // 确定未写:这次取消一步都没落库,占位可以放心收掉。
    if (write !== null) await abortWrite(db, write.key);
    // **但上面的对账可能已经改了帖。** 假结案被退回可流转态、或真实的结案被补完,
    // 都是这一轮写进库的确定事实。响应必须把它说出来,否则页面只能说「结果不明」,
    // 用户重读时突然发现帖子已不在结案态,却没有任何解释。
    return fail('internal', '这次取消没有提交。原帖的结案状态已按最新事实对齐（可能已退出结案、也可能已补完结案），请刷新后重试', {
      reconciled: true,
      state: 'unknown',
    });
  }
  const after = afterRead.state === 'found' ? afterRead.claim : null;
  const postAfterRead = await readPostStrict(db, claim.postId);
  if (postAfterRead.state === 'error') {
    if (write !== null) await abortWrite(db, write.key);
    // 取消本身没落库(确定没写),但对账已经动过帖子:同样要把这次状态变更说出来。
    return fail('internal', '这次取消没有提交。原帖的结案状态已按最新事实对齐（可能已退出结案、也可能已补完结案），请刷新后重试', {
      reconciled: true,
      state: 'unknown',
      claim: after === null ? undefined : claimView(after, false),
    });
  }
  const postAfter = postAfterRead.state === 'found' ? postAfterRead.post : null;
  const view = postAfter !== null && postAfter.ownerOpenId === openid;
  if (after !== null && after.status === 'completed') {
    if (write !== null) await abortWrite(db, write.key);
    // 拒绝 + 已写库(对账把结案补完了):页面不得把它渲染成「未提交 · 需修改」。
    return fail('conflict', '双方已确认交接,这条申请不能再取消', {
      settledByServer: true,
      claim: claimView(after, view),
    });
  }
  if (after === null || after.status !== 'accepted') {
    if (write !== null) await abortWrite(db, write.key);
    return fail('conflict', '申请状态已变化，请刷新后重试', { claim: after === null ? undefined : claimView(after, view) });
  }
  if (postAfter !== null && postAfter.status === 'resolved') {
    const resolvedBy = typeof postAfter.resolvedClaimId === 'string' ? postAfter.resolvedClaimId : '';
    if (resolvedBy === claim.claimId) {
      if (write !== null) await abortWrite(db, write.key);
      return fail('internal', '暂时无法核对交接结果，请稍后重试', { claim: claimView(after, view) });
    }
  }
  return await cancelClaimAfterReconcile(db, openid, after, postAfter, ctx, write);
}

/**
 * 取消申请的主体逻辑(对账之后调用)。
 *
 * **必须把这笔写入记完。** 起点在 `accepted → cancelled` 上直接 `release()`:
 * 取消已经落库,占位却被删掉、回执也没写、业务行上不留编号。于是断线之后
 * `checkWrite(kind: 'review')` 只能按「回执空 / 占位空 / 业务表查不到」回答 `absent`,
 * 页面对一次**已经生效**的取消解锁重试;而带原编号重试又会撞上「状态不是 accepted」
 * 而报 `conflict` —— 用户停在既不能重试、也不能核对的状态上。
 *
 * 条件更新没命中时反过来:**判不出来**。那说明状态在两次读之间变了,这次取消
 * 到底有没有落库无从得知,不能按「没写过」收掉(`abortWrite`),只能 `abandonWrite`
 * 并报未知,让核对按原编号回答。
 */
async function cancelClaimAfterReconcile(
  db: Db,
  openid: string,
  claim: ClaimRecord & { _id: string },
  post: Record<string, unknown> | null,
  ctx: { now: number },
  write: WriteHandoff | null = null,
): Promise<LostFoundResponse> {
  const token = write === null ? '' : write.intent.clientToken;
  const patch: Record<string, unknown> = { status: 'cancelled', version: claim.version + 1, updatedAt: ctx.now };
  if (token !== '') {
    // 业务行留一份操作编号、类型与操作者:三个记账写入全失败时,核对靠它认出这一笔。
    patch.lastWriteToken = token;
    patch.lastWriteKind = 'review';
    patch.lastWriteActorOpenId = openid;
  }
  const updated = await db.collection(CLAIMS).where({ claimId: claim.claimId, status: claim.status, version: claim.version }).update({
    data: patch,
  });
  if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
    // 不确定是否落库:占位留下(带「无法确认」标记),核对据此回答 `unknown`。
    if (write !== null) await abandonWrite(db, write.key);
    return unknownFailure('conflict', '状态已变化，请刷新后重试');
  }
  await releaseSlot(db, slotIdOf(claim.postId, claim.claimantOpenId));
  claim.status = 'cancelled';
  claim.version += 1;
  claim.updatedAt = ctx.now;
  await settlePostAfterClaimClosed(db, claim.postId, ctx.now);
  await record(db, { actorOpenId: openid, action: 'cancelClaim', postId: claim.postId, claimId: claim.claimId, summary: '取消申请' });
  if (write !== null) {
    await completeWrite(db, write.key, write.intent, { postId: claim.postId, claimId: claim.claimId, status: 'cancelled' });
  }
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
  options: { clientToken?: string } = {},
): Promise<LostFoundResponse> {
  const clientToken = typeof options.clientToken === 'string' ? options.clientToken.trim().slice(0, 80) : '';

  // **先校验,再占位,最后才重放或对账。**
  //
  // 起点把 `beginWrite` 放在最前面,于是任何调用者——陌生账号、拿着别的帖子申请编号的
  // 调用——都会先往 `lost_found_write_intents` 写一行占位再被拒。被拒的请求不该留下
  // 任何写入痕迹,更不该占用一个编号:用户随后用同一串编号正常确认时,会被那次失败
  // 尝试留下的占位当成重放或冲突。
  //
  // 校验本身是只读的:帖子在、申请在、申请属于这条帖、调用者是双方、帖子未删除。
  // 判定的完整性仍然交给 `attemptConfirm`(它按最新快照做终态判定),这里只挡
  // 「根本无权问」与「根本不存在」。
  const gate = await handoverGate(db, openid, postId, claimId);
  if (gate !== null) return gate;

  let write: WriteHandoff | null = null;
  if (clientToken !== '') {
    // **`deferCommit`:这一笔的收尾由下面 `finishReplay` 的判定决定。**
    //
    // 确认的重放不只问「这一笔确认落过库没有」,还要问「结案真的收尾了没有」……
    // 帖子可能已被关闭、被别人结案,或双方确认都在而帖子写不进去。起点让
    // `beginWrite` 一命中业务行就 `completeWrite`（落回执 + 删占位）,于是上面那几种
    // 「重放最终报失败」的情形也会留下一条永久回执——页面据此认为已收尾,不再给核对
    // 入口,双方卡在 readonly。延后到 `finishReplay` 返回成功之后再补。
    const begun = await beginWrite(db, 'confirm', openid, clientToken, { postId, claimId }, { now: ctx.now }, { deferCommit: true });
    if (begun.state === 'replay' && begun.receipt !== null) {
      // **先判定,再收尾。** 顺序反过来就是「结果未知也留下永久回执」。
      const replayed = await finishReplay(db, openid, postId, claimId, ctx.now);
      if (replayed.ok === true) {
        // 成功之后才补回执、收占位。三步都幂等:回执已在时不重复写（`backfillReceipt`
        // 先查后写）,占位就地标记再删,重放再跑一遍结果一样。
        const commitIntent: WriteIntent = {
          kind: 'confirm', ownerOpenId: openid, clientToken, postId, claimId, createdAt: ctx.now,
        };
        const result = {
          postId: begun.receipt.postIdResult ?? postId,
          claimId: begun.receipt.claimIdResult ?? claimId,
          status: 'confirmed',
        };
        await settleIntent(db, begun.key, commitIntent, result);
        // 回执要写成**这次收尾的结论**,不能把 `beginWrite` 那份「业务行当时的摘要」
        // 原样铺开:`beginWrite` 看到的 status 可能是结案之前的 `accepted`。
        await backfillReceipt(db, begun.key, { ...commitIntent, ...result, settled: true });
        await releaseIntent(db, begun.key);
      } else {
        // 重放没成功:回执不能落,占位也不能删——这一笔的结果仍是「未知」,
        // 让同编号的后续请求还能再核对一次。
        await abandonWrite(db, begun.key);
      }
      return replayed;
    }
    if (begun.state === 'inflight') {
      return unknownFailure('conflict', '这次确认还在进行中，请稍后刷新核对');
    }
    write = {
      key: begun.key,
      intent: { kind: 'confirm', ownerOpenId: openid, clientToken, postId, claimId, createdAt: ctx.now },
    };
  }

  let lastConflict = false;
  for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt += 1) {
    try {
      // 对账放在校验之后:它只修「有权参与这条交接的人」看到的不一致数据。
      await reconcileSettlement(db, postId, ctx.now + attempt);
      const settled = await attemptConfirm(db, openid, postId, claimId, ctx.now + attempt, clientToken);
      if (settled.kind === 'done') {
        if (write !== null) {
          if (settled.response.ok) {
            await completeWrite(db, write.key, write.intent, { postId, claimId, status: 'confirmed' });
          } else {
            await abortWrite(db, write.key);
          }
        }
        return settled.response;
      }
      lastConflict = true;
    } catch {
      // 写库本身抛错(网络抖动、后端 5xx)也走重试:此时「不知道写没写进去」,
      // 而这两步都是条件更新或幂等推进,重读一次就能自己收敛。
      lastConflict = true;
    }
  }
  // 重试用尽:结果不明。占位保留,让后续同编号请求看到 `inflight`(不得解锁重试)。
  if (lastConflict) return unknownFailure('conflict', '状态已变化，请刷新后重试');
  return unknownFailure('conflict', '确认没有完成，请刷新后重试');
}

/**
 * 带原编号重试命中「重放」时的收尾。
 *
 * 为什么重放不能只回 `ok`:`beginWrite` 判成重放,只说明**这一笔确认本身**已经落库
 * (回执在、或占位被就地标成已提交),不说明**结案**已经收尾。确认路径上「写自己半个
 * 时间戳 → 写帖子 → 写申请 → 关掉同帖其它申请 → 释放槽位」是五段独立的条件更新,
 * 任何一段之后中断都会留下缺口:
 *
 * - 帖子已 resolved、赢家还没 completed → 结案事实要补到申请上;
 * - 赢家已 completed、帖子还没跟上 → 结案事实要补到帖子上;
 * - 赢家已 completed、同帖其它 `accepted` 还开着 → 两个人的「我的认领」都显示还能交接;
 * - 槽位没清 → 该认领人再也申请不了这条帖。
 *
 * 起点这一支只读一遍申请就返回,于是「响应丢失后重试」这条路把后三个缺口全留下了。
 * 这里按 `attemptConfirm` 的幂等分支同一套动作补齐:先做终态一致校验,再释放槽位、
 * 收掉其它申请。每一步都幂等,重跑不会越修越坏。
 */
async function finishReplay(
  db: Db,
  openid: string,
  postId: string,
  claimId: string,
  now: number,
): Promise<LostFoundResponse> {
  const claimRead = await readClaimStrict(db, claimId);
  if (claimRead.state === 'error') {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }
  if (claimRead.state === 'missing') return fail('not_found', '申请不存在');
  const claim = claimRead.claim;

  // **读帖必须是三态。**
  //
  // 起点用吞异常的两态读:读失败得到 `null`,而下面每一处判定都以 `post !== null`
  // 为前提,于是「帖子已删除 / 已关闭 / 已由别人结案」这些检查全部被跳过,
  // 重放照样可能走到底部返回 `ok({ duplicate: true })` —— 写下一条永久成功的回执,
  // 把双方界面一起卡在 readonly 上。读不到就如实报未知。
  const postRead = await readPostStrict(db, postId);
  if (postRead.state === 'error') {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }
  if (postRead.state === 'missing') return fail('not_found', '帖子不存在');
  const post = postRead.post;
  const isOwner = post.ownerOpenId === openid;
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';

  // 帖子已删除 / 已关闭:这条交接不可能结案,重放不得报成功。
  if (post.deleted === true || post.status === 'closed') {
    return fail('conflict', '帖子状态已变化，请刷新后重试', { claim: claimView(claim, isOwner) });
  }
  // 帖子已由**另一条**申请结案:本条是输家。按 `attemptConfirm` 的落败分支同一套动作
  // 收尾——把本条收成 `cancelled`、释放它的槽位——然后如实报冲突。
  // 起点在这里直接 `ok`,输家带原编号重试就会一直看到「成功」,申请却永远停在 accepted。
  if (post.status === 'resolved' && resolvedClaimId !== '' && resolvedClaimId !== claimId) {
    await closeLosingClaim(db, claimId, claim.version, now);
    await releaseSlot(db, slotIdOf(postId, claim.claimantOpenId));
    const latest = await readClaim(db, claimId);
    return fail('conflict', '帖子已由另一条申请结案', {
      // **这次拒绝同时写了库。** 上面两步把本条收成终态、释放了槽位——页面据此
      // 刷新终态并解锁,而不是把它渲染成「未提交 · 需修改」。
      settledByServer: true,
      claim: claimView(latest ?? claim, isOwner),
    });
  }

  // 重放时可能停在两种缺口上,两种都要在这里补齐:
  // - 双方确认都在、申请还 accepted、帖子还没跟上 → 由 `completeSettlementFromClaim` 补完;
  // - 帖子与申请已经不一致(谁先谁后都可能)→ 由 `reconcileSettlement` 双向对齐。
  // 两个动作都幂等:已经对齐时什么也不做。
  //
  // **补完的结果必须看。** 起点两个返回值都丢了,于是「补完失败」与「补完了」在下面
  // 完全一样——只要申请没变成 completed 就走到 `ok({ duplicate: true })`。
  // 那是一条**永久成功的回执**:页面据此认为这次确认已经收尾,不再给核对入口,
  // 而库里双方确认都在、帖子却没结案,两侧都停在 readonly。
  let settlementFailed = false;
  if (claim.status === 'accepted' && settledInFact(claim)) {
    const completed = await completeSettlementFromClaim(db, claim, now);
    if (!completed) settlementFailed = true;
  }
  const reconciled = await reconcileSettlement(db, postId, now);
  if (reconciled !== true) settlementFailed = true;

  // **对账之后必须重读,而且必须是三态读。**
  //
  // 上面那一轮用的是刚进门时读到的 `claim` / `post`。对账是会改库的:它可能把
  // 「单方确认 + 假 resolved」退回 `verifying`、也可能补完一次结案。拿对账**之前**
  // 的快照做判定,两种错都会出:
  // - 假 resolved 已被退回,却仍按旧快照判成「帖子已结案」→ 单方确认重放被误报冲突;
  // - 并发间帖子被关闭/被别人结案,旧快照还是「活跃」→ 重放假成功 `ok`。
  //
  // 两态读同样不行:一次瞬时读失败会被吞成 `null`,于是这里给出确定性的
  // 「申请不存在」——可它明明还在。读不到就如实报未知。
  const claimAfter = await readClaimStrict(db, claimId);
  if (claimAfter.state === 'error') {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }
  if (claimAfter.state === 'missing') return fail('not_found', '申请不存在');
  let fresh = claimAfter.claim;

  const postAfterRead = await readPostStrict(db, postId);
  if (postAfterRead.state === 'error') {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }
  if (postAfterRead.state === 'missing') return fail('not_found', '帖子不存在');
  const latestPost = postAfterRead.post;

  // **对账之后才出现的「帖子已由另一条申请结案」也要收尾。**
  //
  // 进门时的快照是 `verifying`,并发间另一条申请结案了:这一态只在重读之后可见。
  // 按 `attemptConfirm` 的落败分支同一套动作把本条收成 `cancelled`、释放槽位,
  // 否则输家永远停在 accepted——「我的认领」里它一直显示还能交接。
  const latestResolvedBy = typeof latestPost.resolvedClaimId === 'string' ? latestPost.resolvedClaimId : '';
  if (latestPost.status === 'resolved' && latestResolvedBy !== '' && latestResolvedBy !== claimId) {
    await closeLosingClaim(db, claimId, fresh.version, now);
    await releaseSlot(db, slotIdOf(postId, fresh.claimantOpenId));
    const loser = await readClaim(db, claimId);
    return fail('conflict', '帖子已由另一条申请结案', {
      // 这一支同样写了库(收终态 + 释槽位):不带标记,页面会把一次已经生效的
      // 状态变更说成「内容确定没写库」。
      settledByServer: true,
      claim: claimView(loser ?? fresh, isOwner),
    });
  }

  // 并发间另一方把确认时间戳也落下来了:此刻「双方确认都在」是**新事实**,
  // 上面那轮补完发生在它之前,可能什么都没做。补跑一次,再按最新状态重读。
  //
  // 少了这一步会误报「这次确认没有生效」:申请是 `accepted + settledInFact`,
  // 而 `reconcileSettlement` 因为帖子仍 `verifying` 返 `true`(settlementFailed
  // 为 false),旧代码落到下面那句确定性 conflict —— 可事实已经成立,只差补完。
  if (fresh.status === 'accepted' && settledInFact(fresh)) {
    const completed = await completeSettlementFromClaim(db, fresh, now);
    if (!completed) settlementFailed = true;
    const reread = await readClaimStrict(db, claimId);
    if (reread.state === 'error') {
      return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
    }
    if (reread.state === 'missing') return fail('not_found', '申请不存在');
    fresh = reread.claim;
  }

  // 双方确认都在、却没能补完结案:如实报未知,让用户重试核对。
  // 这里**绝不能**返回 `ok`——那会把一个「事实成立但没落地」的中间态写成永久成功。
  if (fresh.status === 'accepted' && settledInFact(fresh) && settlementFailed) {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }

  if (fresh.status !== 'completed') {
    // 还没结案:两种可能,必须分开。
    //
    // 1. 正常单方确认的重放（申请 accepted、帖子仍活跃、只有本侧确认过）:
    //    这次重放没有新事实可写,如实返回当前视图并标 `duplicate` 是对的;
    // 2. 其它一切（申请已 cancelled/rejected、帖子已关闭/已删除/被别人结案）:
    //    这次重放**没有赢**,不能报成功。
    //
    // 活跃度的判据一律取自**对账之后**的 `latestPost`,不再用进门时那份快照。
    const singleSideConfirmed = fresh.status === 'accepted' && !settledInFact(fresh);
    const postStillActive = latestPost.deleted !== true
      && latestPost.status !== 'closed'
      && latestPost.status !== 'resolved';
    if (!singleSideConfirmed || !postStillActive) {
      // 这一支在单线程流程里走不到:帖子已关闭/已删除在进门时就被上面那张脸挡住了。
      // 只有并发窗口——进门快照还活跃、对账后重读才发现帖子已被关闭——才会落到这里。
      // 那种情形下这一轮**一次也没写成功**(对账对已关闭的帖子没有可写对象),
      // 所以如实说「没有生效」是对的,不能再加 `settledByServer`/`reconciled`:
      // 那会把一次确定没写库的拒绝说成「库已变」,比原来的措辞更假。
      return fail('conflict', '这次确认没有生效，请刷新后重试', { claim: claimView(fresh, isOwner) });
    }
    return ok({ claim: claimView(fresh, isOwner), duplicate: true });
  }

  // 终态一致校验:帖子必须承认本申请是唯一结案申请(必要时补齐)。
  const settled = await settleClaimConsistency(db, postId, claimId, now);
  if (settled.transient === true) {
    return unknownFailure('internal', '暂时无法核对交接结果，请稍后重试');
  }
  if (!settled.consistent) {
    const latest = await readClaim(db, claimId);
    // **「没有结案」是假的:走到这里 `fresh.status` 已经是 `completed`。**
    // 真实情形是「申请结案了,帖子没记下它」——`settleClaimConsistency` 试过补齐
    // 却补不上(帖子已 suspended/closed,或版本被别人改过)。
    // 这一轮同样**一次也没写成功**,所以不加 `settledByServer`/`reconciled`;
    // 页面按「这次没写入 + 状态已变化」重读,才是对用户诚实的说法。
    return fail('conflict', '这条申请已结案，但帖子没记下它，请刷新后重试', {
      claim: claimView(latest ?? fresh, isOwner),
    });
  }
  // 收尾必须也是幂等的:该关的关掉、已关的跳过。
  // 重放是「槽位/同帖收尾失败」唯一的可验证恢复路径,所以缺口也要如实带出。
  await releaseSlot(db, slotIdOf(postId, fresh.claimantOpenId));
  const replayPending = await closeOtherClaims(db, postId, claimId, now);
  const settledClaim = await readClaim(db, claimId);
  return ok(withPendingCloseout(
    { claim: claimView(settledClaim ?? fresh, isOwner), duplicate: true },
    replayPending,
  ));
}

/**
 * 确认交接的前置校验:只读,不写库。
 *
 * 返回 `null` 表示「有权参与、且确实存在」,可以进入对账与推进;
 * 返回响应表示必须直接拒绝,且此时**一次写库都没发生**。
 *
 * 三类拒绝分得很细,是因为它们的处理完全不同:
 * - `not_found`:申请不存在、或申请的帖子对不上——重试没用,得回列表;
 * - `forbidden`:帖子在、申请在,但你不是双方——重试也没用,别让它改数据;
 * - `conflict`:帖子已删除/已关闭——状态变了,刷新才看得到真相。
 */
async function handoverGate(
  db: Db,
  openid: string,
  postId: string,
  claimId: string,
): Promise<LostFoundResponse | null> {
  if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') {
    return fail('invalid_request', '缺少帖子或申请编号');
  }
  const claimRead = await readClaimStrict(db, claimId);
  if (claimRead.state === 'error') return fail('internal', '暂时无法读取这条申请，请稍后重试');
  if (claimRead.state === 'missing') return fail('not_found', '申请不存在');
  const claim = claimRead.claim;
  if (claim.postId !== postId) return fail('not_found', '申请不存在');

  const postRead = await readPostStrict(db, postId);
  if (postRead.state === 'error') return fail('internal', '暂时无法核对交接结果，请稍后重试');
  if (postRead.state === 'missing') return fail('not_found', '帖子不存在');
  const post = postRead.post;
  if (post.deleted === true) return fail('conflict', '帖子已被删除，请刷新后重试');

  const isOwner = post.ownerOpenId === openid;
  if (claim.claimantOpenId !== openid && !isOwner) {
    return fail('forbidden', '只有申请双方可以确认交接');
  }
  return null;
}

/**
 * 单次确认尝试。
 *
 * 返回 `retry` 表示「这次没成,但重读后值得再试」——条件更新没命中、或中途某步写失败
 * 都属于这一类;返回 `done` 则带上最终响应。
 *
 * `writeToken` 只是顺便把操作编号写进业务行,让「两个记账写入都失败」时核对仍有依据;
 * 它不参与任何状态判定,空串表示这次调用没带编号。
 */
async function attemptConfirm(
  db: Db,
  openid: string,
  postId: string,
  claimId: string,
  now: number,
  writeToken = '',
): Promise<{ kind: 'done'; response: LostFoundResponse } | { kind: 'retry' }> {
  // 入口读申请也必须是三态读:两态读把瞬时失败吞成 `null`,这次确认就会以
  // `not_found` 收场——调用方随后 `abortWrite` 删掉占位,而这个编号其实还能成功。
  const claimRead = await readClaimStrict(db, claimId);
  if (claimRead.state === 'error') return { kind: 'retry' };
  if (claimRead.state === 'missing') return { kind: 'done', response: fail('not_found', '申请不存在') };
  const claim = claimRead.claim;
  if (claim.postId !== postId) {
    return { kind: 'done', response: fail('not_found', '申请不存在') };
  }
  const postRead = await readPostStrict(db, postId);
  // 读失败不是「帖子不存在」:那会让这次确认以 `not_found` 收场,而它其实还有机会成功。
  if (postRead.state === 'error') return { kind: 'retry' };
  if (postRead.state === 'missing') return { kind: 'done', response: fail('not_found', '帖子不存在') };
  const post = postRead.post;
  const isOwner = post.ownerOpenId === openid;
  if (claim.claimantOpenId !== openid && !isOwner) {
    return { kind: 'done', response: fail('forbidden', '只有申请双方可以确认交接') };
  }

  // 幂等也须先鉴权；认领人重试仍只得到认领人视图。
  if (claim.status === 'completed') {
    // 只有「本申请就是帖子的唯一结案申请」才算终态一致。
    // 帖子结案时会把其它已通过申请关掉,这里若发现自己是其中一条,不得返回成功。
    const settled = await settleClaimConsistency(db, postId, claimId, now);
    if (settled.transient === true) {
      // 读/写失败不是「帖子由别人结案」:如实报未知,让调用方按原编号核对。
      return { kind: 'done', response: unknownFailure('internal', '暂时无法核对交接结果，请稍后重试') };
    }
    if (!settled.consistent) {
      const latest = await readClaim(db, claimId);
      // 与 `finishReplay` 末尾那一支同一件事、同一句话:申请**已经**结案(`completed`),
      // 只是帖子没记下它。原来说「这条申请没有结案」直接与库内状态相反,
      // 用户会以为是自己的确认没成功,再去点一次——而这次确认其实早就落库了。
      // 这一轮一次也没写成功,所以不带 `settledByServer`/`reconciled`。
      return { kind: 'done', response: fail('conflict', '这条申请已结案，但帖子没记下它，请刷新后重试', { claim: claimView(latest ?? claim, isOwner) }) };
    }
    // **收尾必须也是幂等的。**
    //
    // 结案当下会顺手关掉同帖其它申请,那一步可能没跑完就被中断(响应丢失、进程退出、
    // `closeOtherClaims` 单条失败)。重试走的是这条「申请已 completed」的幂等分支,
    // 如果这里只核对「帖子是否承认本申请」,同帖另一条 `accepted` 就永远停在「已通过」
    // ——两个人各自的「我的认领」都显示还能交接,而结案其实已经完成了。
    // 所以每次走到这里都重跑一次收尾:它幂等,该关的关掉、已关的跳过。
    await releaseSlot(db, slotIdOf(postId, claim.claimantOpenId));
    const pendingCloseout = await closeOtherClaims(db, postId, claimId, now);
    const settledClaim = await readClaim(db, claimId);
    return {
      kind: 'done',
      response: ok(withPendingCloseout({ claim: claimView(settledClaim ?? claim, isOwner) }, pendingCloseout)),
    };
  }
  if (claim.status !== 'accepted') {
    // 帖子已由别的申请结案时,这条申请会被关成 cancelled:如实告知,不返回成功。
    //
    // **这一支才是结案当下最常见的落败路径**:赢家结案时 `closeOtherClaims` 已经把本条
    // 收成 `cancelled`,于是输家下一次确认在这里就被拦住。输家的申请已经是终态(库确实
    // 变了),所以响应要带 `settledByServer`:页面据此刷新终态并解锁,而不是把它渲染成
    // 「未提交 · 需修改」。槽位在这里也补释放一次——赢家那一步可能没跑完。
    const postNow = await readPost(db, postId);
    if (postNow !== null && postNow.status === 'resolved') {
      await releaseSlot(db, slotIdOf(postId, claim.claimantOpenId));
      const latest = await readClaim(db, claimId);
      return {
        kind: 'done',
        response: fail('conflict', '帖子已由另一条申请结案', {
          settledByServer: true,
          claim: claimView(latest ?? claim, isOwner),
        }),
      };
    }
    return { kind: 'done', response: fail('conflict', '只有已通过的申请可以确认交接') };
  }
  // 帖子已关闭/已删除时,确认必须被拒——否则关闭与确认会两边都成功。
  // resolved 不在拒绝之列:那是「申请还没跟上」的中断态,由下面几步补齐。
  if (post.deleted === true) {
    return { kind: 'done', response: fail('conflict', '帖子已被删除，请刷新后重试') };
  }
  if (!isPostActive(post.status as never) && post.status !== 'resolved') {
    return { kind: 'done', response: fail('conflict', '帖子状态已变化，请刷新后重试') };
  }
  // 帖子已被另一条申请结案:本条不得再往前走。
  const alreadyResolvedBy = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (alreadyResolvedBy !== '' && alreadyResolvedBy !== claimId) {
    // **这是「落败」的另一个入口,处理必须与抢名额失败那一刻完全一致。**
    // 帖子在进门之前就已经由别人结案:本条要收成终态、槽位要释放,否则该认领人
    // 再也申请不了这条帖,而他的申请已是终态、页面没有任何入口能自愈。
    await closeLosingClaim(db, claimId, claim.version, now);
    await releaseSlot(db, slotIdOf(postId, claim.claimantOpenId));
    const losing = await readClaim(db, claimId);
    return {
      kind: 'done',
      response: fail('conflict', '帖子已由另一条申请结案', {
        settledByServer: true,
        claim: claimView(losing ?? claim, isOwner),
      }),
    };
  }

  // 同一方重复确认:已写过就不再写,保持时间戳与版本不变(幂等重放)。
  const alreadyConfirmed = isOwner ? claim.ownerConfirmedAt !== null : claim.claimantConfirmedAt !== null;
  let current = claim;
  if (!alreadyConfirmed) {
    const patch: Record<string, unknown> = { version: claim.version + 1, updatedAt: now };
    if (isOwner) patch.ownerConfirmedAt = now;
    else patch.claimantConfirmedAt = now;
    if (writeToken !== '') {
      // 本侧确认也是一次写入:编号**记在本侧自己的字段上**,不写共享的那个。
      //
      // 双方确认是两笔独立写入,却只有一个 `lastWriteToken` 位置。用它记,
      // A 确认之后 B 再确认就会把 A 的编号覆盖掉——A 那一笔的确认时间戳还在库里,
      // 可业务表上再也找不到它的编号,核对只能报 `unknown`。分字段之后,
      // 两笔各自的编号互不覆盖,后续操作也不会抹掉前一笔的结果。
      if (isOwner) patch.ownerConfirmToken = writeToken;
      else patch.claimantConfirmToken = writeToken;
    }
    const updated = await db.collection(CLAIMS).where({ claimId, status: 'accepted', version: claim.version }).update({ data: patch });
    if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
      // 另一个请求先写了:重读后再判定,不拿旧快照下结论。
      return { kind: 'retry' };
    }
    // **本侧时间戳已经写进去了**,这次读失败绝不能收敛成 `not_found`:外层会据此
    // `abortWrite` 删掉占位,而库里那一笔确认其实已经生效——占位一删,同编号的核对
    // 与重试就都失去依据。读不到就当「这次没判出来」,走重试。
    const freshRead = await readClaimStrict(db, claimId);
    if (freshRead.state === 'error') return { kind: 'retry' };
    if (freshRead.state === 'missing') return { kind: 'done', response: fail('not_found', '申请不存在') };
    current = freshRead.claim;
  }

  const bothConfirmed = current.ownerConfirmedAt !== null && current.claimantConfirmedAt !== null;
  if (!bothConfirmed) {
    await record(db, { actorOpenId: openid, action: 'confirmHandover', postId, claimId, summary: '单方确认交接' });
    return { kind: 'done', response: ok({ claim: claimView(current, isOwner) }) };
  }

  // 双方都确认了:**先把「唯一结案申请」写到帖子上,再收尾申请与其它申请**。
  //
  // 顺序为什么是帖子先行:帖子上的 `resolvedClaimId` 是「谁结案」的唯一权威事实。
  // 先写它,并发双方只有一个能命中条件更新(status 仍活跃 + 无 resolvedClaimId),
  // 另一个立刻知道结案名额被占,不会各自把自己写成 completed。
  // 「申请先完成」的旧顺序在多条已通过申请下会产出两条 completed——一帖结案两次。
  const claimed = await db.collection(POSTS).where({
    postId, status: 'verifying', version: post.version,
  }).update({
    data: { status: 'resolved', resolvedClaimId: claimId, version: (post.version as number) + 1, updatedAt: now },
  });
  let ownsClose = claimed !== undefined && claimed.stats !== undefined && claimed.stats.updated === 1;

  if (!ownsClose) {
    // 没抢到:重读帖子,看看是不是自己已经结过(中断重试),还是被别人抢了。
    const latestPost = await readPost(db, postId);
    const resolvedBy = latestPost !== null && typeof latestPost.resolvedClaimId === 'string' ? latestPost.resolvedClaimId : '';
    if (latestPost !== null && latestPost.status === 'resolved' && resolvedBy === claimId) {
      ownsClose = true;
    } else if (latestPost !== null && latestPost.status === 'resolved') {
      // 被别人结案:本条申请收成 cancelled,不同步成 completed。
      //
      // **槽位与标记都不能省。** 只收申请不释槽位,该认领人从此再也申请不了这条帖——
      // 而他的申请已是终态,页面没有任何入口能自愈。响应也必须表态「这次拒绝同时改了库」:
      // 本条被收成终态是确定事实,页面据此刷新终态并解锁,而不是渲染成「未提交 · 需修改」
      // (那张脸的含义是「内容确定没写库,改完重交」)。
      await closeLosingClaim(db, claimId, current.version, now);
      await releaseSlot(db, slotIdOf(postId, current.claimantOpenId));
      const losing = await readClaim(db, claimId);
      return {
        kind: 'done',
        response: fail('conflict', '帖子已由另一条申请结案', {
          settledByServer: true,
          claim: claimView(losing ?? current, isOwner),
        }),
      };
    } else if (latestPost !== null && (latestPost.deleted === true || latestPost.status === 'closed')) {
      // 关闭/删除赢了:确认必须失败,申请不得 completed。
      return { kind: 'done', response: fail('conflict', '帖子状态已变化，请刷新后重试') };
    } else {
      return { kind: 'retry' };
    }
  }

  // 到这里帖子已由本条申请结案(或早已如此)。现在把申请本身收尾。
  //
  // 条件更新只按 `status` 判定,**不把 version 当条件**:双方并发时,后到的一方可能
  // 刚在自己的半边补写过时间戳(version 变过一次),拿旧 version 做条件会命中 0 行,
  // 于是留下「帖子已结案、申请还是 accepted」——那一态要等 `reconcileSettlement` 才修。
  // 这里能一次做完就不留给下一轮。
  const completed = await db.collection(CLAIMS).where({ claimId, status: 'accepted' }).update({
    data: {
      status: 'completed',
      version: current.version + 1,
      updatedAt: now,
      // 业务行上留本侧的编号(不是共享字段),核对据此认出这次确认落过库。
      ...(writeToken === '' ? {} : (isOwner ? { ownerConfirmToken: writeToken } : { claimantConfirmToken: writeToken })),
    },
  });
  const completedNow = completed !== undefined && completed.stats !== undefined && completed.stats.updated === 1;
  if (!completedNow) {
    // 申请已经不在 accepted(可能上次已写成 completed):重读确认,不行就重试。
    const settledClaim = await readClaim(db, claimId);
    if (settledClaim === null || settledClaim.status !== 'completed') return { kind: 'retry' };
  }

  await releaseSlot(db, slotIdOf(postId, current.claimantOpenId));
  // 同帖其它已通过/待处理申请一并关闭:一帖只对应一条结案申请。
  // 没收掉的要在响应里如实带出——见 `closeOtherClaims` 的返回值说明。
  const pendingCloseout = await closeOtherClaims(db, postId, claimId, now);
  const finalClaim = await readClaim(db, claimId);
  await record(db, { actorOpenId: openid, action: 'confirmHandover', postId, claimId, summary: '双方确认,结案' });
  return {
    kind: 'done',
    response: ok(withPendingCloseout({ claim: claimView(finalClaim ?? current, isOwner) }, pendingCloseout)),
  };
}

/** 落败申请收成 cancelled(条件更新,不覆盖别的终态)。 */
async function closeLosingClaim(db: Db, claimId: string, version: number, now: number): Promise<void> {
  try {
    await db.collection(CLAIMS).where({ claimId, status: 'accepted', version }).update({
      data: { status: 'cancelled', version: version + 1, updatedAt: now },
    });
  } catch {
    // 收尾失败由下一次请求或后台清理补;不改变本次返回(调用方已经拿到 conflict)。
  }
}

/** 把「还没收掉的同帖申请」挂进成功响应(`pendingCloseout`),空清单不出现。 */
function withPendingCloseout(
  data: Record<string, unknown>,
  pendingCloseout: string[],
): Record<string, unknown> {
  if (pendingCloseout.length === 0) return data;
  return { ...data, pendingCloseout };
}

/**
 * 一帖只对应一条结案申请。
 *
 * 结案名额被某条申请拿下后,同帖其它仍在流转的申请必须一起收成 `cancelled`——
 * 否则它们会一直停在 `accepted`,既让人以为还能交接,又可能被再次推进成第二条 completed。
 *
 * **返回没收掉的申请编号。** 每一步都是条件更新,可能命中 0 行(同秒被别人改过版本),
 * 也可能抛错;把「收尾缺口」吞掉,结案响应就会与库内实况不一致:帖子已结案、另一条申请
 * 仍显示「已通过」,双方界面都以为还能交接。调用方把这份清单写进响应(`pendingCloseout`),
 * 于是「还没收掉」这件事可观察、可复验;下次带原编号重放会再收一遍(幂等)。
 */
async function closeOtherClaims(db: Db, postId: string, winnerClaimId: string, now: number): Promise<string[]> {
  let rows: (ClaimRecord & { _id: string })[] = [];
  try {
    const result = await db.collection(CLAIMS).where({ postId }).get();
    rows = result.data as (ClaimRecord & { _id: string })[];
  } catch {
    // 连读都失败:这一轮一条也没收,但「谁还没收」同样判不出来——不谎报缺口,
    // 下一次重放会把这件事重做一遍。
    return [];
  }
  const pending: string[] = [];
  for (const row of rows) {
    if (row.claimId === winnerClaimId) continue;
    if (!isClaimActive(row.status)) continue;
    try {
      const closed = await db.collection(CLAIMS).where({ claimId: row.claimId, status: row.status, version: row.version }).update({
        data: { status: 'cancelled', reviewerNote: '帖子已由另一条申请结案', version: row.version + 1, updatedAt: now },
      });
      if (closed === undefined || closed.stats === undefined || closed.stats.updated !== 1) {
        // 命中 0 行:这一条没被收掉,如实记账,不当成功。
        pending.push(row.claimId);
      }
    } catch {
      // 单条收尾失败不阻断结案本身,但必须出现在缺口清单里。
      pending.push(row.claimId);
    }
    await releaseSlot(db, slotIdOf(postId, row.claimantOpenId));
  }
  return pending;
}

/**
 * 终态一致校验(幂等路径用):申请已 completed 时,帖子必须承认它就是唯一结案申请。
 *
 * 历史数据里可能出现「申请 completed、帖子没记 resolvedClaimId」——那是旧实现留下的,
 * 这里补齐(而不是报错),让重试能自愈。反过来「帖子记的是别的申请」则不一致,
 * 调用方必须返回冲突,不能返回成功。
 *
 * **返回值必须区分三种结论**,否则调用方会把一次抖动说成业务结论:
 * - `consistent: true`——帖子确实承认本申请结案(必要时已补齐);
 * - `consistent: false`——**确定**不一致(帖子已删/已关/记的是别的申请/状态不可迁移);
 * - `transient: true`——这次没判出来(读失败、写异常、条件更新命中 0 行)。
 *   调用方据此报 `unknownFailure('internal', …)`,而不是「帖子已由另一条申请结案」。
 */
interface ConsistencyResult {
  consistent: boolean;
  transient?: boolean;
}

async function settleClaimConsistency(
  db: Db,
  postId: string,
  claimId: string,
  now: number,
): Promise<ConsistencyResult> {
  const read = await readPostStrict(db, postId);
  // 读失败与「帖子不承认本条」是两件事:前者是「这次没判出来」,调用方必须报未知,
  // 而不是断言「帖子已由另一条申请结案」——那会把一次数据库抖动说成一个业务结论。
  if (read.state === 'error') return { consistent: false, transient: true };
  if (read.state === 'missing') return { consistent: false };
  const post = read.post;
  const resolvedBy = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (post.status === 'resolved' && resolvedBy === claimId) return { consistent: true };
  if (post.status === 'closed' || post.deleted === true) return { consistent: false };
  if (resolvedBy !== '' && resolvedBy !== claimId) return { consistent: false };

  // 申请已 completed 但帖子还没记:补齐结案事实。
  if (post.status === 'resolved' && resolvedBy === '') {
    try {
      const updated = await db.collection(POSTS).where({ postId, status: 'resolved', version: post.version }).update({
        data: { resolvedClaimId: claimId, version: (post.version as number) + 1, updatedAt: now },
      });
      // **命中 0 行同样是「没修好」。** 起点不看 `stats.updated`,于是别人先改了版本、
      // 这次补写根本没发生时,调用方拿到 `consistent: true` 并返回成功——库里却仍是
      // 「帖子 resolved 但没有结案申请」,一个谁都不认的空事实。
      if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) {
        return { consistent: false, transient: true };
      }
      return { consistent: true };
    } catch {
      return { consistent: false, transient: true };
    }
  }
  if (canTransitionPost(post.status as never, 'resolved')) {
    const written = await ensurePostResolved(db, postId, claimId, now);
    if (written === false) return { consistent: false, transient: true };
    return { consistent: true };
  }
  return { consistent: false };
}

/**
 * 把帖子推到 resolved 并记下唯一结案申请;已是「由同一申请结案」时是幂等成功。
 *
 * 单独成函数,是因为它有两个调用点:结案当下,以及「申请已 completed 但帖子没推进」
 * 的重试路径。后者是中断恢复的关键——不补齐就永久停在「申请结案、帖子还待核验」。
 *
 * 写库异常一律收敛成 `false`:这个函数的返回值就是「结案事实有没有真的落到帖子上」,
 * 让异常直接冒出去会把「没落上」和「已经落上但响应丢了」变成两种不可区分的形状,
 * 调用方(取消入口)就无从判断该不该继续。
 */
async function ensurePostResolved(db: Db, postId: string, claimId: string, now: number): Promise<boolean> {
  // **读帖必须是三态。** 两态读把「读失败」和「帖子不存在」都变成 `null`,调用方
  // 于是分不清「这次没判出来」与「确定推不动」,一次数据库抖动会被说成
  // 「帖子已由另一条申请结案」。
  const read = await readPostStrict(db, postId);
  if (read.state === 'error') return false;
  if (read.state === 'missing') return false;
  const post = read.post;
  const resolvedBy = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (post.status === 'resolved' && resolvedBy === claimId) return true;
  if (post.status === 'resolved' && resolvedBy !== '') return false;
  if (post.deleted === true) return false;
  if (!canTransitionPost(post.status as never, 'resolved')) return false;
  try {
    const updated = await db.collection(POSTS).where({ postId, status: post.status, version: post.version }).update({
      data: { status: 'resolved', resolvedClaimId: claimId, version: (post.version as number) + 1, updatedAt: now },
    });
    if (updated === undefined || updated.stats === undefined || updated.stats.updated !== 1) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * 我的认领:认领人重新进入时的稳定入口(设计 27 屏,修阶段一 D1)。
 *
 * 只返回本人申请;核验回答原文不回声(服务端投影为空),帖子只带标题/状态/类别三个
 * 公开字段,便于列表直接渲染。终态申请保留在列表里,否则用户会以为申请丢了。
 */
/**
 * 可恢复的确认操作（设计 23 屏态 ④′ / 27 屏态 C③ 的服务端依据）。
 *
 * 为什么必须由服务端给：半结案的收敛只能**带原编号**重放 `confirmHandover`。编号原本只活在
 * 页面内存里（`clientToken` / `pendingWrite`），退出重进就没了——「补完结案」按钮还在，
 * 点了却读不到编号，一次服务端调用都发不出去，申请永远停在 `accepted`、帖子永远停在
 * `verifying`。所以恢复项按「本侧」从业务行上认回来：
 *
 * - 认领人：编号在 `claimantConfirmToken`；
 * - 帖主：编号在 `ownerConfirmToken`（申请行不记帖主，归属回查帖子的 `ownerOpenId`）。
 *
 * 这就是「每次恢复都绑定**原操作类型、编号、帖子和申请**」——四项一起给，页面既不能拿它
 * 去凑另一次操作，也不能换个新编号当成新的一次确认（那会撞「本侧已确认」的幂等分支，
 * 看着像成功却什么都不推进，且原编号从此再也查不到）。
 *
 * **只报真正可补完的那一态**：申请 `accepted`、双方确认都在、帖子还没由本条结案。
 * 单方确认的正常态**不**出现——那种态本来就该等对方，给了「补完」入口会让每次正常确认
 * 都多点一次核对。
 *
 * 只读：这里一次写库都没有。收敛仍然只走带原编号的 `confirmHandover` 重放。
 */
export async function listPendingRecoveries(db: Db, openid: string): Promise<LostFoundResponse> {
  if (typeof openid !== 'string' || openid.trim() === '') return fail('forbidden', '无法取得用户身份');

  // 认领人视角：自己名下的申请；帖主视角：自己帖子下的申请。两条都要取，按侧投影。
  const mineAsClaimant = await db.collection(CLAIMS).where({ claimantOpenId: openid }).get()
    .then((result: { data: unknown }) => result.data as (ClaimRecord & { _id: string })[])
    .catch(() => null);
  const mineAsOwner = await db.collection(POSTS).where({ ownerOpenId: openid }).get()
    .then((result: { data: unknown }) => result.data as Record<string, unknown>[])
    .catch(() => null);
  // 读失败与「没有可恢复项」不是一回事：前者会让用户以为结案已经好了。
  if (mineAsClaimant === null || mineAsOwner === null) {
    return fail('internal', '暂时无法读取待补完的确认，请稍后重试');
  }

  const claimsById = new Map<string, ClaimRecord & { _id: string }>();
  for (const claim of mineAsClaimant) claimsById.set(claim.claimId, claim);

  const ownerPosts = new Map<string, Record<string, unknown>>();
  for (const post of mineAsOwner) {
    const postId = typeof post.postId === 'string' ? post.postId : '';
    if (postId === '') continue;
    ownerPosts.set(postId, post);
    // 帖主名下的申请要从帖子里反查：申请行上没有帖主字段。
    const listed = await db.collection(CLAIMS).where({ postId }).get()
      .then((result: { data: unknown }) => result.data as (ClaimRecord & { _id: string })[])
      .catch(() => null);
    if (listed === null) return fail('internal', '暂时无法读取待补完的确认，请稍后重试');
    for (const claim of listed) claimsById.set(claim.claimId, claim);
  }

  const recoveries: Record<string, unknown>[] = [];
  for (const claim of claimsById.values()) {
    if (claim.status !== 'accepted') continue;
    // **单方确认不是半结案**：结案本来就还没到最后一步，不该长出入口。
    if (!settledInFact(claim)) continue;

    const isClaimant = claim.claimantOpenId === openid;
    // **认领人侧读帖同样必须三态。** 两态读把一次瞬时失败吞成 `null`,这一条就被
    // `continue` 掉——用户拿到的是一份「没有可补完项」的确定性清单,而结案其实还差一步。
    // 读失败就如实报 `internal`,把判断留给下一次。
    let post: Record<string, unknown> | null = ownerPosts.get(claim.postId) ?? null;
    if (post === null) {
      const postRead = await readPostStrict(db, claim.postId);
      if (postRead.state === 'error') return fail('internal', '暂时无法读取待补完的确认，请稍后重试');
      post = postRead.state === 'found' ? postRead.post : null;
    }
    if (post === null || post.deleted === true) continue;
    const isOwner = post.ownerOpenId === openid;
    if (!isClaimant && !isOwner) continue;

    // 帖子已关闭、已由**别人**结案都不是「可补完」:前者这条交接不可能结案,后者是落败
    // （本条会被收成终态,由核对路径回答,不该再给重放入口）。
    //
    // **但「帖子已 resolved 且就是本条结案、申请仍 accepted」是可补完的那一态。**
    // `attemptConfirm` 先写帖子 `resolved + resolvedClaimId=本条`、再写申请 `completed`:
    // 第二步失败时,`checkWrite` 的快照报 `closedOut: false`,而这里若因为
    // `postStatus === 'resolved'` 一律跳过,退出重进就再也恢复不了——恰好是这一态最需要
    // 「补完结案」。所以只按 `resolvedBy` 区分:不是本条才跳过。
    const postStatus = typeof post.status === 'string' ? post.status : '';
    if (postStatus === 'closed') continue;
    const resolvedBy = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
    if (postStatus === 'resolved' && resolvedBy !== claim.claimId) continue;
    if (resolvedBy !== '' && resolvedBy !== claim.claimId) continue;

    const token = isClaimant
      ? (typeof claim.claimantConfirmToken === 'string' ? claim.claimantConfirmToken : '')
      : (typeof claim.ownerConfirmToken === 'string' ? claim.ownerConfirmToken : '');
    // 没有编号就没有可重放的操作：这条不是「可补完」，而是「本侧这一笔没记编号」。
    if (token === '') continue;

    recoveries.push({
      // 四元组：操作类型 / 编号 / 帖子 / 申请，一项都不能少。
      kind: 'confirm',
      clientToken: token,
      postId: claim.postId,
      claimId: claim.claimId,
      side: isClaimant ? 'claimant' : 'owner',
      claimStatus: claim.status,
      postStatus,
      bothConfirmed: true,
    });
  }

  recoveries.sort((a, b) => String(a.claimId).localeCompare(String(b.claimId)));
  return ok({ recoveries });
}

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
