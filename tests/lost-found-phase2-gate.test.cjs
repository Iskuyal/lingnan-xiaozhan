/**
 * 阶段二修订 · 生产准入回归（先写红用例，再改实现）。
 *
 * 负责人本轮点名的第一条：**生产准入只读取可信服务端配置和微信上下文**，
 * 测试配置移到测试进程，统一覆盖「默认关闭 / 未受邀 / 直达页面」，拒绝态只显示返回入口。
 *
 * 2c139f8 上的判定缺陷（本文件锁定它不再回来）：
 * - `index.ts` 从 `event.__gate` 取闸门。云函数的 event 由客户端 `callFunction({data})`
 *   原样送达，于是任何客户端只要带一个 `__gate: {enabled: true, allowlist: [自己]}`,
 *   受控入口就整体失效——默认关闭形同虚设。
 * - 只有列表页有受控拒绝态；`mine / publish / detail / claim` 被直达时仍渲染表单与列表，
 *   于是「未受邀」只挡住了数据，没挡住「有这个功能」。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { loadPage, wxStub, readWxml } = require('./lost-found-page-harness.cjs');

const OWNER = 'openid-owner';
const NOW = Date.now();

const FORBIDDEN = {
  ok: false,
  failureClass: 'forbidden',
  message: '失物招领还在受控体验中，当前账号暂未开放',
  data: {},
};

/**
 * 加载云函数入口。**故意不注入任何闸门**：生产路径的闸门只能来自服务端配置。
 * 测试要开闸必须走进程内的测试接口（`__setAccessGateForTest`），
 * 它属于模块作用域，客户端送不上来。
 */
function loadEntry(db, openid) {
  const filename = path.resolve('dist/cloudfunctions/lost-found/index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports,
    console,
    // 显式不提供 process:`gateFromEnv()` 在无 process 的环境里只能得到「关闭」。
    require(name) {
      if (name === 'wx-server-sdk') {
        return {
          init() {},
          DYNAMIC_CURRENT_ENV: 'test',
          database: () => db,
          getWXContext: () => ({ OPENID: openid }),
          // 内容安全闸门在生产路径上必须先过检：这里给出「通过」的小程序端桩，
          // 「没有检测能力必须拒绝」由 tests/lost-found-moderation.test.cjs 锁定。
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
  return {
    call: (input) => moduleExports.main(input),
    setTestGate: (gate) => {
      assert.equal(
        typeof moduleExports.__setAccessGateForTest,
        'function',
        '入口必须暴露进程内测试接口，且不能经由 event 注入',
      );
      moduleExports.__setAccessGateForTest(gate);
    },
  };
}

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
// 生产准入：配置来源
// ---------------------------------------------------------------------------

test('生产准入：客户端在 event 里塞 __gate 不得开闸（默认关闭就是关闭）', async () => {
  const { db } = createDb();
  const entry = loadEntry(db, OWNER);
  const injected = { enabled: true, allowlist: [OWNER] };
  for (const action of ['listPosts', 'getMyPosts', 'getPost']) {
    const result = await entry.call({ action, postId: 'post-x', input: { page: 0, pageSize: 20 }, __gate: injected });
    assert.equal(result.ok, false, `${action} 不得因为 event.__gate 而放行`);
    assert.equal(result.failureClass, 'forbidden');
    assert.deepEqual(result.data, {}, '拒绝时不得带任何业务数据');
  }
});

test('生产准入：event 里的 enabled / allowlist / gate 字段都不参与判定', async () => {
  const { db } = createDb();
  const entry = loadEntry(db, OWNER);
  for (const payload of [
    { enabled: true, allowlist: [OWNER] },
    { gate: { enabled: true, allowlist: [OWNER] } },
    { allowlist: [OWNER], action: 'listPosts' },
    { access: { enabled: true, allowlist: [OWNER] } },
  ]) {
    const result = await entry.call({ action: 'listPosts', input: { page: 0, pageSize: 20 }, ...payload });
    assert.equal(result.ok, false, `这些字段不得开闸: ${JSON.stringify(Object.keys(payload))}`);
    assert.equal(result.failureClass, 'forbidden');
  }
});

test('生产准入：没有服务端配置时，连已建档的发布者也拿不到业务数据', async () => {
  const { db, stores } = createDb();
  const writer = loadEntry(db, OWNER);
  writer.setTestGate({ enabled: true, allowlist: [OWNER] });
  const created = await writer.call({ action: 'createPost', input: postInput() });
  assert.equal(created.ok, true, created.message);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1);

  // 换一个进程语义的闸门:未配置 = 关闭,与账号是否已建档无关。
  const closed = loadEntry(db, OWNER);
  const read = await closed.call({ action: 'getPost', postId: created.data.postId });
  assert.equal(read.ok, false);
  assert.equal(read.failureClass, 'forbidden');
  assert.equal(JSON.stringify(read.data).includes('一串钥匙'), false, '拒绝时不得回显标题');
});

test('生产准入：进程内测试闸门能开闸，且放开后返回值不被改写', async () => {
  const { db } = createDb();
  const entry = loadEntry(db, OWNER);
  entry.setTestGate({ enabled: true, allowlist: [OWNER] });
  const created = await entry.call({ action: 'createPost', input: postInput() });
  assert.equal(created.ok, true, created.message);
  const read = await entry.call({ action: 'getPost', postId: created.data.postId });
  assert.equal(read.ok, true);
  assert.equal(read.data.post.title, '在一教捡到一串钥匙');
});

test('生产准入：闸门未受邀时，截图里也不出现任何 action 的存在性差异', async () => {
  const { db } = createDb();
  const entry = loadEntry(db, OWNER);
  const known = await entry.call({ action: 'listPosts', input: { page: 0, pageSize: 20 } });
  const unknown = await entry.call({ action: 'noSuchAction' });
  assert.equal(known.failureClass, 'forbidden', '合法 action 在未受邀时也是 forbidden');
  assert.equal(unknown.failureClass, 'forbidden', '未知 action 不得返回 invalid_request,否则可探测接口面');
  assert.equal(known.message, unknown.message, '两种情况的文案必须一致');
});

// ---------------------------------------------------------------------------
// 直达页面：拒绝态只有返回入口
// ---------------------------------------------------------------------------

/**
 * 断言业务入口不在受控拒绝分支里。
 *
 * 五个页面的结构不一样:列表/我的/发布是 `wx:if="{{gateBlocked}}"` + `wx:else`,
 * 详情/核验是 `wx:if="{{loading}}"` 起的 `wx:elif` 链。所以不能要求固定的
 * `wx:if` + `wx:else` 形状,只能要求一件事:**业务入口出现在拒绝分支之后**。
 * 拒绝分支的渲染点就是它自己的 `{{gateMessage}}`,以它作分界。
 */
function assertGateBranchExcludes(markup, businessIds, label) {
  const gateIndex = markup.indexOf('gateBlocked');
  assert.ok(gateIndex >= 0, `${label}: WXML 必须有受控拒绝分支`);
  const gateContent = markup.indexOf('{{gateMessage}}');
  assert.ok(gateContent > gateIndex, `${label}: 受控拒绝分支要渲染服务端文案`);
  assert.ok(markup.includes('goCampus'), `${label}: 拒绝态要给出返回入口`);
  for (const id of businessIds) {
    const index = markup.indexOf(id);
    assert.ok(index >= 0, `${label}: 找不到 ${id}`);
    assert.ok(index > gateContent, `${label}: ${id} 必须在非受控分支里,不能出现在拒绝态`);
  }
}

const PAGE_CASES = [
  { route: 'lost-found', stubKey: 'listPosts', businessIds: ['lost-found-publish'] },
  { route: 'lost-found/mine', stubKey: 'getMyPosts', businessIds: ['lost-found-mine-publish'] },
  { route: 'lost-found/publish', stubKey: 'listPosts', businessIds: ['lost-found-publish-submit'] },
  { route: 'lost-found/detail', stubKey: 'getPost', businessIds: ['lost-found-claim-entry'] },
  { route: 'lost-found/claim', stubKey: 'getPost', businessIds: ['lost-found-claim-submit'] },
];

test('直达页面：未受邀时五个页面都进入受控拒绝态,不是读取失败态', async () => {
  for (const item of PAGE_CASES) {
    const stub = wxStub();
    const page = loadPage(item.route, stub, {
      [item.stubKey]: async () => FORBIDDEN,
      // 其余读取一律同样被拒:任何一个漏掉的调用都不能让页面以为可写。
      getPost: async () => FORBIDDEN,
      getMyPosts: async () => FORBIDDEN,
      getMyClaims: async () => FORBIDDEN,
      listPosts: async () => FORBIDDEN,
      listClaimsForPost: async () => FORBIDDEN,
    });
    const options = item.route === 'lost-found/detail'
      ? { id: 'post-1' }
      : item.route === 'lost-found/claim' ? { postId: 'post-1' } : {};
    await page.onLoad(options);
    assert.equal(page.data.gateBlocked, true, `${item.route}: 应进入受控拒绝态`);
    assert.equal(page.data.error, '', `${item.route}: 受控拒绝不得当成读取失败`);
    assert.equal(page.data.gateMessage, FORBIDDEN.message, `${item.route}: 要能显示服务端文案`);
    assert.equal(typeof page.goCampus, 'function', `${item.route}: 拒绝态要给出返回入口`);
  }
});

test('直达页面：拒绝态里没有可写的表单内容,也没有业务数据', async () => {
  for (const item of PAGE_CASES) {
    const stub = wxStub();
    const page = loadPage(item.route, stub, {
      [item.stubKey]: async () => FORBIDDEN,
      getPost: async () => FORBIDDEN,
      getMyPosts: async () => FORBIDDEN,
      getMyClaims: async () => FORBIDDEN,
      listPosts: async () => FORBIDDEN,
      listClaimsForPost: async () => FORBIDDEN,
    });
    const options = item.route === 'lost-found/detail'
      ? { id: 'post-1' }
      : item.route === 'lost-found/claim' ? { postId: 'post-1' } : {};
    await page.onLoad(options);
    // 数组来自 vm 的另一个 realm:深比较会因原型不同而失败,只断言长度。
    assert.equal((page.data.posts ?? []).length, 0, `${item.route}: 拒绝态不得留帖子`);
    assert.equal((page.data.claims ?? []).length, 0, `${item.route}: 拒绝态不得留申请`);
    assert.equal(page.data.post ?? null, null, `${item.route}: 拒绝态不得留详情`);
  }
});

test('直达页面：WXML 的受控拒绝分支之后才出现业务入口', () => {
  for (const item of PAGE_CASES) {
    assertGateBranchExcludes(readWxml(item.route), item.businessIds, item.route);
  }
});

test('直达页面：拒绝态点提交不会发起写调用', async () => {
  const stub = wxStub();
  let writes = 0;
  const page = loadPage('lost-found/publish', stub, {
    listPosts: async () => FORBIDDEN,
    createPost: async () => { writes += 1; return FORBIDDEN; },
    getMyPosts: async () => FORBIDDEN,
  });
  await page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(writes, 0, '受控拒绝态下提交必须是一次空操作');
  assert.equal(page.data.gateBlocked, true);
});

test('直达页面：受邀账号仍能正常进入,受控分支不误伤', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found', stub, {
    listPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } }),
  });
  await page.onLoad();
  assert.equal(page.data.gateBlocked, false);
  assert.equal(page.data.error, '');
});

test('直达页面：既有校园页第三卡片仍然按服务端放行决定', () => {
  const markup = readWxml('campus');
  assert.ok(markup.includes('wx:if="{{lostFoundVisible}}"'), '校园页第三卡片保留服务端判定');
});
