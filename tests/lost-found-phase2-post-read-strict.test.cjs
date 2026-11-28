/**
 * 阶段二收口（第四轮）· 取消仲裁路径不得把「读帖失败」当成「帖子没结案」。
 *
 * **先写红用例，再改实现。** 起点 `cancelClaim` 与 `cancelAcceptedClaim` 用的是把
 * 异常吞成 `null` 的两态 `readPost`：
 *
 * ```ts
 * async function readPost(db, postId) {
 *   try { return (await db.collection(POSTS).doc(postId).get()).data; }
 *   catch { return null; }                         // 读失败 → null
 * }
 * ```
 *
 * 于是两处判定同时失效：
 *
 * 1. `settlementOf(null, …)` 一律返回 `'free'` → 取消入口据此放行，把申请改成
 *    `cancelled`，而帖子仍停在 `resolved + resolvedClaimId = 本条`；
 * 2. `postAfter !== null` 的二次确认被整段跳过 → 「对账之后有人又把帖子写回
 *    resolved」这条交错完全看不见。
 *
 * 两种后果都是同一个空事实：**帖子宣布由一条已取消的申请结案**——正是整套仲裁要防的。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';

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

async function seedAccepted(db) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  const claimId = submitted.data.claimId;
  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
  assert.equal(reviewed.ok, true, reviewed.message);
  return { postId, claimId };
}

async function forcePostResolved(db, postId, claimId) {
  const updated = await db.collection(POSTS).where({ postId }).update({
    data: { status: 'resolved', resolvedClaimId: claimId },
  });
  assert.equal(updated.stats.updated, 1, '前置条件:帖子要能被写成已结案');
}

/** 空事实判定：帖子宣布由一条已取消的申请结案。 */
function brokenSettlement(stores, postId, claimId) {
  const post = postRow(stores, postId);
  const claim = claimRow(stores, claimId);
  if (post === undefined || claim === undefined) return false;
  return post.status === 'resolved' && post.resolvedClaimId === claimId && claim.status === 'cancelled';
}

function assertNoBrokenSettlement(stores, postId, claimId, label) {
  assert.equal(
    brokenSettlement(stores, postId, claimId), false,
    `${label}: 出现「帖子 declared resolved + resolvedClaimId = 本条 + 申请已取消」的空事实`,
  );
}

// ---------------------------------------------------------------------------
// 1. 认领人调 cancelClaim 时读帖瞬时失败
// ---------------------------------------------------------------------------

test('取消不吞读失败：认领人调 cancelClaim 时读帖失败,返 internal 且不得放行取消', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  // 假事实：单方确认 + 帖子已写成由本条结案。取消本应走对账并让帖子退出结案。
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  const faults = createFaults(db);
  // 读申请放行（入口校验），读帖失败——正是「吞成 null」那一处。
  faults.times({ collection: POSTS, target: 'doc.get' }, 99);
  const cancelled = await claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW + 200 });
  faults.restore();

  assert.equal(cancelled.ok, false, '读帖失败时不能放行取消');
  assert.equal(
    cancelled.failureClass, 'internal',
    `读失败是「暂时判不出来」，必须报 internal 让用户重试，实际 ${cancelled.failureClass}`,
  );
  assert.equal(
    claimRow(stores, claimId).status, 'accepted',
    `申请不得被改成 cancelled（帖子仍写着由它结案），实际 ${claimRow(stores, claimId).status}`,
  );
  assert.equal(postRow(stores, postId).status, 'resolved', '帖子状态不动');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  assertNoBrokenSettlement(stores, postId, claimId, '认领人 cancelClaim 读帖失败');
});

// ---------------------------------------------------------------------------
// 2. 发布者调 reviewClaim(cancelled) 时 cancelAcceptedClaim 内读帖失败
// ---------------------------------------------------------------------------

test('取消不吞读失败：发布者 reviewClaim(cancelled) 时读帖失败,返 internal 且申请仍 accepted', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  // 读帖一共两次：`reviewClaim` 入口那次（鉴权用）必须成功，`cancelAcceptedClaim`
  // 内部那次必须失败。所以按「先放行 1 次、之后一直失败」注入。
  const faults = createFaults(db);
  faults.always({ collection: POSTS, target: 'doc.get', skip: 1 });
  const cancelled = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不交了', { now: NOW + 200 }, { clientToken: 'review-read-fail' });
  faults.restore();

  assert.equal(cancelled.ok, false, '读帖失败时不能放行取消');
  assert.equal(
    cancelled.failureClass, 'internal',
    `读失败必须报 internal，实际 ${cancelled.failureClass}`,
  );
  assert.equal(claimRow(stores, claimId).status, 'accepted', '申请不得被取消');
  assertNoBrokenSettlement(stores, postId, claimId, '发布者 reviewClaim 读帖失败');
});

// ---------------------------------------------------------------------------
// 3. 对账之后并发写回 resolved，且 postAfter 读失败
// ---------------------------------------------------------------------------

test('取消吞读失败：对账后帖子被写回 resolved 且二次读帖失败,返 internal', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  // 假事实：帖主确认一半 + 帖子已写成由本条结案。
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  const faults = createFaults(db);
  // 时序：第 1 次读帖（入口校验）放行 → 对账把帖子退回 verifying → 有人又把它写回
  // resolved + 本条 → 取消入口的 `postAfter` 二次读失败。
  //
  // 第 3 次 `POSTS.doc.get` 是 `cancelClaim` 的二次确认。用 hook 在它之前插入写回，
  // 然后让这一次读失败：起点会因 `postAfter === null` 跳过整段检查，取消随即得手。
  faults.hook({
    collection: POSTS,
    target: 'doc.get',
    skip: 2,
    act: async () => {
      await db.collection(POSTS).where({ postId }).update({
        data: { status: 'resolved', resolvedClaimId: claimId },
      });
      throw Object.assign(new Error('数据库读失败: connection reset'), { errCode: -500001 });
    },
  });
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  faults.restore();

  assert.equal(cancelled.ok, false, '二次读帖失败时不能放行取消');
  assert.equal(
    cancelled.failureClass, 'internal',
    `二次读帖失败是「暂时判不出来」，必须报 internal，实际 ${cancelled.failureClass}`,
  );
  assertNotCancelled(stores, claimId);
  assertNoBrokenSettlement(stores, postId, claimId, '对账后写回 resolved + 二次读帖失败');
});

function assertNotCancelled(stores, claimId) {
  const row = claimRow(stores, claimId);
  assert.notEqual(
    row.status, 'cancelled',
    '申请不得被取消：帖子此刻仍写着由它结案，取消会产出空事实',
  );
}

// ---------------------------------------------------------------------------
// 4. 对照：读恢复之后取消仍能正常完成（修复不得把正常路径堵死）
// ---------------------------------------------------------------------------

test('对照：读恢复后,假事实下的取消仍能赢并把帖子退出结案', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });

  assert.equal(cancelled.ok, true, `单方确认的假事实下取消应能赢: ${cancelled.failureClass} ${cancelled.message}`);
  assert.equal(claimRow(stores, claimId).status, 'cancelled');
  assert.notEqual(postRow(stores, postId).status, 'resolved', '帖子必须退出结案');
  assert.equal(postRow(stores, postId).resolvedClaimId, '', '结案编号必须清掉');
  assertNoBrokenSettlement(stores, postId, claimId, '读恢复后的正常取消');
});
