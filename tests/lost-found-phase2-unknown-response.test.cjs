/**
 * 阶段二收口（第三轮）· 真实「结果未知」响应驱动页面恢复。
 *
 * **先写红用例，再改实现。** 起点 `e7cf34a` 的三处偏差：
 *
 * 1. **`createPost` 的公开表回读超时被判成「确定没写」**。`written.state === 'error'`
 *    走的是 `fail('internal', …)`，不带 `data.state`。页面据 `isUnknownFailure` 分流，
 *    于是这次「不知道写没写进去」的发布被渲染成「未提交 · 需修改」，用户改完直接重交,
 *    正好撞上可能已经落库的那一次。
 * 2. **云函数入口的内部异常（`failInternal`）同样不带未知态**。写路径上任何逃出
 *    数据层的异常（例如申请已落库、随后推进帖子那一步抛错）都会变成 `failureClass:
 *    'internal'` 而 `data.state` 为空——页面无从判断「那一次到底写没写」。
 * 3. **发布页 `pending` 区块不渲染 `{{error}}`**。真的进入「结果待核实」时，
 *    服务端给的说明与 `saveDraft` 的拒绝提示都看不见，用户只看到一句静态文案。
 *
 * 验收口径（对应本轮要求第 5 条）：
 * - 真实的 `createPost` 回读超时响应带 `data.state: 'unknown'`；
 * - 真实的 `failInternal` 响应在写路径上带 `data.state: 'unknown'`；
 * - 用这两类真实响应驱动页面时，页面进入 `failure === 'pending'`、`retryLocked === true`，
 *   保留原编号 / 发送时快照 / 已填输入，并渲染出可点击的核对按钮；
 * - 发布页 `pending` 态的 `{{error}}` 可见。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const { loadPage, wxStub, renderWxml, readWxml, dataBindings } = require('./lost-found-page-harness.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const NOW = Date.now();

const PRIVATE = 'lost_found_post_private';
const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';

const OPEN_GATE = { enabled: true, allowlist: [OWNER, CLAIMANT] };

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

/** 装载云函数入口(与 `lost-found-entry.test.cjs` 同一手法)。 */
function loadEntry(db, openid, gate = OPEN_GATE) {
  const filename = path.resolve('dist/cloudfunctions/lost-found/index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports, console,
    require(name) {
      if (name === 'wx-server-sdk') {
        return {
          init() {}, DYNAMIC_CURRENT_ENV: 'test',
          database: () => db,
          getWXContext: () => ({ OPENID: openid }),
          // 内容安全是写路径的先决条件（Track A1）。这些用例模拟小程序端调用，
          // 因此桩里给出「通过」；「没有检测能力必须拒绝」由
          // tests/lost-found-moderation.test.cjs 锁定。
          openapi: {
            security: {
              async msgSecCheck() {
                return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
              },
            },
          },
        };
      }
      return localRequire(name);
    },
  }, { filename });
  if (gate !== null) moduleExports.__setAccessGateForTest(gate);
  return (input) => moduleExports.main(input);
}

function claim(overrides = {}) {
  return {
    claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
    reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
    postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
    ...overrides,
  };
}

const OK_POST = (post) => ({ ok: true, failureClass: '', message: '', data: { post } });
const OK_CLAIMS = (claims) => ({ ok: true, failureClass: '', message: '', data: { claims } });

const postForPages = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  timeSlot: 'all', locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: false,
};

/** 发布页:填好一份可提交的表单。 */
function publishPage(stub, service) {
  const page = loadPage('lost-found/publish', stub, {
    getMyPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } }),
    ...service,
  });
  page.onLoad({});
  page.onTitle({ detail: { value: '一串钥匙' } });
  page.onDescription({ detail: { value: '蓝色挂绳' } });
  page.onAgree();
  return page;
}

/** 交接页(认领人视角)。 */
function claimantPage(stub, service) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(postForPages),
    getMyClaims: async () => OK_CLAIMS([claim()]),
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'claimant' });
  return page;
}

/** 取 WXML 里某一分支（按 `wx:if` 表达式定位）到下一个分支之前的片段。 */
function branchMarkup(route, condition) {
  const markup = readWxml(route);
  const start = markup.indexOf(`wx:if="{{${condition}}}"`);
  assert.notEqual(start, -1, `WXML 里找不到 ${condition} 分支`);
  const rest = markup.slice(start);
  const next = rest.search(/wx:(?:elif|else)\b/);
  return next === -1 ? rest : rest.slice(0, next);
}

// ---------------------------------------------------------------------------
// 1. 真实 createPost 回读超时响应
// ---------------------------------------------------------------------------

test('真实发布回读超时：响应带 unknown 未知态,不再判成「确定没写」', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  // 公开表「先落库再抛错」= 写入可能已生效;紧接着的回读又读失败 = 无法判断。
  faults.once({ collection: POSTS, target: 'add', mode: 'lose-response' });
  faults.once({ collection: POSTS, target: 'doc.get' });
  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'publish-unknown' });
  faults.restore();

  assert.equal(result.ok, false, '回读超时时不能报发布成功');
  assert.equal(result.failureClass, 'internal');
  assert.equal(
    result.data.state, 'unknown',
    `这次写入的结果未知,响应必须显式表达,实际 data.state=${String(result.data.state)}`,
  );
  // 结果未知时不能动任何一侧:私密行与占位都可能对应一条已经写进去的帖。
  assert.equal(allRows(stores, PRIVATE).length, 1, '私密行不得被当成半成品删掉');
});

test('真实发布回读超时：驱动发布页进入待核实并保留编号与输入', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'add', mode: 'lose-response' });
  faults.once({ collection: POSTS, target: 'doc.get' });
  const realResponse = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'publish-page' });
  faults.restore();
  assert.equal(allRows(stores, PRIVATE).length, 1);

  const stub = wxStub();
  const page = publishPage(stub, {
    createPost: async () => realResponse,
    newClientToken: () => 'publish-unknown',
  });
  await page.submit();

  assert.equal(
    page.data.failure, 'pending',
    `真实的回读超时响应必须让页面进入「结果待核实」,实际 failure=${page.data.failure}（${page.data.error}）`,
  );
  assert.equal(page.data.retryLocked, true, '结果未知时不得解锁重试');
  assert.equal(page.data.clientToken, 'publish-unknown', '原编号必须保留,否则无法核对');
  assert.equal(page.data.title, '一串钥匙', '已填输入必须保留');
  assert.equal(page.data.description, '蓝色挂绳');
  assert.equal(page.data.error, realResponse.message, '要把服务端的说明原样呈现给用户');

  const rendered = renderWxml('lost-found/publish', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '待核实态必须渲染核对入口');
});

test('真实发布回读超时：待核实期间再点存草稿仍被拒,且编号不被冲掉', async () => {
  const { db } = createDb();
  const faults = createFaults(db);
  faults.once({ collection: POSTS, target: 'add', mode: 'lose-response' });
  faults.once({ collection: POSTS, target: 'doc.get' });
  const realResponse = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'publish-draft' });
  faults.restore();

  const stub = wxStub();
  const writes = [];
  const page = publishPage(stub, {
    createPost: async (input, token) => {
      writes.push(token);
      return realResponse;
    },
    newClientToken: () => 'publish-draft',
  });
  await page.submit();
  assert.equal(writes.length, 1);

  await page.saveDraft();
  assert.equal(writes.length, 1, '待核实期间不得发出第二次写入');
  assert.equal(page.data.clientToken, 'publish-draft');
  assert.equal(page.data.retryLocked, true);
  assert.equal(stub.calls.toast.includes('草稿已保存'), false);
});

// ---------------------------------------------------------------------------
// 2. 真实 failInternal 响应
// ---------------------------------------------------------------------------

test('真实入口内部异常：申请已落库后帖子推进抛错,响应必须带 unknown 未知态', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;

  const entry = loadEntry(db, CLAIMANT);
  const faults = createFaults(db);
  // 申请已经写进 `lost_found_claims` 之后,「推进帖子」那一步抛错——异常逃出数据层,
  // 落到入口的 catch 里。此刻数据库里确实多了一条申请,调用方却只拿到一个内部错误。
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'verifying' },
    99,
  );
  const result = await entry({ action: 'submitClaim', postId, input: { relation: '本人遗失', evidence: '挂绳内侧写着两个字' } });
  faults.restore();

  assert.equal(result.ok, false, '入口必须把异常转成可读失败');
  assert.equal(result.failureClass, 'internal');
  assert.equal(
    result.data.state, 'unknown',
    `申请可能已经落库,入口不得把这次异常判成「确定没写」,实际 data.state=${String(result.data.state)}`,
  );
  assert.equal(allRows(stores, CLAIMS).length, 1, '前置条件:申请确实已经写进去了');
});

test('真实入口内部异常：驱动交接页提交进入待核实并保留快照与输入', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const entry = loadEntry(db, CLAIMANT);

  const faults = createFaults(db);
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'verifying' },
    99,
  );
  const realResponse = await entry({ action: 'submitClaim', postId, input: { relation: '本人遗失', evidence: '挂绳内侧写着两个字' } });
  faults.restore();

  const stub = wxStub();
  const page = claimantPage(stub, {
    getMyClaims: async () => OK_CLAIMS([]),
    submitClaim: async () => realResponse,
    newClientToken: () => 'claim-unknown',
  });
  await page.refresh();
  page.onRelation({ detail: { value: '本人遗失' } });
  page.onEvidence({ detail: { value: '挂绳内侧写着两个字' } });
  await page.submit();

  assert.equal(
    page.data.failure, 'pending',
    `写路径上的内部异常必须按未知处理,实际 failure=${page.data.failure}（${page.data.actionError}）`,
  );
  assert.equal(page.data.retryLocked, true);
  assert.equal(page.data.clientToken, 'claim-unknown', '原编号必须保留');
  assert.equal(page.data.pendingWrite.clientToken, 'claim-unknown', '发送时快照必须保留');
  // 交接页是从 URL 拿到 postId 的页面:这里的 postId 由页面自己持有,
  // 与云函数那次调用用的帖子不必相同(本用例给页面的是固定桩)。
  assert.equal(page.data.pendingWrite.postId, 'post-1', '快照里要记住目标帖子');
  assert.equal(page.data.evidence, '挂绳内侧写着两个字', '已填输入必须保留');

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '必须渲染核对入口');
});

test('真实入口内部异常：我的认领卡片确认按未知处理并保留卡片快照', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;

  const claims = require('../dist/cloudfunctions/lost-found/claims.js');
  const submitted = await claims.submitClaim(db, CLAIMANT, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  const claimId = submitted.data.claimId;
  assert.equal((await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW })).ok, true);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);

  const entry = loadEntry(db, CLAIMANT);
  const faults = createFaults(db);
  // 确认那一笔写成功之后再抛错:异常逃出数据层。
  faults.once({ collection: CLAIMS, target: 'where.update', mode: 'lose-response' });
  faults.times({ collection: POSTS, target: 'where.update' }, 99);
  const realResponse = await entry({ action: 'confirmHandover', postId, claimId });
  faults.restore();

  assert.equal(realResponse.ok, false);
  assert.equal(
    realResponse.data.state, 'unknown',
    `确认可能已落库,入口不得判成确定没写,实际 ${String(realResponse.data.state)}`,
  );

  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => OK_CLAIMS([claim({ claimId, postId, ownerConfirmedAt: 7 })]),
    confirmHandover: async () => realResponse,
    newClientToken: () => 'card-unknown',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId, claimId } } });

  assert.equal(page.data.cardPending.retryLocked, true, '结果未知时必须锁住重试');
  assert.equal(page.data.cardPending.clientToken, 'card-unknown', '卡片待核实快照必须保留');
  assert.equal(page.data.cardPending.claimId, claimId);

  const rendered = renderWxml('lost-found/mine', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '卡片要给出核对入口');
});

// ---------------------------------------------------------------------------
// 3. 发布页 pending 区块渲染 {{error}}
// ---------------------------------------------------------------------------

test('发布页 pending 态必须渲染 {{error}}：核对说明与存草稿提示都看得见', async () => {
  const pending = branchMarkup('lost-found/publish', "failure === 'pending'");
  assert.ok(
    pending.includes('{{error}}'),
    `待核实区块必须渲染服务端说明与存草稿的拒绝提示,实际片段没有 {{error}}:\n${pending}`,
  );

  const stub = wxStub();
  const page = publishPage(stub, {
    createPost: async () => ({
      ok: false, failureClass: 'internal', message: '发布结果暂时无法确认，请先核对，不要重复提交', data: { state: 'unknown' },
    }),
    newClientToken: () => 'publish-error-visible',
  });
  await page.submit();
  assert.equal(page.data.failure, 'pending');
  assert.notEqual(page.data.error, '', '前置条件:页面上确实有一条说明要显示');

  // 核对按钮仍然可点(锁的只是重新提交)。
  const markup = readWxml('lost-found/publish');
  const checkButtons = [...markup.matchAll(/<button\b[^>]*bindtap="checkAfterPending"[^>]*>/g)].map((one) => one[0]);
  assert.ok(checkButtons.length > 0, '待核实态要有核对入口');
  for (const one of checkButtons) {
    assert.equal(/\bdisabled\s*=/.test(one), false, `核对按钮不得被禁用: ${one}`);
  }

  // 重新提交按钮确实锁着。
  const submitButtons = [...markup.matchAll(/<button\b[^>]*bindtap="submit"[^>]*>/g)].map((one) => one[0]);
  assert.ok(submitButtons.length > 0);
  assert.ok(
    submitButtons.some((one) => /disabled\s*=\s*"\{\{retryLocked\}\}"/.test(one)),
    `重新提交必须按 retryLocked 锁住,实际 ${submitButtons.join(' | ')}`,
  );

  // 待核实态下这两个按钮仍然渲染(存档与提交都是不带 dataset 的页面级按钮)。
  const rendered = renderWxml('lost-found/publish', page.data);
  assert.ok(rendered.some((node) => node.handler === 'saveDraft'), '待核实态仍要给出「存草稿」入口');
  assert.ok(rendered.some((node) => node.handler === 'submit'), '待核实态仍要给出「重新提交」入口');
});
