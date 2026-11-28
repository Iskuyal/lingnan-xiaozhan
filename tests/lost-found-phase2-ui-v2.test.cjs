const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { loadPage, renderWxml, wxStub } = require('./lost-found-page-harness.cjs');

const event = (dataset) => ({ currentTarget: { dataset } });
const ok = (data) => ({ ok: true, failureClass: '', message: '', data });
const found = {
  postId: 'p1', type: 'found', category: '钥匙', title: '一串钥匙', status: 'open',
  timeRange: { start: '2026-11-25', end: '2026-11-25' }, timeSlot: 'afternoon', locationArea: '一教',
};
const nodes = (route, page) => renderWxml(route, page.data);
const handlers = (rendered) => rendered.map((node) => node.handler).filter(Boolean);

test('v2 列表：抽屉默认收起，只计隐藏条件，摘要含类别；开关不发请求，重置保留类型', async () => {
  const queries = [];
  const route = 'lost-found';
  const page = loadPage(route, wxStub(), {
    listPosts: async (query) => { queries.push(query); return ok({ posts: [] }); },
  });
  assert.equal(page.data.filtersExpanded, false);
  assert.ok(handlers(nodes(route, page)).includes('pickCategory'));
  for (const handler of ['pickArea', 'pickDateRange', 'pickTimeSlot']) {
    assert.ok(!handlers(nodes(route, page)).includes(handler));
  }
  page.toggleFilters();
  for (const handler of ['pickArea', 'pickDateRange', 'pickTimeSlot']) {
    assert.ok(handlers(nodes(route, page)).includes(handler));
  }
  assert.equal(queries.length, 0);
  await page.switchType(event({ type: 'lost' }));
  await page.pickCategory(event({ category: '钥匙' }));
  assert.equal(page.data.filterCount, 0);
  assert.equal(page.data.filterSummary, '钥匙');
  await page.pickArea(event({ area: '一教' }));
  await page.pickTimeSlot(event({ slot: '下午' }));
  assert.equal(page.data.filterCount, 2);
  assert.equal(page.data.filterSummary, '钥匙 · 一教 · 下午');
  page.toggleFilters();
  const rendered = nodes(route, page);
  assert.equal(handlers(rendered).filter((name) => name === 'goPublish').length, 1);
  assert.ok(handlers(rendered).includes('resetFilters'));
  await page.resetFilters();
  assert.equal(page.data.filterCount, 0);
  assert.equal(page.data.filterSummary, '');
  const last = queries.at(-1);
  assert.equal(last.type, 'lost');
  assert.equal(last.locationArea, undefined);
  assert.equal(last.dateRange, 'recent');
  assert.equal(last.timeSlot, 'all');
});

test('v2 列表：同日短格式、跨年保留年份、未指定时段不显示全部时段', async () => {
  const posts = [found, {
    ...found, postId: 'p2', timeSlot: 'all', timeRange: { start: '2025-12-31', end: '2026-01-02' },
  }, { ...found, postId: 'p3', timeSlot: 'all' }];
  const page = loadPage('lost-found', wxStub(), { listPosts: async () => ok({ posts }) });
  await page.loadList();
  assert.deepEqual(Array.from(page.data.posts, (post) => post.timeLabel), [
    '11-25 下午', '2025-12-31 ~ 2026-01-02', '11-25',
  ]);
});

test('v2 发布：用实际绑定回填四个区域，仍允许手工编辑', () => {
  const route = 'lost-found/publish';
  const page = loadPage(route, wxStub());
  const areas = nodes(route, page).filter((node) => node.handler === 'pickLocation');
  assert.deepEqual(areas.map((node) => node.attributes['data-area']), ['一教', '图书馆', '食堂', '宿舍区']);
  for (const node of areas) {
    const area = node.attributes['data-area'];
    page.pickLocation(event({ area }));
    assert.equal(page.data.locationArea, area);
    assert.ok(nodes(route, page).some((input) => input.name === 'input' && input.attributes.value === area));
  }
  page.onLocation({ detail: { value: '实训楼' } });
  page.pickLocation(event({ area: '未知' }));
  assert.equal(page.data.locationArea, '实训楼');
});

test('v2 门禁：五页业务残留数据也不能渲染任何入口或输入', () => {
  for (const route of ['lost-found', 'lost-found/publish', 'lost-found/detail', 'lost-found/claim', 'lost-found/mine']) {
    const page = loadPage(route, wxStub());
    page.setData({ gateBlocked: true, loading: true, filtersExpanded: true, post: found, posts: [found] });
    const rendered = nodes(route, page);
    assert.equal(rendered.filter((node) => node.attributes.class === 'gate-off').length, 1, route);
    assert.deepEqual(handlers(rendered), ['goCampus'], route);
    assert.equal(rendered.some((node) => node.id || ['input', 'textarea', 'picker'].includes(node.name)), false, route);
  }
});

test('v2 核验：补充要求在空白表单前；审核说明在第一条审核操作前', () => {
  const route = 'lost-found/claim';
  const page = loadPage(route, wxStub());
  const claim = { claimId: 'c1', status: 'needs_more_info', reviewerNote: '请描述挂绳', evidence: '不回显的原文' };
  page.setData({ loading: false, post: found, myClaim: claim });
  const claimant = nodes(route, page);
  const quote = claimant.findIndex((node) => node.attributes.class === 'quote-box warn');
  const form = claimant.findIndex((node) => node.name === 'input');
  assert.ok(quote >= 0 && quote < form);
  assert.equal(claimant.find((node) => node.name === 'textarea').attributes.value, '');
  assert.ok(claimant.some((node) => node.id === 'lost-found-claim-submit' && node.handler === 'submit'));
  assert.ok(handlers(claimant).includes('goMine'));
  page.setData({ isOwner: true, myClaim: null, claims: [claim] });
  const owner = nodes(route, page);
  assert.ok(owner.findIndex((node) => node.name === 'textarea') < owner.findIndex((node) => node.handler === 'review'));
  assert.deepEqual(owner.filter((node) => node.handler === 'review').map((node) => node.attributes['data-to-status']), [
    'accepted', 'needs_more_info', 'rejected',
  ]);
});

function rule(css, selector) {
  const match = css.match(new RegExp(`^${selector.replaceAll('.', '\\.')}\\s*\\{([^}]+)\\}`, 'm'));
  assert.ok(match, `缺少 ${selector} 样式`);
  return match[1];
}

test('真机回归：横排小按钮按内容取宽，保持 44px 热区', () => {
  const shared = readFileSync('miniprogram/pages/lost-found/common.wxss', 'utf8');
  const list = readFileSync('miniprogram/pages/lost-found/index.wxss', 'utf8');
  for (const [css, selector] of [[shared, '.chip'], [list, '.mine-button, .filter-trigger'], [list, '.filter-reset']]) {
    const body = rule(css, selector);
    assert.match(body, /min-height:\s*44px\s*;/);
  }
  assert.match(rule(shared, '.page button.chip, .page button.mini-btn'), /width:\s*max-content\s*;/);
  assert.match(rule(list, '.page button.mine-button, .page button.filter-trigger, .page button.filter-reset'), /width:\s*max-content\s*;/);
  const mine = readFileSync('miniprogram/pages/lost-found/mine/index.wxss', 'utf8');
  assert.match(rule(mine, '.tab'), /justify-content:\s*center\s*;/);
});

test('真机回归：我的发布空态只有卡内入口，有记录时才显示固定发布栏', () => {
  const route = 'lost-found/mine';
  const page = loadPage(route, wxStub());
  const publishIds = () => nodes(route, page).filter((node) => node.handler === 'goPublish').map((node) => node.id);
  assert.deepEqual(publishIds(), ['lost-found-mine-publish-empty']);
  page.setData({ posts: [found] });
  assert.deepEqual(publishIds(), ['lost-found-mine-publish']);
  page.setData({ tab: 'claims', posts: [], claims: [] });
  assert.deepEqual(publishIds(), []);
  assert.ok(handlers(nodes(route, page)).includes('goInbox'));
});

test('真机回归：从寻物启事新建时预选我丢了，草稿以原记录为准', async () => {
  const inbox = wxStub();
  const list = loadPage('lost-found', inbox);
  list.setData({ activeType: 'lost' });
  list.goPublish();
  assert.equal(inbox.calls.navigate[0], '/pages/lost-found/publish/index?type=lost');
  const page = loadPage('lost-found/publish', wxStub(), {
    getMyPosts: async () => ok({ posts: [] }),
    getPost: async () => ok({ post: { ...found, isOwner: true, status: 'draft' } }),
  });
  await page.onLoad({ type: 'lost' });
  assert.equal(page.data.type, 'lost');
  assert.match(nodes('lost-found/publish', page).find((node) => node.attributes.bindinput === 'onTitle').attributes.placeholder, /丢失/);
  await page.onLoad({ type: 'lost', postId: 'p1' });
  assert.equal(page.data.type, 'found');
});
