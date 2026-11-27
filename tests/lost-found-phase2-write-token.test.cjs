/**
 * 阶段二修订 · 写入操作编号（先写红用例，再改实现）。
 *
 * 负责人本轮点名的第三条：**发布与补充等写入使用可核对的操作编号**，并覆盖
 * 同编号并发只落一条、写入成功但响应丢失、刷新失败继续锁定、存草稿后立即发布、
 * 补充后的状态再次变化；**刷新必须识别原操作，不能仅凭列表读取成功解锁**。
 *
 * 2c139f8 上被本文件锁定的缺陷：
 * - `createPost` 的幂等靠「先查 clientToken 再写」,不是原子占位:同编号并发两个请求
 *   都查不到，于是各写一条。认领有槽位集合，帖子和补充都没有。
 * - `updatePost` 完全不接编号:补充核验（`supplementClaim`）与草稿发布都按 version 推，
 *   响应丢失后的重放会被当成「新的写入」——补充场景下它按 `needs_more_info` 条件更新，
 *   重放必然失败；草稿发布场景下会连推两次版本。
 * - `checkAfterPending()` 只要 `getMyPosts()` 返回 ok 就解锁重试,
 *   于是「列表读到了、但里面没有这次发布」和「列表读到了、其实已经写进去」被当成同一件事。
 * - 发布页存草稿后只记 `editPostId`,不刷新 `editVersion`,紧接着发布必然撞乐观锁。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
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

// ---------------------------------------------------------------------------
// 同编号并发只落一条
// ---------------------------------------------------------------------------

test('同编号并发：两个发布请求同时到达,公开表与私密表各只有一条', async () => {
  const { db, stores } = createDb();
  const token = 'publish-concurrent-1';
  const [a, b] = await Promise.all([
    posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token }),
    posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token }),
  ]);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1, '同一个编号只能落一条帖');
  assert.equal(allRows(stores, 'lost_found_post_private').length, 1, '私密表同样只有一条');
  assert.ok(a.ok || b.ok, '至少一个请求要成功');
  const ids = [a, b].filter((result) => result.ok).map((result) => result.data.postId);
  assert.equal(new Set(ids).size, 1, '成功的请求必须指向同一条帖');
});

test('同编号并发：草稿并发同样只落一条', async () => {
  const { db, stores } = createDb();
  const token = 'draft-concurrent-1';
  await Promise.all([
    posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: token }),
    posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: token }),
  ]);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1);
});

test('同编号并发：不同账号各用同一串编号,各自一条不串号', async () => {
  const { db, stores } = createDb();
  const token = 'shared-token';
  await Promise.all([
    posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token }),
    posts.createPost(db, CLAIMANT, postInput({ title: '我丢了一串钥匙', type: 'lost' }), { now: NOW }, 'open', { clientToken: token }),
  ]);
  assert.equal(allRows(stores, 'lost_found_posts').length, 2, '编号是账号内唯一');
});

test('同编号并发：没有编号的两次发布仍然是两条（幂等不吞掉正常连发）', async () => {
  const { db, stores } = createDb();
  await Promise.all([
    posts.createPost(db, OWNER, postInput(), { now: NOW }),
    posts.createPost(db, OWNER, postInput(), { now: NOW }),
  ]);
  assert.equal(allRows(stores, 'lost_found_posts').length, 2);
});

// ---------------------------------------------------------------------------
// 写入成功但响应丢失
// ---------------------------------------------------------------------------

test('响应丢失：发布已写库但客户端没收到响应,重放回 ok 且不产生第二条', async () => {
  const { db, stores } = createDb();
  const token = 'publish-lost-response';
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(first.ok, true, first.message);
  const replay = await posts.createPost(db, OWNER, postInput({ title: '改写过的标题' }), { now: NOW + 30000 }, 'open', { clientToken: token });
  assert.equal(replay.ok, true, '重放必须回 ok');
  assert.equal(replay.data.postId, first.data.postId, '重放命中同一条');
  assert.equal(replay.data.duplicate, true, '要如实告诉调用方这是重放');
  assert.equal(allRows(stores, 'lost_found_posts').length, 1);
  assert.equal(allRows(stores, 'lost_found_posts')[0].title, '在一教捡到一串钥匙', '重放不得改写已落库内容');
});

test('响应丢失：编辑帖子的重放靠编号识别,不是靠 version 猜', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'update-lost-response';

  const first = await posts.updatePost(db, OWNER, postId, {
    title: '在一教捡到一串钥匙(补充)', version: created.data.post.version,
  }, { now: NOW + 1000 }, { clientToken: token });
  assert.equal(first.ok, true, first.message);
  const versionAfter = allRows(stores, 'lost_found_posts')[0].version;

  // 客户端没收到响应,用同一个编号重放（version 仍是它手里的旧值）。
  const replay = await posts.updatePost(db, OWNER, postId, {
    title: '在一教捡到一串钥匙(补充)', version: created.data.post.version,
  }, { now: NOW + 20000 }, { clientToken: token });
  assert.equal(replay.ok, true, `重放必须回 ok,不能报「帖子已被修改」: ${replay.failureClass}`);
  assert.equal(replay.data.duplicate, true, '要能认出这是同一次编辑');
  assert.equal(allRows(stores, 'lost_found_posts')[0].version, versionAfter, '重放不再推版本');
  assert.equal(allRows(stores, 'lost_found_posts')[0].title, '在一教捡到一串钥匙(补充)');
});

test('响应丢失：补充核验的重放回 ok,不因状态已变而失败', async () => {
  const { db, stores } = createDb();
  const postId = (await posts.createPost(db, OWNER, postInput(), { now: NOW })).data.postId;
  const submitted = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '第一次回答',
  }, { now: NOW });
  const claimId = submitted.data.claimId;
  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充', { now: NOW });

  const token = 'supplement-lost-response';
  const first = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充后的回答',
  }, { now: NOW + 1000 }, { clientToken: token });
  assert.equal(first.ok, true, first.message);
  const versionAfter = allRows(stores, 'lost_found_claims')[0].version;

  const replay = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充后的回答',
  }, { now: NOW + 20000 }, { clientToken: token });
  assert.equal(replay.ok, true, `补充的重放必须回 ok: ${replay.failureClass} ${replay.message}`);
  assert.equal(replay.data.claimId, claimId, '重放命中同一条申请');
  assert.equal(replay.data.duplicate, true);
  assert.equal(allRows(stores, 'lost_found_claims')[0].version, versionAfter, '重放不再推版本');
});

test('响应丢失：确认交接的重放不依赖编号也幂等（已经是条件写的自然结果）', async () => {
  const { db, stores } = createDb();
  const postId = (await posts.createPost(db, OWNER, postInput(), { now: NOW })).data.postId;
  const claimId = (await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '回答',
  }, { now: NOW })).data.claimId;
  await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW });
  const version = allRows(stores, 'lost_found_claims')[0].version;
  const replay = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 30000 });
  assert.equal(replay.ok, true, replay.message);
  assert.equal(allRows(stores, 'lost_found_claims')[0].version, version);
});

// ---------------------------------------------------------------------------
// 补充后的状态再次变化
// ---------------------------------------------------------------------------

test('补充后再变：补充成功后被发布者驳回,再补充必须按新状态处理', async () => {
  const { db, stores } = createDb();
  const postId = (await posts.createPost(db, OWNER, postInput(), { now: NOW })).data.postId;
  const claimId = (await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '第一次回答',
  }, { now: NOW })).data.claimId;

  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充', { now: NOW });
  const supplemented = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充回答',
  }, { now: NOW + 100 }, { clientToken: 'supplement-1' });
  assert.equal(supplemented.ok, true, supplemented.message);

  // 补充后状态变成 pending,发布者驳回 → 终态。
  await claims.reviewClaim(db, OWNER, claimId, 'rejected', '仍不符', { now: NOW + 200 });
  const again = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '第三次回答',
  }, { now: NOW + 300 }, { clientToken: 'supplement-2' });
  assert.equal(again.ok, true, `驳回后应允许重新申请: ${again.failureClass}`);
  assert.notEqual(again.data.claimId, claimId, '这是新申请,不是第三次补充');
});

test('补充后再变：同一编号在同一个目标上就是重放,不会写第二次', async () => {
  const { db, stores } = createDb();
  const postId = (await posts.createPost(db, OWNER, postInput(), { now: NOW })).data.postId;
  const claimId = (await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '第一次',
  }, { now: NOW })).data.claimId;
  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充', { now: NOW });

  const token = 'supplement-reuse';
  const first = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充一',
  }, { now: NOW + 100 }, { clientToken: token });
  assert.equal(first.ok, true, first.message);

  // 同账号 + 同操作类型 + 同目标 + 同编号 = 同一次操作:重放回摘要,不写库。
  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '再补充', { now: NOW + 200 });
  const replay = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充二',
  }, { now: NOW + 300 }, { clientToken: token });
  assert.equal(replay.ok, true, replay.message);
  assert.equal(replay.data.duplicate, true, '同编号同目标是重放');
  assert.equal(allRows(stores, 'lost_found_claims')[0].evidence, '补充一', '重放不得改写已落库内容');
});

test('补充后再变：换一个新编号才是第二次补充,内容真的写进去', async () => {
  const { db, stores } = createDb();
  const postId = (await posts.createPost(db, OWNER, postInput(), { now: NOW })).data.postId;
  const claimId = (await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '第一次',
  }, { now: NOW })).data.claimId;
  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充', { now: NOW });

  const first = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充一',
  }, { now: NOW + 100 }, { clientToken: 'supplement-a' });
  assert.equal(first.ok, true, first.message);

  await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '再补充', { now: NOW + 200 });
  const second = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '补充二',
  }, { now: NOW + 300 }, { clientToken: 'supplement-b' });
  assert.equal(second.ok, true, second.message);
  assert.equal(second.data.duplicate, false, '换了编号就是新操作');
  assert.equal(allRows(stores, 'lost_found_claims')[0].evidence, '补充二');
});

// ---------------------------------------------------------------------------
// 存草稿后立即发布
// ---------------------------------------------------------------------------

test('存草稿后立即发布：一次成功,不需要用户手动刷新版本', async () => {
  const { db, stores } = createDb();
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: 'draft-then-publish' });
  assert.equal(draft.ok, true, draft.message);

  const published = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version: draft.data.post.version,
  }, { now: NOW + 1000 }, { clientToken: 'publish-after-draft' });
  assert.equal(published.ok, true, published.message);
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'open');
});

test('存草稿后立即发布：存草稿的重放不得让随后的发布撞乐观锁', async () => {
  const { db, stores } = createDb();
  const draftToken = 'draft-replayed';
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: draftToken });
  assert.equal(draft.ok, true, draft.message);
  // 响应丢失,客户端重放存草稿。
  const replay = await posts.createPost(db, OWNER, postInput(), { now: NOW + 500 }, 'draft', { clientToken: draftToken });
  assert.equal(replay.ok, true, replay.message);
  const version = allRows(stores, 'lost_found_posts')[0].version;
  assert.equal(version, draft.data.post.version, '重放不推版本,客户端手里的版本仍然有效');

  const published = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version,
  }, { now: NOW + 1000 });
  assert.equal(published.ok, true, published.message);
});

test('存草稿后立即发布：发布的重放不会把已发布的帖子拨回草稿', async () => {
  const { db, stores } = createDb();
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft');
  const token = 'publish-from-draft';
  const first = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version: draft.data.post.version,
  }, { now: NOW + 100 }, { clientToken: token });
  assert.equal(first.ok, true, first.message);
  const replay = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version: draft.data.post.version,
  }, { now: NOW + 5000 }, { clientToken: token });
  assert.equal(replay.ok, true, replay.message);
  assert.equal(replay.data.duplicate, true);
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'open');
});

test('存草稿后立即发布：同一编号先存草稿再发布,服务端要能区分两次操作', async () => {
  const { db, stores } = createDb();
  const token = 'same-token-draft-then-publish';
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: token });
  assert.equal(draft.ok, true, draft.message);
  // 同一个编号再拿来发布:这是「同一次草稿的发布」,不能因为编号相同就当成重放返回草稿。
  const published = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version: draft.data.post.version,
  }, { now: NOW + 1000 }, { clientToken: token });
  assert.equal(published.ok, true, published.message);
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'open');
});
