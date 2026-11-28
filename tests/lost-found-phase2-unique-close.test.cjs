/**
 * 阶段二定点修复 · 一帖只对应一条结案申请（先写红用例，再改实现）。
 *
 * 1c50463 上的缺陷：
 * - 多条 `accepted` 申请可以各自走完「双方确认」：帖子上限只有一个 `resolved`，
 *   但每条申请都会把自己写成 `completed`，于是**一帖结案两次**，`getMyClaims` 给
 *   两个人各自的「已完成」，发布者在另外那条上还能继续点。
 * - 最后一方确认与关闭/删除/取消竞争时，帖子只有 `status + version` 两道条件，
 *   `deletePost` 完全不看状态与版本（无条件 `update`），所以「确认中途被删除」能两边都成功。
 * - 结案写入中途失败后重试能自愈，但没有**唯一结案申请 ID**：无法回答「这一帖到底
 *   由哪条申请结案」，重试完成后也没有任何记录可核。
 *
 * 修法口径：`resolvedClaimId` 落在帖子上，作为「唯一结案申请」的权威事实；
 * 只有 `resolvedClaimId === 本条申请` 才算终态一致，其它已通过申请必须被关闭，
 * 不能返回成功。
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

async function seedPost(db) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  return created.data.postId;
}

async function seedClaim(db, postId, claimant, evidence = '挂绳内侧写着两个字') {
  const submitted = await claims.submitClaim(db, claimant, postId, { relation: '本人遗失', evidence }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  return submitted.data.claimId;
}

/** 两条都已通过、都还差最后一方确认的申请。 */
async function seedTwoAccepted(db) {
  const postId = await seedPost(db);
  const first = await seedClaim(db, postId, CLAIMANT);
  const second = await seedClaim(db, postId, OTHER_CLAIMANT, '另一份回答');
  for (const claimId of [first, second]) {
    const accepted = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
    assert.equal(accepted.ok, true, accepted.message);
  }
  return { postId, first, second };
}

function claimRow(stores, claimId) {
  return allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
}

function postRow(stores, postId) {
  return allRows(stores, 'lost_found_posts').find((row) => row.postId === postId);
}

function completedClaims(stores) {
  return allRows(stores, 'lost_found_claims').filter((row) => row.status === 'completed');
}

function settleClaim(claims_api, db, claimId) {
  // 单方确认写在自己半边,这里只负责把「最后一方」的确认留给定点用例。
  return claims_api;
}

/** 让某个集合的 `where(...).update()` 失败 `times` 次。 */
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
// 两条已通过申请依次确认
// ---------------------------------------------------------------------------

test('唯一结案：两条已通过申请依次完成双方确认,帖子上只结案一次', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);

  // 第一条走完全部确认。
  assert.equal((await claims.confirmHandover(db, OWNER, postId, first, { now: NOW })).ok, true);
  assert.equal((await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 })).ok, true);

  // 结案的同时,第二条已通过申请被收成 cancelled——一帖只对应一条结案申请。
  assert.equal(claimRow(stores, second).status, 'cancelled', '落败的已通过申请要一起收掉');

  // 第二条无论谁去确认都不得成功:结案名额已被占用。
  const ownerLate = await claims.confirmHandover(db, OWNER, postId, second, { now: NOW + 200 });
  const claimantLate = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 300 });
  assert.equal(ownerLate.ok, false, '结案后发布者不能再推进第二条');
  assert.equal(claimantLate.ok, false, '结案后认领人也不能推进第二条');

  const closed = completedClaims(stores);
  assert.equal(closed.length, 1, `一帖只能有一条结案申请,实际 ${closed.length} 条: ${closed.map((row) => row.claimId).join(',')}`);
  assert.equal(closed[0].claimId, first, '先完成的那条是唯一结案申请');
  assert.equal(claimRow(stores, second).status !== 'completed', true, '后到的那条不得写成 completed');
});

test('唯一结案：帖子记录唯一结案申请 ID', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });

  const post = postRow(stores, postId);
  assert.equal(post.status, 'resolved');
  assert.equal(post.resolvedClaimId, first, `帖子必须记下唯一结案申请,实际 ${post.resolvedClaimId}`);
});

test('唯一结案：后到的那条申请被关闭,它的认领人看到的是终止而不是成功', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  await claims.confirmHandover(db, OWNER, postId, second, { now: NOW + 200 });
  await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 300 });

  const loser = claimRow(stores, second);
  assert.ok(['cancelled', 'rejected'].includes(loser.status), `落败申请应进终态,实际 ${loser.status}`);

  const mine = await claims.getMyClaims(db, OTHER_CLAIMANT);
  assert.equal(mine.ok, true, mine.message);
  assert.equal(mine.data.claims[0].status, loser.status);
  assert.equal(mine.data.claims[0].status === 'completed', false, '落败方不得看到已完成');
});

test('唯一结案：两条同时走到最后一方确认,只有一个成功', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, second, { now: NOW });

  const [a, b] = await Promise.all([
    claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 }),
    claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 100 }),
  ]);
  assert.equal([a, b].filter((result) => result.ok).length, 1, '并发结案只能成功一个');
  assert.equal(completedClaims(stores).length, 1, `结案申请恒为 1 条,实际 ${completedClaims(stores).length}`);
  assert.equal(postRow(stores, postId).resolvedClaimId, completedClaims(stores)[0].claimId, '帖子记录的就是那条');
});

test('唯一结案：已结案帖子上再确认任何申请都不得改写结案申请 ID', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  const before = postRow(stores, postId).resolvedClaimId;

  const retry = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 500 });
  assert.equal(retry.ok, false);
  assert.equal(postRow(stores, postId).resolvedClaimId, before, '结案申请 ID 不得被后续请求覆盖');
});

// ---------------------------------------------------------------------------
// 关闭 / 删除 / 取消 与最后一方确认竞争
// ---------------------------------------------------------------------------

test('竞争：关闭发生在最后一方确认的中间,不得两边都成功', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  // 最后一方确认:申请写入已成功、帖子推进之前,发布者关闭帖子。
  const restore = failConditionalUpdate(db, 'lost_found_posts', 1);
  const [confirmed] = await Promise.all([
    claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 }),
    (async () => {
      restore();
      return posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW + 50 });
    })(),
  ]);

  const post = postRow(stores, postId);
  const claim = claimRow(stores, first);
  const consistent =
    (post.status === 'resolved' && claim.status === 'completed' && post.resolvedClaimId === first)
    || (post.status === 'closed' && claim.status !== 'completed');
  assert.equal(consistent, true, `终态必须一致,实际帖子 ${post.status} / 申请 ${claim.status}`);

  if (post.status === 'resolved') {
    assert.equal(confirmed.ok, true, '结案成功时最后一方必须得到成功');
  } else {
    assert.equal(confirmed.ok, false, '帖子已关闭时确认不得返回成功');
  }
});

test('竞争：与关闭真正并发时,帖子终态唯一且申请与之一致', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  const [closeResult, confirmResult] = await Promise.all([
    posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW + 50 }),
    claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 60 }),
  ]);

  const post = postRow(stores, postId);
  const claim = claimRow(stores, first);
  assert.ok(['closed', 'resolved'].includes(post.status));
  assert.equal(closeResult.ok && confirmResult.ok, false, '关闭与确认不能同时成功');
  if (post.status === 'resolved') {
    assert.equal(claim.status, 'completed');
    assert.equal(post.resolvedClaimId, first);
    assert.equal(closeResult.failureClass, 'conflict');
  } else {
    assert.notEqual(claim.status, 'completed', '帖子关闭时申请不得 completed');
    assert.equal(post.resolvedClaimId, undefined, '未结案的帖子不得有结案申请 ID');
  }
});

test('竞争：删除发生在最后一方确认的中间,删除必须先看状态', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  const resolvedId = postRow(stores, postId).resolvedClaimId;

  const deleted = await posts.deletePost(db, OWNER, postId, { now: NOW + 200 });
  assert.equal(deleted.ok, true, '作者仍可删除自己已结案的帖子');
  // 删除是软删除,不能把结案事实抹掉。
  assert.equal(postRow(stores, postId).resolvedClaimId, resolvedId, '删除不得清掉结案申请 ID');
  assert.equal(claimRow(stores, first).status, 'completed', '删除不得改申请终态');
});

test('竞争：删除与最后一方确认并发时,不出现「删掉了却结案成功」以外的矛盾态', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  const [deleted, confirmed] = await Promise.all([
    posts.deletePost(db, OWNER, postId, { now: NOW + 100 }),
    claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 110 }),
  ]);
  const post = postRow(stores, postId);
  const claim = claimRow(stores, first);
  assert.equal(deleted.ok, true, '删除本身应当成功');
  // 关键不变量:要么申请结案且帖子记下结案 ID,要么申请没结案。
  if (claim.status === 'completed') {
    assert.equal(post.resolvedClaimId, first, '申请结案时帖子必须记下这条申请');
  } else {
    assert.notEqual(confirmed.ok, true, '没有结案时确认不得返回成功');
  }
});

test('竞争：取消另一条已通过申请不得影响结案,也不得清掉结案申请 ID', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  const resolvedId = postRow(stores, postId).resolvedClaimId;

  // 第二条在结案时已被收成 cancelled;再取消就是终态重放,不得改变任何事实。
  const cancelled = await claims.cancelClaim(db, OTHER_CLAIMANT, second, { now: NOW + 200 });
  assert.equal(cancelled.ok, false, '已在终态的申请不能再取消');
  assert.equal(cancelled.failureClass, 'conflict');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, resolvedId);
});

test('竞争：结案前取消另一条已通过申请,不影响本条结案', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  const cancelled = await claims.cancelClaim(db, OTHER_CLAIMANT, second, { now: NOW });
  assert.equal(cancelled.ok, true, cancelled.message);

  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW + 100 });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 200 });
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, first);
  assert.equal(completedClaims(stores).length, 1);
});

// ---------------------------------------------------------------------------
// 结案写入中途失败后重试
// ---------------------------------------------------------------------------

test('中途失败：结案申请写入失败后重试,收敛到唯一结案申请', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  const restore = failConditionalUpdate(db, 'lost_found_claims', 1);
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  restore();
  assert.ok(broken.ok || broken.failureClass === 'conflict' || broken.failureClass === 'internal', broken.message);

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 4000 });
  assert.equal(retried.ok, true, `重试必须自愈: ${retried.failureClass} ${retried.message}`);
  assert.equal(claimRow(stores, first).status, 'completed');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, first);
  assert.equal(completedClaims(stores).length, 1);
});

test('中途失败：帖子推进失败后重试,结案申请 ID 必须落上', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  const restore = failConditionalUpdate(db, 'lost_found_posts', 1);
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  restore();

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 4000 });
  assert.equal(retried.ok, true, retried.message);
  const post = postRow(stores, postId);
  assert.equal(post.status, 'resolved');
  assert.equal(post.resolvedClaimId, first, '重试必须把唯一结案申请 ID 补上');
});

test('中途失败：中途失败期间另一条申请不得抢走结案', async () => {
  const { db, stores } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });

  const restore = failConditionalUpdate(db, 'lost_found_posts', 1);
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  restore();

  // 第一条还没把帖子推进完,第二条试图抢先结案。
  await claims.confirmHandover(db, OWNER, postId, second, { now: NOW + 200 });
  const stolen = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 300 });
  assert.equal(stolen.ok, false, '第二条不得抢走结案');

  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 4000 });
  assert.equal(completedClaims(stores).length, 1);
  assert.equal(postRow(stores, postId).resolvedClaimId, first);
});

// ---------------------------------------------------------------------------
// 只有终态一致才返回成功
// ---------------------------------------------------------------------------

test('终态一致：申请 completed 但帖子没记下结案 ID 时,不得返回成功', async () => {
  const { db, stores } = createDb();
  const { postId, first } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });

  // 人为制造不一致:把帖子上的结案 ID 抹掉(模拟历史数据)。
  const row = postRow(stores, postId);
  delete row.resolvedClaimId;

  const result = await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 200 });
  assert.equal(result.ok, true, result.message);
  assert.equal(postRow(stores, postId).resolvedClaimId, first, '不一致时必须补齐后再返回成功');
});

test('终态一致：结案后 getMyClaims 只给一条已完成,其余是终止态', async () => {
  const { db } = createDb();
  const { postId, first, second } = await seedTwoAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  await claims.confirmHandover(db, OWNER, postId, second, { now: NOW + 200 });
  await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 300 });

  const firstSide = await claims.getMyClaims(db, CLAIMANT);
  const secondSide = await claims.getMyClaims(db, OTHER_CLAIMANT);
  assert.equal(firstSide.data.claims[0].status, 'completed');
  assert.notEqual(secondSide.data.claims[0].status, 'completed', '另一位认领人不得看到已完成');
});
