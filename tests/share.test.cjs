/**
 * 微信原生分享契约测试（先写红用例）：
 * - 核心内容页与主入口均提供 onShareAppMessage，公开内容详情页提供 onShareTimeline；
 * - 失物招领分享绝不泄漏私密核验特征，草稿或受控拒绝态一律退回校园页；
 * - 部门详情页问答同时补齐可信证据条（withTrust / toggleTrust）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadPageObject(route, wx = {}) {
  const filename = path.resolve(`dist/pages/${route}/index.js`);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => {
      page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
      page.setData = (patch) => Object.assign(page.data, patch);
    },
    wx,
    getCurrentPages: () => [{}, {}],
    require: createRequire(filename),
    exports: {},
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
  }, { filename });
  return page;
}

test('services/share：公开内容与失物招领分享严格过滤私密与未公开字段', () => {
  const share = require('../dist/services/share.js');

  assert.equal(share.homeShare().path, '/pages/home/index');
  assert.match(share.homeShare().title, /岭南小栈/);

  const news = share.newsDetailShare({ id: 'art-1', title: '校园开放日通知' });
  assert.equal(news.title, '校园开放日通知');
  assert.equal(news.path, '/pages/news/detail/index?id=art-1');
  assert.equal(share.newsDetailShare(null).path, '/pages/news/index');

  const dept = share.departmentDetailShare({ id: 'student-union', name: '校学生会' });
  assert.match(dept.title, /校学生会/);
  assert.equal(dept.path, '/pages/departments/detail/index?id=student-union');
  assert.equal(share.departmentDetailShare(null).path, '/pages/departments/index');

  // 失物招领：只带公开标题与区域，绝不出现私密核验特征。
  const secret = '杯底贴有黄色卡通贴纸';
  const lf = share.lostFoundDetailShare({
    postId: 'post-42',
    type: 'lost',
    title: '丢失白色保温杯',
    locationArea: '博雅楼',
    status: 'open',
    verificationTraits: secret,
  }, false);
  assert.equal(lf.path, '/pages/lost-found/detail/index?id=post-42');
  assert.match(lf.title, /寻物/);
  assert.match(lf.title, /丢失白色保温杯/);
  assert.match(lf.title, /博雅楼/);
  assert.equal(JSON.stringify(lf).includes(secret), false, '分享卡片不得泄漏私密核验特征');

  // 草稿或受控拒绝态必须退回校园页，不暴露未公开帖子编号与标题。
  const draftShare = share.lostFoundDetailShare({
    postId: 'post-draft',
    type: 'found',
    title: '未发布草稿',
    locationArea: '崇礼楼',
    status: 'draft',
  }, false);
  assert.equal(draftShare.path, '/pages/campus/index');
  assert.equal(draftShare.title.includes('未发布草稿'), false);

  const blockedShare = share.lostFoundDetailShare({
    postId: 'post-42',
    type: 'lost',
    title: '丢失白色保温杯',
    locationArea: '博雅楼',
    status: 'open',
  }, true);
  assert.equal(blockedShare.path, '/pages/campus/index');
});

test('10 个核心页面均注册 onShareAppMessage 且路径以 /pages/ 开头', () => {
  const routes = [
    'home',
    'study',
    'campus',
    'calendar',
    'news',
    'news/detail',
    'departments',
    'departments/detail',
    'lost-found',
    'lost-found/detail',
  ];
  for (const route of routes) {
    const page = loadPageObject(route);
    assert.equal(typeof page.onShareAppMessage, 'function', `${route} 缺少 onShareAppMessage`);
    const payload = page.onShareAppMessage();
    assert.equal(typeof payload.title, 'string', `${route} 分享缺少 title`);
    assert.ok(payload.title.length > 0, `${route} 分享 title 不能为空`);
    assert.match(payload.path, /^\/pages\//, `${route} 分享 path 非法：${payload.path}`);
  }
});

test('资讯详情与部门详情支持 onShareTimeline 与详情深链', () => {
  const newsPage = loadPageObject('news/detail');
  newsPage.data.article = { id: 'n-9', title: '2026年校园文化节公告', url: 'https://lnc.edu.cn/a', date: '2026-12-01', paragraphs: [] };
  assert.equal(newsPage.onShareAppMessage().path, '/pages/news/detail/index?id=n-9');
  assert.equal(typeof newsPage.onShareTimeline, 'function');
  assert.equal(newsPage.onShareTimeline().query, 'id=n-9');

  const deptPage = loadPageObject('departments/detail');
  deptPage.data.detail = { id: 'student-union', name: '校学生会' };
  assert.equal(deptPage.onShareAppMessage().path, '/pages/departments/detail/index?id=student-union');
  assert.equal(typeof deptPage.onShareTimeline, 'function');
  assert.equal(deptPage.onShareTimeline().query, 'id=student-union');
});

test('部门详情页补齐可信证据条 toggleTrust 与 withTrust 挂接', () => {
  const deptPage = loadPageObject('departments/detail');
  assert.equal(typeof deptPage.toggleTrust, 'function', '部门详情页引用了 qa.wxml，必须提供 toggleTrust');
  const source = fs.readFileSync(path.resolve('miniprogram/pages/departments/detail/index.ts'), 'utf8');
  assert.ok(source.includes('withTrust('), '部门详情页回复必须挂接可信证据条 withTrust');
});
