/**
 * 阶段二第二段 · 认领与交接的失败复现测试（先写红用例，再改实现）。
 *
 * 覆盖负责人点名的六个场景：
 * - 同帖重复申请：同帖同人两个请求并发提交,活跃申请必须恒为 1 条（领域 T4）。
 * - 同一方重复确认：连点两次不推进状态、不改对方字段、version 不再涨（幂等）。
 * - 双方并发确认：两请求读到同一旧快照后并发写,申请必须 completed 且帖子 resolved。
 * - 关闭与确认并发：一方关闭帖子、另一方确认交接,不得两边都成功。
 * - 写入成功但响应丢失：客户端重放同一动作,服务端幂等回复成功且不产生第二条。
 * - 旧候选缓存及时失效：帖子结案/关闭后，过期的候选不得继续被 `listMatches` 返回。
 *
 * 并发用手写的「旧快照」手法复现：先各自读完再写，模拟两个请求交错。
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

async function seedAcceptedClaim(db) {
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

// ---------------------------------------------------------------------------
// 我的认领（B 重进查状态）
// ---------------------------------------------------------------------------

test('我的认领：只返回本人申请,不含他人申请,也不回传核验回答原文', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const mine = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '合成私密回答' }, { now: NOW });
  assert.equal(mine.ok, true, mine.message);
  await claims.submitClaim(db, OTHER_CLAIMANT, postId, { relation: '帮同学问', evidence: '另一份回答' }, { now: NOW });

  const result = await claims.getMyClaims(db, CLAIMANT);
  assert.equal(result.ok, true, result.message);
  const rows = result.data.claims;
  assert.equal(rows.length, 1, '只返回本人的申请');
  assert.equal(rows[0].claimId, mine.data.claimId);
  assert.equal(rows[0].evidence, '', '认领人视角不回显核验回答原文');
  assert.equal(JSON.stringify(result.data).includes('另一份回答'), false, '他人回答一个字节都不能带出');
});

test('我的认领：带出帖子摘要供列表渲染,取消/已拒绝也保留在列表里', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, { now: NOW });
  const claimId = submitted.data.claimId;

  const pending = (await claims.getMyClaims(db, CLAIMANT)).data.claims[0];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.postTitle, '在一教捡到一串钥匙', '列表要能显示帖子标题');
  assert.equal(pending.postStatus, 'verifying');

  await claims.reviewClaim(db, OWNER, claimId, 'rejected', '核验信息不符', { now: NOW });
  const after = (await claims.getMyClaims(db, CLAIMANT)).data.claims;
  assert.equal(after.length, 1, '终态申请仍留在列表里(否则用户以为丢了)');
  assert.equal(after[0].status, 'rejected');
  assert.equal(after[0].reviewerNote, '核验信息不符', '要求/拒绝原因要能读到');
});

test('我的认领：按更新时间倒序,最近的在前', async () => {
  const { db } = createDb();
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const second = await posts.createPost(db, OWNER, postInput({ title: '在图书馆捡到一张校园卡', category: '校园卡', locationArea: '图书馆' }), { now: NOW });
  await claims.submitClaim(db, CLAIMANT, first.data.postId, { relation: '本人遗失', evidence: 'a' }, { now: NOW });
  await claims.submitClaim(db, CLAIMANT, second.data.postId, { relation: '本人遗失', evidence: 'b' }, { now: NOW + 1000 });
  const rows = (await claims.getMyClaims(db, CLAIMANT)).data.claims;
  assert.equal(rows.length, 2);
  assert.ok(rows[0].updatedAt >= rows[1].updatedAt, '最近更新的在前');
});

// ---------------------------------------------------------------------------
// 同帖重复申请
// ---------------------------------------------------------------------------

test('同帖重复申请：并发两个请求只留一条活跃申请', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;

  // 两个请求都先读到「还没有活跃申请」,再各自写——用 collect-then-write 复现交错。
  const [a, b] = await Promise.all([
    claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '第一次' }, { now: NOW }),
    claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '第二次' }, { now: NOW }),
  ]);
  const activeRows = allRows(stores, 'lost_found_claims').filter((row) => ['pending', 'needs_more_info', 'accepted', 'disputed'].includes(row.status));
  assert.equal(activeRows.length, 1, `活跃申请必须恒为 1 条,实际 ${activeRows.length}`);
  assert.ok(a.ok || b.ok, '至少一个请求要成功,不能两个都失败');
  const okIds = [a, b].filter((result) => result.ok).map((result) => result.data.claimId);
  assert.equal(new Set(okIds).size, 1, '成功的两个请求必须指向同一条申请');
});

test('同帖重复申请：顺序重复提交也拒绝,且区分得出「已有申请」', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const first = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, { now: NOW });
  assert.equal(first.ok, true);
  const second = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '再一次' }, { now: NOW });
  assert.equal(second.ok, false);
  assert.equal(second.failureClass, 'conflict');
  assert.equal(second.data.existingClaimId, first.data.claimId, '要告诉调用方已有一条,便于页面回显进度');
});

test('同帖重复申请：两个不同的人各自一条,互不影响', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: 'a' }, { now: NOW });
  await claims.submitClaim(db, OTHER_CLAIMANT, postId, { relation: '帮同学问', evidence: 'b' }, { now: NOW });
  assert.equal(allRows(stores, 'lost_found_claims').length, 2);
});

// ---------------------------------------------------------------------------
// 同一方重复确认
// ---------------------------------------------------------------------------

test('同一方重复确认：连点两次不推进状态、不改对方字段、version 不再涨', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  const first = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  assert.equal(first.ok, true, first.message);
  const versionAfterFirst = allRows(stores, 'lost_found_claims')[0].version;

  const second = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 3000 });
  assert.equal(second.ok, true, '重复确认也返回 ok(幂等,不能让用户看到报错)');
  assert.equal(second.data.claim.status, 'accepted', '单方重复确认不得跳到 completed');
  assert.equal(second.data.claim.claimantConfirmedAt, null, '不得写对方字段');
  const row = allRows(stores, 'lost_found_claims')[0];
  assert.equal(row.version, versionAfterFirst, '幂等重试不再增版本');
  const post = (await posts.getPost(db, OWNER, postId)).data.post;
  assert.equal(post.status, 'verifying', '单方确认不结案');
});

test('同一方重复确认：认领人重复确认镜像同样幂等', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW });
  const versionAfterFirst = allRows(stores, 'lost_found_claims')[0].version;
  const again = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 2000 });
  assert.equal(again.ok, true);
  assert.equal(again.data.claim.ownerConfirmedAt, null);
  assert.equal(allRows(stores, 'lost_found_claims')[0].version, versionAfterFirst);
});

test('同一方重复确认：结案之后再点仍然是 ok,不会把状态弄坏', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });
  const afterComplete = allRows(stores, 'lost_found_claims')[0].version;
  const retry = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 2000 });
  assert.equal(retry.ok, true);
  assert.equal(retry.data.claim.status, 'completed');
  assert.equal(allRows(stores, 'lost_found_claims')[0].version, afterComplete, '终态重试不再写');
  assert.equal((await posts.getPost(db, OWNER, postId)).data.post.status, 'resolved');
});

// ---------------------------------------------------------------------------
// 双方并发确认
// ---------------------------------------------------------------------------

test('双方并发确认：申请 completed 且帖子 resolved,两个时间戳都在', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);

  // 交错复现：两个请求都在「双方均未确认」的同一快照上判断,再各自写。
  const ownerPromise = claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  const claimantPromise = claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  const [ownerResult, claimantResult] = await Promise.all([ownerPromise, claimantPromise]);

  assert.equal(ownerResult.ok, true, ownerResult.message);
  assert.equal(claimantResult.ok, true, claimantResult.message);

  // 库里的终态是硬要求:两边都确认过就必须 completed + resolved。
  const row = allRows(stores, 'lost_found_claims')[0];
  assert.equal(row.status, 'completed', `双方确认后申请必须是 completed,实际 ${row.status}`);
  assert.notEqual(row.ownerConfirmedAt, null, '发布者时间戳要落库');
  assert.notEqual(row.claimantConfirmedAt, null, '认领人时间戳要落库');
  const post = (await posts.getPost(db, OWNER, postId)).data.post;
  assert.equal(post.status, 'resolved', `双方确认后帖子必须是 resolved,实际 ${post.status}`);

  // 后到的那个请求必须已经在响应里给出结案态(它写完之后重读过);
  // 先返回的一侧在它写库时对方还没确认,响应停在「待对方确认」是正确行为。
  assert.ok(
    [ownerResult, claimantResult].some((result) => result.data.claim.status === 'completed'),
    `后到的请求必须回 completed: ${ownerResult.data.claim.status} / ${claimantResult.data.claim.status}`,
  );
});

test('双方并发确认：两个时间戳几乎同时到达也不丢,版本反映两次写入', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  const before = allRows(stores, 'lost_found_claims')[0].version;
  await Promise.all([
    claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW }),
    claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW }),
  ]);
  const row = allRows(stores, 'lost_found_claims')[0];
  assert.ok(row.version > before, 'version 至少要涨一次');
  assert.equal(row.status, 'completed');
});

// ---------------------------------------------------------------------------
// 关闭与确认并发
// ---------------------------------------------------------------------------

test('关闭与确认并发：不得两边都成功,帖子终态只有一个', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);

  const [closeResult, confirmResult] = await Promise.all([
    posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW }),
    claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 50 }),
  ]);

  const post = allRows(stores, 'lost_found_posts')[0];
  assert.ok(['closed', 'resolved'].includes(post.status), `帖子终态必须唯一,实际 ${post.status}`);
  const bothSucceeded = closeResult.ok && confirmResult.ok;
  assert.equal(bothSucceeded, false, '关闭与确认不能同时成功');

  if (confirmResult.ok) {
    // 确认赢了:帖子 resolved、申请 completed,关闭必须被拒。
    assert.equal(post.status, 'resolved');
    assert.equal(allRows(stores, 'lost_found_claims')[0].status, 'completed');
    assert.equal(closeResult.failureClass, 'conflict');
  } else {
    // 关闭赢了:帖子 closed,确认必须被拒且不得把申请推进到 completed。
    assert.equal(post.status, 'closed');
    assert.equal(confirmResult.failureClass, 'conflict');
    const claim = allRows(stores, 'lost_found_claims')[0];
    assert.notEqual(claim.status, 'completed', '帖子已关闭时申请不得 completed');
  }
});

test('关闭与确认并发：已关闭帖子上的确认被拒,帖子保持 closed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  await posts.closePost(db, OWNER, postId, '已线下找回', { now: NOW });
  const confirmed = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 1000 });
  assert.equal(confirmed.ok, false, '已关闭的帖子不能再确认交接');
  assert.equal(confirmed.failureClass, 'conflict');
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'closed');
});

// ---------------------------------------------------------------------------
// 写入成功但响应丢失
// ---------------------------------------------------------------------------

test('响应丢失：确认已写库但客户端重放,第二请求幂等成功且不重复写', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  const snapshot = allRows(stores, 'lost_found_claims')[0];
  const versionAfterWrite = snapshot.version;
  const confirmedAt = snapshot.ownerConfirmedAt;

  // 客户端没收到响应,带同一 claimId 重放。
  const replay = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 8000 });
  assert.equal(replay.ok, true, '重放必须回 ok,否则用户会以为没写进去');
  assert.equal(replay.data.claim.ownerConfirmedAt, confirmedAt, '保留首次写入的时间戳,不覆盖');
  assert.equal(allRows(stores, 'lost_found_claims')[0].version, versionAfterWrite, '重放不再写库');
});

test('响应丢失：提交认领后重放同一动作,不产生第二条申请', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'claim-attempt-1';
  const first = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, { now: NOW }, { clientToken: token });
  assert.equal(first.ok, true);
  const replay = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, { now: NOW + 4000 }, { clientToken: token });
  assert.equal(replay.ok, true, '重放回 ok');
  assert.equal(replay.data.claimId, first.data.claimId, '重放命中同一条');
  assert.equal(allRows(stores, 'lost_found_claims').length, 1);
});

// ---------------------------------------------------------------------------
// 旧候选缓存失效
// ---------------------------------------------------------------------------

test('候选失效：结案后过期候选不再被 listMatches 返回', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAcceptedClaim(db);
  // 在别的帖子上跑一次召回,让候选行先落库(带 expiresAt)。
  const other = await posts.createPost(db, OTHER_CLAIMANT, postInput({ type: 'lost', title: '我丢了一串钥匙' }), { now: NOW });
  const recall = await matches.listMatches(db, other.data.postId, { now: NOW }, OTHER_CLAIMANT);
  assert.equal(recall.ok, true, recall.message);
  assert.ok(allRows(stores, 'lost_found_matches').length > 0, '先要有候选行');

  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 1000 });

  const after = await matches.listMatches(db, other.data.postId, { now: NOW + 2000 }, OTHER_CLAIMANT);
  assert.equal(after.ok, true, after.message);
  const ids = after.data.matches.map((match) => match.candidatePostId);
  assert.equal(ids.includes(postId), false, `已结案的帖子不得继续出现在候选里: ${JSON.stringify(ids)}`);
});

test('候选失效：帖子被关闭后,它的候选也及时失效', async () => {
  const { db } = createDb();
  const source = await posts.createPost(db, OWNER, postInput({ type: 'lost', title: '我丢了一串钥匙' }), { now: NOW });
  const candidate = await posts.createPost(db, OTHER_CLAIMANT, postInput(), { now: NOW });
  const first = await matches.listMatches(db, source.data.postId, { now: NOW }, OWNER);
  assert.equal(first.ok, true, first.message);
  assert.equal(first.data.matches.length, 1, '关闭前应有 1 条候选');

  // 关闭候选帖要由它的作者来做,越权会被拒——这里用候选帖的 owner。
  await posts.closePost(db, OTHER_CLAIMANT, candidate.data.postId, '已线下找回', { now: NOW });
  const after = await matches.listMatches(db, source.data.postId, { now: NOW + 1000 }, OWNER);
  assert.equal(after.ok, true);
  assert.equal(after.data.matches.length, 0, '被关闭的帖子必须从候选里消失,不能等缓存过期');
});

test('候选失效：候选帖子改成草稿后也不再返回', async () => {
  const { db } = createDb();
  const source = await posts.createPost(db, OWNER, postInput({ type: 'lost', title: '我丢了一串钥匙' }), { now: NOW });
  await posts.createPost(db, OTHER_CLAIMANT, postInput(), { now: NOW });
  const first = await matches.listMatches(db, source.data.postId, { now: NOW }, OWNER);
  assert.equal(first.data.matches.length, 1);
  // 把候选帖删除(软删除)后重查。
  const candidateId = first.data.matches[0].candidatePostId;
  await posts.deletePost(db, OTHER_CLAIMANT, candidateId, { now: NOW });
  const after = await matches.listMatches(db, source.data.postId, { now: NOW + 1000 }, OWNER);
  assert.equal(after.data.matches.length, 0, '被删除的候选帖子必须立刻失效');
});
