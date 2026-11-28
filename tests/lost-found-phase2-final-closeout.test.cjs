/**
 * 阶段二第八轮（最终收口）· 真实入口的半结案恢复、重放落败的收敛与取消对账的返回（先红后绿）。
 *
 * 起点 e81ee62 的四处缺陷，本文件逐条锁住:
 *
 * 1. **帖主从真实入口重进时半结案恢复漏绑。** `mine/index.wxml` 的「处理申请」与
 *    `detail/index.ts` 的 `goClaim` 都只传 `postId` + `role=owner`，**不传 `claimId`**。
 *    而 `loadClaimsForOwner()` 不写 `data.claimId`，且多条已通过申请时取的是列表第一条
 *    （按 `createdAt` 倒序，未必是半结案那条）。`restorePending()` 用
 *    `item.claimId === this.data.claimId` 过滤必然落空 → 页面渲染出「补完结案」，
 *    `replayConfirm()` 读到空编号**一次服务端调用都不发**，申请永远停在 accepted。
 *
 * 2. **`listPendingRecoveries` 漏判「帖子已 resolved 由本条结案、申请仍 accepted」。**
 *    `attemptConfirm` 先写帖子 `resolved + resolvedClaimId=本条`、再写申请 `completed`；
 *    第二步失败时 `settlementSnapshotOf` 判 `closedOut: false`，可恢复清单却因为
 *    `postStatus === 'resolved'` 直接跳过这一态——重进无法恢复。同一函数里认领人侧
 *    用两态 `readPost` 吞掉读错误，返回空清单而不是 `internal`。
 *
 * 3. **`finishReplay` 两处落败写库出口漏带 `settledByServer`**，页面因此把「库已变」
 *    渲染成「未提交 · 需修改」；`replayConfirm` / `replayFromCard` 又不区分
 *    「结果未知」与「确定性拒绝」——帖子已被他人结案或已关闭时，页面永久死锁在
 *    「结案未完成」，卡片上还留着过期的「补完结案」。
 *
 * 4. **`cancelClaim` 对账之后读失败时返回缺 `reconciled` + `state: 'unknown'`**，
 *    与 `cancelAcceptedClaim` 的口径不一致：对账确实改过帖子，页面却说不出这件事。
 *
 * 收敛仍然只走两条既有路径：只读核对与**带原编号**重放 `confirmHandover`。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const { loadPage, wxStub, renderWxml, renderTexts } = require('./lost-found-page-harness.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const CLAIMANT_B = 'openid-claimant-2';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';
const SLOTS = 'lost_found_claim_slots';
const INTENTS = 'lost_found_write_intents';
const RECEIPTS = 'lost_found_write_receipts';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);
const claimRow = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);

const NO_PENDING_LOCAL = { kind: '', clientToken: '', postId: '', claimId: '' };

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

/** 在已存在的帖子下再造一条已通过申请（真实入口:提交 + 帖主通过）。 */
async function seedAcceptedFor(db, postId, claimant) {
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW + 100 });
  assert.equal(submitted.ok, true, submitted.message);
  const claimId = submitted.data.claimId;
  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW + 110 });
  assert.equal(reviewed.ok, true, reviewed.message);
  return { postId, claimId };
}

function blockPostResolve(faults) {
  faults.always({
    collection: POSTS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.data !== undefined && payload.data !== null && payload.data.status === 'resolved',
  });
}

/** 半结案态（帖子仍 verifying）:帖主先确认,认领人再确认时「帖子 → resolved」持续落空。 */
async function halfClosed(db, faults, claimantToken = 'claimant-token-half', claimant = CLAIMANT) {
  const seeded = await seedAccepted(db, claimant);
  const ownerFirst = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'owner-token-half',
  });
  assert.equal(ownerFirst.ok, true, `帖主确认应当成功: ${ownerFirst.message}`);

  blockPostResolve(faults);
  const claimantTry = await claims.confirmHandover(db, claimant, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: claimantToken,
  });
  assert.equal(claimantTry.ok, false, '帖子写不进去时,最后一方确认不该报成功');
  faults.restore();
  return seeded;
}

function assertHalfClosed(stores, postId, claimId, label) {
  const post = postRow(stores, postId);
  const claim = claimRow(stores, claimId);
  assert.equal(claim.ownerConfirmedAt !== null, true, `${label}: 帖主确认应当已落库`);
  assert.equal(claim.claimantConfirmedAt !== null, true, `${label}: 认领人确认应当已落库`);
  assert.equal(claim.status, 'accepted', `${label}: 前置条件申请仍在 accepted,实际 ${claim.status}`);
  assert.equal(post.status, 'verifying', `${label}: 前置条件帖子仍在 verifying,实际 ${post.status}`);
}

function fingerprint(stores) {
  const names = [POSTS, CLAIMS, SLOTS, INTENTS, RECEIPTS];
  return JSON.stringify(names.map((name) => rows(stores, name)));
}

/** 页面装载:除要断言的那几条读之外,一律走真实现。 */
function loadClaimPage(db, options) {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async (postId) => posts.getPost(db, options.openid, postId),
    getMyClaims: async () => claims.getMyClaims(db, options.openid),
    listClaimsForPost: async (postId) => claims.listClaimsForPost(db, options.openid, postId),
    pendingRecovery: async () => claims.listPendingRecoveries(db, options.openid),
    checkWrite: async (input) => writes.checkWrite(db, options.openid, input),
    confirmHandover: async (postId, claimId, token) => claims.confirmHandover(
      db, options.openid, postId, claimId, { now: options.now ?? NOW + 50 }, { clientToken: token },
    ),
    ...(options.service ?? {}),
  });
  return { page, stub };
}

function loadMinePage(db, options) {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => claims.getMyClaims(db, options.openid),
    pendingRecovery: async () => claims.listPendingRecoveries(db, options.openid),
    checkWrite: async (input) => writes.checkWrite(db, options.openid, input),
    confirmHandover: async (postId, claimId, token) => claims.confirmHandover(
      db, options.openid, postId, claimId, { now: options.now ?? NOW + 50 }, { clientToken: token },
    ),
    ...(options.service ?? {}),
  });
  return { page, stub };
}

/** 让某一集合的 `doc.get` 第 n 次抛读失败;返回读取计数器,用来确认注入真的命中过。 */
function failNthRead(faults, collection, n) {
  let seen = 0;
  faults.always({
    collection,
    target: 'doc.get',
    mode: 'hook',
    act: ({ run }) => {
      seen += 1;
      if (seen === n) {
        const error = new Error('数据库读失败: connection reset');
        error.errCode = -500001;
        throw error;
      }
      return run();
    },
  });
  return () => seen;
}

// ---------------------------------------------------------------------------
// 1. 帖主从真实入口（不带 claimId）重进交接页
// ---------------------------------------------------------------------------

test('真实入口重进 · 单申请：不带 claimId 也要认回原编号并能补完结案', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-single');
  assertHalfClosed(stores, seeded.postId, seeded.claimId, '重进前');

  // 完全模拟 mine/index「处理申请」与 detail/index `goClaim` 的入参:只有 postId + role。
  const { page } = loadClaimPage(db, { openid: OWNER });
  page.onLoad({ postId: seeded.postId, role: 'owner' });
  await page.refresh();

  assert.equal(page.data.claimId, seeded.claimId, '重进后必须把焦点落到半结案那条申请上');
  assert.equal(page.data.clientToken, 'owner-token-half', '重进后必须从服务端认回自己那一侧的原编号');
  assert.equal(page.data.pendingWrite.kind, 'confirm', '待核对快照必须绑定成一次确认');
  assert.equal(page.data.pendingWrite.claimId, seeded.claimId);
  assert.equal(page.data.pendingWrite.postId, seeded.postId);
  assert.equal(page.data.settlementPending, true, '半结案态必须说明「已记入、结案未完」');

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(
    rendered.some((node) => node.handler === 'replayConfirm'),
    '半结案态必须给出「补完结案」按钮',
  );

  await page.replayConfirm();

  const claim = claimRow(stores, seeded.claimId);
  const post = postRow(stores, seeded.postId);
  assert.equal(claim.status, 'completed', `补完之后申请必须收成 completed,实际 ${claim.status}`);
  assert.equal(post.status, 'resolved', `补完之后帖子必须收成 resolved,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, seeded.claimId, '帖子必须把结案申请记成本条');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimId === seeded.claimId).length, 0,
    '补完之后槽位必须释放',
  );
});

test('真实入口重进 · 多申请：焦点必须落在半结案那条,补完也写在那一条上', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-multi');
  // 同帖再来一条已通过申请,创建时间更晚:列表按 createdAt 倒序,它会排在半结案那条之前。
  const later = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);

  const { page } = loadClaimPage(db, { openid: OWNER });
  page.onLoad({ postId: seeded.postId, role: 'owner' });
  await page.refresh();

  assert.equal(page.data.claims.length, 2, '前置条件:帖主名下应当有两条已通过申请');
  assert.equal(
    page.data.claimId, seeded.claimId,
    '焦点必须优先落在「双方都已确认」的半结案申请上,而不是列表第一条',
  );
  assert.equal(page.data.myClaim === null ? '' : page.data.myClaim.claimId, seeded.claimId);
  assert.equal(page.data.clientToken, 'owner-token-half', '认回的编号必须是半结案那条的帖主侧编号');

  await page.replayConfirm();

  assert.equal(claimRow(stores, seeded.claimId).status, 'completed', '补完必须落在半结案那条申请上');
  assert.equal(postRow(stores, seeded.postId).resolvedClaimId, seeded.claimId, '结案申请必须是原来那一条');
  assert.equal(claimRow(stores, later.claimId).status, 'cancelled', '同帖另一条已通过申请必须被收成终态');
});

// ---------------------------------------------------------------------------
// 2. 可恢复清单:帖子已由本条结案、申请仍 accepted
// ---------------------------------------------------------------------------

/**
 * 造「帖子先行」的半结案态:帖主先确认,认领人确认时帖子 `resolved + resolvedClaimId=本条`
 * 写成功、申请 `completed` 那一步持续落空。这正是 `attemptConfirm` 的中断形状。
 */
async function postFirstHalfClosed(db, faults, claimantToken) {
  const seeded = await seedAccepted(db);
  const ownerFirst = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'owner-token-post-first',
  });
  assert.equal(ownerFirst.ok, true, `帖主确认应当成功: ${ownerFirst.message}`);

  faults.always({
    collection: CLAIMS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.data !== undefined && payload.data !== null && payload.data.status === 'completed',
  });
  const claimantTry = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: claimantToken,
  });
  faults.restore();
  assert.equal(claimantTry.ok, false, '申请收不了尾时,最后一方确认不该报成功');

  const post = postRow(storesOf(db), seeded.postId);
  const claim = claimRow(storesOf(db), seeded.claimId);
  assert.equal(post.status, 'resolved', `前置条件:帖子已由本条结案,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, seeded.claimId, '前置条件:结案申请就是本条');
  assert.equal(claim.status, 'accepted', `前置条件:申请仍在 accepted,实际 ${claim.status}`);
  assert.equal(claim.ownerConfirmedAt !== null && claim.claimantConfirmedAt !== null, true, '前置条件:双方确认都在');
  return seeded;
}

/** 从 db 桩里取出集合行（故障注入不影响这一步）。 */
const storesOf = (db) => {
  const stores = new Map();
  for (const name of [POSTS, CLAIMS, SLOTS, INTENTS, RECEIPTS]) stores.set(name, db.collection(name));
  return stores;
};

test('恢复清单 · 帖子已 resolved 由本条结案、申请仍 accepted 时必须仍可补完', async () => {
  const { db } = createDb();
  const faults = createFaults(db);
  const seeded = await postFirstHalfClosed(db, faults, 'claimant-token-post-first');

  const listed = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(listed.ok, true, listed.message);
  const item = listed.data.recoveries.find((one) => one.claimId === seeded.claimId);
  assert.ok(
    item !== undefined,
    '帖子已由本条结案、申请还没收尾——这一态必须出现在可恢复清单里,否则重进无法补完',
  );
  assert.equal(item.clientToken, 'claimant-token-post-first', '恢复项必须带原编号');
  assert.equal(item.side, 'claimant');

  const replayed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 9 }, {
    clientToken: item.clientToken,
  });
  assert.equal(replayed.ok, true, `带原编号重放必须补完: ${replayed.message}`);

  const stores = storesOf(db);
  assert.equal(claimRow(stores, seeded.claimId).status, 'completed', '补完之后申请必须是 completed');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimId === seeded.claimId).length, 0,
    '补完之后槽位必须释放',
  );
  const after = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(
    after.data.recoveries.filter((one) => one.claimId === seeded.claimId).length, 0,
    '已收尾的记录不得再留在可恢复清单里',
  );
});

test('恢复清单 · 帖子已由他人结案时仍不给补完入口（对照,不得放宽成一律可恢复）', async () => {
  const { db } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-other-close');
  const rival = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);

  // 帖子写成由**另一条**申请结案:本条是输家,收敛走核对路径,不该给重放入口。
  await db.collection(POSTS).where({ postId: seeded.postId }).update({
    data: { status: 'resolved', resolvedClaimId: rival.claimId },
  });

  const listed = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(listed.ok, true, listed.message);
  assert.equal(
    listed.data.recoveries.filter((one) => one.claimId === seeded.claimId).length, 0,
    '帖子已由他人结案时必须跳过——重放这条路走不通,得由核对路径回答',
  );
});

test('恢复清单 · 认领人侧读帖失败必须报 internal,不得返回空清单', async () => {
  const { db } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-read-fail');

  const readFaults = createFaults(db);
  const seen = failNthRead(readFaults, POSTS, 1);
  const listed = await claims.listPendingRecoveries(db, CLAIMANT);
  readFaults.restore();

  assert.ok(seen() >= 1, '前置条件:注入的读帖失败确实发生过');
  assert.equal(listed.ok, false, '读不到帖子时不能给出一份「没有可补完项」的确定性答复');
  assert.equal(
    listed.failureClass, 'internal',
    `读失败是「这次没判出来」,必须是 internal,实际 ${listed.failureClass}`,
  );
  assert.ok(
    typeof listed.message === 'string' && listed.message.length > 0,
    '必须给出可读原因,而不是空文案',
  );

  // 对照:读恢复之后同一条记录仍能被认回（不得为了挡读失败而把正常项也挡掉）。
  const restored = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(restored.ok, true, restored.message);
  assert.ok(
    restored.data.recoveries.some((one) => one.claimId === seeded.claimId),
    '对照:读恢复后这条半结案仍必须可恢复',
  );
});

// ---------------------------------------------------------------------------
// 3. finishReplay 的两处落败出口必须带 settledByServer
// ---------------------------------------------------------------------------

test('重放落败 · 进门即见他人结案：收尾写库,响应必须带 settledByServer', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  const loser = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  const stores2 = storesOf(db);
  // 把本条造成「本侧确认已落库」的重放前提,并把帖子写成由**另一条**申请结案。
  await db.collection(CLAIMS).where({ claimId: loser.claimId }).update({
    data: {
      claimantConfirmedAt: NOW + 20,
      ownerConfirmedAt: NOW + 21,
      claimantConfirmToken: 'c-loser',
    },
  });
  await db.collection(POSTS).where({ postId: seeded.postId }).update({
    data: { status: 'resolved', resolvedClaimId: seeded.claimId },
  });

  const replayed = await claims.confirmHandover(db, CLAIMANT_B, seeded.postId, loser.claimId, { now: NOW + 30 }, {
    clientToken: 'c-loser',
  });

  assert.equal(replayed.ok, false, '帖子已由另一条申请结案时,本条重放不得报成功');
  assert.equal(replayed.failureClass, 'conflict');
  assert.equal(
    replayed.data.settledByServer, true,
    '这一支已经 closeLosingClaim + releaseSlot 写库了,响应必须表态,页面才能刷新终态并解锁',
  );
  assert.equal(
    claimRow(stores2, loser.claimId).status, 'cancelled',
    `落败申请必须被收成 cancelled,实际 ${claimRow(stores2, loser.claimId).status}`,
  );
  assert.equal(
    rows(stores2, SLOTS).filter((row) => row.claimantOpenId === CLAIMANT_B).length, 0,
    '落败之后槽位必须释放',
  );
});

test('重放落败 · 对账之后才发现他人结案：同一套收尾,同样带 settledByServer', async () => {
  const { db } = createDb();
  const seeded = await seedAccepted(db);
  const loser = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  const stores = storesOf(db);
  // 重放前提:本侧确认编号已落库,但**双方未都确认**——避免进门那轮补完把帖子抢走。
  await db.collection(CLAIMS).where({ claimId: loser.claimId }).update({
    data: { claimantConfirmedAt: NOW + 20, claimantConfirmToken: 'c-loser-2' },
  });

  // 时序:handoverGate 读帖(1) → finishReplay 进门读帖(2) → 对账读帖(3) → 对账后重读(4)。
  // 第 4 次读之前有人把帖子写成由**另一条**申请结案,于是落败只在这一刻可见。
  const faults = createFaults(db);
  let seen = 0;
  faults.always({
    collection: POSTS,
    target: 'doc.get',
    mode: 'hook',
    act: async ({ run }) => {
      seen += 1;
      if (seen === 4) {
        await db.collection(POSTS).where({ postId: seeded.postId }).update({
          data: { status: 'resolved', resolvedClaimId: seeded.claimId },
        });
      }
      return run();
    },
  });
  const replayed = await claims.confirmHandover(db, CLAIMANT_B, seeded.postId, loser.claimId, { now: NOW + 30 }, {
    clientToken: 'c-loser-2',
  });
  faults.restore();

  assert.ok(seen >= 4, `前置条件:对账后那次读帖确实发生过(实际 ${seen} 次)`);
  assert.equal(replayed.ok, false, '对账之后才发现他人结案时,本条重放不得报成功');
  assert.equal(replayed.failureClass, 'conflict');
  assert.equal(
    replayed.data.settledByServer, true,
    '这一支同样写了库(收终态 + 释槽位),响应必须带 settledByServer',
  );
  assert.equal(claimRow(stores, loser.claimId).status, 'cancelled', '落败申请必须被收成 cancelled');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimantOpenId === CLAIMANT_B).length, 0,
    '落败之后槽位必须释放',
  );
});

// ---------------------------------------------------------------------------
// 4. 页面在重放失败后必须收敛（不得死锁在「结案未完成」）
// ---------------------------------------------------------------------------

/** 把页面摆进半结案待补完态（编号来自恢复清单,与真实重进同一条路径）。 */
async function replayReady(db, seeded, token, openid = CLAIMANT) {
  const { page } = loadClaimPage(db, { openid });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: token,
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: { kind: 'confirm', clientToken: token, postId: seeded.postId, claimId: seeded.claimId },
    failure: 'pending',
    settlementPending: true,
    retryLocked: true,
  });
  return page;
}

test('页面重放落败 · settledByServer：清编号与快照、解锁、走「已按最新状态处理」并刷新', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  const loser = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  // 帖主确认了赢家那条并结案,再给输家补齐「本侧已确认」:输家带编号重放必然落败,
  // 而且服务端会在拒绝的同时把它收成终态（真实写库,不是桩）。
  assert.equal(
    (await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-win' })).ok,
    true,
  );
  assert.equal(
    (await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, { clientToken: 'c-win' })).ok,
    true,
  );
  await db.collection(CLAIMS).where({ claimId: loser.claimId }).update({
    data: { claimantConfirmedAt: NOW + 2, claimantConfirmToken: 'c-loser-page' },
  });

  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async (postId) => posts.getPost(db, CLAIMANT_B, postId),
    getMyClaims: async () => claims.getMyClaims(db, CLAIMANT_B),
    pendingRecovery: async () => claims.listPendingRecoveries(db, CLAIMANT_B),
    confirmHandover: async (postId, claimId, token) => claims.confirmHandover(
      db, CLAIMANT_B, postId, claimId, { now: NOW + 30 }, { clientToken: token },
    ),
  });
  page.onLoad({ postId: seeded.postId, claimId: loser.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'c-loser-page',
    pendingKind: 'confirm',
    pendingClaimId: loser.claimId,
    pendingWrite: { kind: 'confirm', clientToken: 'c-loser-page', postId: seeded.postId, claimId: loser.claimId },
    failure: 'pending',
    settlementPending: true,
    retryLocked: true,
  });

  await page.replayConfirm();
  await page.refresh();

  assert.equal(
    claimRow(stores, loser.claimId).status, 'cancelled',
    '前置条件:落败申请已被服务端收成终态',
  );
  assert.equal(page.data.clientToken, '', '确定性落败后编号必须清掉,否则页面永久停在待补完');
  assert.equal(page.data.pendingWrite.clientToken, '');
  assert.equal(page.data.pendingWrite.kind, '');
  assert.equal(page.data.settlementPending, false, '结案已经有结论,不得继续声称「结案未完成」');
  assert.equal(page.data.retryLocked, false, '确定性落败必须解锁,否则后续合法操作全被挡住');
  assert.equal(page.data.failure, 'settled', '这一支要如实说「已按最新状态处理」,而不是「未提交 · 需修改」');

  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.equal(texts.includes('结案还没完成'), false, `收尾已有结论后不得再渲染「结案还没完成」:\n${texts}`);
  assert.equal(
    renderWxml('lost-found/claim', page.data).some((node) => node.handler === 'replayConfirm'),
    false,
    '结案已有结论后不得再留「补完结案」按钮',
  );
});

test('页面重放落败 · 帖子已关闭（确定性 conflict）：解锁清编号,并给出可读原因', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-page-closed');
  await posts.closePost(db, OWNER, seeded.postId, '已线下找回', { now: NOW + 5 });

  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async (postId) => posts.getPost(db, CLAIMANT, postId),
    getMyClaims: async () => claims.getMyClaims(db, CLAIMANT),
    pendingRecovery: async () => claims.listPendingRecoveries(db, CLAIMANT),
    confirmHandover: async (postId, claimId, token) => claims.confirmHandover(
      db, CLAIMANT, postId, claimId, { now: NOW + 50 }, { clientToken: token },
    ),
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'claimant-token-page-closed',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: { kind: 'confirm', clientToken: 'claimant-token-page-closed', postId: seeded.postId, claimId: seeded.claimId },
    failure: 'pending',
    settlementPending: true,
    retryLocked: true,
  });

  await page.replayConfirm();

  assert.equal(page.data.retryLocked, false, '帖子已关闭是确定性拒绝,必须解锁');
  assert.equal(page.data.clientToken, '', '确定性拒绝后编号不得保留');
  assert.equal(page.data.settlementPending, false);
  assert.equal(page.data.failure, 'stale', '确定性拒绝走「未提交 · 状态已变化」这一支');
  assert.ok(
    typeof page.data.actionError === 'string' && page.data.actionError.length > 0,
    '必须保留可读原因',
  );
  // 补完结案没有输入框可改、也不需要重交:说成「需修改」会让用户去找一个不存在的入口。
  // 断言直接读页面自己维护的 failure 语义,不合成 data。
  assert.notEqual(page.data.failure, 'rejected', '重放被拒不得走进「需修改」这一支');
  const claim = claimRow(stores, seeded.claimId);
  assert.equal(claim.status, 'accepted', '帖子关闭不改申请状态:页面只是不再给补完入口');
});

test('重放落败 · 「申请已结案但帖子没记下」不得谎称写过库,页面也不得说「需修改」', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  const ownerFirst = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'owner-token-consistency',
  });
  assert.equal(ownerFirst.ok, true, ownerFirst.message);

  // 申请已经 completed,但帖子被推到无法回退的状态且不带 resolvedClaimId:
  // `settleClaimConsistency` 补不上,只能如实说「帖子没记下它」。
  await db.collection(CLAIMS).where({ claimId: seeded.claimId }).update({
    data: { status: 'completed', ownerConfirmedAt: NOW, claimantConfirmedAt: NOW + 1 },
  });
  await db.collection(POSTS).where({ postId: seeded.postId }).update({
    data: { status: 'suspended', resolvedClaimId: '' },
  });

  const replay = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 9 }, {
    clientToken: 'claimant-token-consistency',
  });

  // 装载真实页面（只为取一份合法的基线 data 供 WXML 渲染断言）。
  const { page } = loadClaimPage(db, { openid: CLAIMANT });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();

  assert.equal(replay.ok, false, '补不成结案时不得报成功');
  assert.equal(replay.failureClass, 'conflict');
  assert.ok(
    replay.message.includes('帖子没记下'),
    `消息必须说清「申请结案了、帖子没记下」,不能沿用「这条申请没有结案」: ${replay.message}`,
  );
  // 关键:这一轮一次也没写成功。任何「库已变」的标志都会把确定没写库说成写过。
  assert.equal(replay.data.settledByServer, undefined, '不得谎称这次动作生效');
  assert.equal(replay.data.reconciled, undefined, '不得谎称对账改过库');

  // 页面侧:这条拒绝不是「需修改」(没有输入框可改),必须收敛到「状态已变化」。
  const texts = renderTexts('lost-found/claim', {
    ...page.data, failure: 'stale', actionError: replay.message,
  }).join('\n');
  assert.equal(texts.includes('需修改'), false, `重放被拒不得渲染「需修改」:\n${texts}`);
  assert.ok(texts.includes('状态已变化'), `必须如实说「状态已变化」:\n${texts}`);
});

test('页面重放落败 · 结果未知（unknownFailure）：编号与锁一律保留', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-page-unknown');

  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async (postId) => posts.getPost(db, CLAIMANT, postId),
    getMyClaims: async () => claims.getMyClaims(db, CLAIMANT),
    pendingRecovery: async () => claims.listPendingRecoveries(db, CLAIMANT),
    confirmHandover: async () => ({
      ok: false, failureClass: 'internal', message: '暂时无法核对交接结果，请稍后重试', data: { state: 'unknown' },
    }),
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'claimant-token-page-unknown',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: { kind: 'confirm', clientToken: 'claimant-token-page-unknown', postId: seeded.postId, claimId: seeded.claimId },
    failure: 'pending',
    settlementPending: true,
    retryLocked: true,
  });

  await page.replayConfirm();

  assert.equal(page.data.retryLocked, true, '结果不明时不许解锁:重试可能把同一次确认再记一遍');
  assert.equal(page.data.clientToken, 'claimant-token-page-unknown', '结果不明时编号必须保留');
  assert.equal(page.data.pendingWrite.clientToken, 'claimant-token-page-unknown', '待核对快照也要保留原编号');
  assert.equal(page.data.settlementPending, true, '结果不明时仍按「结案未完成」显示');
});

// ---------------------------------------------------------------------------
// 5. 我的认领:卡片重放落败后必须刷新,且不能被过期的「补完结案」卡住
// ---------------------------------------------------------------------------

test('我的认领 · 卡片重放落败后刷新列表，去掉过期的「补完结案」', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-card');
  const claim = claimRow(stores, seeded.claimId);

  let claimsReads = 0;
  let recoveryReads = 0;
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => {
      claimsReads += 1;
      // 第二次读时服务端已经把这条收成终态:卡片不再属于半结案。
      const row = claimsReads === 1 ? claim : { ...claim, status: 'cancelled' };
      return { ok: true, failureClass: '', message: '', data: { claims: [row] } };
    },
    // 恢复清单同样只在第一次给出:服务端结案之后这一项就没有了。
    pendingRecovery: async () => {
      recoveryReads += 1;
      return {
        ok: true, failureClass: '', message: '',
        data: {
          recoveries: recoveryReads === 1
            ? [{ kind: 'confirm', clientToken: 'claimant-token-card', postId: seeded.postId, claimId: seeded.claimId, side: 'claimant', claimStatus: 'accepted', postStatus: 'verifying', bothConfirmed: true }]
            : [],
        },
      };
    },
    confirmHandover: async () => ({
      ok: false, failureClass: 'conflict', message: '帖子已由另一条申请结案', data: { settledByServer: true },
    }),
  });
  page.onLoad({ tab: 'claims' });
  // `onLoad` 自己已经读过一次（列表 + 恢复清单）。先让它读完、再清零计数:
  // 后面要断言的是「点了「补完结案」之后发生了什么」,不是首屏那次读。
  await page.refresh();
  claimsReads = 0;
  recoveryReads = 0;
  await page.loadClaims();

  assert.equal(page.data.recoveryOf[seeded.claimId], 'claimant-token-card', '前置条件:卡片上认回了原编号');
  let rendered = renderWxml('lost-found/mine', page.data);
  assert.ok(
    rendered.some((node) => node.handler === 'replayFromCard'),
    '前置条件:半结案卡片上要有「补完结案」',
  );

  await page.replayFromCard({ currentTarget: { dataset: { postId: seeded.postId, claimId: seeded.claimId } } });

  assert.equal(claimsReads >= 2, true, '确定性落败后必须重读列表,否则卡片上留着过期的「补完结案」');
  rendered = renderWxml('lost-found/mine', page.data);
  assert.equal(
    rendered.some((node) => node.handler === 'replayFromCard'), false,
    '终态落位后卡片上不得再有「补完结案」',
  );
  assert.ok(page.data.actionError.length > 0, '要如实告知这次为什么没补成');
});

test('我的认领 · 半结案卡片的「刷新核对结果」只读,不改库', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-card-check');
  assertHalfClosed(stores, seeded.postId, seeded.claimId, '卡片核对前');

  const { page } = loadMinePage(db, { openid: CLAIMANT });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();

  assert.equal(page.data.recoveryOf[seeded.claimId], 'claimant-token-card-check', '卡片的核对入口依赖认回的原编号');
  const rendered = renderWxml('lost-found/mine', page.data);
  const check = rendered.find((node) => node.handler === 'checkRecovery');
  assert.ok(
    check !== undefined,
    '设计 27 屏态 C③ 的两个按钮都要有:半结案卡片上要能只读核对结果',
  );

  const before = fingerprint(stores);
  await page.checkRecovery({ currentTarget: { dataset: { postId: seeded.postId, claimId: seeded.claimId } } });
  assert.equal(fingerprint(stores), before, '核对是只读路径:一次写库都不许发生');
  assert.ok(
    page.data.actionError.includes('结案') || page.data.actionError.includes('核对'),
    `核对之后要给出可读结论,实际「${page.data.actionError}」`,
  );
});

// ---------------------------------------------------------------------------
// 6. cancelClaim 对账之后读失败的返回必须与 cancelAcceptedClaim 对齐
// ---------------------------------------------------------------------------

/** 假结案:只帖主确认过,帖子却被写成由本条结案 → 对账会把帖子退回可流转态。 */
async function fakeSettlement(db) {
  const seeded = await seedAccepted(db);
  const confirmed = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'o-fake-cancel',
  });
  assert.equal(confirmed.ok, true, confirmed.message);
  await db.collection(POSTS).where({ postId: seeded.postId }).update({
    data: { status: 'resolved', resolvedClaimId: seeded.claimId },
  });
  return seeded;
}

test('取消对账后 · 读申请失败：响应必须带 reconciled 与 state=unknown', async () => {
  const { db, stores } = createDb();
  const seeded = await fakeSettlement(db);

  const faults = createFaults(db);
  // 读申请顺序:入口(1) → 对账里按 resolvedClaimId 读(2) → 对账之后重读(3)。
  const seen = failNthRead(faults, CLAIMS, 3);
  const result = await claims.cancelClaim(db, OWNER, seeded.claimId, { now: NOW + 100 });
  faults.restore();

  assert.ok(seen() >= 3, `前置条件:对账之后那次读申请确实被注入失败(实际 ${seen()} 次)`);
  assert.equal(result.ok, false, '读不到申请时不得报成功');
  assert.equal(result.failureClass, 'internal', '读失败是「这次没判出来」,不是业务结论');
  assert.equal(result.data.state, 'unknown', '结果未知必须显式表态,页面据此保持锁定');
  assert.equal(
    result.data.reconciled, true,
    '对账已经把帖子退出结案(写库了),响应必须说明「已有状态变更」',
  );
  assert.equal(result.data.settledByServer, undefined, '取消本身没有落库,不得带「已按结案处理」');

  const post = postRow(stores, seeded.postId);
  assert.equal(post.status, 'verifying', `假结案必须被退回可流转态,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, '', '退出结案时必须清掉结案申请编号');
  assert.equal(claimRow(stores, seeded.claimId).status, 'accepted', '取消没有提交,申请仍在 accepted');
});

test('取消对账后 · 读帖失败：同样带 reconciled 与 state=unknown', async () => {
  const { db, stores } = createDb();
  const seeded = await fakeSettlement(db);

  const faults = createFaults(db);
  // 读帖顺序:入口(1) → 对账读帖(2) → 对账之后重读(3)。
  const seen = failNthRead(faults, POSTS, 3);
  const result = await claims.cancelClaim(db, OWNER, seeded.claimId, { now: NOW + 100 });
  faults.restore();

  assert.ok(seen() >= 3, `前置条件:对账之后那次读帖确实被注入失败(实际 ${seen()} 次)`);
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(result.data.state, 'unknown', '结果未知必须显式表态');
  assert.equal(result.data.reconciled, true, '对账已经改了帖,响应必须说明这一点');
  assert.equal(claimRow(stores, seeded.claimId).status, 'accepted', '取消没有提交,申请仍在 accepted');
});

// ---------------------------------------------------------------------------
// 7. 顺带一致性:幂等分支的收尾缺口、恢复清单抛错不覆盖错误条
// ---------------------------------------------------------------------------

test('幂等分支 · 申请已 completed 时重试：收尾缺口必须如实带出 pendingCloseout', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  const other = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-idem' });

  // 只让「收掉同帖其它申请」那一步落空:结案成立,但另一条仍停在 accepted。
  const faults = createFaults(db);
  faults.always({
    collection: CLAIMS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.query.claimId === other.claimId,
  });
  const closed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: 'c-idem',
  });
  assert.equal(closed.ok, true, closed.message);
  assert.deepEqual(closed.data.pendingCloseout, [other.claimId], '前置条件:结案当下就暴露了待收项');
  assert.equal(claimRow(stores, other.claimId).status, 'accepted', '前置条件:另一条仍未被收掉');

  // 再走一次「申请已 completed」的幂等分支:同一次收尾重跑,缺口依然存在。
  const retried = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW + 2 });
  faults.restore();

  assert.equal(retried.ok, true, `已结案的重试应当成功: ${retried.message}`);
  assert.deepEqual(
    retried.data.pendingCloseout, [other.claimId],
    '幂等分支的收尾缺口必须与结案当下、重放同一口径带出,否则这个缺口对页面与运维都不可见',
  );
});

test('我的认领 · 恢复清单抛错不得覆盖已有错误条（与列表读取失败同一口径）', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [] } }),
    pendingRecovery: async () => { throw new Error('网络中断'); },
  });
  page.onLoad({ tab: 'claims' });
  page.setData({ actionError: '列表已经读到了，这是上一条结论' });

  await page.loadClaims({ keepActionError: true });

  assert.equal(
    page.data.actionError, '列表已经读到了，这是上一条结论',
    '恢复清单属于增强入口:读失败不该把已有结论冲成一句网络错误',
  );
});

test('我的认领 · 恢复清单读取失败时,空错误条才写入提示', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [] } }),
    pendingRecovery: async () => ({ ok: false, failureClass: 'internal', message: '暂时无法读取待补完的确认，请稍后重试', data: {} }),
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();

  assert.ok(
    page.data.actionError.includes('待补完'),
    `空错误条时要把「补完入口暂不可用」说出来,实际「${page.data.actionError}」`,
  );
  assert.equal(page.data.error, '', '这不是列表读取失败,不该占用 error');
});
