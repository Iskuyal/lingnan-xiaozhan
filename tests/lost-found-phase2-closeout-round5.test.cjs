/**
 * 阶段二收口（第五轮 · 最终）· 重放回执时序、对账后三态重读、入口错误降级。
 *
 * **先写红用例，再改实现。** 起点 `cfbcd07` 上有四类缺陷，本文件逐条锁定：
 *
 * 1. **重放分支在 `finishReplay` 成功之前就写下永久回执。**
 *    `confirmHandover` 的 replay 分支先 `backfillReceipt`（`claims.ts:947-950`），
 *    而 `beginWrite` 在业务表命中时直接 `completeWrite`（`writes.ts:502-519`）。
 *    于是即便 `finishReplay` 随后返回 `unknownFailure`（双方已确认、帖子写不进去）
 *    或 `conflict`（帖子已关闭），`lost_found_write_receipts` 里已经躺着一条
 *    「这次确认已经收尾」的永久凭据——页面据此不再给核对入口，双方卡在 readonly。
 * 2. **`finishReplay` 用陈旧 post 快照做判定。** `claims.ts:1084` 的
 *    `postStillActive` 读的是对账之前（`claims.ts:1025`）的 `post`：
 *    - 原先「单方确认 + 假 resolved」被对账退回 `verifying` 之后，仍然按旧快照
 *      判成「帖子已结案」→ 单方确认重放被误报 `conflict`；
 *    - 原先 `verifying`、并发间被关掉，仍然按旧快照判成「活跃」→ 假成功 `ok`。
 * 3. **对账之后的重读是两态读。** `claims.ts:1067` 把瞬时读失败吞成 `null`，
 *    返回确定性 `fail('not_found')` 而不是 `unknownFailure('internal', …)`；
 *    并发间另一方落下确认时间戳时（`fresh = accepted + settledInFact`）也不补结算，
 *    直接在 `claims.ts:1086` 报「这次确认没有生效」。
 * 4. **结算一致性与入口的错误降级。** `settleClaimConsistency` 补写 `resolvedClaimId`
 *    不校验 `stats.updated === 1`（命中 0 行仍返 `consistent: true`），写异常与
 *    `ensurePostResolved` 的读写异常也不标成瞬时错误——调用方于是把它说成
 *    「帖子已由另一条申请结案」这种确定结论。`attemptConfirm` 在**写确认时间戳之后**
 *    用两态读重读（`claims.ts:1248`），读失败返 `not_found` 并触发外层 `abortWrite`
 *    把占位删掉；入口读申请（`claims.ts:1165`）与 `reviewClaim` / `cancelClaim` /
 *    `cancelAcceptedClaim` 的对账后重读同样吞读失败，分别误报
 *    `not_found` / `forbidden` / `conflict`。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const OTHER_CLAIMANT = 'openid-claimant-2';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';
const SLOTS = 'lost_found_claim_slots';
const RECEIPTS = 'lost_found_write_receipts';
const INTENTS = 'lost_found_write_intents';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);
const claimRow = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);
const receiptsOf = (stores) => rows(stores, RECEIPTS);
const receiptsFor = (stores, token) => receiptsOf(stores).filter((row) => row.clientToken === token);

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

  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  return { postId, claimId, otherClaimId };
}

/**
 * 塞一条真实的「确认」回执，模拟「这一笔确认已落库、回执也在，但收尾没跑完」。
 * 用导出的 `commitWrite` 而不是手写文档：形状必须与真实回执一致，否则用例会绕开
 * `recordMatches` 真正依赖的那几个字段，红绿都不可信。
 */
async function seedConfirmReceipt(db, openid, clientToken, postId, claimId) {
  await writes.commitWrite(
    db,
    writes.keyOf('confirm', openid, clientToken, { postId, claimId }),
    { kind: 'confirm', ownerOpenId: openid, clientToken, postId, claimId, createdAt: NOW },
    { postId, claimId, status: 'confirmed' },
  );
}

/**
 * 把帖子那一步写不进去的故障挂上，并跑一次「最后一方确认」，留下
 * 「双方确认都在、帖子没结案、占位未收尾」的真实中间态。
 */
async function confirmWithPostDown(db, postId, claimId, token, at) {
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  const result = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: at }, { clientToken: token });
  faults.restore();
  return result;
}

// ---------------------------------------------------------------------------
// 1. 重放不得在 finishReplay 成功之前写永久回执
// ---------------------------------------------------------------------------

test('重放回执时序：finishReplay 返 unknownFailure 时不得留下该编号的永久回执', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-replay-unknown';

  const first = await confirmWithPostDown(db, postId, claimId, token, NOW + 100);
  assert.equal(first.ok, false, '前置条件:帖子没跟上时这次确认不能报成功');
  assert.deepEqual(receiptsFor(stores, token), [], '前置条件:首次调用没有写下回执');

  // 帖子仍然写不进去 → 重放必然 `unknownFailure('internal', …)`。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false, `结果未知必须报失败: ${replayed.failureClass} ${replayed.message}`);
  assert.equal(replayed.failureClass, 'internal');
  assert.equal(replayed.data.state, 'unknown');
  assert.deepEqual(
    receiptsFor(stores, token), [],
    'finishReplay 没有成功,不得写下永久回执——那会让页面不再提供核对入口',
  );
});

test('重放回执时序：finishReplay 返 conflict（帖子已关）时不得留下该编号的永久回执', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-replay-conflict';

  const first = await confirmWithPostDown(db, postId, claimId, token, NOW + 100);
  assert.equal(first.ok, false, '前置条件:这次确认没成功');

  // 帖子被发布者关闭:这条交接已经不可能结案。
  const closed = await posts.closePost(db, OWNER, postId, '东西已被本人领回', { now: NOW + 200 });
  assert.equal(closed.ok, true, closed.message);
  assert.equal(postRow(stores, postId).status, 'closed', '前置条件:帖子已关闭');

  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });

  assert.equal(replayed.ok, false, `帖子已关闭,重放不得报成功: ${replayed.failureClass} ${replayed.message}`);
  assert.equal(replayed.failureClass, 'conflict');
  assert.deepEqual(
    receiptsFor(stores, token), [],
    '冲突是确定结论,更不该写下「这次确认已收尾」的回执',
  );
});

test('beginWrite 的 deferCommit：业务表命中时不得提前落回执,收尾交给成功的重放', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-defer-commit';

  // 造出「业务行已记下本侧编号、但回执与占位都没了」的形状（两次持久化都失败的那条路）。
  await db.collection(CLAIMS).doc(claimId).update({
    data: { claimantConfirmedAt: NOW + 50, claimantConfirmToken: token },
  });

  const key = writes.keyOf('confirm', CLAIMANT, token, { postId, claimId });
  const begun = await writes.beginWrite(
    db, 'confirm', CLAIMANT, token, { postId, claimId }, { now: NOW + 5000 }, { deferCommit: true },
  );
  assert.equal(begun.state, 'replay', '业务行认得这一笔,应判成重放');
  assert.deepEqual(receiptsOf(stores), [], 'deferCommit 下 beginWrite 不得落回执');
  assert.equal(
    rows(stores, INTENTS).some((row) => row._id === key), true,
    '占位要留给收尾,不能被 beginWrite 提前删掉',
  );

  // 一次性收尾:重放成功之后才补回执。
  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 6000 }, { clientToken: token });
  assert.equal(replayed.ok, true, `重放必须把结案补完: ${replayed.failureClass} ${replayed.message}`);
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  const receipts = receiptsFor(stores, token);
  assert.equal(receipts.length, 1, `成功收尾后应当只有一份回执,实际 ${receipts.length}`);
  assert.equal(receipts[0].status, 'confirmed');
});

// ---------------------------------------------------------------------------
// 2. 对账之后必须按最新快照与三态重读判定
// ---------------------------------------------------------------------------

test('陈旧快照：单方确认 + 假 resolved 被对账退回 verifying 后,重放应报成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-stale-fake-resolved';

  // 「单方确认 + 假 resolved」:帖子被写成由本条结案,但只有帖主确认过。
  await db.collection(POSTS).where({ postId }).update({
    data: { status: 'resolved', resolvedClaimId: claimId },
  });
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });

  assert.equal(
    replayed.ok, true,
    `对账已把假 resolved 退回可流转态,单方确认重放不该报冲突: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(replayed.data.duplicate, true);
  assert.equal(postRow(stores, postId).status, 'verifying', '对账结果:帖子退回待核验');
  assert.equal(postRow(stores, postId).resolvedClaimId, '', '对账结果:结案申请编号被清掉');
  assert.equal(claimRow(stores, claimId).status, 'accepted', '这一次重放没有新事实可写');
});

/**
 * 让「按最新快照重读」真的有机会发生:在 `finishReplay` 第一次读帖之后改写库内帖子,
 * 模拟并发请求在两次读之间落下终态。
 */
function mutatePostAfterFirstRead(db, postId, data) {
  const faults = createFaults(db);
  faults.hook({
    collection: POSTS,
    target: 'doc.get',
    skip: 1,
    act: async (fallback) => {
      const result = await fallback.run();
      await db.collection(POSTS).where({ postId }).update({ data });
      return result;
    },
  });
  return faults;
}

test('陈旧快照：并发间帖子被关闭后,单方确认重放不得报成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-stale-closed';
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  const faults = mutatePostAfterFirstRead(db, postId, { status: 'closed' });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(
    replayed.ok, false,
    `帖子在并发间被关闭,重放不得按旧快照报成功: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(replayed.failureClass, 'conflict');
  assert.equal(postRow(stores, postId).status, 'closed', '重放不得把关闭的帖子写回结案');
});

test('陈旧快照：并发间帖子被另一条申请结案后,单方确认重放不得报成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId, otherClaimId } = await seedTwoAccepted(db);
  const token = 'round5-stale-resolved-by-other';
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  // 另一条申请在并发间真正结案:双方确认都在 + 帖子承认由它结案。
  const faults = createFaults(db);
  faults.hook({
    collection: POSTS,
    target: 'doc.get',
    skip: 1,
    act: async (fallback) => {
      const result = await fallback.run();
      await db.collection(CLAIMS).where({ claimId: otherClaimId }).update({
        data: { status: 'completed', ownerConfirmedAt: NOW + 10, claimantConfirmedAt: NOW + 11 },
      });
      await db.collection(POSTS).where({ postId }).update({
        data: { status: 'resolved', resolvedClaimId: otherClaimId },
      });
      return result;
    },
  });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false, `帖子已由另一条申请结案,重放不得报成功: ${replayed.failureClass}`);
  assert.equal(replayed.failureClass, 'conflict');
  assert.equal(claimRow(stores, claimId).status, 'cancelled', '输家应被收成 cancelled');
  assert.equal(postRow(stores, postId).resolvedClaimId, otherClaimId, '结案申请仍是赢家');
  assert.deepEqual(
    rows(stores, SLOTS).filter((row) => row.claimantOpenId === CLAIMANT), [],
    '输家的槽位必须释放',
  );
});

test('三态重读：末尾读申请瞬时失败时报未知,而不是确定性的 not_found', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-final-read-error';
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  const faults = createFaults(db);
  // 读序:门禁(1) → `finishReplay` 开头(2) → 对账后重读(3)。放行前两次,第三次读失败。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 2 });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false);
  assert.equal(
    replayed.failureClass, 'internal',
    `读失败是「这次没判出来」,不能报确定性的 ${replayed.failureClass}: ${replayed.message}`,
  );
  assert.equal(replayed.data.state, 'unknown', '失败响应必须显式表达结果未知');
});

test('并发第二方确认：对账后读到双方确认都在时,应补完结算并报成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-concurrent-second-side';
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  const faults = createFaults(db);
  faults.hook({
    collection: POSTS,
    target: 'doc.get',
    skip: 1,
    act: async (fallback) => {
      const result = await fallback.run();
      // 并发请求在这一刻落下另一方的确认:申请仍是 accepted,帖子仍是 verifying。
      await db.collection(CLAIMS).where({ claimId }).update({ data: { claimantConfirmedAt: NOW + 3000 } });
      return result;
    },
  });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(
    replayed.ok, true,
    `双方确认都已落库,重放必须把结案补完而不是报「这次确认没有生效」: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(claimRow(stores, claimId).status, 'completed', '申请必须收成 completed');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
});

// ---------------------------------------------------------------------------
// 3. 结算一致性与入口的错误降级
// ---------------------------------------------------------------------------

/** 「申请已 completed、帖子 resolved 但没记结案申请」的历史数据 + 一条可重放的确认回执。 */
async function seedCompletedWithoutResolvedId(db, stores, postId, claimId, token) {
  await db.collection(CLAIMS).doc(claimId).update({ data: { status: 'completed' } });
  await db.collection(POSTS).where({ postId }).update({ data: { status: 'resolved', resolvedClaimId: '' } });
  assert.equal(claimRow(stores, claimId).status, 'completed', '前置条件:申请已 completed');
  assert.equal(postRow(stores, postId).resolvedClaimId, '', '前置条件:帖子没记结案申请');
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);
}

test('结算一致性：补写 resolvedClaimId 命中 0 行时必须报未知,不能返 consistent: true', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-consistency-zero-rows';
  await seedCompletedWithoutResolvedId(db, stores, postId, claimId, token);

  const faults = createFaults(db);
  faults.once({
    collection: POSTS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.data.resolvedClaimId === claimId,
  });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false, `0 行命中说明这次没修好,不得报成功: ${replayed.failureClass} ${replayed.message}`);
  assert.equal(replayed.failureClass, 'internal');
  assert.equal(replayed.data.state, 'unknown');
  assert.equal(postRow(stores, postId).resolvedClaimId, '', '帖子确实没被补上');
});

test('结算一致性：补写 resolvedClaimId 抛错时必须报未知,不能报「已由另一条申请结案」', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-consistency-write-error';
  await seedCompletedWithoutResolvedId(db, stores, postId, claimId, token);

  const faults = createFaults(db);
  faults.once({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.resolvedClaimId === claimId,
  });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false);
  assert.equal(
    replayed.failureClass, 'internal',
    `一次写失败不能被说成业务结论,实际 ${replayed.failureClass}: ${replayed.message}`,
  );
  assert.equal(replayed.data.state, 'unknown');
});

test('结算一致性：把帖子推到 resolved 时读失败必须报未知,不能报「已由另一条申请结案」', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-ensure-resolved-read-error';

  // 申请已 completed,帖子还停在 verifying:一致性校验要把帖子推到 resolved。
  await db.collection(CLAIMS).doc(claimId).update({ data: { status: 'completed' } });
  assert.equal(postRow(stores, postId).status, 'verifying', '前置条件:帖子还是待核验');
  await seedConfirmReceipt(db, OWNER, token, postId, claimId);

  const faults = createFaults(db);
  // 读序:门禁(1) → `finishReplay` 开头(2) → 对账(3) → 一致性校验(4) → `ensurePostResolved`(5)。
  faults.once({ collection: POSTS, target: 'doc.get', skip: 4 });
  const replayed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 5000 }, { clientToken: token });
  faults.restore();

  assert.equal(replayed.ok, false);
  assert.equal(replayed.failureClass, 'internal', `读失败不是「帖子由别人结案」,实际 ${replayed.failureClass}`);
  assert.equal(replayed.data.state, 'unknown');
});

test('attemptConfirm 入口读申请失败时重试,不得误报 not_found 并清掉占位', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-entry-read-error';

  const faults = createFaults(db);
  // 读序:门禁(1) → `beginWrite` 的业务行回查(2) → `attemptConfirm` 入口(3)。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 2 });
  const result = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();

  assert.equal(result.ok, true, `一次瞬时读失败不该让确认失败: ${result.failureClass} ${result.message}`);
  assert.equal(claimRow(stores, claimId).claimantConfirmedAt !== null, true, '本侧确认必须落库');
  assert.equal(receiptsFor(stores, token).length, 1, '成功的确认必须留下可核对的回执');
});

test('attemptConfirm 写入确认时间戳之后读失败时报未知,不得走 done + not_found + abortWrite', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'round5-post-write-read-error';
  const key = writes.keyOf('confirm', CLAIMANT, token, { postId, claimId });

  const faults = createFaults(db);
  // 门禁(1) + `attemptConfirm` 入口(2) 放行,写时间戳之后的重读(3)失败一次。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 2 });
  const result = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();

  assert.equal(
    result.ok, true,
    `时间戳已经写进库,读失败不能让这次确认以 not_found 收场: ${result.failureClass} ${result.message}`,
  );
  assert.equal(claimRow(stores, claimId).status, 'completed', '双方确认都在,应完成结案');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  assert.equal(
    rows(stores, INTENTS).some((row) => row._id === key), false,
    '成功收尾后占位必须被收掉',
  );
  assert.equal(receiptsFor(stores, token).length, 1, '必须留下可核对的回执');
});

test('reviewClaim 入口读申请失败时报未知,不得误报 not_found', async () => {
  const { db } = createDb();
  const { claimId } = await seedTwoAccepted(db);

  const faults = createFaults(db);
  faults.once({ collection: CLAIMS, target: 'doc.get' });
  const result = await claims.reviewClaim(db, OWNER, claimId, 'rejected', '', { now: NOW + 100 });
  faults.restore();

  assert.equal(result.ok, false);
  // 这一步还没抢占位,确定什么都没写:按 `fail('internal', …)` 报,不标「结果未知」。
  assert.equal(result.failureClass, 'internal', `读失败不是「申请不存在」,实际 ${result.failureClass}`);
});

test('reviewClaim 入口读帖失败时报未知,不得误报 forbidden', async () => {
  const { db } = createDb();
  const { claimId } = await seedTwoAccepted(db);

  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'doc.get' });
  const result = await claims.reviewClaim(db, OWNER, claimId, 'rejected', '', { now: NOW + 100 });
  faults.restore();

  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal', `读失败不是「你不是帖主」,实际 ${result.failureClass}`);
});

test('cancelClaim 对账后重读申请失败时报未知,不得误报「申请状态已变化」', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);

  // 帖子被写成由本条结案、但只有帖主确认过:取消入口要先进对账。
  await db.collection(POSTS).where({ postId }).update({
    data: { status: 'resolved', resolvedClaimId: claimId },
  });

  const faults = createFaults(db);
  // 对账自己会读结案申请(第 2 次),对账后入口的重读是第 3 次。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 2 });
  const result = await claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW + 5000 });
  faults.restore();

  assert.equal(result.ok, false);
  assert.equal(
    result.failureClass, 'internal',
    `读失败不是「申请状态已变化」,实际 ${result.failureClass}: ${result.message}`,
  );
  assert.equal(claimRow(stores, claimId).status, 'accepted', '本次取消不得落库');
});

test('cancelAcceptedClaim 对账后重读申请失败时报未知,不得误报「申请状态已变化」', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);

  await db.collection(POSTS).where({ postId }).update({
    data: { status: 'resolved', resolvedClaimId: claimId },
  });

  const faults = createFaults(db);
  // 入口读申请(1) → 对账读结案申请(2) → 对账后重读(3)。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 2 });
  const result = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '', { now: NOW + 5000 });
  faults.restore();

  assert.equal(result.ok, false);
  assert.equal(
    result.failureClass, 'internal',
    `读失败不是「申请状态已变化」,实际 ${result.failureClass}: ${result.message}`,
  );
  assert.equal(claimRow(stores, claimId).status, 'accepted', '本次审核取消不得落库');
});
