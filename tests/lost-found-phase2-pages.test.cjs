/**
 * 阶段二 · 页面行为测试(设计 13/22–27 屏的可走查路径)。
 *
 * 用 vm 加载构建产物,把 wx 换成桩,只验证页面编排:按钮在什么条件下出现、
 * 点了之后调哪个接口、失败后保留什么。数据层本身在
 * tests/lost-found-phase2-access.test.cjs 与 -claim.test.cjs 里对真实函数验证。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

function instantiate(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch) => {
    for (const [key, value] of Object.entries(patch)) {
      page.data[key] = value;
    }
  };
  return page;
}

function wxStub() {
  const calls = { toast: [], modal: [], navigate: [], switchTab: [], back: 0 };
  const wx = {
    navigateTo: (options) => calls.navigate.push(options.url),
    navigateBack: (options) => {
      calls.back += 1;
      if (options && options.fail) calls.navigateFail = options.fail;
    },
    switchTab: (options) => calls.switchTab.push(options.url),
    redirectTo: (options) => calls.navigate.push(options.url),
    showToast: (options) => calls.toast.push(options.title),
    showModal: (options) => {
      calls.modal.push(options.title);
      if (options.success) options.success({ confirm: true });
    },
  };
  return { calls, wx };
}

/**
 * 加载页面并把服务层换成受控桩。
 * `service` 里给到的函数覆盖同名导出,其余原样透传——测试只关心它要验的那几个。
 */
function loadPage(route, stub, service = {}) {
  const filename = path.resolve(`dist/pages/${route}/index.js`);
  const localRequire = createRequire(filename);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiate(options); },
    wx: stub.wx,
    getCurrentPages: () => [{}, {}],
    require(name) {
      const resolved = localRequire(name);
      if (name.includes('services/lost-found')) {
        return { ...resolved, ...service, __serviceOverridden: true };
      }
      return resolved;
    },
    exports: {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    Promise,
  }, { filename });
  return page;
}

const FORBIDDEN = { ok: false, failureClass: 'forbidden', message: '失物招领还在受控体验中，当前账号暂未开放', data: {} };
const OK_EMPTY = { ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } };

// ---------------------------------------------------------------------------
// 校园页第三卡片
// ---------------------------------------------------------------------------

test('校园页：受控拒绝时不显示失物招领卡片', async () => {
  const stub = wxStub();
  const page = loadPage('campus', stub, {
    listPosts: async () => FORBIDDEN,
    listNews: async () => ({ items: [], meta: { label: '学校官网', syncedAt: 0 } }),
  });
  await page.onLoad();
  assert.equal(page.data.lostFoundVisible, false, '未受邀时第三张卡片不渲染');
});

test('校园页：受邀账号能看到失物招领卡片', async () => {
  const stub = wxStub();
  const page = loadPage('campus', stub, {
    listPosts: async () => OK_EMPTY,
    listNews: async () => ({ items: [], meta: { label: '学校官网', syncedAt: 0 } }),
  });
  await page.onLoad();
  assert.equal(page.data.lostFoundVisible, true);
});

test('校园页：读取失败(非受控拒绝)也不显示卡片——宁可少显示，不误开', async () => {
  const stub = wxStub();
  const page = loadPage('campus', stub, {
    listPosts: async () => { throw new Error('网络中断'); },
    listNews: async () => ({ items: [], meta: { label: '学校官网', syncedAt: 0 } }),
  });
  await page.onLoad();
  assert.equal(page.data.lostFoundVisible, false);
});

test('校园页：卡片点击走原路由，既有两个入口不变', () => {
  const stub = wxStub();
  const page = loadPage('campus', stub, {});
  page.openRoute({ currentTarget: { dataset: { route: '/pages/lost-found/index' } } });
  page.openRoute({ currentTarget: { dataset: { route: '/pages/departments/index' } } });
  page.openRoute({ currentTarget: { dataset: { route: '/pages/calendar/index' } } });
  assert.deepEqual(stub.calls.navigate, [
    '/pages/lost-found/index',
    '/pages/departments/index',
    '/pages/calendar/index',
  ]);
});

// ---------------------------------------------------------------------------
// 列表页受控形态
// ---------------------------------------------------------------------------

test('列表页：受控拒绝时整页换成「暂未开放」,不留重试按钮', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found', stub, { listPosts: async () => FORBIDDEN });
  await page.onLoad();
  assert.equal(page.data.gateBlocked, true, '受控拒绝走整页说明');
  assert.equal(page.data.error, '', '受控拒绝不当成读取失败');
  assert.equal(page.data.posts.length, 0);
  assert.equal(page.data.gateMessage, FORBIDDEN.message);
});

test('列表页：普通读取失败仍是可重试的错误态', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found', stub, {
    listPosts: async () => ({ ok: false, failureClass: 'internal', message: '服务开小差了', data: {} }),
  });
  await page.onLoad();
  assert.equal(page.data.gateBlocked, false);
  assert.equal(page.data.error, '服务开小差了');
});

// ---------------------------------------------------------------------------
// 我的：两个页签与按钮投影
// ---------------------------------------------------------------------------

const claimAcceptedNone = {
  claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
  reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
  postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
};

test('我的认领：双方均未确认时给「去确认交接」', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.claims.length, 1);
  assert.equal(page.data.handoverOf['claim-1'], 'confirm', '双方未确认时应可确认');
});

test('我的认领：仅自己已确认时按钮投影为只读', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, claimantConfirmedAt: 100 }] },
    }),
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.handoverOf['claim-1'], 'readonly', '自己已确认时只读,不再给确认按钮');
});

test('我的认领：仅对方已确认时仍可确认(这是最后一次点击)', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, ownerConfirmedAt: 100 }] },
    }),
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.handoverOf['claim-1'], 'confirm');
});

test('我的认领：已结案的申请不再给确认按钮', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, status: 'completed', claimantConfirmedAt: 100, ownerConfirmedAt: 90 }] },
    }),
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.handoverOf['claim-1'], 'readonly');
});

test('我的认领：读取失败保留已有列表,只插错误条', async () => {
  const stub = wxStub();
  let call = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => {
      call += 1;
      if (call === 1) return { ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } };
      return { ok: false, failureClass: 'internal', message: '服务开小差了', data: {} };
    },
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.claims.length, 1);
  await page.loadClaims();
  assert.equal(page.data.claims.length, 1, '失败时不清空已有内容');
  assert.equal(page.data.error, '服务开小差了');
});

test('我的认领：卡片直点确认成功后重读列表', async () => {
  const stub = wxStub();
  let reads = 0;
  let confirmed = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => {
      reads += 1;
      return { ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } };
    },
    confirmHandover: async () => {
      confirmed += 1;
      return { ok: true, failureClass: '', message: '', data: { claim: { ...claimAcceptedNone, claimantConfirmedAt: 5 } } };
    },
  });
  // onLoad 现在自己会读一次(进页即有数据),所以基线从那次之后开始数。
  await page.onLoad({ tab: 'claims' });
  const readsBefore = reads;
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.equal(confirmed, 1);
  assert.equal(reads, readsBefore + 1, '确认后要重读,让三态自己落位');
  assert.ok(stub.calls.toast.includes('已记录确认'));
});

test('我的认领：确认被服务端拒绝时如实提示并重读,不假装成功', async () => {
  const stub = wxStub();
  let reads = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => {
      reads += 1;
      return { ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } };
    },
    confirmHandover: async () => ({ ok: false, failureClass: 'conflict', message: '状态已变化，请刷新后重试', data: {} }),
  });
  await page.onLoad({ tab: 'claims' });
  const readsBefore = reads;
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.equal(page.data.actionError, '状态已变化，请刷新后重试');
  assert.equal(reads, readsBefore + 1);
});

test('我的发布：页签切换后加载对应的数据', async () => {
  const stub = wxStub();
  let postReads = 0;
  let claimReads = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyPosts: async () => { postReads += 1; return OK_EMPTY; },
    getMyClaims: async () => { claimReads += 1; return { ok: true, failureClass: '', message: '', data: { claims: [] } }; },
  });
  await page.onLoad({});
  assert.equal(postReads, 1, '进页即读「我的发布」');
  page.switchTab({ currentTarget: { dataset: { tab: 'claims' } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(postReads, 1);
  assert.equal(claimReads, 1);
  assert.equal(page.data.tab, 'claims');
});

// ---------------------------------------------------------------------------
// 交接页：按角色投影按钮与返回路径
// ---------------------------------------------------------------------------

const postOwn = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: true,
};
const postOther = { ...postOwn, isOwner: false, verificationTraits: undefined };

test('交接页：发布者与认领人各自可确认,文案按角色区分', async () => {
  for (const [post, role] of [[postOwn, 'owner'], [postOther, 'claimant']]) {
    const stub = wxStub();
    const page = loadPage('lost-found/claim', stub, {
      getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post } }),
      listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
      getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    });
    page.onLoad({ postId: 'post-1', claimId: 'claim-1', role });
    await page.refresh();
    assert.equal(page.data.handoverAction, 'confirm', `${role}: 双方未确认时应可确认`);
    assert.equal(page.data.myClaim.status, 'accepted');
    assert.equal(page.data.isOwner, role === 'owner', '角色判定来自服务端 isOwner');
  }
});

test('交接页：自己已确认后按钮投影为只读(第一方成功等对方)', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postOwn } }),
    listClaimsForPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, ownerConfirmedAt: 200 }] },
    }),
  });
  page.onLoad({ postId: 'post-1', role: 'owner' });
  await page.refresh();
  assert.equal(page.data.handoverAction, 'readonly', '发布者已确认时只读,等对方');
});

test('交接页：对方已确认后本侧还能确认(第二方成功进结案)', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postOwn } }),
    listClaimsForPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, claimantConfirmedAt: 200 }] },
    }),
  });
  page.onLoad({ postId: 'post-1', role: 'owner' });
  await page.refresh();
  assert.equal(page.data.handoverAction, 'confirm');
});

test('交接页：返回路径按角色分开', async () => {
  for (const [post, expected] of [[postOwn, 'posts'], [postOther, 'claims']]) {
    const stub = wxStub();
    const page = loadPage('lost-found/claim', stub, {
      getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post } }),
      listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [] } }),
      getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [] } }),
    });
    page.onLoad({ postId: 'post-1' });
    await page.refresh();
    page.goBack();
    assert.ok(stub.calls.navigate[0].includes(`tab=${expected}`), `返回应到 tab=${expected}`);
  }
});

test('交接页：认领表单默认留空,不预填服务端投影为空的原文', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postOther } }),
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [] } }),
  });
  page.onLoad({ postId: 'post-1' });
  await page.refresh();
  assert.equal(page.data.relation, '');
  assert.equal(page.data.evidence, '');
});

// ---------------------------------------------------------------------------
// 发布页：两类失败
// ---------------------------------------------------------------------------

test('发布页：传输失败进入「结果待核实」并锁住重试', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    createPost: async () => { throw new Error('网络中断'); },
    getMyPosts: async () => OK_EMPTY,
  });
  page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(page.data.failure, 'pending');
  assert.equal(page.data.retryLocked, true, '刷新核对前不许重试');
  assert.equal(page.data.title, '在一教捡到一串钥匙', '保留已填内容');
});

test('发布页：服务端拒绝进入「未提交 · 需修改」,不锁重试', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    createPost: async () => ({ ok: false, failureClass: 'invalid_request', message: '描述中包含联系方式,请勿公开', data: {} }),
  });
  page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '联系 138****8000', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(page.data.failure, 'rejected');
  assert.equal(page.data.retryLocked, false, '确定没写库时改完直接重交');
});

test('发布页：成功后丢弃编号,下一次发布是新的一次', async () => {
  const stub = wxStub();
  const tokens = [];
  const page = loadPage('lost-found/publish', stub, {
    createPost: async (input, token) => {
      tokens.push(token);
      return { ok: true, failureClass: '', message: '', data: { postId: 'post-new', duplicate: false } };
    },
    newClientToken: (prefix) => `${prefix}-fixed-token`,
    getMyPosts: async () => OK_EMPTY,
  });
  page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.deepEqual(tokens, ['publish-fixed-token']);
  assert.equal(page.data.clientToken, '', '成功后丢弃编号');
});

test('发布页：重试时沿用同一个编号,不会被当成新发布', async () => {
  const stub = wxStub();
  const tokens = [];
  let attempt = 0;
  const page = loadPage('lost-found/publish', stub, {
    createPost: async (input, token) => {
      tokens.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { postId: 'post-new', duplicate: true } };
    },
    newClientToken: (prefix) => `${prefix}-fixed-token`,
  });
  page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(page.data.failure, 'pending');
  // 用户显式解锁后才允许重试(这里直接模拟「核对过、确认没写进去」)。
  page.setData({ retryLocked: false });
  await page.submit();
  assert.deepEqual(tokens, ['publish-fixed-token', 'publish-fixed-token'], '重试必须沿用同一编号');
});
