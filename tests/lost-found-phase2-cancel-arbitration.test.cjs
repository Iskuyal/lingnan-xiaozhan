/**
 * 阶段二收口 · 取消与最终确认的仲裁（先写红用例，再改实现）。
 *
 * 领域文档 §2.2 的判据是**结案事实**，不是「帖子有没有写成 resolved」：
 * 双方确认时间都在才算结案成立；只有一方确认过而帖子已 resolved，那是中断留下的假事实。
 *
 * 起点 `5f8056f` 的三处偏差：
 *
 * 1. **结案事实成立、帖子还没跟上时，取消赢了**。`settlementOf` 只看
 *    `post.status === 'resolved'`，于是「双方确认都已落库、帖子还停在 verifying」
 *    被判成 `free`，取消直接放行——把一个已经成立的结案取消掉，两个时间戳留在库里，
 *    帖子和申请变成「谁都不认」的空事实。
 * 2. **对账读申请短暂失败时仍继续取消**。`reconcileSettlement` 读失败什么都不做（正确），
 *    但 `cancelClaim` 只看对账之后重读到的申请状态是不是 `accepted`，就接着取消。
 *    此时帖子仍写着 `resolved + resolvedClaimId = 本条`，取消让它指向一条已取消的申请。
 *    读失败不是「结案不成立」——它是「这次没判出来」。
 * 3. **赢家已完成但响应丢失后，重试不再收尾同帖其它申请**。`closeOtherClaims` 只在
 *    「本次调用抢到结案名额」的那条路上执行；重试走的是
 *    「申请已 completed → `settleClaimConsistency`」的幂等分支，它只核对
 *    「帖子是否承认本申请」，不收尾别的申请——同帖另一条 `accepted` 永远停在
 *    「已通过」，两个人各自的「我的认领」都显示还能交接。
 *
 * 验收口径（对应本轮要求第 2 条）：
 * - 双方已确认时取消必须失败，帖子与申请保持一致；
 * - 帖子已结案时对账读申请失败，不得据此推翻结案，也不得让取消得手；
 * - 赢家已完成但响应丢失，重试仍要完成对同帖其它申请的收尾。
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

async function seedAccepted(db, claimant = CLAIMANT, title = undefined) {
  const created = await posts.createPost(db, OWNER, postInput(title === undefined ? {} : { title }), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  const claimId = submitted.data.claimId;
  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
  assert.equal(reviewed.ok, true, reviewed.message);
  return { postId, claimId };
}

async function seedHalfConfirmed(db, claimant = CLAIMANT) {
  const seeded = await seedAccepted(db, claimant);
  const first = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW });
  assert.equal(first.ok, true, first.message);
  return seeded;
}

/** 结算不变量：帖子说的结案申请必须确实已结案；未结案的帖子不得带结案编号。 */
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

// ---------------------------------------------------------------------------
// 1. 两个确认时间已落库,帖子尚待更新时取消
// ---------------------------------------------------------------------------

test('取消仲裁：双方确认都已落库但帖子还待更新时,取消必须失败并把结案补完', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 最后一方确认:自己那半时间戳写成功,帖子那一步的条件更新持续失败——
  // 于是两个确认时间都在库里,帖子还停在 verifying。
  const faults = createFaults(db);
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'resolved' },
    99,
  );
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();

  const row = claimRow(stores, claimId);
  assert.equal(row.claimantConfirmedAt !== null, true, '前置条件:认领人那半已落库');
  assert.equal(row.ownerConfirmedAt !== null, true, '前置条件:发布者那半已落库');
  assert.equal(postRow(stores, postId).status !== 'resolved', true, `前置条件:帖子还没结案,实际 ${postRow(stores, postId).status}`);
  assert.equal(broken.ok, false, '帖子没跟上时这次确认不能报成功');

  // 此刻取消:结案事实已经成立（双方都确认过）,取消必须输。
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  assert.equal(
    cancelled.ok, false,
    '双方都已确认时取消必须失败,否则会取消掉一个已经成立的结案',
  );
  assert.equal(cancelled.failureClass, 'conflict');
  assertInvariant(stores, postId, '取消被拒后');
  assert.equal(claimRow(stores, claimId).status, 'completed', '结案事实必须补完,申请应为 completed');
  assert.equal(postRow(stores, postId).status, 'resolved', '结案必须补完到帖子上');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
});

test('取消仲裁：同一交错下认领人一侧取消同样失败,事实不变', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'where.update' });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();

  const before = { ...claimRow(stores, claimId) };
  const cancelled = await claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW + 200 });
  assert.equal(cancelled.ok, false, '认领人也不能取消一个双方已确认的结案');
  assertInvariant(stores, postId, '认领人取消被拒后');
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assert.equal(claimRow(stores, claimId).claimantConfirmedAt, before.claimantConfirmedAt, '确认时间戳不得被改写');
});

// ---------------------------------------------------------------------------
// 2. 帖子已结案时对账读申请短暂失败
// ---------------------------------------------------------------------------

test('对账读申请短暂失败：取消不得据此推翻结案,帖子与申请保持一致', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 构造「帖子已结案、申请还没跟上」的中断态:只让「申请 → completed」那一步失败,
  // 帖子那一步照常成功——于是两个时间戳都在,帖子 resolved,申请仍 accepted。
  const faults = createFaults(db);
  faults.times(
    { collection: CLAIMS, target: 'where.update', when: (payload) => payload.data.status === 'completed' },
    99,
  );
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  const interrupted = claimRow(stores, claimId);
  assert.equal(interrupted.status, 'accepted', `前置条件:申请还没跟上,实际 ${interrupted.status}`);
  assert.equal(postRow(stores, postId).status, 'resolved', '前置条件:帖子已经宣布结案');
  assert.equal(interrupted.ownerConfirmedAt !== null && interrupted.claimantConfirmedAt !== null, true,
    '前置条件:双方确认都在——结案事实成立');

  // 取消入口:进入时读申请成功,对账那一次读申请失败。
  const transient = createFaults(db);
  transient.once({ collection: CLAIMS, target: 'doc.get', skip: 1 });
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  transient.restore();

  assert.equal(
    cancelled.ok, false,
    '对账没读成不等于结案不成立:这次取消必须失败,不能让帖子指向一条已取消的申请',
  );
  assertInvariant(stores, postId, '对账读失败后');
  assert.equal(claimRow(stores, claimId).status, 'completed', '结案事实成立,申请应被补完为 completed');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
});

test('对账读申请短暂失败：读恢复后确认入口能把结案补完', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  const faults = createFaults(db);
  faults.times({ collection: CLAIMS, target: 'where.update', when: (payload) => payload !== undefined }, 99);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();

  const again = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  assert.equal(again.ok, true, `读恢复后重试应能收尾: ${again.failureClass} ${again.message}`);
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assertInvariant(stores, postId, '读恢复后');
});

// ---------------------------------------------------------------------------
// 3. 赢家已完成但响应丢失,重试仍要收尾同帖其它申请
// ---------------------------------------------------------------------------

test('响应丢失：赢家已完成但回执丢了,重试后同帖其它申请必须被收成终态', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const other = await claims.submitClaim(db, OTHER_CLAIMANT, postId, {
    relation: '代同学认领', evidence: '另一份回答',
  }, { now: NOW });
  assert.equal(other.ok, true, other.message);
  const otherClaimId = other.data.claimId;
  assert.equal((await claims.reviewClaim(db, OWNER, otherClaimId, 'accepted', '', { now: NOW })).ok, true);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, otherClaimId, { now: NOW })).ok, true);

  // 赢家的最后一方确认:帖子已结案、申请已 completed,但响应在回来的路上丢了。
  const faults = createFaults(db);
  faults.once({ collection: CLAIMS, target: 'where.update', mode: 'lose-response' });
  const lost = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  assert.equal(claimRow(stores, claimId).status, 'completed', '前置条件:赢家其实已经完成');

  // 重试:必须认出「已经结案」并返回成功,而不是报冲突让用户以为没成功。
  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 });
  assert.equal(retried.ok, true, `重试必须认出已完成: ${retried.failureClass} ${retried.message}`);
  assertInvariant(stores, postId, '重试后');

  // 收尾:同帖另一条已通过申请不得停在「已通过」——那会让两个人各自以为还能交接。
  assert.notEqual(
    claimRow(stores, otherClaimId).status, 'accepted',
    `同帖其它申请必须被收成终态,实际仍是 ${claimRow(stores, otherClaimId).status}`,
  );
  assert.equal(claimRow(stores, otherClaimId).status, 'cancelled');
  assert.equal(
    rows(stores, CLAIMS).filter((row) => row.status === 'completed').length, 1,
    '一帖只对应一条结案申请',
  );
});

test('响应丢失：另一条申请的本人重试也被告知已被结案,不会各自完成', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const other = await claims.submitClaim(db, OTHER_CLAIMANT, postId, {
    relation: '代同学认领', evidence: '另一份回答',
  }, { now: NOW });
  const otherClaimId = other.data.claimId;
  await claims.reviewClaim(db, OWNER, otherClaimId, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, otherClaimId, { now: NOW });

  const faults = createFaults(db);
  faults.once({ collection: CLAIMS, target: 'where.update', mode: 'lose-response' });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 });

  const late = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, otherClaimId, { now: NOW + 5000 });
  assert.equal(late.ok, false, '输家不得被确认成结案');
  assertInvariant(stores, postId, '输家重试后');
  assert.equal(
    rows(stores, CLAIMS).filter((row) => row.status === 'completed').length, 1,
    '一帖只对应一条结案申请',
  );
});
