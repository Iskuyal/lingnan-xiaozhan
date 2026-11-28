/**
 * 阶段二第六轮 · 半结案态下「确认已落库」与「结案已收尾」必须可区分（先红后绿）。
 *
 * 起点 a8739cf 的缺陷（B-1）:
 *
 * 确认路径把「自己那半时间戳」与「帖子 resolved」写成两次独立的条件更新,于是
 * 「双方确认都已落库、申请仍 accepted、帖子仍 verifying」是一个真实存在的半结案态。
 * 此刻按原编号核对,`checkWrite` 从业务行里查到本侧确认编号,报 `committed`——
 * 它回答的只是「这一笔确认落过库」,却和「结案已收尾」共用了同一个 `committed`。
 * 页面把 `committed` 一律当成「收尾完成」:清掉 clientToken 与 pendingWrite、
 * 放开锁、刷新——而库里申请永远停在 accepted、帖子永远停在 verifying,结案永不落地。
 *
 * 本文件把两件事分开断言:
 * - 数据层:半结案态下 `checkWrite` 的结果必须自带结案快照（申请状态、帖子状态、
 *   结案申请编号、是否已收尾），页面才有依据分辨;
 * - 页面层:拿到「已落库但结案未收尾」时不得清编号、不得放锁,并渲染设计 25 屏的
 *   失败态 A（保留内容与核对入口）;真结案时照旧收尾并释放。
 *
 * 收敛方式只用「带原编号重放 confirmHandover」——`checkWrite` 是只读核对路径,
 * 它不写库;这一条同样被下面的用例锁住（核对前后库内状态必须逐字节相同）。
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
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';
const SLOTS = 'lost_found_claim_slots';
const INTENTS = 'lost_found_write_intents';
const RECEIPTS = 'lost_found_write_receipts';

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

/**
 * 只让「帖子 → resolved」那一次条件更新落空。
 *
 * 用 `zero` 而不是 `throw`:命中 0 行是**业务上的「没抢到」**,确认路径据此重读帖子、
 * 发现它仍是 verifying 就重试——正好复现「时间戳都落了、结案没落地」这个半结案态。
 * 用 `throw` 会把对账一起打掉,测出来的是另一个场景。
 */
function blockPostResolve(faults) {
  faults.always({
    collection: POSTS,
    target: 'where.update',
    mode: 'zero',
    when: (payload) => payload.data !== undefined && payload.data !== null && payload.data.status === 'resolved',
  });
}

/** 造半结案态:帖主先确认,认领人再确认时帖子那一步持续落空。 */
async function seedHalfClosed(db, faults, claimantToken) {
  const seeded = await seedAccepted(db);
  const ownerFirst = await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, {
    clientToken: 'owner-token-1',
  });
  assert.equal(ownerFirst.ok, true, `帖主确认应当成功: ${ownerFirst.message}`);

  blockPostResolve(faults);
  const claimantTry = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, {
    clientToken: claimantToken,
  });
  assert.equal(claimantTry.ok, false, '帖子写不进去时,最后一方确认不该报成功');

  // 带同一编号再走一次:命中重放,`finishReplay` 仍收不了尾——这条路径正是起点
  // 会让 `checkWrite` 从业务行读到本侧确认编号、无条件报 committed 的那条。
  const replayTry = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 2 }, {
    clientToken: claimantToken,
  });
  assert.equal(replayTry.ok, false, '半结案态下重放同样收不了尾');

  return seeded;
}

function halfClosedSnapshot(stores, postId, claimId) {
  const post = postRow(stores, postId);
  const claim = claimRow(stores, claimId);
  return {
    claimStatus: claim === undefined ? '' : claim.status,
    ownerConfirmedAt: claim === undefined ? null : claim.ownerConfirmedAt,
    claimantConfirmedAt: claim === undefined ? null : claim.claimantConfirmedAt,
    postStatus: post === undefined ? '' : post.status,
    resolvedClaimId: post === undefined ? '' : (typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : ''),
  };
}

function assertHalfClosed(stores, postId, claimId, label) {
  const snap = halfClosedSnapshot(stores, postId, claimId);
  assert.equal(snap.ownerConfirmedAt !== null, true, `${label}: 帖主确认应当已落库`);
  assert.equal(snap.claimantConfirmedAt !== null, true, `${label}: 认领人确认应当已落库`);
  assert.equal(snap.claimStatus, 'accepted', `${label}: 前置条件申请仍在 accepted,实际 ${snap.claimStatus}`);
  assert.equal(snap.postStatus, 'verifying', `${label}: 前置条件帖子仍在 verifying,实际 ${snap.postStatus}`);
}

/** 库内可观察状态的指纹:用来证明核对没有写库。 */
function fingerprint(stores) {
  const names = [POSTS, CLAIMS, SLOTS, INTENTS, RECEIPTS];
  return JSON.stringify(names.map((name) => rows(stores, name)));
}

// ---------------------------------------------------------------------------
// 1. 数据层:半结案态的核对结果必须自带结案快照
// ---------------------------------------------------------------------------

test('半结案态核对：committed 的同时带出申请/帖子状态与是否已收尾', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedHalfClosed(db, faults, 'claimant-token-half');
  faults.restore();

  assertHalfClosed(stores, seeded.postId, seeded.claimId, '核对前');

  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm',
    clientToken: 'claimant-token-half',
    postId: seeded.postId,
    claimId: seeded.claimId,
  });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.data.state, 'committed', '这一笔确认确实落库了,核对应当报 committed');

  const settlement = checked.data.settlement;
  assert.ok(
    settlement !== null && typeof settlement === 'object',
    '确认类 committed 必须同时带出结案快照,否则页面分不清「已落库」与「已收尾」',
  );
  assert.equal(settlement.known, true, '两次读都成功时,快照必须标为可判读');
  assert.equal(settlement.claimStatus, 'accepted', `快照要带申请状态,实际 ${settlement.claimStatus}`);
  assert.equal(settlement.postStatus, 'verifying', `快照要带帖子状态,实际 ${settlement.postStatus}`);
  assert.equal(settlement.resolvedClaimId, '', '帖子还没结案,结案申请编号必须为空');
  assert.equal(settlement.closedOut, false, '双方确认都在但结案未落地,不得报成已收尾');

  // 核对是只读路径:整库状态必须一模一样。
  assertHalfClosed(stores, seeded.postId, seeded.claimId, '核对后');
});

test('半结案态核对：核对本身不写库,库内状态逐条不变', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedHalfClosed(db, faults, 'claimant-token-readonly');
  faults.restore();

  const before = fingerprint(stores);
  await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm',
    clientToken: 'claimant-token-readonly',
    postId: seeded.postId,
    claimId: seeded.claimId,
  });
  assert.equal(fingerprint(stores), before, 'checkWrite 是只读核对路径,一次写库都不许发生');
});

test('半结案态收敛：带原编号重放一次即到 completed/resolved/槽位释放', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedHalfClosed(db, faults, 'claimant-token-replay');
  faults.restore();

  const replayed = await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 3 }, {
    clientToken: 'claimant-token-replay',
  });
  assert.equal(replayed.ok, true, `带原编号重放应当把结案补完: ${replayed.message}`);

  const snap = halfClosedSnapshot(stores, seeded.postId, seeded.claimId);
  assert.equal(snap.claimStatus, 'completed', `申请应当收成 completed,实际 ${snap.claimStatus}`);
  assert.equal(snap.postStatus, 'resolved', `帖子应当收成 resolved,实际 ${snap.postStatus}`);
  assert.equal(snap.resolvedClaimId, seeded.claimId, '帖子必须把结案申请记成本条');
  assert.equal(
    rows(stores, SLOTS).filter((row) => row.claimId === seeded.claimId).length,
    0,
    '结案后槽位必须释放',
  );

  // 收尾之后再核对:同一份快照必须翻成「已收尾」。
  const after = await writes.checkWrite(db, CLAIMANT, {
    kind: 'confirm',
    clientToken: 'claimant-token-replay',
    postId: seeded.postId,
    claimId: seeded.claimId,
  });
  assert.equal(after.data.state, 'committed');
  assert.equal(after.data.settlement.closedOut, true, '重放成功后快照必须报已收尾');
  assert.equal(after.data.settlement.claimStatus, 'completed');
  assert.equal(after.data.settlement.postStatus, 'resolved');
});

// ---------------------------------------------------------------------------
// 2. 页面层:已落库但结案未收尾时,锁与编号都不能丢
// ---------------------------------------------------------------------------

const POST_VERIFYING = {
  postId: '', version: 3, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: undefined, isOwner: false,
};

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

/**
 * 用真库的真 `checkWrite` 驱动页面:页面看到的就是服务端真实回答。
 *
 * 待核实状态**直接构造**,不靠点按钮触发:半结案态下本侧时间戳已经落库,
 * `handoverAction` 已经是 readonly,按钮点不动——而「响应丢失」正是页面进入
 * 待核实的真实原因,它发生在时间戳落库之后。构造这一态比伪造一次失败更贴近事实。
 */
function halfClosedPage(db, stores, seeded, token) {
  const stub = wxStub();
  const claim = claimRow(stores, seeded.claimId);
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: { ...POST_VERIFYING, postId: seeded.postId } } }),
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimViewOf(claim)] } }),
    checkWrite: async (input) => writes.checkWrite(db, CLAIMANT, input),
    newClientToken: () => token,
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  return page.refresh().then(() => {
    page.setData({
      failure: 'pending',
      retryLocked: true,
      clientToken: token,
      pendingKind: 'confirm',
      pendingClaimId: seeded.claimId,
      pendingWrite: { kind: 'confirm', clientToken: token, postId: seeded.postId, claimId: seeded.claimId },
      actionError: '状态已变化，请刷新后重试',
    });
    return page;
  });
}

test('页面：半结案态核对后必须保留原编号与锁,并给出结案未完成的核对入口', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const seeded = await seedHalfClosed(db, faults, 'page-token-half');
  faults.restore();

  const page = await halfClosedPage(db, stores, seeded, 'page-token-half');
  assert.equal(page.data.failure, 'pending', '前置条件:页面处于结果待核实');

  await page.checkAfterPending();

  assert.equal(page.data.clientToken, 'page-token-half', '结案未收尾时编号必须保留,否则再也无法补完');
  assert.equal(page.data.pendingWrite.clientToken, 'page-token-half', '待核对快照也要保留原编号');
  assert.equal(page.data.pendingWrite.kind, 'confirm');
  assert.equal(page.data.pendingWrite.claimId, seeded.claimId);
  assert.equal(page.data.pendingKind, 'confirm', '待核对标记不得被清掉');
  assert.equal(page.data.retryLocked, true, '结案未收尾时锁必须保持');

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(
    rendered.some((node) => node.handler === 'checkAfterPending'),
    '设计 25 屏失败态 A:必须保留核对入口',
  );
  assert.equal(
    rendered.filter((node) => node.handler === 'confirm' && node.name === 'button').length,
    0,
    '待核实期间不得留下可点的确认按钮',
  );
  const texts = renderTexts('lost-found/claim', page.data).join(' ');
  assert.ok(texts.includes('结案还没完成'), '失败态 A 的文案必须说明「结案还没完成」,不能只说已提交');
});

test('页面对照：真收尾时正常释放锁、清编号并显示已结案', async () => {  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  assert.equal(
    (await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-real' })).ok,
    true,
  );
  assert.equal(
    (await claims.confirmHandover(db, CLAIMANT, seeded.postId, seeded.claimId, { now: NOW + 1 }, { clientToken: 'c-real' })).ok,
    true,
  );

  const stub = wxStub();
  const claim = claimRow(stores, seeded.claimId);
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { post: { ...POST_VERIFYING, postId: seeded.postId, status: 'resolved' } },
    }),
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimViewOf(claim)] } }),
    checkWrite: async (input) => writes.checkWrite(db, CLAIMANT, input),
    newClientToken: () => 'c-real',
  });
  page.onLoad({ postId: seeded.postId, claimId: seeded.claimId, role: 'claimant' });
  await page.refresh();
  page.setData({
    failure: 'pending',
    retryLocked: true,
    clientToken: 'c-real',
    pendingKind: 'confirm',
    pendingClaimId: seeded.claimId,
    pendingWrite: { kind: 'confirm', clientToken: 'c-real', postId: seeded.postId, claimId: seeded.claimId },
  });
  await page.checkAfterPending();

  assert.equal(page.data.clientToken, '', '真收尾时编号要丢掉,否则下一次确认会被当重放');
  assert.equal(page.data.pendingWrite.clientToken, '');
  assert.equal(page.data.pendingKind, '');
  assert.equal(page.data.retryLocked, false, '结果清楚了锁必须放开');
  assert.equal(page.data.myClaim.status, 'completed', '重读要把已结案带回来');
  const texts = renderTexts('lost-found/claim', page.data).join(' ');
  assert.ok(texts.includes('已结案'), '真收尾后页面必须显示已结案');
});

// ---------------------------------------------------------------------------
// 3. 取消被拒但服务端同时写了库:不得渲染成「未提交 · 需修改」
// ---------------------------------------------------------------------------

test('取消被拒并已写库：响应带 settledByServer,页面不套用「未提交 · 需修改」', async () => {
  const { db, stores } = createDb();
  const seeded = await seedAccepted(db);
  // 帖主先确认一半,再把认领人那一半手工落库——此时「双方确认都在」,结案事实成立。
  assert.equal(
    (await claims.confirmHandover(db, OWNER, seeded.postId, seeded.claimId, { now: NOW }, { clientToken: 'o-1' })).ok,
    true,
  );
  await db.collection(CLAIMS).where({ claimId: seeded.claimId }).update({
    data: { claimantConfirmedAt: NOW + 1 },
  });

  const cancelled = await claims.cancelClaim(db, CLAIMANT, seeded.claimId, { now: NOW + 2 });
  assert.equal(cancelled.ok, false, '双方确认都在时取消必须输');
  assert.equal(cancelled.failureClass, 'conflict');
  assert.equal(
    cancelled.data.settledByServer,
    true,
    '这次拒绝同时把结案补完了,响应必须明确表态,否则页面会说谎成「内容没写库」',
  );

  // 服务端确实写了库:申请 completed、帖子 resolved 且指向本条。
  const snap = halfClosedSnapshot(stores, seeded.postId, seeded.claimId);
  assert.equal(snap.claimStatus, 'completed', `补完必须落库,实际 ${snap.claimStatus}`);
  assert.equal(snap.postStatus, 'resolved', `帖子必须结案,实际 ${snap.postStatus}`);
  assert.equal(snap.resolvedClaimId, seeded.claimId);
});

test('取消被拒未写库：不经对账的确定拒绝不带 settledByServer', async () => {
  const { db } = createDb();
  const seeded = await seedAccepted(db);
  // 只确认了一方、帖子也没结案:取消本该成功。这里换一个非当事人来调,
  // 走的是「写入前就被拒绝」那条路——它一步都没写库。
  const denied = await claims.cancelClaim(db, 'openid-stranger', seeded.claimId, { now: NOW });
  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'forbidden');
  assert.notEqual(
    denied.data.settledByServer,
    true,
    '写入前被拒的响应不得带「已按结案处理」——那会让页面不再给重试入口',
  );
});

test('取消页面口径：已按结案处理的拒绝不得渲染成「未提交 · 需修改」', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { post: { ...POST_VERIFYING, postId: 'post-1', isOwner: true } },
    }),
    listClaimsForPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: {
        claims: [{
          claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
          reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: 12, ownerConfirmedAt: 11,
        }],
      },
    }),
    reviewClaim: async () => ({
      ok: false, failureClass: 'conflict', message: '双方已确认交接,这条申请不能再取消',
      data: { settledByServer: true },
    }),
    newClientToken: () => 'cancel-tok',
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await page.refresh();
  await page.doReview('claim-1', 'cancelled', '');

  assert.equal(page.data.failure, 'settled', '已按结案处理是单独一副面孔,不是「未提交 · 需修改」');
  assert.equal(page.data.clientToken, '', '这一次没有待核对的写入,编号可以丢');
  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.equal(
    texts.includes('未提交 · 需修改'),
    false,
    `服务端已经写库了,页面不许说「内容确定没写」:\n${texts}`,
  );
  assert.ok(texts.includes('已按最新状态处理'), `要给出「已按最新状态处理」的说明:\n${texts}`);
  assert.ok(texts.includes('双方已确认交接'), '服务端的拒绝原因要照实转达');
});

test('取消页面口径对照：写入前被拒仍是「未提交 · 需修改」并解锁', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { post: { ...POST_VERIFYING, postId: 'post-1', isOwner: true } },
    }),
    listClaimsForPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: {
        claims: [{
          claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
          reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
        }],
      },
    }),
    reviewClaim: async () => ({
      ok: false, failureClass: 'conflict', message: '当前状态不可取消', data: {},
    }),
    newClientToken: () => 'cancel-tok-2',
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await page.refresh();
  await page.doReview('claim-1', 'cancelled', '');

  assert.equal(page.data.failure, 'rejected', '写入前被拒仍是「未提交 · 需修改」');
  assert.equal(page.data.retryLocked, false, '确定没写库就不该锁');
  const texts = renderTexts('lost-found/claim', page.data).join('\n');
  assert.ok(texts.includes('未提交 · 需修改'), `确定没写库时要如实显示:\n${texts}`);
});
