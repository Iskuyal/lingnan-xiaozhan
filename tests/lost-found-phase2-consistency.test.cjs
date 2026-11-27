/**
 * 阶段二修订 · 交接 / 帖子终态 / 认领槽位一致性（先写红用例，再改实现）。
 *
 * 2c139f8 上被本文件锁定的缺陷：
 * - `reviewClaim` 的迁移表允许 `accepted → completed`，于是发布者一次审核动作就能结案，
 *   绕过「双方确认」。审核动作只该处理申请（通过 / 要求补充 / 拒绝 / 取消），
 *   结案只能由 `confirmHandover` 在双方都确认后发生。
 * - 槽位只在 `cancelClaim` 释放。被驳回（终态）之后同一个人再也申请不了：
 *   槽位残留让 `submitClaim` 撞重复键，随后按「已有活跃申请」回答，可活跃申请其实是 0 条。
 * - 第二方确认时先推进帖子再改申请。帖子推进成功、申请写入失败后，重试会因为
 *   帖子已 `resolved`（`isPostActive` 为假）永久返回 conflict，留下「帖子结案、申请停在 accepted」。
 * - `listMatches` 只在候选为空时才检查源帖状态；源帖已结案 / 已关闭时，落库的候选照样返回。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const matches = require('../dist/cloudfunctions/lost-found/matches.js');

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

async function seedPost(db, overrides = {}, now = NOW) {
  const created = await posts.createPost(db, OWNER, postInput(overrides), { now });
  assert.equal(created.ok, true, created.message);
  return created.data.postId;
}

async function seedClaim(db, postId, claimant = CLAIMANT, now = NOW) {
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now });
  assert.equal(submitted.ok, true, submitted.message);
  return submitted.data.claimId;
}

async function seedAccepted(db, claimant = CLAIMANT) {
  const postId = await seedPost(db);
  const claimId = await seedClaim(db, postId, claimant);
  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
  assert.equal(reviewed.ok, true, reviewed.message);
  return { postId, claimId };
}

function claimRow(stores, claimId) {
  return allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
}

function postRow(stores, postId) {
  return allRows(stores, 'lost_found_posts').find((row) => row.postId === postId);
}

function activeClaims(stores) {
  return allRows(stores, 'lost_found_claims').filter(
    (row) => ['pending', 'needs_more_info', 'accepted', 'disputed'].includes(row.status),
  );
}

/**
 * 让某个集合的 `where(...).update()` 失败 `times` 次，之后恢复正常。
 *
 * 为什么只挂 `where().update()`：业务里所有状态推进都走条件更新，
 * 用 `doc().update()` 制造失败会绕开乐观锁，测出来的是另一条路径。
 */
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
// 审核动作只能处理申请
// ---------------------------------------------------------------------------

test('审核范围：reviewClaim 不得把申请直接推到 completed,结案只能由双方确认发生', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);

  const direct = await claims.reviewClaim(db, OWNER, claimId, 'completed', '', { now: NOW });
  assert.equal(direct.ok, false, '发布者一次审核就结案等于绕过双方确认');
  assert.notEqual(claimRow(stores, claimId).status, 'completed');
  assert.notEqual(postRow(stores, postId).status, 'resolved', '帖子不得因审核动作结案');
  assert.equal(postRow(stores, postId).status, 'verifying');
});

test('审核范围：reviewClaim 的合法目标是处理申请,不含 completed/disputed', async () => {
  const { db } = createDb();
  const { claimId } = await seedAccepted(db);
  for (const toStatus of ['completed', 'disputed', 'pending']) {
    const result = await claims.reviewClaim(db, OWNER, claimId, toStatus, '', { now: NOW });
    assert.equal(result.ok, false, `accepted → ${toStatus} 不属于审核动作`);
  }
  const cancelled = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '已完成线下交接', { now: NOW });
  assert.equal(cancelled.ok, true, cancelled.message);
});

test('审核范围：通过的申请在双方确认前,帖子停在 verifying 而不是 resolved', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal(postRow(stores, postId).status, 'verifying');
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  assert.equal(postRow(stores, postId).status, 'verifying', '单方确认仍不结案');
});

// ---------------------------------------------------------------------------
// 驳回 / 取消之后重新申请
// ---------------------------------------------------------------------------

test('驳回后重新申请：被驳回的人可以再申请,旧申请保留为 rejected', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const firstClaimId = await seedClaim(db, postId);
  const rejected = await claims.reviewClaim(db, OWNER, firstClaimId, 'rejected', '核验信息不符', { now: NOW });
  assert.equal(rejected.ok, true, rejected.message);

  const again = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字，另外挂绳末端有磨损',
  }, { now: NOW + 1000 });
  assert.equal(again.ok, true, `驳回后应允许重新申请: ${again.failureClass} ${again.message}`);
  assert.notEqual(again.data.claimId, firstClaimId, '重新申请是新的一条,不复用被驳回的那条');
  assert.equal(claimRow(stores, firstClaimId).status, 'rejected', '旧申请保持终态');
  assert.equal(activeClaims(stores).length, 1, '活跃申请恒为 1 条');
});

test('驳回后重新申请：槽位随终态释放,残留槽位不得让人永远申请不了', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const claimId = await seedClaim(db, postId);
  await claims.reviewClaim(db, OWNER, claimId, 'rejected', '不符', { now: NOW });

  const slots = allRows(stores, 'lost_found_claim_slots');
  assert.equal(slots.length, 0, `终态申请必须释放槽位,残留 ${slots.length} 条`);
  const again = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '补充特征' }, { now: NOW + 1000 });
  assert.equal(again.ok, true, again.message);
});

test('取消后重新申请：本人取消后可以再申请,帖子回到可认领', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const claimId = await seedClaim(db, postId);
  const cancelled = await claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW });
  assert.equal(cancelled.ok, true, cancelled.message);
  assert.equal(allRows(stores, 'lost_found_claim_slots').length, 0, '取消要释放槽位');
  assert.equal(postRow(stores, postId).status, 'open', '全部申请结清后帖子回到 open,别人才能继续认领');

  const again = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '另一份回答' }, { now: NOW + 1000 });
  assert.equal(again.ok, true, again.message);
});

test('驳回后帖子回到 open：最后一条活跃申请被驳回时,帖子不得停在 verifying', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const claimId = await seedClaim(db, postId);
  await claims.reviewClaim(db, OWNER, claimId, 'rejected', '不符', { now: NOW });
  assert.equal(postRow(stores, postId).status, 'open', '没有活跃申请就不该停在待核验');
});

test('部分结清：同帖还有别的活跃申请时,驳回不得把帖子拨回 open', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const first = await seedClaim(db, postId, CLAIMANT);
  await seedClaim(db, postId, OTHER_CLAIMANT);
  await claims.reviewClaim(db, OWNER, first, 'rejected', '不符', { now: NOW });
  assert.equal(postRow(stores, postId).status, 'verifying', '还有人等着核验');
  assert.equal(activeClaims(stores).length, 1);
});

// ---------------------------------------------------------------------------
// 第二方确认中途写入失败与恢复
// ---------------------------------------------------------------------------

test('确认中途失败：帖子推进成功、申请写入失败后,重试必须收敛到 completed + resolved', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });

  const restore = failConditionalUpdate(db, 'lost_found_claims', 1);
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });
  restore();

  const midwayPost = postRow(stores, postId).status;
  const midwayClaim = claimRow(stores, claimId).status;
  if (midwayPost === 'resolved' && midwayClaim !== 'completed') {
    const recovered = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 5000 });
    assert.equal(recovered.ok, true, `中间态必须能自愈: ${recovered.failureClass} ${recovered.message}`);
  }

  assert.equal(claimRow(stores, claimId).status, 'completed', `申请必须收敛到 completed,实际 ${midwayClaim}`);
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.notEqual(claimRow(stores, claimId).ownerConfirmedAt, null);
  assert.notEqual(claimRow(stores, claimId).claimantConfirmedAt, null);
  assert.ok(broken.ok || broken.failureClass === 'internal', `写入失败的报错要可读: ${broken.failureClass} ${broken.message}`);
});

test('确认中途失败：帖子写入失败时,申请不得先落 completed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });

  const restore = failConditionalUpdate(db, 'lost_found_posts', 1);
  const broken = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });
  restore();
  if (!broken.ok) {
    assert.notEqual(claimRow(stores, claimId).status, 'completed', '帖子未结案时申请不得 completed');
    const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 5000 });
    assert.equal(retried.ok, true, retried.message);
  }
  assert.equal(claimRow(stores, claimId).status, 'completed');
  assert.equal(postRow(stores, postId).status, 'resolved');
});

test('确认中途失败：重试是幂等的,不会把两个时间戳刷成新值', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });
  const snapshot = { ...claimRow(stores, claimId) };
  const version = snapshot.version;

  const replay = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 9000 });
  assert.equal(replay.ok, true, replay.message);
  const after = claimRow(stores, claimId);
  assert.equal(after.ownerConfirmedAt, snapshot.ownerConfirmedAt);
  assert.equal(after.claimantConfirmedAt, snapshot.claimantConfirmedAt);
  assert.equal(after.version, version, '终态重放不再写库');
});

// ---------------------------------------------------------------------------
// 关闭与取消并发
// ---------------------------------------------------------------------------

test('关闭与取消并发：帖子 closed + 申请 cancelled,不得出现 completed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await Promise.all([
    posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW }),
    claims.cancelClaim(db, CLAIMANT, claimId, { now: NOW + 10 }),
  ]);
  const post = postRow(stores, postId);
  const claim = claimRow(stores, claimId);
  assert.equal(post.status, 'closed', `帖子终态应为 closed,实际 ${post.status}`);
  assert.equal(claim.status, 'cancelled', `申请终态应为 cancelled,实际 ${claim.status}`);
  assert.equal(allRows(stores, 'lost_found_claim_slots').length, 0, '取消要释放槽位');
});

test('关闭与取消并发：取消后再确认被拒,帖子仍 closed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  await posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW });
  const confirm = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });
  assert.equal(confirm.ok, false);
  assert.equal(confirm.failureClass, 'conflict');
  assert.equal(postRow(stores, postId).status, 'closed');
  assert.notEqual(claimRow(stores, claimId).status, 'completed');
});

test('关闭并发：两个关闭请求只有一个成功,原因只落一份', async () => {
  const { db, stores } = createDb();
  const { postId } = await seedAccepted(db);
  const [a, b] = await Promise.all([
    posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW }),
    posts.closePost(db, OWNER, postId, '重复关闭', { now: NOW + 10 }),
  ]);
  assert.equal([a, b].filter((result) => result.ok).length, 1, '并发关闭只能成功一次');
  assert.equal(postRow(stores, postId).status, 'closed');
  const auditRows = allRows(stores, 'lost_found_audit_events').filter((row) => String(row.summary).startsWith('关闭'));
  assert.equal(auditRows.length, 1, '关闭只写一次审计');
});

// ---------------------------------------------------------------------------
// 多个申请竞争同一帖
// ---------------------------------------------------------------------------

test('多申请竞争：同帖两名申请者,只有被通过的那条能进入交接', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const first = await seedClaim(db, postId, CLAIMANT);
  const second = await seedClaim(db, postId, OTHER_CLAIMANT);
  assert.equal(activeClaims(stores).length, 2);

  const accepted = await claims.reviewClaim(db, OWNER, first, 'accepted', '', { now: NOW });
  assert.equal(accepted.ok, true, accepted.message);

  const otherConfirm = await claims.confirmHandover(db, OTHER_CLAIMANT, postId, second, { now: NOW + 500 });
  assert.equal(otherConfirm.ok, false, '未被通过的申请不能确认交接');
  assert.equal(otherConfirm.failureClass, 'conflict');
  assert.notEqual(claimRow(stores, second).status, 'completed');
  assert.equal(postRow(stores, postId).status, 'verifying');
});

test('多申请竞争：一条结案后其余申请不得再把帖子拨回 verifying', async () => {
  const { db, stores } = createDb();
  const postId = await seedPost(db);
  const first = await seedClaim(db, postId, CLAIMANT);
  const second = await seedClaim(db, postId, OTHER_CLAIMANT);
  await claims.reviewClaim(db, OWNER, first, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });
  assert.equal(postRow(stores, postId).status, 'resolved');

  const stray = await claims.reviewClaim(db, OWNER, second, 'accepted', '', { now: NOW + 200 });
  assert.equal(stray.ok, false, '帖子已结案,不能再通过第二条申请');
  assert.equal(postRow(stores, postId).status, 'resolved', '帖子终态不得被拨回 verifying');
});

test('多申请竞争：一条结案后其余申请仍可在本人列表里读到', async () => {
  const { db } = createDb();
  const postId = await seedPost(db);
  const first = await seedClaim(db, postId, CLAIMANT);
  await seedClaim(db, postId, OTHER_CLAIMANT);
  await claims.reviewClaim(db, OWNER, first, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, first, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, first, { now: NOW + 100 });

  const mine = await claims.getMyClaims(db, OTHER_CLAIMANT);
  assert.equal(mine.ok, true, mine.message);
  assert.equal(mine.data.claims.length, 1, '旁观申请仍留在本人的列表里');
  assert.equal(mine.data.claims[0].postStatus, 'resolved', '要能看出帖子已结案');
});

// ---------------------------------------------------------------------------
// 源帖 / 候选帖失效后不再返回缓存
// ---------------------------------------------------------------------------

test('源帖失效：源帖结案后,已落库的候选不再返回', async () => {
  const { db, stores } = createDb();
  const sourceId = await seedPost(db, { type: 'lost', title: '我丢了一串钥匙' });
  await seedPost(db);
  const first = await matches.listMatches(db, sourceId, { now: NOW }, OWNER);
  assert.equal(first.ok, true, first.message);
  assert.equal(first.data.matches.length, 1, '先要有落库的候选');
  assert.ok(allRows(stores, 'lost_found_matches').length > 0);

  const closed = await posts.closePost(db, OWNER, sourceId, '已自行找回', { now: NOW });
  assert.equal(closed.ok, true, closed.message);

  const after = await matches.listMatches(db, sourceId, { now: NOW + 1000 }, OWNER);
  assert.equal(after.ok, false, '源帖已失效时不得继续返回缓存候选');
  assert.equal(after.failureClass, 'conflict');
  assert.deepEqual(after.data, {}, '拒绝时不得带候选数据');
});

test('源帖失效：源帖被删除后,候选同样不返回', async () => {
  const { db } = createDb();
  const sourceId = await seedPost(db, { type: 'lost', title: '我丢了一串钥匙' });
  await seedPost(db);
  await matches.listMatches(db, sourceId, { now: NOW }, OWNER);
  const deleted = await posts.deletePost(db, OWNER, sourceId, { now: NOW });
  assert.equal(deleted.ok, true, deleted.message);
  const after = await matches.listMatches(db, sourceId, { now: NOW + 1000 }, OWNER);
  assert.equal(after.ok, false);
  assert.equal(after.failureClass, 'not_found');
});

test('候选帖失效：候选帖被物理删除后立刻不返回', async () => {
  const { db, stores } = createDb();
  const sourceId = await seedPost(db, { type: 'lost', title: '我丢了一串钥匙' });
  const candidateId = await seedPost(db);
  const first = await matches.listMatches(db, sourceId, { now: NOW }, OWNER);
  assert.equal(first.data.matches.length, 1);

  await db.collection('lost_found_posts').doc(candidateId).remove();
  const after = await matches.listMatches(db, sourceId, { now: NOW + 1000 }, OWNER);
  assert.equal(after.ok, true, after.message);
  assert.equal(after.data.matches.length, 0, '物理删除的候选必须立刻消失');
  assert.equal(allRows(stores, 'lost_found_matches').length > 0, true, '落库行仍在不影响返回结果');
});
