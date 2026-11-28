/**
 * 阶段二定点修复 · 受控拒绝态与旧响应（先写红用例，再改实现）。
 *
 * 1c50463 上的缺陷：
 * - 认领页的拒绝态只包住了页面头部,后面几块业务区各自是独立的
 *   `wx:if="{{myClaim !== null && ...}}"` / `wx:if="{{isOwner}}"` / `wx:if="{{!isOwner}}"`。
 *   它们**不在** `wx:else` 链里,所以 `gateBlocked` 为真时照样求值——`data` 里残留的
 *   `isOwner=false` 会让认领表单渲染出来,`myClaim=null` 也让 `!isOwner` 分支成立。
 *   于是「未受邀」只挡住了数据读取,没挡住表单和提交按钮。
 * - 列表页没有请求序号:快速切换筛选时,先发出的旧请求后回来会把新结果覆盖掉。
 *
 * 断言方式:用 `renderWxml` 真的按条件求值一遍,断言表单与写入按钮**不出现在渲染结果里**。
 * 字符串位置比较证明不了这一点——元素在一行字之后,不代表这个状态下它会被渲染。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadPage, wxStub, renderWxml } = require('./lost-found-page-harness.cjs');

const FORBIDDEN = {
  ok: false, failureClass: 'forbidden',
  message: '失物招领还在受控体验中，当前账号暂未开放', data: {},
};

/** 认领页在受控拒绝态下的真实 data 形状（照 page.onLoad 之后的样子取）。 */
function gateBlockedData(overrides = {}) {
  return {
    postId: 'post-1',
    claimId: 'claim-1',
    role: '',
    post: null,
    isOwner: false,
    claims: [],
    myClaim: null,
    handoverAction: 'readonly',
    relation: '',
    evidence: '',
    submitting: false,
    loading: false,
    error: '',
    actionError: '',
    claimStatusLabel: '',
    claimStatusLabelOf: {},
    postStatusLabel: '',
    failure: '',
    retryLocked: false,
    clientToken: '',
    confirming: false,
    reviewNote: '',
    gateBlocked: true,
    gateMessage: FORBIDDEN.message,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 认领页：拒绝态包住全部业务区
// ---------------------------------------------------------------------------

test('认领页拒绝态：渲染结果里没有提交表单与写入按钮', () => {
  const rendered = renderWxml('lost-found/claim', gateBlockedData());
  const ids = rendered.map((node) => node.id).filter((id) => id !== '');
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');

  assert.equal(ids.includes('lost-found-claim-submit'), false, `拒绝态不得渲染提交按钮,实际 id: ${ids.join(',')}`);
  for (const handler of ['submit', 'review', 'confirm', 'checkAfterPending']) {
    assert.equal(handlers.includes(handler), false, `拒绝态不得渲染 ${handler} 的触发元素`);
  }
  // 表单本身的特征:输入框与文本域都不该出现。
  const inputs = rendered.filter((node) => node.name === 'input' || node.name === 'textarea');
  assert.equal(inputs.length, 0, `拒绝态不得渲染表单控件,实际 ${inputs.length} 个`);
});

test('认领页拒绝态：只留说明与「返回校园」', () => {
  const rendered = renderWxml('lost-found/claim', gateBlockedData());
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `拒绝态只该有返回入口,实际 ${handlers.join(',')}`);
  const text = rendered.map((node) => node.attributes.class ?? '').join(' ');
  assert.ok(text.includes('gate-off'), '要有受控说明块');
});

test('认领页拒绝态：页面上也真的不渲染业务区（页面 data 驱动）', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => FORBIDDEN,
    getMyClaims: async () => FORBIDDEN,
    listClaimsForPost: async () => FORBIDDEN,
  });
  await page.onLoad({ postId: 'post-1' });
  assert.equal(page.data.gateBlocked, true);

  const rendered = renderWxml('lost-found/claim', page.data);
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `页面真实 data 下也只该有返回入口,实际 ${handlers.join(',')}`);
});

test('认领页拒绝态：即使 data 里残留了认领人身份,表单也不得渲染', () => {
  // 这条专门打 1c50463 的形状:isOwner=false + myClaim=null 会让两个独立 wx:if 都成立。
  const rendered = renderWxml('lost-found/claim', gateBlockedData({ isOwner: false, myClaim: null }));
  const inputs = rendered.filter((node) => node.name === 'input' || node.name === 'textarea');
  assert.equal(inputs.length, 0, '残留身份不得让表单漏出来');
});

test('认领页拒绝态：发布者身份残留时审核按钮也不得渲染', () => {
  const rendered = renderWxml('lost-found/claim', gateBlockedData({ isOwner: true, claims: [{ claimId: 'claim-1', status: 'pending', relation: '本人遗失', evidence: 'x', reviewerNote: '' }] }));
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `审核按钮不得在拒绝态渲染,实际 ${handlers.join(',')}`);
});

test('认领页正常态：受邀时表单与提交按钮都渲染（拒绝态分支不误伤）', () => {
  const rendered = renderWxml('lost-found/claim', gateBlockedData({
    gateBlocked: false, gateMessage: '', isOwner: false, myClaim: null,
  }));
  const ids = rendered.map((node) => node.id).filter((id) => id !== '');
  assert.ok(ids.includes('lost-found-claim-submit'), '正常态要有提交按钮');
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.ok(handlers.includes('submit'), '正常态要能提交');
});

// ---------------------------------------------------------------------------
// 其余页面同样按渲染结果断言
// ---------------------------------------------------------------------------

test('发布页拒绝态：渲染结果里没有表单与发布按钮', () => {
  const rendered = renderWxml('lost-found/publish', {
    gateBlocked: true,
    gateMessage: FORBIDDEN.message,
    categories: [],
    timeSlotOptions: [],
    type: 'found',
    category: '', title: '', description: '', timeStart: '', timeEnd: '', today: '',
    locationArea: '', timeSlot: 'all', verificationTraits: '', agree: false,
    submitting: false, error: '', failure: '', retryLocked: false,
    editPostId: '', editVersion: 0, editIsDraft: false, clientToken: '', checkedAfterPending: false,
  });
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `拒绝态只该有返回入口,实际 ${handlers.join(',')}`);
  assert.equal(rendered.some((node) => node.id === 'lost-found-publish-submit'), false);
  assert.equal(rendered.filter((node) => node.name === 'input' || node.name === 'textarea').length, 0);
});

test('我的页拒绝态：渲染结果里没有页签、发布与确认入口', () => {
  const rendered = renderWxml('lost-found/mine', {
    gateBlocked: true, gateMessage: FORBIDDEN.message,
    tab: 'claims', posts: [], claims: [], loading: false, error: '', actionError: '',
    handoverOf: {}, confirming: '', statusLabelOf: {}, typeLabelOf: {}, claimStatusLabelOf: {},
  });
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `拒绝态只该有返回入口,实际 ${handlers.join(',')}`);
});

test('列表页拒绝态：渲染结果里没有筛选、列表与发布入口', () => {
  const rendered = renderWxml('lost-found', {
    gateBlocked: true, gateMessage: FORBIDDEN.message,
    activeType: 'found', activeCategory: '全部类别', activeArea: '全部区域',
    activeDateRange: '近 7 天', activeTimeSlot: '全部时段',
    categories: [], areas: [], dateRanges: [], timeSlots: [],
    posts: [], loading: false, error: '', emptyHint: '',
  });
  const handlers = rendered.map((node) => node.handler).filter((handler) => handler !== '');
  assert.deepEqual(handlers, ['goCampus'], `拒绝态只该有返回入口,实际 ${handlers.join(',')}`);
  assert.equal(rendered.some((node) => node.id === 'lost-found-publish'), false);
});

// ---------------------------------------------------------------------------
// 快速切换筛选:旧响应不得覆盖新结果
// ---------------------------------------------------------------------------

/** 造一个可以手工控制返回时机的 listPosts。 */
function deferredListPosts() {
  const pending = [];
  return {
    listPosts: (input) => new Promise((resolve) => {
      pending.push({ input, resolve });
    }),
    pending,
    /** 按调用顺序解决第 index 个请求。 */
    resolveAt: async (index, result) => {
      pending[index].resolve(result);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function postsResult(titles) {
  return {
    ok: true, failureClass: '', message: '',
    data: {
      posts: titles.map((title, index) => ({
        postId: `post-${index}`, version: 1, type: 'found', category: '钥匙', title,
        description: '', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
        timeSlot: 'all', locationArea: '一教', status: 'open', closeReason: '',
        createdAt: 1, updatedAt: 2, closedAt: null, isOwner: false,
      })),
      total: titles.length,
    },
  };
}

test('快速切换筛选：先发出的旧请求后回来,不得覆盖新结果', async () => {
  const stub = wxStub();
  const deferred = deferredListPosts();
  const page = loadPage('lost-found', stub, { listPosts: deferred.listPosts });

  const loading = page.onLoad();
  assert.equal(deferred.pending.length, 1);

  // 用户马上切到「丢失」,发出第二个请求。
  page.switchType({ currentTarget: { dataset: { type: 'lost' } } });
  assert.equal(deferred.pending.length, 2, '切类型要立即重查');

  // 旧请求(拾获)后回来,新请求(丢失)先回来。
  await deferred.resolveAt(1, postsResult(['丢失的钥匙']));
  await deferred.resolveAt(0, postsResult(['拾获的钥匙']));
  await loading;

  const titles = page.data.posts.map((post) => post.title);
  assert.deepEqual(titles, ['丢失的钥匙'], `旧响应不得覆盖新结果,实际 ${titles.join(',')}`);
});

test('快速切换筛选：连续切换三次,只保留最后一次的结果', async () => {
  const stub = wxStub();
  const deferred = deferredListPosts();
  const page = loadPage('lost-found', stub, { listPosts: deferred.listPosts });

  const loading = page.onLoad();
  page.pickArea({ currentTarget: { dataset: { area: '一教' } } });
  page.pickArea({ currentTarget: { dataset: { area: '图书馆' } } });
  assert.equal(deferred.pending.length, 3);

  await deferred.resolveAt(2, postsResult(['图书馆的钥匙']));
  await deferred.resolveAt(0, postsResult(['全部区域的钥匙']));
  await deferred.resolveAt(1, postsResult(['一教的钥匙']));
  await loading;

  const titles = page.data.posts.map((post) => post.title);
  assert.deepEqual(titles, ['图书馆的钥匙'], `只该保留最后一次,实际 ${titles.join(',')}`);
  assert.equal(page.data.activeArea, '图书馆');
});

test('快速切换筛选：旧请求失败也不得把新结果清成错误态', async () => {
  const stub = wxStub();
  const deferred = deferredListPosts();
  const page = loadPage('lost-found', stub, { listPosts: deferred.listPosts });

  const loading = page.onLoad();
  page.pickCategory({ currentTarget: { dataset: { category: '钥匙' } } });
  await deferred.resolveAt(1, postsResult(['钥匙']));
  deferred.pending[0].resolve({ ok: false, failureClass: 'internal', message: '服务开小差了', data: {} });
  await new Promise((resolve) => setImmediate(resolve));
  await loading;

  assert.equal(page.data.error, '', '旧请求的失败不得盖在新结果上');
  assert.equal(page.data.posts.length, 1);
});

test('快速切换筛选：旧请求的 forbidden 不得把整页切成拒绝态', async () => {
  const stub = wxStub();
  const deferred = deferredListPosts();
  const page = loadPage('lost-found', stub, { listPosts: deferred.listPosts });

  const loading = page.onLoad();
  page.pickCategory({ currentTarget: { dataset: { category: '钥匙' } } });
  await deferred.resolveAt(1, postsResult(['钥匙']));
  deferred.pending[0].resolve(FORBIDDEN);
  await new Promise((resolve) => setImmediate(resolve));
  await loading;

  assert.equal(page.data.gateBlocked, false, '旧请求的拒绝不得覆盖新结果');
  assert.equal(page.data.posts.length, 1);
});

test('快速切换筛选：请求序号在返回重读时也生效', async () => {
  const stub = wxStub();
  const deferred = deferredListPosts();
  const page = loadPage('lost-found', stub, { listPosts: deferred.listPosts });

  const loading = page.onLoad();
  page.onShow();
  assert.equal(deferred.pending.length, 2);
  await deferred.resolveAt(1, postsResult(['重读的结果']));
  await deferred.resolveAt(0, postsResult(['首次读取']));
  await loading;
  assert.deepEqual(page.data.posts.map((post) => post.title), ['重读的结果']);
});
