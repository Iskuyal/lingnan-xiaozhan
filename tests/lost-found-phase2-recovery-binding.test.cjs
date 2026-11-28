/**
 * 阶段二第七轮 · 半结案恢复、核对六态与取消对账后的返回（先红后绿）。
 *
 * 起点 d893b4d 三处实测缺陷（本文件逐条锁住）:
 *
 * 1. **半结案恢复不打通。** 第六轮给半结案态加了「补完结案」按钮,但编号只存在页面内存里
 *    (`clientToken` / `pendingWrite`)。退出重进之后两者都是空,`replayConfirm` 读到空编号
 *    直接 `return undefined`——**一次服务端调用都不发**。按钮在、点了没反应,申请永远停在
 *    `accepted`、帖子永远停在 `verifying`。恢复必须绑在原操作上:服务端按「本侧确认编号」
 *    给出可恢复项(类型 / 编号 / 帖子 / 申请),页面重进后据此认领回原操作。
 *    起点实测:重进后 `clientToken=''`、`replayConfirm()` 返回 `undefined`、库内状态不动。
 *
 * 2. **落败申请不收尾。** `attemptConfirm` 的「帖子已由另一条申请结案」分支只调
 *    `closeLosingClaim`,`finishReplay` 的同名分支却还调了 `releaseSlot`。于是正常确认路径上
 *    的输家虽然被收成 `cancelled`,**槽位仍留着**——该认领人再也申请不了这条帖;响应也不带
 *    任何标记,页面把它渲染成「未提交 · 需修改」,而不是「已按最新状态处理」。
 *
 * 3. **取消对账后的返回丢标记。** 两处都在「已经写了库」之后返回一个不带标记的响应:
 *    - `cancelClaim` 的结案补完分支:结案已补完(帖子 resolved / 申请 completed),随后读帖失败,
 *      返回 `conflict` 但**不带 `settledByServer`** ——页面据此说「内容确定没写库」;
 *    - `cancelAcceptedClaim` 的对账分支:假结案已被退回 `verifying`,随后读申请失败,返回
 *      `internal` 且**不带任何状态变更标记** ——页面只能说「结果不明」,说不出「帖子已退出结案」。
 *
 * 收敛只走两条既有路径:`checkWrite`(只读,不写库)与带**原编号**重放 `confirmHandover`。
 * 本文件另用整库指纹守住「核对不写库」这条约定。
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
const OUTSIDER = 'openid-stranger';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';
const SLOTS = 'lost_found_claim_slots';
const INTENTS = 'lost_found_write_intents';
const RECEIPTS = 'lost_found_write_receipts';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);
const claimRow = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);

/** 页面 `data.pendingWrite` 的「没有待核对操作」形状(与页面里的 `NO_PENDING` 同值)。 */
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

/** 只让「帖子 → resolved」那一次条件更新落空:造出「双方确认都在、帖子还没结案」的半结案态。 */
function blockPostResolve(faults) {
  faults.always({
    collection: POSTS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.data !== undefined && payload.data !== null && payload.data.status === 'resolved',
  });
}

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

/**
 * 让某一集合的 `doc.get` 第 n 次抛读失败(之前的调用原样放行)。
 *
 * 返回一个读取器:调用它得到「实际发生了多少次读」,用来确认注入真的命中过——
 * 否则断言会在「故障根本没生效」的情况下假装通过。
 */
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

function claimViewOf(row) {
  return {
    claimId: row.claimId,
    postId: row.postId,
    status: row.status,
    relation: row.relation,
    evidence: '',
    reviewerNote: row.reviewerNote === undefined ? '' : row.reviewerNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    claimantConfirmedAt: row.claimantConfirmedAt,
    ownerConfirmedAt: row.ownerConfirmedAt,
  };
}

function postViewOf(row, extra = {}) {
  return {
    postId: row.postId,
    version: row.version,
    type: row.type,
    category: row.category,
    title: row.title,
    description: row.description,
    images: [],
    timeRange: row.timeRange,
    locationArea: row.locationArea,
    status: row.status,
    closeReason: '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    closedAt: null,
    ...extra,
  };
}

/** 页面装载:把服务层换成真库调用,除了要断言的那几条读之外一律走真实现。 */
function loadClaimPage(db, stores, options) {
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

// ---------------------------------------------------------------------------
// 1. 半结案恢复:重进之后必须能绑回原操作并补完
// ---------------------------------------------------------------------------

test('恢复绑定：半结案态给出本侧的原操作类型、编号、帖子与申请', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-bind');
  assertHalfClosed(stores, seeded.postId, seeded.claimId, '恢复清单前');

  const forClaimant = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(forClaimant.ok, true, forClaimant.message);
  const claimantList = forClaimant.data.recoveries;
  assert.ok(Array.isArray(claimantList), '恢复清单必须是数组,页面才能按帖子/申请筛出自己那一项');
  const claimantItem = claimantList.find((item) => item.claimId === seeded.claimId);
  assert.ok(claimantItem !== undefined, '认领人重进时必须能看到自己那条可补完的确认');
  assert.equal(claimantItem.kind, 'confirm', '恢复项的**操作类型**必须是原来那次确认');
  assert.equal(claimantItem.clientToken, 'claimant-token-bind', '恢复项必须带**原编号**,换新编号补不完');
  assert.equal(claimantItem.postId, seeded.postId, '恢复项必须带原帖子');
  assert.equal(claimantItem.side, 'claimant');

  const forOwner = await claims.listPendingRecoveries(db, OWNER);
  const ownerItem = forOwner.data.recoveries.find((item) => item.claimId === seeded.claimId);
  assert.ok(ownerItem !== undefined, '帖主重进时同样必须能看到可补完的确认');
  assert.equal(ownerItem.clientToken, 'owner-token-half', '帖主拿到的是**自己那一侧**的编号');
  assert.equal(ownerItem.side, 'owner');
  assert.notEqual(ownerItem.clientToken, claimantItem.clientToken, '两侧编号不得互相顶替');

  const stranger = await claims.listPendingRecoveries(db, OUTSIDER);
  assert.equal(stranger.data.recoveries.length, 0, '非当事人不得看到任何恢复项');
});

test('恢复绑定：单方确认的正常态不产生恢复项（否则每次确认都要多点一次核对）', async () => {
  const { db } = createDb();
  const seeded = await seedAccepted(db);
  const ownerFirst = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'owner-single',
  });
  assert.equal(ownerFirst.ok, true, ownerFirst.message);

  const forOwner = await claims.listPendingRecoveries(db, OWNER);
  assert.equal(forOwner.ok, true);
  assert.equal(
    forOwner.data.recoveries.length, 0,
    '只确认了一方时结案本来就还没到,不该给出「补完」入口',
  );
});

test('恢复绑定：认领人重进（无页面记忆）点「补完结案」即完成收尾', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-reentry');

  const { page } = loadClaimPage(db, stores, { openid: CLAIMANT });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();

  assert.equal(page.data.clientToken, 'claimant-token-reentry', '重进后必须从服务端认回原编号');
  assert.equal(page.data.pendingWrite.kind, 'confirm', '待核对的操作类型必须仍是确认');
  assert.equal(page.data.pendingWrite.claimId, seeded.claimId, '绑定的申请必须是原来那一条');
  assert.equal(page.data.pendingWrite.postId, seeded.postId, '绑定的帖子必须是原来那一条');
  assert.equal(page.data.settlementPending, true, '重进后也要说明「已记入、结案未完」');
  assert.equal(page.data.retryLocked, true, '补完之前保持锁定,避免换成新的一次确认');

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(
    rendered.some((node) => node.handler === 'replayConfirm'),
    '重进后半结案态必须给出「补完结案」按钮',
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
  assert.equal(page.data.clientToken, '', '补完即收尾完成,编号可以丢掉');
  assert.equal(page.data.retryLocked, false, '收尾完成后锁必须放开');
});

test('恢复绑定：帖主重进（多条申请）点「补完结案」写的是原来那一条', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-owner-a');
  // 同帖再来一条已通过申请:帖主的「焦点」会落在最新那条上。
  const later = await claims.submitClaim(db, CLAIMANT_B, seeded.postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW + 200 });
  assert.equal(later.ok, true, later.message);
  await claims.reviewClaim(db, OWNER, later.data.claimId, 'accepted', '', { now: NOW + 210 });

  const { page } = loadClaimPage(db, stores, { openid: OWNER });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'owner' });
  await page.refresh();

  assert.equal(page.data.clientToken, 'owner-token-half', '帖主重进后要认回自己那一侧的原编号');
  assert.equal(page.data.pendingWrite.claimId, seeded.claimId, '绑定的是半结案那条申请,不是最新的那条');

  // 换焦点:页面当前选中的申请被切到另一条。
  page.setData({ myClaim: page.data.claims.find((item) => item.claimId === later.data.claimId) ?? null });
  await page.replayConfirm();

  const target = claimRow(stores, seeded.claimId);
  const other = claimRow(stores, later.data.claimId);
  assert.equal(target.status, 'completed', '补完必须落在原申请上');
  assert.equal(postRow(stores, seeded.postId).resolvedClaimId, seeded.claimId, '结案申请必须是原来那一条');
  assert.equal(other.status, 'cancelled', '同帖另一条已通过申请必须被收成终态');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.postId === seeded.postId).length, 0,
    '结案后同帖槽位必须全部释放',
  );
});

test('恢复绑定：核对与恢复清单都是只读路径,库内状态逐条不变', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-readonly');

  const before = fingerprint(stores);
  await claims.listPendingRecoveries(db, CLAIMANT);
  await claims.listPendingRecoveries(db, OWNER);
  await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'claimant-token-readonly', postId: seeded.postId, claimId: seeded.claimId,
  });
  assert.equal(fingerprint(stores), before, '恢复清单与核对都不许写库:收敛只能靠带原编号重放');
});

// ---------------------------------------------------------------------------
// 2. 核对与收尾的六种状态
// ---------------------------------------------------------------------------

test('核对六态 · 单方已确认：committed 但不构成半结案,页面照旧释放锁', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-single' });

  const checked = await writes.checkWrite(db, OWNER, {
    kind: 'confirm', clientToken: 'o-single', postId: seeded.postId, claimId: seeded.claimId,
  });
  assert.equal(checked.data.state, 'committed');
  assert.equal(checked.data.settlement.known, true);
  assert.equal(checked.data.settlement.bothConfirmed, false, '只有一方确认过,不得算「双方都已确认」');
  assert.equal(checked.data.settlement.closedOut, false);

  const { page } = loadClaimPage(db, stores, { openid: OWNER });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'owner' });
  await page.refresh();
  page.setData({
    clientToken: 'o-single',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: { kind: 'confirm', clientToken: 'o-single', postId: seeded.postId, claimId: seeded.claimId },
    failure: 'pending',
    retryLocked: true,
  });
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false, '单方确认是正常态,核对完必须放开锁');
  assert.equal(page.data.settlementPending, false, '单方确认不得被当成半结案');
});

test('核对六态 · 快照未知：保留原编号与锁,并准确提示判不出来', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-snapshot');

  // 只让**确认那一行的读**失败:顺序是「查回执 → 查占位 → 查业务表 → 快照」,
  // 第一次读申请就是业务表回查(`findBusinessRow` 里 `readRecord(CLAIMS, claimId)`)。
  //
  // 必须**重建** faults:`halfClosed` 结尾调过 `restore()`,那会把 `db.collection` 换回
  // 原始实现,之前建好的注入器再也拦不到任何调用——用旧实例注入会得到「一次都没注入」
  // 却断言通过的假绿。
  const snapshotFaults = createFaults(db);
  let snapshotReads = 0;
  snapshotFaults.always({
    collection: CLAIMS,
    target: 'doc.get',
    mode: 'hook',
    act: ({ run }) => {
      snapshotReads += 1;
      if (snapshotReads === 1) {
        const error = new Error('数据库读失败: connection reset');
        error.errCode = -500001;
        throw error;
      }
      return run();
    },
  });
  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'claimant-token-snapshot', postId: seeded.postId, claimId: seeded.claimId,
  });
  snapshotFaults.restore();
  assert.ok(snapshotReads >= 1, '前置条件:注入的快照读失败确实发生过');

  // 读失败时服务端**不得**给出确定结论:既不能报 committed(会骗页面「已收尾」),
  // 也不能报 absent(会解锁一次可能重复的写入)。这一条是本轮的既有约定。
  assert.equal(checked.data.state, 'unknown', '业务表读失败时只能报「仍不明」');

  // 页面侧:核对拿到「不明」时必须保住编号与锁。
  const { page } = loadClaimPage(db, stores, {
    openid: CLAIMANT,
    service: {
      checkWrite: async () => ({
        ok: true, failureClass: '', message: '', data: { state: 'unknown', kind: 'confirm' },
      }),
    },
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'claimant-token-snapshot',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: {
      kind: 'confirm', clientToken: 'claimant-token-snapshot', postId: seeded.postId, claimId: seeded.claimId,
    },
    failure: 'pending',
    retryLocked: true,
  });
  await page.checkAfterPending();

  assert.equal(page.data.clientToken, 'claimant-token-snapshot', '判不出来时编号必须保留,否则再也补不完');
  assert.equal(page.data.pendingWrite.clientToken, 'claimant-token-snapshot');
  assert.equal(page.data.retryLocked, true, '判不出来时不许解锁');
  const texts = renderTexts('lost-found/claim', page.data).join(' ');
  assert.ok(
    texts.includes('刷新核对结果'),
    `设计 25 屏失败态 A:必须保留核对入口:\n${texts}`,
  );
});

test('核对六态 · 快照读失败时页面按「判决不出」处理,不删编号不放锁', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-known-false');

  // 让**快照那次读**失败,但业务表仍能回答:构造 committed + settlement.known === false。
  const snapshotFaults = createFaults(db);
  let claimReads = 0;
  snapshotFaults.always({
    collection: CLAIMS,
    target: 'doc.get',
    mode: 'hook',
    act: ({ run }) => {
      claimReads += 1;
      // 第 1 次是业务表回查(放行,得到 committed),第 2 次是快照读(失败)。
      if (claimReads === 2) {
        const error = new Error('数据库读失败: connection reset');
        error.errCode = -500001;
        throw error;
      }
      return run();
    },
  });
  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'claimant-token-known-false', postId: seeded.postId, claimId: seeded.claimId,
  });
  snapshotFaults.restore();
  assert.equal(checked.data.state, 'committed', '业务行查到了这一笔,核对要报已落库');
  assert.equal(
    checked.data.settlement.known, false,
    '快照读失败时快照必须自报 known: false,页面据此按未收尾处理',
  );
  assert.equal(checked.data.settlement.closedOut, false, '判不出来时不得声称已收尾');

  const { page } = loadClaimPage(db, stores, {
    openid: CLAIMANT,
    service: { checkWrite: async () => checked },
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'claimant-token-known-false',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: {
      kind: 'confirm', clientToken: 'claimant-token-known-false', postId: seeded.postId, claimId: seeded.claimId,
    },
    failure: 'pending',
    retryLocked: true,
  });
  await page.checkAfterPending();
  assert.equal(page.data.clientToken, 'claimant-token-known-false', 'known:false 时编号必须保留');
  assert.equal(page.data.retryLocked, true, 'known:false 时不许解锁');
  assert.equal(page.data.settlementPending, true, 'known:false 要按「结案还没完成」显示');
});

test('核对六态 · 可补完的半结案：committed 同时报「未收尾」,页面保留编号与锁', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-open-half');

  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'claimant-token-open-half', postId: seeded.postId, claimId: seeded.claimId,
  });
  assert.equal(checked.data.state, 'committed');
  assert.equal(checked.data.settlement.known, true);
  assert.equal(checked.data.settlement.bothConfirmed, true);
  assert.equal(checked.data.settlement.closedOut, false, '双方确认都在、帖子还待核验,不得报已收尾');
  assert.equal(checked.data.settlement.postStatus, 'verifying');
});

test('核对六态 · 本条结案完成：closedOut 为真,页面清编号、释放锁', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await halfClosed(db, faults, 'claimant-token-closed');

  await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 30 }, {
    clientToken: 'claimant-token-closed',
  });
  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'claimant-token-closed', postId: seeded.postId, claimId: seeded.claimId,
  });
  assert.equal(checked.data.settlement.closedOut, true, '三者都到位才叫收尾完成');
  assert.equal(checked.data.settlement.claimStatus, 'completed');
  assert.equal(checked.data.settlement.postStatus, 'resolved');
  assert.equal(checked.data.settlement.resolvedClaimId, seeded.claimId);

  const forClaimant = await claims.listPendingRecoveries(db, CLAIMANT);
  assert.equal(forClaimant.data.recoveries.length, 0, '已收尾就不该再给补完入口');
});

test('核对六态 · 帖子已关闭：确认被拒,核对报「确定没写」并解除锁', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-closed' });
  await posts.closePost(db, OWNER, seeded.postId, '已线下找回', { now: NOW + 1 });

  const denied = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 2 }, {
    clientToken: 'c-closed',
  });
  assert.equal(denied.ok, false, '帖子已关闭时确认不得成功');
  assert.equal(denied.failureClass, 'conflict');

  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm', clientToken: 'c-closed', postId: seeded.postId, claimId: seeded.claimId,
  });
  assert.equal(checked.data.state, 'absent', '这一次确实没写进去,核对要给出可重试的确定结论');

  const claim = claimRow(stores, seeded.claimId);
  assert.equal(claim.status, 'accepted', '关闭只终止帖子,不改申请状态');
  assert.equal(claim.claimantConfirmedAt, null, '被拒的确认不得留下时间戳');

  const { page } = loadClaimPage(db, stores, { openid: CLAIMANT });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    clientToken: 'c-closed',
    pendingWrite: { kind: 'confirm', clientToken: 'c-closed', postId: seeded.postId, claimId: seeded.claimId },
    failure: 'pending',
    retryLocked: true,
  });
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false, '确定没写时必须解锁,否则用户被永久锁在这页');
  assert.equal(page.data.failure, '');
});

test('核对六态 · 由另一条申请结案：落败申请收终态、槽位释放、响应带已写库标记', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  const rival = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-win' });
  await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, { clientToken: 'c-win' });

  const loser = await claims.confirmHandover(db, CLAIMANT_B, seeded.postId, rival.claimId, { now: NOW + 2 }, {
    clientToken: 'c-lose',
  });
  assert.equal(loser.ok, false, '帖子已被另一条申请结案时本条不得成功');
  assert.equal(loser.failureClass, 'conflict');
  assert.equal(
    loser.data.settledByServer, true,
    '这次拒绝同时把本条申请收成了终态(写库了),响应必须表态,页面才能刷新终态并解锁',
  );

  const losingClaim = claimRow(stores, rival.claimId);
  assert.equal(losingClaim.status, 'cancelled', `落败申请必须收成 cancelled,实际 ${losingClaim.status}`);
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimantOpenId === CLAIMANT_B).length, 0,
    '落败之后必须释放槽位,否则该认领人再也申请不了这条帖',
  );

  const checked = await writes.checkWrite(db, CLAIMANT_B, {
    kind: 'confirm', clientToken: 'c-lose', postId: seeded.postId, claimId: rival.claimId,
  });
  assert.equal(checked.data.state, 'absent', '落败那一次没有留下确认时间戳,核对结论是「确定没写」');

  // 页面侧:服务端已经明确告知「这次拒绝同时改了库」,页面必须据此刷新终态并解锁,
  // 而不是留着「未提交 · 需修改」。这里把页面的确认入口直接指向真实服务端的落败响应,
  // 验证「响应 → 界面」整条链。
  const { page } = loadClaimPage(db, stores, {
    openid: CLAIMANT_B,
    service: {
      confirmHandover: async () => loser,
    },
  });
  page.onLoad({ postId: seeded.postId, claimId: rival.claimId, role: 'claimant' });
  await page.refresh();
  // 恢复「确认前」的页面态:本侧还没确认过,用户点了确认才拿到这次拒绝。
  page.setData({
    clientToken: '',
    pendingKind: '',
    pendingClaimId: '',
    pendingWrite: { ...NO_PENDING_LOCAL },
    failure: '',
    retryLocked: false,
    myClaim: { ...page.data.myClaim, status: 'accepted', claimantConfirmedAt: null },
    handoverAction: 'confirm',
  });
  await page.confirm();
  await page.refresh();

  assert.equal(page.data.retryLocked, false, '确定落败后必须解锁');
  assert.notEqual(page.data.failure, 'rejected', '落败不是「未提交 · 需修改」');
  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.ok(
    texts.includes('已按最新状态处理'),
    `落败会改变库内状态,页面必须走「已按最新状态处理」这一支:\n${texts}`,
  );
});

test('收尾缺口 · 结案后槽位删除失败：结案仍成立,带原编号重放能补释放', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-slot' });

  faults.always({ collection: SLOTS, target: 'doc.remove', mode: 'throw' });
  const closed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: 'c-slot',
  });
  faults.restore();
  assert.equal(closed.ok, true, '槽位删不掉不该让结案失败');
  assert.equal(claimRow(stores, seeded.claimId).status, 'completed');
  assert.equal(postRow(stores, seeded.postId).status, 'resolved');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimId === seeded.claimId).length, 1,
    '前置条件:槽位确实没删掉',
  );

  const replayed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 2 }, {
    clientToken: 'c-slot',
  });
  assert.equal(replayed.ok, true, '带原编号重放必须仍然成功(幂等)');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimId === seeded.claimId).length, 0,
    '重放必须补上没删掉的槽位——这是槽位残留的可验证恢复路径',
  );
});

test('收尾缺口 · 同帖其他申请收尾失败：结案成立,响应暴露待收项,重放能收掉', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedAccepted(db);
  const others = await seedAcceptedFor(db, seeded.postId, CLAIMANT_B);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-other' });

  // 只让「收掉同帖其它申请」那一次条件更新落空(不影响帖子与赢家申请)。
  faults.always({
    collection: CLAIMS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.query.claimId === others.claimId,
  });
  const closed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: 'c-other',
  });
  faults.restore();

  assert.equal(closed.ok, true, '同帖其它申请没收掉不该让本次结案失败');
  assert.equal(claimRow(stores, seeded.claimId).status, 'completed');
  assert.equal(
    claimRow(stores, others.claimId).status, 'accepted',
    '前置条件:另一条申请仍停在 accepted,需要后续收尾',
  );
  assert.deepEqual(
    closed.data.pendingCloseout, [others.claimId],
    '结案响应必须暴露「还没收掉的申请」,否则页面与运维都看不出这是个缺口',
  );

  const replayed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 2 }, {
    clientToken: 'c-other',
  });
  assert.equal(replayed.ok, true, '带原编号重放要能把收尾补完');
  assert.equal(
    claimRow(stores, others.claimId).status, 'cancelled',
    '重放必须收掉同帖其它申请——这是同帖收尾失败的可验证恢复路径',
  );
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.postId === seeded.postId).length, 0,
    '收尾完成后同帖槽位必须清空',
  );
});

/** 在已存在的帖子下再造一条已通过申请。 */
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

// ---------------------------------------------------------------------------
// 3. 取消对账之后的返回
// ---------------------------------------------------------------------------

test('取消对账后 · 直接取消：结案已补完但读帖失败,响应必须说明已写库', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedAccepted(db);
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-cancel' });
  // 双方确认都在:结案事实成立,取消必须输;下面只让「补完之后那一次读帖」失败。
  await db.collection(CLAIMS).where({ claimId: seeded.claimId }).update({ data: { claimantConfirmedAt: NOW + 1 } });
  failNthRead(faults, POSTS, 3);

  const denied = await claims.cancelClaim(db, CLAIMANT, seeded.claimId, { now: NOW + 2 });
  faults.restore();

  assert.equal(denied.ok, false, '双方确认都在时取消必须输');
  assert.equal(denied.failureClass, 'conflict');
  assert.equal(
    denied.data.settledByServer, true,
    '补完结案已经写了库,读帖失败不得把这次拒绝说成「内容没写库」',
  );
  assert.ok(
    typeof denied.message === 'string' && denied.message.length > 0,
    '必须给出可读的原因,而不是空文案',
  );

  const claim = claimRow(stores, seeded.claimId);
  const post = postRow(stores, seeded.postId);
  assert.equal(claim.status, 'completed', '读帖失败之前结案已经补完,申请必须是 completed');
  assert.equal(post.status, 'resolved');
  assert.equal(post.resolvedClaimId, seeded.claimId);

  const { page } = loadClaimPage(db, stores, {
    openid: OWNER,
    service: {
      reviewClaim: async () => denied,
    },
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'owner' });
  await page.refresh();
  await page.doReview(seeded.claimId, 'cancelled', '');
  // `doReview` 命中「已按最新状态处理」之后会触发重读;等它落位再断言文案,
  // 否则读到的是「正在读取…」而不是最终面孔。
  await page.refresh();

  assert.equal(page.data.failure, 'settled', '已写库的拒绝必须走「已按最新状态处理」那一支');
  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.equal(
    texts.includes('未提交 · 需修改'), false,
    `服务端已经写了库,页面不许说「内容确定没写」:\n${texts}`,
  );
  assert.ok(texts.includes('已按最新状态处理'), `要给出「已按最新状态处理」的说明:\n${texts}`);
});

test('取消对账后 · 审核取消：假结案已回退但读申请失败,响应必须说明状态已变更', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedAccepted(db);
  // 造假结案:只有帖主确认过,帖子却被写成 resolved 并由本条结案。
  await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-fake' });
  await db.collection(POSTS).where({ postId: seeded.postId }).update({
    data: { status: 'resolved', resolvedClaimId: seeded.claimId },
  });
  // 第 3 次读申请 = 对账之后那一次(afterRead)。注入后不要再 `restore()`:
  // 那会把注入的代理整个摘掉,后续调用回到真实桩,断言就测不到这条分支了。
  let claimsReads = 0;
  faults.always({
    collection: CLAIMS,
    target: 'doc.get',
    mode: 'hook',
    act: ({ run }) => {
      claimsReads += 1;
      if (claimsReads === 3) {
        const error = new Error('数据库读失败: connection reset');
        error.errCode = -500001;
        throw error;
      }
      return run();
    },
  });

  const result = await claims.reviewClaim(db, OWNER, seeded.claimId, 'cancelled', '', { now: NOW + 3 }, {
    clientToken: 'r-cancel',
  });
  faults.restore();
  assert.ok(claimsReads >= 3, '前置条件:对账之后那次读申请确实被注入失败');

  assert.equal(result.ok, false, '对账后读不到申请时不得报成功');
  assert.equal(result.failureClass, 'internal', '读失败是「这次没判出来」,不是业务结论');
  assert.equal(result.data.state, 'unknown', '结果未知必须显式表态,页面据此保持锁定');
  assert.equal(
    result.data.reconciled, true,
    '对账已经把帖子退出结案(写库了),响应必须说明「已有状态变更」',
  );
  assert.equal(
    result.data.settledByServer, undefined,
    '取消本身没有落库,不得带「已按结案处理」的标记',
  );
  assert.ok(
    /结案/.test(result.message) && /(已退出|退出结案|对齐)/.test(result.message),
    `文案必须说清帖子已退出结案,实际:${result.message}`,
  );

  const post = postRow(stores, seeded.postId);
  const claim = claimRow(stores, seeded.claimId);
  assert.equal(post.status, 'verifying', `假结案必须被退回可流转态,实际 ${post.status}`);
  assert.equal(post.resolvedClaimId, '', '退出结案时必须清掉结案申请编号');
  assert.equal(claim.status, 'accepted', '取消没有提交,申请仍在 accepted');

  const { page } = loadClaimPage(db, stores, {
    openid: OWNER,
    service: {
      reviewClaim: async () => result,
      checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    },
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'owner' });
  await page.refresh();
  await page.doReview(seeded.claimId, 'cancelled', '');
  await page.refresh();

  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.equal(
    texts.includes('未提交 · 需修改'), false,
    `帖子状态已被服务端改过,页面不许说「内容确定没写」:\n${texts}`,
  );
  assert.ok(
    texts.includes('已退出结案') || texts.includes('已按最新事实对齐'),
    `页面必须转达「帖子已退出结案」这一状态变更:\n${texts}`,
  );
});

test('取消对账后 · 写入前确定拒绝：不带任何标记,页面仍是「未提交 · 需修改」', async () => {
  const { db } = createDb();
  const seeded = await seedAccepted(db);
  const denied = await claims.cancelClaim(db, OUTSIDER, seeded.claimId, { now: NOW });
  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'forbidden');
  assert.notEqual(denied.data.settledByServer, true, '写入前被拒不得带「已按结案处理」');
  assert.notEqual(denied.data.reconciled, true, '一步都没写库,不得带「已对齐结案」');
  assert.notEqual(denied.data.state, 'unknown', '确定拒绝不是「结果未知」,否则页面会白锁一次');

  const { page } = loadClaimPage(db, await Promise.resolve(new Map()), {
    openid: OWNER,
    service: {
      reviewClaim: async () => ({
        ok: false, failureClass: 'conflict', message: '当前状态不可取消', data: {},
      }),
    },
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'owner' });
  await page.refresh();
  await page.doReview(seeded.claimId, 'cancelled', '');
  assert.equal(page.data.failure, 'rejected', '写入前被拒仍是「未提交 · 需修改」');
  assert.equal(page.data.retryLocked, false);
});
