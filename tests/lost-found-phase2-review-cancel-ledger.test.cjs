/**
 * 阶段二收口（第四轮）· 审核取消（`accepted → cancelled`）的写入记账闭环。
 *
 * **先写红用例，再改实现。** 交接页「取消这条申请」按钮走的是
 * `reviewClaim(claimId, 'cancelled', note, clientToken)`。起点这一支：
 *
 * ```ts
 * if (toStatus === 'cancelled' && claim.status === 'accepted') {
 *   const cancelled = await cancelAcceptedClaim(db, openid, claim, ctx);
 *   await release();            // 占位被删掉
 *   return cancelled;
 * }
 * ```
 *
 * `cancelClaimAfterReconcile` 只改业务行状态，**不写** `lastWriteToken` /
 * `lastWriteKind` / `lastWriteActorOpenId`，也不 `completeWrite`。两件事同时发生：
 *
 * 1. 取消已经落库，但占位被删、回执没有、业务行上不留编号；
 * 2. 页面断线后点「刷新核对结果」，`checkWrite(kind: 'review')` 按
 *    「回执空 / 占位空 / 业务表查不到」回答 `absent` —— 对一次**已经生效**的取消
 *    解锁重试，而带原编号重试会撞「状态不是 accepted」报 `conflict`。
 *
 * 本文件同时覆盖服务端与端到端页面：按钮的 `bindtap="review"` +
 * `data-to-status="cancelled"` 是这条路径的真实入口。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const { loadPage, wxStub, dataBindings, readWxml } = require('./lost-found-page-harness.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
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

/** 一帖一申请，停在 `accepted`。 */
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

async function stateOf(db, kind, openid, token, target = {}) {
  const checked = await writes.checkWrite(db, openid, { kind, clientToken: token, ...target });
  assert.equal(checked.ok, true, checked.message);
  return checked.data.state;
}

// ---------------------------------------------------------------------------
// 1. 服务端：取消落库后必须留下可核对的记账
// ---------------------------------------------------------------------------

test('审核取消记账：accepted → cancelled 落库后,同编号核对必须返 committed', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const token = 'review-cancel-token';

  const cancelled = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 100 }, { clientToken: token });
  assert.equal(cancelled.ok, true, `取消应成功: ${cancelled.failureClass} ${cancelled.message}`);
  assert.equal(claimRow(stores, claimId).status, 'cancelled', '前置条件:取消已落库');

  assert.equal(
    await stateOf(db, 'review', OWNER, token, { claimId }), 'committed',
    '取消已落库,核对必须报 committed；报 absent 会让页面解锁一次已经生效的写操作',
  );
  // 业务行上必须留痕：两个记账写入都失败时，那是唯一的证据。
  const row = claimRow(stores, claimId);
  assert.equal(row.lastWriteToken, token, '业务行必须记下这次取消的编号');
  assert.equal(row.lastWriteKind, 'review', '业务行必须记下操作类型');
  assert.equal(row.lastWriteActorOpenId, OWNER, '业务行必须记下操作者');
  assert.deepEqual(
    rows(stores, SLOTS).filter((slot) => slot.claimId === claimId), [],
    '取消后槽位必须释放',
  );
});

test('审核取消记账：同编号重试返 ok:true duplicate:true,不重复写库', async () => {
  const { db, stores } = createDb();
  const { claimId } = await seedAccepted(db);
  const token = 'review-cancel-replay';

  const first = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 100 }, { clientToken: token });
  assert.equal(first.ok, true, first.message);
  const versionAfterFirst = claimRow(stores, claimId).version;

  const retried = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 200 }, { clientToken: token });
  assert.equal(
    retried.ok, true,
    `同编号重试必须能认出这是重放,而不是报 conflict: ${retried.failureClass} ${retried.message}`,
  );
  assert.equal(retried.data.duplicate, true, '这是同一次取消的重放');
  assert.equal(claimRow(stores, claimId).version, versionAfterFirst, '重放不得再写一次业务行');
  assert.equal(claimRow(stores, claimId).status, 'cancelled');
});

test('审核取消记账：条件更新没命中时按「结果未知」回答,不得报成功', async () => {
  const { db, stores } = createDb();
  const { claimId } = await seedAccepted(db);
  const token = 'review-cancel-interleaved';

  // 取消那一步的条件更新命中 0 行：状态在两次读之间被别人改了，这次到底写没写判不出来。
  const faults = createFaults(db);
  faults.once({
    collection: CLAIMS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'cancelled',
    mode: 'zero',
  });
  const cancelled = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 100 }, { clientToken: token });
  faults.restore();

  assert.equal(cancelled.ok, false, '条件更新没命中,不能报成功');
  assert.equal(
    cancelled.data.state, 'unknown',
    `这种交错下结果不明,响应必须显式表达:实际 data.state=${String(cancelled.data.state)}`,
  );
  // 确定没写进业务表（业务行状态没变），所以此刻核对报 absent 是**正确**的:
  // 它放行同编号重试，而重试会重新走一遍仲裁。
  assert.equal(claimRow(stores, claimId).status, 'accepted', '业务行没有被这次取消改动');
  assert.equal(writes.isValidToken(token), true);
});

// ---------------------------------------------------------------------------
// 2. 页面：从交接页「取消这条申请」按钮触发,响应丢失后核对能收敛
// ---------------------------------------------------------------------------

const postForOwner = {
  postId: 'post-1', version: 3, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  timeSlot: 'all', locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: true,
};

const claimForOwner = {
  claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
  reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
  postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
};

const OK_POST = (post) => ({ ok: true, failureClass: '', message: '', data: { post } });
const OK_CLAIMS = (claims) => ({ ok: true, failureClass: '', message: '', data: { claims } });

function ownerClaimPage(stub, service) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(postForOwner),
    listClaimsForPost: async () => OK_CLAIMS([claimForOwner]),
    newClientToken: () => 'review-cancel-page',
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  return page;
}

test('页面绑定：取消已通过申请走的是 review + data-to-status=cancelled', () => {
  const bindings = dataBindings(readWxml('lost-found/claim'));
  const cancelButton = bindings.find((node) => node.dataset.includes('toStatus') && node.attributes['data-to-status'] === 'cancelled');
  assert.notEqual(cancelButton, undefined, '交接页必须有「取消这条申请」按钮');
  assert.equal(cancelButton.handler, 'review', '它绑定的是 review 处理器');
  assert.equal(cancelButton.dataset.includes('claimId'), true, '必须带上申请编号');
});

test('页面取消：取消落库后响应丢失,核对必须返 committed 并收敛解锁', async () => {
  // 先跑一遍**真实**服务端，拿到「取消已落库、但调用方没收到响应」的库内形状；
  // 再用同一份 db 驱动的页面核对。这样页面断言里的 committed 不是桩编的。
  const { db, stores } = createDb();
  const { claimId } = await seedAccepted(db);
  const token = 'review-cancel-page';

  // 「落库后响应丢失」：条件更新真的写进去了，但调用方拿到异常。
  const faults = createFaults(db);
  faults.once({
    collection: CLAIMS,
    target: 'where.update',
    when: (payload) => payload.data.status === 'cancelled',
    mode: 'lose-response',
  });
  let lost = null;
  try {
    await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 100 }, { clientToken: token });
  } catch (error) {
    lost = error;
  }
  faults.restore();
  assert.notEqual(lost, null, '前置条件:响应真的丢了');
  assert.equal(claimRow(stores, claimId).status, 'cancelled', '前置条件:取消其实已经落库');

  // 页面：传输失败 → 待核实 + 锁定；点核对 → 必须 committed 并解锁。
  //
  // 页面渲染的申请编号必须与库里那条一致：`review` 的四元组按 `claimId` 绑定，
  // 拿 `claim-1` 去问一条真实编号不同的申请，服务端只会如实回答「不是这一笔」。
  const stub = wxStub();
  const page = ownerClaimPage(stub, {
    listClaimsForPost: async () => OK_CLAIMS([{ ...claimForOwner, claimId }]),
    reviewClaim: async () => { throw new Error('网络中断:响应没有回到客户端'); },
    checkWrite: (input) => writes.checkWrite(db, OWNER, input),
  });
  await page.refresh();
  await page.doReview(claimId, 'cancelled', '不处理了');

  assert.equal(page.data.failure, 'pending', '传输失败是「结果待核实」');
  assert.equal(page.data.retryLocked, true, '核对前不许重试');
  assert.equal(page.data.pendingWrite.clientToken, token, '发送时快照必须保留原编号');
  assert.equal(page.data.pendingWrite.kind, 'review');

  await page.checkAfterPending();

  assert.equal(
    page.data.retryLocked, false,
    `取消其实已经落库,核对必须收敛解锁；仍锁定说明记账没写全（${page.data.actionError}）`,
  );
  assert.equal(page.data.failure, '', '待核实态必须收敛');
  assert.equal(page.data.pendingWrite.kind, '', '收敛后待核对快照必须清空，免得下一次操作被当成重放');
  assert.equal(page.data.pendingWrite.clientToken, '');
  assert.equal(page.data.clientToken, '');
});

// ---------------------------------------------------------------------------
// 3. 端到端：原编号重试识别为重放
// ---------------------------------------------------------------------------

test('页面取消：核对确认已落库后,同编号重试被识别为重放而不是 conflict', async () => {
  const { db } = createDb();
  const { claimId } = await seedAccepted(db);
  const token = 'review-cancel-e2e';
  const seen = [];

  const stub = wxStub();
  // 页面渲染用的申请编号必须与库里那条一致，否则点下去问的是一条不存在的申请。
  const page = ownerClaimPage(stub, {
    listClaimsForPost: async () => OK_CLAIMS([{ ...claimForOwner, claimId }]),
    reviewClaim: async (id, toStatus, note, clientToken) => {
      seen.push({ id, toStatus, clientToken });
      return claims.reviewClaim(db, OWNER, id, toStatus, note, { now: NOW + 100 }, { clientToken });
    },
    checkWrite: (input) => writes.checkWrite(db, OWNER, input),
    newClientToken: () => token,
  });
  await page.refresh();

  // 第一次：正常成功。
  await page.doReview(claimId, 'cancelled', '不处理了');
  assert.equal(page.data.failure, '', `第一次应当直接成功（${page.data.actionError}）`);
  assert.equal(seen.length, 1);
  assert.equal(page.data.clientToken, '', '成功后编号必须丢掉');

  // 第二次：模拟「用户以为没成功,拿同一串编号又点了一次」——服务端必须按重放回答。
  const retried = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 200 }, { clientToken: token });
  assert.equal(retried.ok, true, `重放必须报成功: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.duplicate, true);
});
