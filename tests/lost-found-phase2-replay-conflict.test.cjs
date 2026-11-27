/**
 * 阶段二收口（第四轮）· 重放分支不得对「未结案」的帖子一律返回成功。
 *
 * **先写红用例，再改实现。** 起点（第三轮收口之后的工作树）的
 * `finishReplay` 忽略 `completeSettlementFromClaim` 与 `reconcileSettlement` 的返回值，
 * 只要重读到的申请不是 `completed` 就返回 `ok({ claim, duplicate: true })`：
 *
 * ```ts
 * if (claim.status === 'accepted' && settledInFact(claim)) {
 *   await completeSettlementFromClaim(db, claim, now);   // 返回值丢掉
 * }
 * await reconcileSettlement(db, postId, now);            // 返回值丢掉
 * if (fresh.status !== 'completed') return ok({ …, duplicate: true });
 * ```
 *
 * 三个后果，正是本文件三条用例：
 *
 * 1. **输家带原编号重试拿到「成功」**。帖子已由另一条申请结案、本条是落败方，
 *    重放却回 `ok: true` —— 页面据此认为这次交接有效，而库里这条申请还停在
 *    `accepted`（赢家结案时收尾没跑完），双方界面各自停在 readonly。
 * 2. **双方已确认但帖子写不进去时拿到「永久成功回执」**。补完结案失败被静默吞掉，
 *    重放回 `ok: true`，页面此后不再提供核对入口——事实成立、帖子没结案、界面说成功。
 * 3. **帖子被 `closePost` 关掉之后重放仍可能报成功**（同上，未结案即 `ok`）。
 *
 * 三条都属于「写下一条永久成功的回执并把双方界面卡死在双侧 readonly」。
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

  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  return { postId, claimId, otherClaimId };
}

/**
 * 把一条「确认」回执塞进库，模拟「这一笔确认已经落库、回执也在，但当时的收尾没跑完」。
 * 用导出的 `commitWrite` 而不是手写文档：形状与真实回执一致，否则用例会绕开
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

// ---------------------------------------------------------------------------
// 1. 输家带原编号重试
// ---------------------------------------------------------------------------

test('重放不得假成功：帖子已由另一条申请结案时,输家带原编号重试返 conflict 且收成 cancelled', async () => {
  const { db, stores } = createDb();
  const { postId, claimId, otherClaimId } = await seedTwoAccepted(db);
  const loserToken = 'confirm-loser-replay';

  // 赢家结案：收尾那一步（把同帖其它申请收成 cancelled）持续失败。
  // 于是库里停在「帖子 resolved + resolvedClaimId = 赢家、赢家 completed、输家仍 accepted」。
  const faults = createFaults(db);
  faults.times({
    collection: CLAIMS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'cancelled',
  }, 99);
  const winner = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  assert.equal(winner.ok, true, winner.message);
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId, '前置条件:帖子由赢家结案');
  assert.equal(
    claimRow(stores, otherClaimId).status, 'accepted',
    '前置条件:输家还没被收成终态（收尾当时失败了）',
  );

  // 输家手里有一串已经用过的确认编号（它自己那次确认请求留下的回执）。
  await seedConfirmReceipt(db, OTHER_CLAIMANT, loserToken, postId, otherClaimId);

  const replayed = await claims.confirmHandover(
    db, OTHER_CLAIMANT, postId, otherClaimId, { now: NOW + 4000 }, { clientToken: loserToken },
  );

  assert.equal(
    replayed.ok, false,
    `帖子已由另一条申请结案,输家重放不得报成功: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(
    replayed.failureClass, 'conflict',
    `输家应被告知「帖子已由另一条申请结案」,实际 ${replayed.failureClass}`,
  );
  assert.equal(
    claimRow(stores, otherClaimId).status, 'cancelled',
    `输家重放时也要把它收成 cancelled,实际 ${claimRow(stores, otherClaimId).status}`,
  );
  assert.deepEqual(
    rows(stores, SLOTS).filter((row) => row.claimantOpenId === OTHER_CLAIMANT), [],
    '输家的槽位必须释放,否则他再也申请不了这条帖',
  );
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId, '结案申请仍必须是赢家');
  assert.equal(claimRow(stores, claimId).status, 'completed', '赢家仍是 completed');
});

// ---------------------------------------------------------------------------
// 2. 双方已确认但帖子写不进去
// ---------------------------------------------------------------------------

test('重放不得写永久成功：双方已确认而帖子仍写不进去时,返 ok:false 而不是成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'confirm-both-settled-post-down';

  // 帖主那半已在 `seedTwoAccepted` 里落库。认领人这一笔带编号确认：
  // 自己的时间戳写成功,但「把帖子写成 resolved」持续失败 → 双方确认都在、帖子没结案。
  // 四次重试用尽后本次调用报未知，**占位保留**——这正是随后带原编号重试的形状。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  const firstTry = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  faults.restore();
  assert.equal(firstTry.ok, false, '前置条件:帖子没跟上时这次确认不能报成功');
  assert.equal(
    claimRow(stores, claimId).ownerConfirmedAt !== null && claimRow(stores, claimId).claimantConfirmedAt !== null,
    true,
    '前置条件:双方确认时间都已落库',
  );
  assert.equal(claimRow(stores, claimId).status, 'accepted', '前置条件:申请还没跟上');
  assert.notEqual(postRow(stores, postId).status, 'resolved', '前置条件:帖子还没结案');

  // 再让「补完结案」继续写不进去,然后带原编号重放。
  // 这一次 `beginWrite` 会从**业务行**认出重放（`claimantConfirmToken` 命中）,
  // 走进 `finishReplay` —— 起点在这里忽略补完的返回值,直接回 `ok({ duplicate: true })`。
  const faults2 = createFaults(db);
  faults2.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });
  faults2.restore();

  assert.equal(
    replayed.ok, false,
    `结案事实成立却没能补到帖子上,重放不得报成功（否则写下永久成功回执、双方卡在 readonly）: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(
    replayed.failureClass, 'internal',
    `这种「暂时判不出来」应报 internal 让用户重试核对,实际 ${replayed.failureClass}`,
  );
  assert.equal(replayed.data.state, 'unknown', '失败响应必须显式表达「结果未知」');
  assert.notEqual(postRow(stores, postId).status, 'resolved', '帖子确实还没结案');
});

// ---------------------------------------------------------------------------
// 3. 帖子被关闭之后重放
// ---------------------------------------------------------------------------

test('重放不得跨过关闭：双方已确认后帖子被 closePost,带原编号重试返 conflict', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'confirm-closed-post-replay';

  const firstSide = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  assert.equal(firstSide.ok, true, firstSide.message);

  // 帖主那半确认落库,但帖子推进失败 → 双方确认都在、帖子还停在 verifying。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 200 });
  faults.restore();
  assert.equal(claimRow(stores, claimId).ownerConfirmedAt !== null, true);

  // 帖子被发布者关闭：verifying → closed 是合法迁移,此后这条交接不可能再结案。
  const closed = await posts.closePost(db, OWNER, postId, '东西已被本人领回', { now: NOW + 300 });
  assert.equal(closed.ok, true, closed.message);
  assert.equal(postRow(stores, postId).status, 'closed', '前置条件:帖子已关闭');

  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });

  assert.equal(
    replayed.ok, false,
    `帖子已关闭,重放不得报成功: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(replayed.failureClass, 'conflict', `应是 conflict,实际 ${replayed.failureClass}`);
  assert.notEqual(postRow(stores, postId).status, 'resolved', '帖子不得被重放写回结案');
});

// ---------------------------------------------------------------------------
// 4. 帖子被删除之后重放（起点在这里会走到底部返回成功）
// ---------------------------------------------------------------------------

test('重放不得跨过删除：双方已确认后帖子被删,带原编号重试返 conflict', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedTwoAccepted(db);
  const token = 'confirm-deleted-post-replay';

  const firstSide = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  assert.equal(firstSide.ok, true, firstSide.message);

  // 帖主那半确认落库,帖子推进失败 → 双方确认都在、帖子仍活跃。
  const faults = createFaults(db);
  faults.times({
    collection: POSTS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'resolved',
  }, 99);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 200 });
  faults.restore();
  assert.equal(claimRow(stores, claimId).ownerConfirmedAt !== null, true);

  // 帖子被删除（软删）：起点的 `finishReplay` 用吞异常的两态读，且从不检查 `deleted`，
  // 于是一路走到「未结案 → ok」。这里只要求它**不得报成功**。
  const statusBefore = claimRow(stores, claimId).status;
  const deleted = await posts.deletePost(db, OWNER, postId, { now: NOW + 300 });
  assert.equal(deleted.ok, true, deleted.message);
  assert.equal(postRow(stores, postId).deleted, true, '前置条件:帖子已软删');

  const replayed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 }, { clientToken: token });

  assert.equal(
    replayed.ok, false,
    `帖子已删除,重放不得报成功: ${replayed.failureClass} ${replayed.message}`,
  );
  assert.equal(
    replayed.failureClass, 'conflict',
    `删除是「状态变了,刷新才看得到真相」,应报 conflict,实际 ${replayed.failureClass}`,
  );
  assert.equal(
    claimRow(stores, claimId).status, statusBefore,
    '这次重放不得改动申请的终态',
  );
});
