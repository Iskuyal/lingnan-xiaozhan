/**
 * 阶段二修订 · 页面事件与筛选（先写红用例，再改实现）。
 *
 * 负责人本轮点名的第四条：**修正原生 WXML 事件绑定和草稿继续编辑入口**；
 * 拾获帖才显示并接受认领；双方均未确认时从卡片进入交接页、用户明确点击后才写入；
 * 接通区域与日期／时段筛选；返回列表和详情时重读状态；用实际页面事件验证
 * A 审核、B 补充和双方确认。
 *
 * 2c139f8 上被本文件锁定的缺陷：
 * - `mine/index.wxml` 写 `data-postId` / `data-claimId`。模板编译器把属性名整体小写为
 *   `data-postid`,运行时折成 `dataset.postid`,而 handler 读 `dataset.postId` → undefined,
 *   于是「处理申请」「去确认交接」「补充核验信息」三个按钮点了没反应。
 * - 「继续编辑」写成 `catchtap="openDetail"`,而 `openDetail` 读 `dataset.id` 跳详情,
 *   于是草稿永远进不了编辑表单（发布页支持 `?postId=` 编辑）。
 * - 认领入口不看帖子类型:丢失帖也显示「这是我的，去认领」,服务端会把丢失帖的认领当成
 *   正常申请（它们只是 status 为 open/matching/verifying 就放行）。
 * - 列表页只按类型与类别筛选,没有区域与日期／时段;设计 14 屏要求四组胶囊。
 * - `detail` 页没有 `onShow` 重读,从交接页返回时仍显示旧状态。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadPage, wxStub, readWxml, dataBindings } = require('./lost-found-page-harness.cjs');

const FORBIDDEN = {
  ok: false, failureClass: 'forbidden',
  message: '失物招领还在受控体验中，当前账号暂未开放', data: {},
};

const OK_EMPTY = { ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } };

const claimAcceptedNone = {
  claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
  reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
  postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
};

const postFound = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-25', end: '2026-11-25' },
  locationArea: '一教', status: 'open', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, isOwner: false,
};

const postLost = { ...postFound, postId: 'post-2', type: 'lost', title: '我丢了一串钥匙', isOwner: false };

// ---------------------------------------------------------------------------
// WXML 事件绑定：属性名必须能被 handler 读到
// ---------------------------------------------------------------------------

test('事件绑定：所有 data-* 属性名全小写,连字符分段,才能对上 camelCase 的读取键', () => {
  for (const route of ['lost-found', 'lost-found/mine', 'lost-found/publish', 'lost-found/detail', 'lost-found/claim', 'campus']) {
    const markup = readWxml(route);
    for (const row of dataBindings(markup)) {
      for (const name of row.dataAttributes) {
        assert.equal(name, name.toLowerCase(), `${route}: 属性名 ${name} 必须全小写,否则编译器改写成别的 dataset 键`);
        assert.ok(!/[A-Z]/.test(name.slice(5)), `${route}: ${name} 含大写字母`);
      }
    }
  }
});

test('事件绑定：mine 页的「处理申请 / 去确认交接 / 补充核验信息」都带得到 id', () => {
  const markup = readWxml('lost-found/mine');
  const handlers = ['openHandover', 'openClaimHandover', 'confirmFromCard'];
  for (const handler of handlers) {
    const rows = dataBindings(markup).filter((row) => row.handler === handler);
    assert.ok(rows.length > 0, `mine 页要有 ${handler} 的绑定`);
    for (const row of rows) {
      assert.ok(row.dataset.includes('postId'), `${handler} 的 dataset 必须能折出 postId: ${row.dataAttributes.join(',')}`);
    }
  }
  const claimRows = dataBindings(markup).filter((row) => row.handler === 'openClaimHandover' || row.handler === 'confirmFromCard');
  for (const row of claimRows) {
    assert.ok(row.dataset.includes('claimId'), `${row.handler} 的 dataset 必须能折出 claimId`);
  }
});

test('事件绑定：mine 页「继续编辑」进编辑表单,不是跳详情', () => {
  const markup = readWxml('lost-found/mine');
  const rows = dataBindings(markup).filter((row) => /继续编辑/.test(markup) && row.handler === 'openDetail');
  // 草稿卡片的按钮必须绑到专门的编辑入口。
  const editRow = dataBindings(markup).find((row) => row.handler === 'editDraft' || row.handler === 'openEdit');
  assert.ok(editRow !== undefined, '草稿卡片要有独立的编辑入口 handler');
  assert.ok(editRow.dataset.includes('postId') || editRow.dataset.includes('id'));
});

test('事件绑定：claim 页的审核按钮把 claimId 与 toStatus 都传出去', () => {
  const markup = readWxml('lost-found/claim');
  const rows = dataBindings(markup).filter((row) => row.handler === 'review');
  assert.ok(rows.length >= 3, '通过 / 要求补充 / 拒绝 三个按钮');
  for (const row of rows) {
    assert.ok(row.dataset.includes('claimId'), `review 的 dataset 缺 claimId: ${row.dataAttributes.join(',')}`);
    assert.ok(row.dataset.includes('toStatus'), `review 的 dataset 缺 toStatus`);
  }
});

test('事件绑定：列表页的筛选胶囊都带得到 dataset', () => {
  const markup = readWxml('lost-found');
  const rows = dataBindings(markup);
  assert.ok(rows.some((row) => row.handler === 'switchType'), '类型分段要能切');
  assert.ok(rows.some((row) => row.handler === 'pickCategory'), '类别胶囊要能切');
});

// ---------------------------------------------------------------------------
// 我的发布：草稿继续编辑
// ---------------------------------------------------------------------------

test('我的发布：点草稿的「继续编辑」跳发布页编辑态,带 postId', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyPosts: async () => ({
      ok: true, failureClass: '', message: '',
      data: { posts: [{ ...postFound, postId: 'post-1', status: 'draft', isOwner: true }], total: 1 },
    }),
  });
  page.onLoad({ tab: 'posts' });
  await page.loadPosts();
  // 用真实 WXML 的属性写法构造事件。
  const markup = readWxml('lost-found/mine');
  const row = dataBindings(markup).find((item) => item.handler === 'editDraft' || item.handler === 'openEdit');
  assert.ok(row !== undefined, 'WXML 里要有草稿编辑入口');
  const dataset = { postId: 'post-1' };
  page[row.handler]({ currentTarget: { dataset } });
  const target = stub.calls.navigate[0] ?? stub.calls.redirect[0] ?? '';
  assert.ok(target.includes('/pages/lost-found/publish/index'), `应跳到发布页,实际 ${target}`);
  assert.ok(target.includes('postId=post-1'), `要带上 postId,实际 ${target}`);
});

test('我的发布：非草稿帖子的按钮是「处理申请」,草稿不给这个入口', () => {
  const markup = readWxml('lost-found/mine');
  const handover = dataBindings(markup).find((row) => row.handler === 'openHandover');
  assert.ok(handover !== undefined);
  // 条件挂在包住按钮的容器上,所以看外层条件而不是按钮自身。
  const condition = `${handover.attributes['wx:if'] ?? ''} ${handover.outerCondition}`;
  assert.ok(condition.includes('verifying'), `处理申请只在待核验等活跃态出现,实际条件 ${condition}`);
  assert.ok(!condition.includes('draft'), '草稿不该出现处理申请');

  const draftEdit = dataBindings(markup).find((row) => row.handler === 'editDraft');
  assert.ok(draftEdit !== undefined, '草稿要有独立的编辑入口');
  const draftCondition = `${draftEdit.attributes['wx:if'] ?? ''} ${draftEdit.outerCondition}`;
  assert.ok(draftCondition.includes('draft'), `继续编辑只在草稿上出现,实际条件 ${draftCondition}`);
});

// ---------------------------------------------------------------------------
// 认领入口：拾获帖才可认领
// ---------------------------------------------------------------------------

test('认领入口：拾获帖显示认领按钮', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/detail', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postFound } }),
    listMatches: async () => ({ ok: true, failureClass: '', message: '', data: { matches: [] } }),
  });
  page.onLoad({ id: 'post-1' });
  await page.refresh();
  assert.equal(page.data.canClaim, true, '拾获帖可以认领');
  assert.equal(page.data.claimBlockedReason, '');
});

test('认领入口：丢失帖不显示认领按钮,并说明原因', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/detail', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postLost } }),
    listMatches: async () => ({ ok: true, failureClass: '', message: '', data: { matches: [] } }),
  });
  page.onLoad({ id: 'post-2' });
  await page.refresh();
  assert.equal(page.data.canClaim, false, '丢失帖不接受认领:它用来登记并等待拾获候选');
  assert.ok(page.data.claimBlockedReason.length > 0, '要说明为什么没有按钮');
});

test('认领入口：丢失帖的认领入口在 WXML 里也被类型条件挡住', () => {
  const markup = readWxml('lost-found/detail');
  // 认领入口按钮按 id 定位:它本身不带 data-*,不能靠 dataBindings 找到。
  const entry = /<button\b[^>]*id="lost-found-claim-entry"[^>]*>/.exec(markup);
  assert.ok(entry !== null, '要有认领入口按钮');
  const tag = entry[0];
  const outer = [...markup.slice(0, entry.index).matchAll(/\bwx:(?:if|elif)\s*=\s*"([^"]*)"/g)].pop();
  const condition = `${(/wx:if="([^"]*)"/.exec(tag) ?? ['', ''])[1]} ${outer === undefined ? '' : outer[1]}`;
  assert.ok(condition.includes("type === 'found'"), `认领入口必须按类型判断,实际条件 ${condition}`);
  assert.ok(condition.includes('canClaim'), '还要看 canClaim(活跃态、非本人),否则已结案的帖也给认领入口');
});

test('认领入口：服务端拒绝丢失帖的认领申请', async () => {
  const { createDb } = require('./lost-found-db-stub.cjs');
  const posts = require('../dist/cloudfunctions/lost-found/posts.js');
  const claims = require('../dist/cloudfunctions/lost-found/claims.js');
  const { db } = createDb();
  const created = await posts.createPost(db, 'openid-owner', {
    type: 'lost', category: '钥匙', title: '我丢了一串钥匙',
    description: '蓝色挂绳', timeRange: { start: '2026-11-24', end: '2026-11-25' },
    locationArea: '一教', images: [], verificationTraits: '内部刻字', agree: true,
  }, { now: Date.now() });
  assert.equal(created.ok, true, created.message);
  const result = await claims.submitClaim(db, 'openid-claimant', created.data.postId, {
    relation: '本人遗失', evidence: '内部刻字',
  }, { now: Date.now() });
  assert.equal(result.ok, false, '丢失帖不接受认领:只登记并发现拾获候选');
  assert.equal(result.failureClass, 'invalid_request');
});

// ---------------------------------------------------------------------------
// 交接入口：从卡片进交接页,用户明确点击后才写入
// ---------------------------------------------------------------------------

test('交接入口：双方均未确认时,卡片按钮进交接页而不是直接写入', async () => {
  const stub = wxStub();
  let writes = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    confirmHandover: async () => { writes += 1; return { ok: true, failureClass: '', message: '', data: { claim: claimAcceptedNone } }; },
  });
  page.onLoad({ tab: 'claims' });
  await page.loadClaims();
  assert.equal(page.data.handoverOf['claim-1'], 'confirm');

  await page.openClaimHandover({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.equal(writes, 0, '进交接页不得写库');
  const target = stub.calls.navigate[0] ?? '';
  assert.ok(target.includes('/pages/lost-found/claim/index'), `应进交接页,实际 ${target}`);
  assert.ok(target.includes('postId=post-1') && target.includes('claimId=claim-1'), `参数要带全: ${target}`);
});

test('交接入口：交接页上明确点确认才写一次', async () => {
  const stub = wxStub();
  let writes = 0;
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: { ...postFound, isOwner: true } } }),
    listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    confirmHandover: async () => {
      writes += 1;
      return { ok: true, failureClass: '', message: '', data: { claim: { ...claimAcceptedNone, ownerConfirmedAt: 5 } } };
    },
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await page.refresh();
  assert.equal(page.data.handoverAction, 'confirm');
  assert.equal(writes, 0, '只是加载页面不得写库');
  await page.confirm();
  assert.equal(writes, 1, '明确点击后写一次');
});

test('交接入口：连点两次只写一次（confirming 闸门）', async () => {
  const stub = wxStub();
  let writes = 0;
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: { ...postFound, isOwner: true } } }),
    listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    confirmHandover: async () => {
      writes += 1;
      return { ok: true, failureClass: '', message: '', data: { claim: claimAcceptedNone } };
    },
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await page.refresh();
  const first = page.confirm();
  const second = page.confirm();
  await Promise.all([first, second]);
  assert.equal(writes, 1, '连点只得写一次');
});

// ---------------------------------------------------------------------------
// 筛选：区域与日期 / 时段
// ---------------------------------------------------------------------------

const AREAS = ['全部区域', '一教', '图书馆', '食堂', '宿舍区'];
const DATE_RANGES = ['近 7 天', '今天', '更早'];
const TIME_SLOTS = ['全部时段', '上午', '中午', '下午', '晚上'];

test('列表筛选：区域胶囊存在且能触发重查', async () => {
  const stub = wxStub();
  const calls = [];
  const page = loadPage('lost-found', stub, {
    listPosts: async (input) => { calls.push(input); return OK_EMPTY; },
  });
  await page.onLoad();
  assert.deepEqual(page.data.areas, AREAS, '区域取值要与设计 14 屏一致');
  assert.equal(page.data.activeArea, '全部区域');
  page.pickArea({ currentTarget: { dataset: { area: '一教' } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2, '切区域要重查');
  assert.equal(calls[1].locationArea, '一教', '区域要进查询条件');
});

test('列表筛选：日期与时段胶囊存在且能触发重查', async () => {
  const stub = wxStub();
  const calls = [];
  const page = loadPage('lost-found', stub, {
    listPosts: async (input) => { calls.push(input); return OK_EMPTY; },
  });
  await page.onLoad();
  assert.deepEqual(page.data.dateRanges, DATE_RANGES);
  assert.deepEqual(page.data.timeSlots, TIME_SLOTS);
  assert.equal(page.data.activeDateRange, '近 7 天');
  assert.equal(page.data.activeTimeSlot, '全部时段');

  page.pickDateRange({ currentTarget: { dataset: { range: '今天' } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[calls.length - 1].dateRange, 'today');

  page.pickTimeSlot({ currentTarget: { dataset: { slot: '下午' } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[calls.length - 1].timeSlot, 'afternoon');
});

test('列表筛选：重置筛选回到默认四组条件', async () => {
  const stub = wxStub();
  const calls = [];
  const page = loadPage('lost-found', stub, {
    listPosts: async (input) => { calls.push(input); return OK_EMPTY; },
  });
  await page.onLoad();
  page.pickArea({ currentTarget: { dataset: { area: '宿舍区' } } });
  page.pickCategory({ currentTarget: { dataset: { category: '钥匙' } } });
  page.pickDateRange({ currentTarget: { dataset: { range: '更早' } } });
  await new Promise((resolve) => setImmediate(resolve));
  page.resetFilters();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.data.activeArea, '全部区域');
  assert.equal(page.data.activeCategory, '全部类别');
  assert.equal(page.data.activeDateRange, '近 7 天');
  assert.equal(page.data.activeTimeSlot, '全部时段');
  assert.equal(calls[calls.length - 1].locationArea, undefined);
  assert.equal(calls[calls.length - 1].category, undefined);
  assert.equal(calls[calls.length - 1].dateRange, 'recent');
  assert.equal(calls[calls.length - 1].timeSlot, 'all');
});

test('列表筛选：WXML 里四组胶囊都在,能切类型与类别', () => {
  const markup = readWxml('lost-found');
  for (const handler of ['switchType', 'pickCategory', 'pickArea', 'pickDateRange', 'pickTimeSlot']) {
    assert.ok(markup.includes(`bindtap="${handler}"`), `WXML 缺少 ${handler} 的绑定`);
  }
  assert.ok(markup.includes('resetFilters'), '空态要能给重置筛选');
});

// ---------------------------------------------------------------------------
// 返回列表与详情时重读状态
// ---------------------------------------------------------------------------

test('返回重读：列表页 onShow 重读,把交接后的状态带回来', async () => {
  const stub = wxStub();
  let reads = 0;
  const page = loadPage('lost-found', stub, {
    listPosts: async () => { reads += 1; return OK_EMPTY; },
  });
  await page.onLoad();
  assert.equal(reads, 1);
  page.onShow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2, '回到列表要重读');
});

test('返回重读：详情页 onShow 重读,不显示旧状态', async () => {
  const stub = wxStub();
  let reads = 0;
  const page = loadPage('lost-found/detail', stub, {
    getPost: async () => { reads += 1; return { ok: true, failureClass: '', message: '', data: { post: postFound } }; },
    listMatches: async () => ({ ok: true, failureClass: '', message: '', data: { matches: [] } }),
  });
  page.onLoad({ id: 'post-1' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  page.onShow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2, '从交接页返回详情要重读');
});

test('返回重读：我的认领 onShow 重读（页签状态保留）', async () => {
  const stub = wxStub();
  let reads = 0;
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => { reads += 1; return { ok: true, failureClass: '', message: '', data: { claims: [] } }; },
  });
  page.onLoad({ tab: 'claims' });
  page.onShow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  page.onShow();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.equal(page.data.tab, 'claims', '重读不得把页签拨回发布');
});

// ---------------------------------------------------------------------------
// A 审核 / B 补充 / 双方确认：用实际页面事件走一遍
// ---------------------------------------------------------------------------

test('A 审核：用 WXML 事件形状点「通过」,页面把 toStatus 传对并重读', async () => {
  const stub = wxStub();
  const reviews = [];
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: { ...postFound, isOwner: true } } }),
    listClaimsForPost: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, status: 'pending' }] },
    }),
    reviewClaim: async (claimId, toStatus, note) => {
      reviews.push({ claimId, toStatus, note });
      return { ok: true, failureClass: '', message: '', data: {} };
    },
  });
  page.onLoad({ postId: 'post-1', role: 'owner' });
  await page.refresh();
  assert.equal(page.data.claims.length, 1);

  // 从真实 WXML 取 dataset 键,再按该键构造事件——模拟微信小程序运行时。
  const markup = readWxml('lost-found/claim');
  const row = dataBindings(markup).find(
    (item) => item.handler === 'review' && String(item.attributes['data-to-status'] ?? '').includes('accepted'),
  );
  assert.ok(row !== undefined, 'WXML 里要有「通过」按钮');
  const dataset = {};
  for (const name of row.dataAttributes) {
    const key = name.toLowerCase().slice('data-'.length).split('-')
      .reduce((acc, part, index) => (index === 0 ? part : acc + part.charAt(0).toUpperCase() + part.slice(1)), '');
    dataset[key] = name.includes('to-status') ? 'accepted' : 'claim-1';
  }
  page.review({ currentTarget: { dataset } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(reviews.length, 1, `点「通过」必须真的调用审核接口,实际 dataset=${JSON.stringify(dataset)}`);
  assert.equal(reviews[0].toStatus, 'accepted');
  assert.equal(reviews[0].claimId, 'claim-1');
});

test('B 补充：用 WXML 事件形状填表提交,页面带编号且成功后清空表单', async () => {
  const stub = wxStub();
  const submits = [];
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => ({ ok: true, failureClass: '', message: '', data: { post: postFound } }),
    getMyClaims: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, status: 'needs_more_info', reviewerNote: '请补充细节' }] },
    }),
    newClientToken: (prefix) => `${prefix}-fixed`,
    submitClaim: async (postId, input, token) => {
      submits.push({ postId, input, token });
      return { ok: true, failureClass: '', message: '', data: { claimId: 'claim-1', duplicate: false } };
    },
  });
  page.onLoad({ postId: 'post-1' });
  await page.refresh();
  assert.equal(page.data.myClaim.status, 'needs_more_info');

  // WXML 的输入事件：onRelation / onEvidence 的 detail.value
  page.onRelation({ detail: { value: '本人遗失' } });
  page.onEvidence({ detail: { value: '挂绳末端有磨损' } });
  await page.submit();
  assert.equal(submits.length, 1, '补充提交要真的调用接口');
  assert.equal(submits[0].input.evidence, '挂绳末端有磨损');
  assert.ok(String(submits[0].token).startsWith('claim'), `补充要带操作编号,实际 ${submits[0].token}`);
  assert.equal(page.data.evidence, '', '成功后清空表单');
});

test('双方确认：A 点后停在等对方,B 点后结案——两侧都用真实事件走一遍', async () => {
  let ownerConfirmedAt = null;
  let claimantConfirmedAt = null;
  let claimStatus = 'accepted';

  function claimView() {
    return {
      ...claimAcceptedNone,
      status: claimStatus,
      ownerConfirmedAt,
      claimantConfirmedAt,
    };
  }

  async function makePage(role) {
    const stub = wxStub();
    return {
      stub,
      page: loadPage('lost-found/claim', stub, {
        getPost: async () => ({
          ok: true, failureClass: '', message: '',
          data: { post: { ...postFound, isOwner: role === 'owner' } },
        }),
        listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimView()] } }),
        getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimView()] } }),
        confirmHandover: async () => {
          if (role === 'owner') ownerConfirmedAt = 100;
          else claimantConfirmedAt = 200;
          if (ownerConfirmedAt !== null && claimantConfirmedAt !== null) claimStatus = 'completed';
          return { ok: true, failureClass: '', message: '', data: { claim: claimView() } };
        },
      }),
    };
  }

  const owner = await makePage('owner');
  owner.page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await owner.page.refresh();
  assert.equal(owner.page.data.handoverAction, 'confirm', 'A 先能确认');
  await owner.page.confirm();
  await owner.page.refresh();
  assert.equal(owner.page.data.handoverAction, 'readonly', 'A 确认后只读');
  assert.equal(claimStatus, 'accepted', 'A 单方确认不得结案');

  const claimant = await makePage('claimant');
  claimant.page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'claimant' });
  await claimant.page.refresh();
  assert.equal(claimant.page.data.handoverAction, 'confirm', 'B 还能确认');
  await claimant.page.confirm();
  await claimant.page.refresh();
  assert.equal(claimStatus, 'completed', '双方确认后结案');
  assert.equal(claimant.page.data.myClaim.status, 'completed');
  assert.equal(claimant.page.data.handoverAction, 'readonly', '结案后不可再确认');
});
