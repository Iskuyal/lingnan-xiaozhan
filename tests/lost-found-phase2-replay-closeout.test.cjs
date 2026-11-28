/**
 * 阶段二收口（第三轮）· 赢家响应丢失后带 `clientToken` 重试的收尾。
 *
 * **先写红用例，再改实现。** 起点 `e7cf34a` 的两处偏差：
 *
 * 1. **`confirmHandover` 的重放分支不做收尾**。`beginWrite` 命中回执（或业务表兜底）
 *    走上 `begun.state === 'replay'` 时，代码读一遍申请、直接 `ok({ claim, duplicate })`。
 *    可「重放」只说明**这一笔确认本身**已经落库，不说明**结案**已经收尾：同帖其它
 *    `accepted` 申请可能还停在「已通过」，槽位也可能没清。结果两个人的「我的认领」
 *    都还显示能交接，而帖子其实已经结案。
 * 2. **故障注入桩的 `lose-response` 只对 `add` 生效**。`where.update` / `doc.update`
 *    上的 `mode: 'lose-response'` 会落进 `apply()` 的默认分支，等同「什么都没注入」。
 *    于是「已落库但响应丢了」这条最关键的交错在路上根本没被复现过——用它写的用例
 *    是假绿。
 *
 * 验收口径（对应本轮要求第 3 条）：
 * - 带原 `clientToken` 重试后，同帖其它活跃申请全部收成 `cancelled`、槽位清零；
 * - `lose-response` 在 `where.update` / `doc.update` 上真的「先落库再抛错」；
 * - 首次调用 `ok === false`，重试前其它申请仍是 `accepted`（证明收尾确实发生在重试里）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const OTHER_CLAIMANT = 'openid-claimant-2';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';
const SLOTS = 'lost_found_claim_slots';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);
const claimRow = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);

function postInput(overrides = {}) {
  return {
    type: 'found',
    category: '钥匙',
    title: '在一教捡到一串钥匙',
    description: '蓝色挂绳，共三把，其中一把是车钥匙。',
    timeRange: { start: '2026-11-24', end: '2026-11-25' },
    locationArea: '一教',
    images: [],
    verificationTraits: '挂绳内侧写着两个字',
    agree: true,
    ...overrides,
  };
}

/** 一帖两条 `accepted` 申请（赢家在前），帖主已确认一半。 */
async function seedTwoAccepted(db) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;

  const first = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(first.ok, true, first.message);
  const claimId = first.data.claimId;
  assert.equal((await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW })).ok, true);

  const second = await claims.submitClaim(db, OTHER_CLAIMANT, postId, {
    relation: '代同学认领', evidence: '另一份回答',
  }, { now: NOW });
  assert.equal(second.ok, true, second.message);
  const otherClaimId = second.data.claimId;
  assert.equal((await claims.reviewClaim(db, OWNER, otherClaimId, 'accepted', '', { now: NOW })).ok, true);

  // 帖主先确认一半,让认领人这一笔成为「最后一方确认」。
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  return { postId, claimId, otherClaimId };
}

/**
 * 结案不变量：帖子说的结案申请必须确实已结案；未结案的帖子不得带结案编号。
 * 与 `-final-settlement.test.cjs` 同一口径，这里再写一遍是为了让本文件自洽可读。
 */
function settlementInvariant(stores, postId) {
  const post = postRow(stores, postId);
  if (post === undefined) return { ok: false, why: '帖子不存在' };
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (post.status !== 'resolved') {
    if (resolvedClaimId !== '') return { ok: false, why: `帖子 ${post.status} 却记着结案申请 ${resolvedClaimId}` };
    return { ok: true, why: '' };
  }
  if (resolvedClaimId === '') return { ok: false, why: '帖子已结案但没有记下结案申请' };
  const settled = claimRow(stores, resolvedClaimId);
  if (settled === undefined) return { ok: false, why: `结案申请 ${resolvedClaimId} 不存在` };
  if (settled.status !== 'completed') {
    return { ok: false, why: `帖子宣布由 ${resolvedClaimId} 结案,但该申请状态是 ${settled.status}` };
  }
  return { ok: true, why: '' };
}

function assertInvariant(stores, postId, label) {
  const state = settlementInvariant(stores, postId);
  assert.equal(state.ok, true, `${label}: ${state.why}`);
}

/** 该帖该人还有没有活跃槽位（`_id` 唯一性占位）。 */
function slotRowsOf(stores, postId) {
  return rows(stores, SLOTS).filter((row) => row.postId === postId);
}

// ---------------------------------------------------------------------------
// 0. 故障注入桩本身:lose-response 在 update 上必须真的先落库再抛错
// ---------------------------------------------------------------------------

test('故障桩：where.update 上的 lose-response 必须真的写进库,再把响应换成异常', async () => {
  const { db, stores } = createDb();
  await db.collection(POSTS).add({ data: { _id: 'post-x', postId: 'post-x', status: 'open' } });

  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'where.update', mode: 'lose-response' });
  let thrown = null;
  try {
    await db.collection(POSTS).where({ postId: 'post-x' }).update({ data: { status: 'verifying' } });
  } catch (error) {
    thrown = error;
  }
  faults.restore();

  assert.notEqual(thrown, null, 'lose-response 必须抛异常,否则「响应丢失」根本没被模拟');
  assert.equal(postRow(stores, 'post-x').status, 'verifying', '抛异常之前必须已经落库');
});

test('故障桩：doc.update 上的 lose-response 同样先落库再抛错', async () => {
  const { db, stores } = createDb();
  await db.collection(POSTS).add({ data: { _id: 'post-y', postId: 'post-y', status: 'open' } });

  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'doc.update', mode: 'lose-response' });
  let thrown = null;
  try {
    await db.collection(POSTS).doc('post-y').update({ data: { status: 'closed' } });
  } catch (error) {
    thrown = error;
  }
  faults.restore();

  assert.notEqual(thrown, null, 'lose-response 必须抛异常');
  assert.equal(postRow(stores, 'post-y').status, 'closed', '抛异常之前必须已经落库');
});

// ---------------------------------------------------------------------------
// 1. 真实 lose-response 下,带原编号重试必须完成收尾
// ---------------------------------------------------------------------------

test('响应丢失带编号重试：首次结果未知,重试后 otherClaim 收成 cancelled 且槽位清零', async () => {
  const { db, stores } = createDb();
  const { postId, claimId, otherClaimId } = await seedTwoAccepted(db);
  const token = 'confirm-token-lost-response';

  // 「响应丢失」真实形状:帖子那一步已经写进库(resolved + resolvedClaimId),
  // 但调用方拿不到回执。随后的「把申请写成 completed」那一步也失败,于是本次调用
  // 的四次重试都收不了尾——库里停在「帖子已结案、赢家仍 accepted、另一条仍 accepted」,
  // 正是「赢家完成但收尾没做完」那一态。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    mode: 'lose-response',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  faults.times({
    collection: CLAIMS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'completed',
  }, 99);
  const lost = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();

  assert.equal(lost.ok, false, `首次调用拿不到结果,必须报失败,实际 ok=${lost.ok}`);
  assert.equal(
    rows(stores, CLAIMS).find((row) => row.claimId === otherClaimId).status, 'accepted',
    '前置条件:收尾还没发生,另一条申请仍是已通过',
  );
  assert.equal(postRow(stores, postId).status, 'resolved', '前置条件:帖子的结案那一步其实已经落库');

  // 带原编号重试:这一次响应正常回来。
  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });
  assert.equal(retried.ok, true, `带原编号重试必须能收尾: ${retried.failureClass} ${retried.message}`);

  assert.equal(postRow(stores, postId).status, 'resolved', '帖子必须结案');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId, '结案申请必须是赢家');
  assert.equal(claimRow(stores, claimId).status, 'completed', '赢家必须 completed');
  assert.equal(claimRow(stores, otherClaimId).status, 'cancelled', '同帖其它申请必须收成终态');
  assert.deepEqual(slotRowsOf(stores, postId), [], '两条申请的槽位都必须释放');
  assertInvariant(stores, postId, '带编号重试后');
});

test('响应丢失带编号重试：重放分支也要收尾,不能只回 ok', async () => {
  const { db, stores } = createDb();
  const { postId, claimId, otherClaimId } = await seedTwoAccepted(db);
  const token = 'confirm-token-replay-closeout';

  // 首次调用**成功落库**（回执也写了），但「收尾别的申请」那一步失败并吞掉异常——
  // 于是赢家 completed、回执在、otherClaim 仍 accepted。这正是响应丢失后的库内形状。
  const faults = createFaults(db);
  faults.times({
    collection: CLAIMS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'cancelled',
  }, 99);
  const first = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();

  assert.equal(first.ok, true, first.message);
  assert.equal(claimRow(stores, claimId).status, 'completed', '前置条件:赢家已完成');
  assert.equal(claimRow(stores, otherClaimId).status, 'accepted', '前置条件:收尾还没做成');

  // 带原编号重试:走的是 `beginWrite` 的 `replay` 分支（回执命中）。
  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });
  assert.equal(retried.ok, true, `重放必须仍然报成功: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.duplicate, true, '这是同一次确认的重放');

  assert.equal(
    claimRow(stores, otherClaimId).status, 'cancelled',
    '重放分支必须补做收尾:否则两个人的「我的认领」都显示还能交接',
  );
  assert.deepEqual(slotRowsOf(stores, postId), [], '重放也要把槽位清干净');
  assertInvariant(stores, postId, '重放收尾后');
});

test('重放分支要把未补完的结案补齐：业务行里认出的重放同样要结算', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'confirm-token-replay-settle';

  // 帖子那一步持续失败:双方确认时间戳都写进去了,帖子还停在 verifying,占位也没清。
  // 重试时 `beginWrite` 从**业务行**认出这是重放（`claimantConfirmToken` 命中）——
  // 这条路上如果只回 ok 而不结算,结案就永远落不到帖子上。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  const first = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();
  assert.equal(first.ok, false, '前置条件:帖子没跟上时这次确认不能报成功');
  assert.equal(claimRow(stores, claimId).claimantConfirmedAt !== null, true, '前置条件:认领人那半已落库');

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });
  assert.equal(retried.ok, true, `重试必须能把结案补完: ${retried.failureClass} ${retried.message}`);
  assert.equal(postRow(stores, postId).status, 'resolved', '结案必须补到帖子上');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assertInvariant(stores, postId, '结案补齐后');
});
