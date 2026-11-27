/**
 * 阶段二复审修复 · 交接仲裁（先写红用例，再改实现）。
 *
 * 起点 `4d21fdb` 的确认路径把**会写库的对账**放在校验之前：
 *
 * ```
 * confirmHandover
 *   → reconcileSettlement(db, postId)      ← 会改帖子的 status / resolvedClaimId
 *   → attemptConfirm → 校验帖子存在、是双方、状态合法
 * ```
 *
 * 于是三个不该发生的副作用：
 *
 * 1. **非参与者也能触发写库**。一个陌生账号（甚至一条不存在的 claim）调确认，
 *    对账照跑，帖子被改；然后才被告知 `forbidden` / `not_found`。
 * 2. **取消持有旧快照时最后一方确认的交错**。取消侧先读到 `accepted` + 帖子
 *    `verifying`，认为结案不成立；确认侧在这段时间里把帖子写成 `resolved`。
 *    取消侧拿着旧快照继续走，最终留下「帖子宣布由一条已取消的申请结案」。
 * 3. **已结案后读取申请瞬时失败**。`readClaim` 把读失败吞成 `null`，
 *    对账于是走「结案申请消失了」分支，把**已经成立**的结案退回 `verifying`。
 *    一次数据库抖动就能推翻一个真实的结案。
 *
 * 验收口径：先校验帖子、申请与参与方，再执行会写库的对账；最终状态要同时断言
 * 帖子、赢家申请与同帖其他申请；中断后重复调用能收尾。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const OTHER = 'openid-other';
const STRANGER = 'openid-stranger';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';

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

const rows = (stores, name) => allRows(stores, name);
const claimById = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);

/** 建一条帖 + 一条已通过的申请。 */
async function acceptedClaim(db, claimant = CLAIMANT) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  const claimId = submitted.data.claimId;
  await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW + 10 });
  return { postId, claimId };
}

// ---------------------------------------------------------------------------
// 1. 先校验，再对账
// ---------------------------------------------------------------------------

test('先校验后对账：陌生账号确认不得改动帖子', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  // 造一份「帖子已 resolved、申请还 accepted」的中断数据：对账一定会想改它。
  const postRow = rows(stores, POSTS)[0];
  postRow.status = 'resolved';
  postRow.resolvedClaimId = claimId;
  postRow.version += 1;
  const before = JSON.stringify(postRow);

  const result = await claims.confirmHandover(db, STRANGER, postId, claimId, { now: NOW + 100 });

  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'forbidden', `陌生账号应当直接被拒,实际 ${result.failureClass}`);
  assert.equal(JSON.stringify(rows(stores, POSTS)[0]), before, '被拒的调用不得改写任何帖子字段');
});

test('先校验后对账：不存在的申请不得触发对账写库', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  const postRow = rows(stores, POSTS)[0];
  postRow.status = 'resolved';
  postRow.resolvedClaimId = claimId;
  postRow.version += 1;
  const before = JSON.stringify(postRow);

  const result = await claims.confirmHandover(db, OWNER, postId, 'claim-does-not-exist', { now: NOW + 100 });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'not_found');
  assert.equal(JSON.stringify(rows(stores, POSTS)[0]), before, '申请不存在时不得先对账再拒绝');
});

test('先校验后对账：申请与帖子对不上时不得改动任何一方', async () => {
  const { db, stores } = createDb();
  const first = await acceptedClaim(db);
  const second = await acceptedClaim(db, OTHER);
  const beforeFirst = JSON.stringify(rows(stores, POSTS).find((row) => row.postId === first.postId));
  const beforeClaim = JSON.stringify(claimById(stores, first.claimId));

  // 拿 A 帖的申请号去确认 B 帖：这是明显的越界组合。
  const result = await claims.confirmHandover(db, OWNER, second.postId, first.claimId, { now: NOW + 100 });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'not_found');
  assert.equal(JSON.stringify(rows(stores, POSTS).find((row) => row.postId === first.postId)), beforeFirst);
  assert.equal(JSON.stringify(claimById(stores, first.claimId)), beforeClaim);
});

test('先校验后对账：帖子已删除时确认被拒,且不改申请', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await posts.deletePost(db, OWNER, postId, { now: NOW + 50 });
  const beforeClaim = JSON.stringify(claimById(stores, claimId));

  const result = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 100 });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'conflict');
  assert.equal(JSON.stringify(claimById(stores, claimId)), beforeClaim, '被拒的确认不得往申请上写时间戳');
});

// ---------------------------------------------------------------------------
// 2. 取消持有旧快照时最后一方确认的交错
// ---------------------------------------------------------------------------

test('取消交错：取消读到旧快照后最后一方确认落地,终态必须自洽', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  // A 方先确认一侧,让「最后一方确认」这一步成为决定性的一步。
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });

  const faults = createFaults(db);
  // 卡在取消**写库那一步的入口**:此刻它已经读完申请与帖子的旧快照
  // （accepted + 帖子 verifying,按旧快照算结案不成立）。
  const gate = faults.pause({
    collection: CLAIMS,
    target: 'where.update',
    when: ({ data }) => data !== undefined && data.status === 'cancelled',
  });
  const cancelPromise = claims.cancelClaim(db, OWNER, claimId, { now: NOW + 100 });

  await gate.paused;
  assert.equal(claimById(stores, claimId).status, 'accepted', '取消还停在写库之前');
  // 认定领人在这个窗口里完成最后一方确认。
  const confirmed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  assert.equal(confirmed.ok, true, `最后一方确认应当成功: ${confirmed.failureClass} ${confirmed.message}`);

  gate.release();
  const cancelled = await cancelPromise;
  faults.restore();

  const post = rows(stores, POSTS)[0];
  const claim = claimById(stores, claimId);
  assert.equal(claim.status, 'completed', `双方已确认,申请不得被取消,实际 ${claim.status}`);
  assert.equal(post.status, 'resolved', `帖子必须保持已结案,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, claimId, '结案申请必须是这条申请');
  assert.equal(claim.ownerConfirmedAt !== null && claim.claimantConfirmedAt !== null, true, '两个时间戳都要在');
  assert.equal(cancelled.ok, false, `确认已成立时取消不得成功,实际 ${cancelled.ok ? 'ok' : cancelled.failureClass}`);
});

test('取消交错：取消先落地时确认必须失败,帖子不能指向已取消的申请', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });

  const faults = createFaults(db);
  const gate = faults.pause({ collection: CLAIMS, target: 'where.update' });
  const cancelPromise = claims.cancelClaim(db, OWNER, claimId, { now: NOW + 100 });
  await gate.paused;
  const confirmed = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  gate.release();
  const cancelled = await cancelPromise;
  faults.restore();

  const claim = claimById(stores, claimId);
  const post = rows(stores, POSTS)[0];
  // 这一场只有一方能赢,但无论谁赢,终态都不许出现「帖子指向一条已取消的申请」。
  const selfContradictory = post.status === 'resolved' && claim.status !== 'completed';
  assert.equal(selfContradictory, false, `帖子宣布结案但申请是 ${claim.status}: ${JSON.stringify({ post: post.status, claim: claim.status })}`);
  assert.equal(cancelled.ok && confirmed.ok, false, '取消与最后一方确认不得同时成功');
});

// ---------------------------------------------------------------------------
// 3. 已结案后读取申请瞬时失败
// ---------------------------------------------------------------------------

test('结案后读申请失败：对账不得把已成立的结案退回待核验', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 20 });
  assert.equal(rows(stores, POSTS)[0].status, 'resolved');

  const faults = createFaults(db);
  // 对账要读结案申请,这一读失败（网络抖动,不是「不存在」）。
  // 直接调对账:确认路径后面还会自愈,掩盖这一处的错判。
  faults.once({ collection: CLAIMS, target: 'doc.get' });
  await claims.reconcileSettlement(db, postId, NOW + 100);
  faults.restore();

  const post = rows(stores, POSTS)[0];
  assert.equal(post.status, 'resolved', `读失败不是「结案申请消失了」,帖子不得退回 ${post.status}`);
  assert.equal(post.resolvedClaimId, claimId, '结案申请编号不得被清掉');
  assert.equal(claimById(stores, claimId).status, 'completed', '申请必须仍是已完成');
});

test('结案后读申请失败：帖子详情仍显示已结案', async () => {
  const { db } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 20 });

  const faults = createFaults(db);
  faults.once({ collection: CLAIMS, target: 'doc.get' });
  const viewed = await posts.getPost(db, CLAIMANT, postId);
  faults.restore();

  assert.equal(viewed.ok, true, viewed.message);
  assert.equal(viewed.data.post.status, 'resolved', '读失败时不得把「已结案」降级显示');
});

// ---------------------------------------------------------------------------
// 4. 三终态一起断言 + 中断后重复调用能收尾
// ---------------------------------------------------------------------------

test('三终态：结案时帖子 / 赢家申请 / 同帖其它申请同时到位', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  // 第二条已通过申请:它必须在结案时被关掉,不能停在 accepted。
  const second = await claims.submitClaim(db, OTHER, postId, { relation: '代同学认领', evidence: '同样细节' }, { now: NOW + 30 });
  const otherClaimId = second.data.claimId;
  await claims.reviewClaim(db, OWNER, otherClaimId, 'accepted', '', { now: NOW + 40 });

  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 100 });
  const done = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  assert.equal(done.ok, true, done.message);

  const post = rows(stores, POSTS)[0];
  const winner = claimById(stores, claimId);
  const loser = claimById(stores, otherClaimId);
  assert.equal(post.status, 'resolved', `帖子必须结案,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, claimId, '结案申请是赢家');
  assert.equal(winner.status, 'completed', `赢家申请必须 completed,实际 ${winner.status}`);
  assert.equal(loser.status, 'cancelled', `同帖其它已通过申请必须收成 cancelled,实际 ${loser.status}`);
  assert.ok(String(loser.reviewerNote ?? '').length > 0, '落败申请要留下可读的原因');
});

test('三终态：落败申请之后再确认不得返回成功', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  const second = await claims.submitClaim(db, OTHER, postId, { relation: '代同学认领', evidence: '细节' }, { now: NOW + 30 });
  const otherClaimId = second.data.claimId;
  await claims.reviewClaim(db, OWNER, otherClaimId, 'accepted', '', { now: NOW + 40 });
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 100 });
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });

  const late = await claims.confirmHandover(db, OTHER, postId, otherClaimId, { now: NOW + 300 });
  assert.equal(late.ok, false, '落败申请不得冒充结案');
  assert.equal(late.failureClass, 'conflict');
  assert.equal(claimById(stores, otherClaimId).status, 'cancelled', '落败申请的状态不得被改回 completed');
});

test('中断收尾：帖子已写结案、申请写失败后,重复调用把申请补齐', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });

  const faults = createFaults(db);
  // 只让「申请 → completed」那一次条件更新失败:帖子停在 resolved、申请停在 accepted。
  faults.once({
    collection: CLAIMS,
    target: 'where.update',
    when: ({ data }) => data !== undefined && data.status === 'completed',
  });
  const interrupted = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();

  assert.equal(rows(stores, POSTS)[0].status, 'resolved', '帖子这一步是成功的');
  // 无论上一次调用报什么,重复调用都必须把这条中断收尾。
  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  const post = rows(stores, POSTS)[0];
  const claim = claimById(stores, claimId);
  assert.equal(retried.ok, true, `重复调用必须能收尾: ${interrupted.failureClass} ${interrupted.message} → ${retried.failureClass} ${retried.message}`);
  assert.equal(claim.status, 'completed', `中断后重复调用必须把申请补齐,实际 ${claim.status}`);
  assert.equal(post.status, 'resolved');
  assert.equal(post.resolvedClaimId, claimId);
});

test('中断收尾：帖子这一步失败后,重复调用仍然只结案一次', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });

  const faults = createFaults(db);
  // 让「帖子 → resolved」这一步在整个调用内都失败:确认路径内部会重试 4 次,
  // 只失败一次会被重试吸收掉,测不到「帖子没结案时申请先完成」这条。
  faults.times({ collection: POSTS, target: 'where.update' }, 8);
  const interrupted = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  // 帖子那一步失败:申请不得被独立写成 completed（否则会出现「申请结案、帖子还待核验」）。
  assert.notEqual(
    claimById(stores, claimId).status, 'completed',
    `帖子没结案时申请不得先 completed（上一次调用: ${interrupted.failureClass} ${interrupted.message}）`,
  );

  const retried = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 200 });
  assert.equal(retried.ok, true, `重复调用必须能收尾: ${retried.failureClass} ${retried.message}`);
  assert.equal(rows(stores, POSTS)[0].status, 'resolved');
  assert.equal(claimById(stores, claimId).status, 'completed');
  assert.equal(rows(stores, POSTS)[0].resolvedClaimId, claimId);
});

test('中断收尾：对账把「帖子 resolved、申请 accepted、双方都确认过」补齐', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await acceptedClaim(db);
  await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 10 });
  // 手工构造中断态:帖子已结案、申请还 accepted,但双方确认时间都在。
  const postRow = rows(stores, POSTS)[0];
  postRow.status = 'resolved';
  postRow.resolvedClaimId = claimId;
  postRow.version += 1;
  const claimRow = claimById(stores, claimId);
  claimRow.claimantConfirmedAt = NOW + 20;

  await claims.reconcileSettlement(db, postId, NOW + 100);
  assert.equal(claimById(stores, claimId).status, 'completed', '双方确认都在时对账必须补完申请');
  assert.equal(rows(stores, POSTS)[0].status, 'resolved');
});
