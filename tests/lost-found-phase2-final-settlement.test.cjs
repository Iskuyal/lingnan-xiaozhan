/**
 * 阶段二复审修复 · 最后一方确认与取消竞争同一个终态（先写红用例，再改实现）。
 *
 * eae28a2 上被本文件锁定的缺陷：
 *
 * 确认路径是「先把帖子写成 resolved + 记下 resolvedClaimId,再把申请写成 completed」。
 * 两步之间是一个真实窗口——帖子已经宣布结案,申请却还停在 accepted。
 *
 * 复现（确定性,不靠运气）:让「申请 → completed」那一次条件更新持续失败,
 * 于是帖子停在 `resolved` 且 `resolvedClaimId` 指向本条申请,申请仍是 `accepted`。
 * 此刻发起取消,`cancelClaim` 只看申请自己的状态（accepted 可以取消）就成功了,
 * 结果是:
 *
 *   帖子 resolved + resolvedClaimId = claim-X   而   claim-X.status = cancelled
 *
 * 也就是「帖子宣布由一条已取消的申请结案」——既不是结案,也不是取消,两边都不认。
 * `getMyClaims` 会给认领人看「已取消」,发布者那边的帖子却写着「已结案」。
 *
 * 复核口径（本轮要求第 1 条）:
 * - 帖子记录的结案申请必须**确实已结案**（resolvedClaimId 指向的申请是 completed）;
 * - 若取消赢了,帖子**不得进入结案**——不能留下一个指向取消申请结案事实。
 *
 * 因此本文件断言的核心是一个不变量 `settlementInvariant`,而不是逐条比对某个返回值:
 * 任何时刻、任何交错之后,「帖子说的结案申请」与「申请自己的状态」必须对得上。
 *
 * 保留的既有回归（不是放宽断言,是同一批不变量下的旧场景）:
 * - 关闭 / 删除 / 多方申请竞争 / 中途失败恢复,见 `-unique-close.test.cjs`;
 * - 关闭与取消并发,见 `-consistency.test.cjs`。本文件只补「取消与最后一方确认
 *   竞争同一条申请」这一格。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const OTHER_CLAIMANT = 'openid-claimant-2';
const NOW = Date.now();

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

async function seedAccepted(db, claimant = CLAIMANT) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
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

/** 发布者先确认一半,留出「最后一方确认」这一步。 */
async function seedHalfConfirmed(db, claimant = CLAIMANT) {
  const seeded = await seedAccepted(db, claimant);
  const first = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW });
  assert.equal(first.ok, true, first.message);
  return seeded;
}

function postRow(stores, postId) {
  return allRows(stores, 'lost_found_posts').find((row) => row.postId === postId);
}

function claimRow(stores, claimId) {
  return allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
}

/**
 * 结算不变量:帖子说的结案申请,必须确实已结案。
 *
 * 这是本轮要求第 1 条的直接表达,比「某个请求返回 ok」更严格——返回值可以被
 * 单条用例的场景说服,不变量不能。
 */
function settlementInvariant(stores, postId) {
  const post = postRow(stores, postId);
  if (post === undefined) return { ok: false, why: '帖子不存在' };
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  if (post.status !== 'resolved') {
    // 没结案的帖子不得带结案申请 ID,否则下一个请求会读到「已结案」的假事实。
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

/**
 * 只让「把申请写成 completed」那一次条件更新失败。
 *
 * 为什么不用「所有条件更新失败」:那会连「写自己半边确认时间戳」一起打掉,
 * 测出来的是另一个场景(单方确认失败),而不是「帖子已结案、申请还没跟上」。
 */
function failCompletedUpdate(db, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== 'lost_found_claims') return collection;
    const wrapped = { ...collection };
    const originalWhere = collection.where.bind(collection);
    wrapped.where = (query) => {
      const scoped = originalWhere(query);
      const originalUpdate = scoped.update.bind(scoped);
      scoped.update = async (options) => {
        const patch = options === undefined ? undefined : options.data;
        if (remaining > 0 && patch !== undefined && patch.status === 'completed') {
          remaining -= 1;
          throw new Error('模拟「申请 → completed」条件更新失败');
        }
        return originalUpdate(options);
      };
      return scoped;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

/** 让某个集合的 `where(...).update()` 失败 `times` 次（用于帖子那一侧）。 */
function failConditionalUpdate(db, collectionName, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    const originalWhere = collection.where.bind(collection);
    wrapped.where = (query) => {
      const scoped = originalWhere(query);
      const originalUpdate = scoped.update.bind(scoped);
      scoped.update = async (options) => {
        if (remaining > 0) {
          remaining -= 1;
          throw new Error(`模拟 ${collectionName} 条件更新失败`);
        }
        return originalUpdate(options);
      };
      return scoped;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

// ---------------------------------------------------------------------------
// 帖子已结案、申请还没跟上时,取消不得赢
// ---------------------------------------------------------------------------

test('取消竞争：帖子已写结案、申请写失败时,取消不得让帖子指向一条已取消的申请', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 最后一方确认:帖子那一步成功,申请那一步持续失败,停在「帖子已结案、申请 accepted」。
  const restore = failCompletedUpdate(db, 99);
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  restore();
  assert.equal(broken.ok, false, '申请没写成 completed,这次确认不能报成功');
  assert.equal(postRow(stores, postId).status, 'resolved', '前置条件:帖子确实已经写进结案');

  // 此刻发布者取消这条申请。取消不能把「已宣布的结案」变成指向取消申请的空事实。
  await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });

  assertInvariant(stores, postId, '取消竞争后');
  const claim = claimRow(stores, claimId);
  assert.notEqual(
    claim.status, 'cancelled',
    '结案已成事实时,这条申请不得被取消成 cancelled（否则帖子指向一条取消申请）',
  );
  assert.equal(claim.status, 'completed', `结案事实必须补完,实际 ${claim.status}`);
});

test('取消竞争：结案事实不成立时,取消可以赢,但帖子必须同时退出结案', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 帖子写成 resolved,但只有一半确认时间戳——结案事实其实不成立。
  const restore = failCompletedUpdate(db, 99);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  restore();
  const row = claimRow(stores, claimId);
  row.claimantConfirmedAt = null;
  row.status = 'accepted';

  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  assert.equal(cancelled.ok, true, cancelled.message);
  // 取消赢了 → 帖子不得留在结案。
  assert.equal(postRow(stores, postId).status !== 'resolved', true, '取消赢了,帖子不得进入结案');
  assertInvariant(stores, postId, '取消赢后');
});

test('取消竞争：取消先赢时,最后一方确认必须失败且不得把申请写成 completed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 认领人先取消(双方还没确认完),再让发布者去点最后一方确认。
  const cancelled = await claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW + 100 });
  assert.equal(cancelled.ok, true, cancelled.message);

  const late = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 200 });
  assert.equal(late.ok, false, '已取消的申请不能被确认成结案');
  assert.equal(claimRow(stores, claimId).status, 'cancelled');
  assert.equal(postRow(stores, postId).status !== 'resolved', true, '帖子不得因这次确认进入结案');
  assertInvariant(stores, postId, '取消先赢后');
});

test('取消竞争：真正并发时只有一个赢,且终态自洽', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  const [confirmed, cancelled] = await Promise.all([
    claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }),
    claims.cancelClaim(db, OWNER, claimId, { now: NOW + 100 }),
  ]);
  assert.equal(
    [confirmed, cancelled].filter((result) => result.ok).length, 1,
    `最后一方确认与取消只能成功一个,实际 confirm=${confirmed.ok} cancel=${cancelled.ok}`,
  );
  assertInvariant(stores, postId, '并发后');
});

test('取消竞争：结案完全成立后,取消必须被拒且不改任何事实', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);
  const done = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  assert.equal(done.ok, true, done.message);
  const before = { ...postRow(stores, postId) };

  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  assert.equal(cancelled.ok, false, '已完成的申请不能再取消');
  assert.equal(cancelled.failureClass, 'conflict');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, before.resolvedClaimId);
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assertInvariant(stores, postId, '结案后取消');
});

test('取消竞争：取消另一条申请不影响本条结案事实', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const other = await claims.submitClaim(db, OTHER_CLAIMANT, postId, {
    relation: '本人遗失', evidence: '另一份回答',
  }, { now: NOW });
  assert.equal(other.ok, true, other.message);
  await claims.reviewClaim(db, OWNER, other.data.claimId, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });

  const cancelled = await claims.cancelClaim(db, OTHER_CLAIMANT, other.data.claimId, { now: NOW + 200 });
  assert.equal(cancelled.ok, false, '结案时已被收成终态的另一条申请不能再取消');
  assertInvariant(stores, postId, '取消旁路申请后');
});

// ---------------------------------------------------------------------------
// 历史/中断数据里的不一致必须被修掉,不能一直挂着
// ---------------------------------------------------------------------------

test('中断数据：帖子指向一条已取消的申请时,确认重试必须修掉不一致且不报成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });

  // 人为构造 eae28a2 能留下的不一致:帖子说由本条结案,申请却是 cancelled。
  const claim = claimRow(stores, claimId);
  claim.status = 'cancelled';
  assert.equal(settlementInvariant(stores, postId).ok, false, '前置条件:这是一份不一致的数据');

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  assert.equal(retried.ok, false, '已取消的申请不得被确认成结案并返回成功');
  assertInvariant(stores, postId, '确认重试后');
});

test('中断数据：帖子指向一条已取消的申请时,发布者读详情不得看到「已结案」', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });

  const claim = claimRow(stores, claimId);
  claim.status = 'cancelled';

  // 读详情时把这种「结案申请其实没结案」的帖子按未结案返回,别让页面显示「已结案」。
  const read = await posts.getPost(db, OWNER, postId);
  assert.equal(read.ok, true, read.message);
  const view = read.data.post;
  if (view.status === 'resolved') {
    assert.equal(
      typeof view.resolvedClaimId === 'string' && view.resolvedClaimId !== '', true,
      '声称已结案时必须带出结案申请编号',
    );
    const settled = claimRow(stores, view.resolvedClaimId);
    assert.notEqual(settled.status, 'cancelled', '不得把已取消的申请当结案申请展示');
  }
});

// ---------------------------------------------------------------------------
// 中途失败恢复:既有能力必须保留
// ---------------------------------------------------------------------------

test('中途失败恢复：帖子那一步失败后重试,收敛到 resolved + completed 且只有一条结案申请', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  const restore = failConditionalUpdate(db, 'lost_found_posts', 1);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  restore();

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 });
  assert.equal(retried.ok, true, `重试必须自愈: ${retried.failureClass} ${retried.message}`);
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  assert.equal(allRows(stores, 'lost_found_claims').filter((row) => row.status === 'completed').length, 1);
  assertInvariant(stores, postId, '重试自愈后');
});

test('中途失败恢复：申请那一步失败后重试,同样收敛且不产生第二条结案申请', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedHalfConfirmed(db);

  // 让「申请 → completed」这一步持续失败:确认请求内部的重试也会撞上,确实失败。
  // 只注入一次的话修复后的实现会在同一请求内就自愈,测不到「失败之后」。
  const restore = failCompletedUpdate(db, 99);
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  restore();
  assert.equal(broken.ok, false, '那一步确实失败了');

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 });
  assert.equal(retried.ok, true, `重试必须自愈: ${retried.failureClass} ${retried.message}`);
  assertInvariant(stores, postId, '重试自愈后');
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assert.equal(
    allRows(stores, 'lost_found_claims').filter((row) => row.status === 'completed').length, 1,
    '一帖只对应一条结案申请',
  );
});

test('中途失败恢复：中途失败期间另一条申请不得抢走结案', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const other = await claims.submitClaim(db, OTHER_CLAIMANT, postId, {
    relation: '本人遗失', evidence: '另一份回答',
  }, { now: NOW });
  await claims.reviewClaim(db, OWNER, other.data.claimId, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, other.data.claimId, { now: NOW });

  const restore = failCompletedUpdate(db, 99);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  restore();

  const stolen = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, other.data.claimId, { now: NOW + 200 });
  assert.equal(stolen.ok, false, '第一条已经占住结案名额,第二条不得抢走');
  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 4000 });
  assert.equal(retried.ok, true, retried.message);
  assertInvariant(stores, postId, '抢结案未遂后');
});
