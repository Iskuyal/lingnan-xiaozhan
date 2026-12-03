/**
 * 国赛冲刺体验与边界收口 TDD 测试（设计稿 docs/design/national-polish-2026-12/）：
 * 1) 失物招领内容安全 45009 配额映射 + 可选第三方审核适配器（Fail-Closed）
 * 2) 安全区与键盘 cursor-spacing 静态守卫
 * 3) 首页 AI 分诊器 12 类意图全覆盖 + 无门禁死胡同
 * 4) 剩余 5 个核心页微信原生分享全覆盖
 * 5) 本机演示课表（零云写入、默认关闭、一键清除、真实课表自动退出）
 * 6) 课表页快捷入口 + 导入页 12 门课诚实边界提示
 * 7) 海报页切周与周末课提醒 + 工具箱周末课提醒与空档直达专注
 * 8) 专注计时防注水（提前完成不把 0 秒虚记为 45 分钟）
 * 9) 资讯纯本机搜索与栏目筛选（0 新增云请求）+ 校历过期手动目标日兜底
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadDist(rel) {
  const full = path.resolve('dist', rel);
  delete require.cache[full];
  return require(full);
}

function instantiate(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch, cb) => {
    for (const [key, value] of Object.entries(patch)) {
      const plain = value === undefined ? undefined : JSON.parse(JSON.stringify({ value })).value;
      if (!key.includes('.')) {
        page.data[key] = plain;
        continue;
      }
      const parts = key.split('.');
      let target = page.data;
      for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
      target[parts[parts.length - 1]] = plain;
    }
    if (typeof cb === 'function') cb();
  };
  return page;
}

function makeWxStub(options = {}) {
  const store = new Map();
  const calls = {
    navigate: [],
    switchTab: [],
    toast: [],
    modal: [],
    cloud: [],
    keepScreenOn: [],
  };
  const courses = options.courses ?? [];
  const wx = {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, val) => store.set(key, val),
    removeStorageSync: (key) => store.delete(key),
    navigateTo: ({ url }) => calls.navigate.push(url),
    switchTab: ({ url, success }) => { calls.switchTab.push(url); success?.(); },
    reLaunch: ({ url }) => calls.navigate.push(url),
    showToast: ({ title }) => calls.toast.push(title),
    showModal: (opts) => { calls.modal.push(opts); opts.success?.({ confirm: true, cancel: false }); },
    setKeepScreenOn: ({ keepScreenOn }) => calls.keepScreenOn.push(keepScreenOn),
    setNavigationBarTitle: () => {},
    pageScrollTo: () => {},
    cloud: {
      callFunction: async (payload) => {
        calls.cloud.push(payload);
        if (payload?.name === 'timetable' && payload?.data?.action === 'list') {
          return {
            result: {
              ok: true,
              courses,
              semester: courses.length > 0 ? '2026-2027学年第一学期' : '',
              count: courses.length,
              updatedAt: courses.length > 0 ? '2026-12-03T08:00:00.000Z' : '',
            },
          };
        }
        if (payload?.name === 'timetable' && payload?.data?.action === 'getSettings') {
          return {
            result: {
              ok: true,
              saved: true,
              settings: {
                semesterName: '2026-2027学年第一学期',
                startDate: '2026-09-01',
                totalWeeks: 20,
                sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })),
              },
            },
          };
        }
        throw new Error('unexpected cloud call: ' + JSON.stringify(payload));
      },
    },
  };
  return { store, calls, wx };
}

function loadPage(route, stub, extra = {}) {
  globalThis.wx = stub.wx;
  const filename = path.resolve('dist/pages', route, 'index.js');
  const realRequire = createRequire(filename);
  const stubs = extra.stubs ?? {};
  const requireShim = (spec) => (
    Object.prototype.hasOwnProperty.call(stubs, spec) ? stubs[spec] : realRequire(spec)
  );
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiate(options); },
    wx: stub.wx,
    getCurrentPages: () => [{}, {}],
    require: requireShim,
    exports: {},
    console,
    setTimeout: extra.setTimeout ?? (() => 0),
    clearTimeout: extra.clearTimeout ?? (() => {}),
    setInterval: extra.setInterval ?? (() => 1),
    clearInterval: extra.clearInterval ?? (() => {}),
  }, { filename });
  return page;
}

// ---------------------------------------------------------------------------
// 1. 失物招领内容安全：45009 配额分类 + 可选第三方审核适配器（Fail-Closed）
// ---------------------------------------------------------------------------

test('失物招领 moderation：微信 45009 映射为 quota_exhausted 且不写库', async () => {
  const moderation = loadDist('cloudfunctions/lost-found/moderation.js');
  const posts = loadDist('cloudfunctions/lost-found/posts.js');
  const { createDb, allRows } = require('./lost-found-db-stub.cjs');

  const quotaResolve = { async msgSecCheck() { return { errCode: 45009, errMsg: 'reach max api daily quota limit' }; } };
  const r1 = await moderation.checkUserText(quotaResolve, '一教捡到校园卡', { timeoutMs: 200, openid: 'u1' });
  assert.equal(r1.ok, false);
  assert.equal(r1.failureClass, 'quota_exhausted');
  assert.equal(r1.checked, false);
  assert.match(r1.message, /配额/);

  const quotaReject = { async msgSecCheck() { throw { errCode: 45009, errMsg: 'reach max api daily quota limit' }; } };
  const r2 = await moderation.checkUserText(quotaReject, '一教捡到校园卡', { timeoutMs: 200, openid: 'u1' });
  assert.equal(r2.ok, false);
  assert.equal(r2.failureClass, 'quota_exhausted');

  const { db, stores } = createDb();
  const created = await posts.createPost(db, 'u1', {
    type: 'found', category: '校园卡', title: '在一教捡到一张校园卡',
    description: '卡套为透明硬壳，无明显破损。',
    timeRange: { start: '2026-12-02', end: '2026-12-03' },
    locationArea: '一教', images: [], verificationTraits: '背面右下角有贴纸', agree: true,
  }, { now: Date.parse('2026-12-03T08:00:00Z') }, 'open', { moderation: { api: quotaResolve, timeoutMs: 200 } });
  assert.equal(created.ok, false);
  assert.equal(created.failureClass, 'quota_exhausted');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0);
});

test('失物招领 moderation：第三方审核适配器支持放行、拦截、配额与 Fail-Closed', async () => {
  const moderation = loadDist('cloudfunctions/lost-found/moderation.js');
  assert.equal(typeof moderation.createThirdPartyApi, 'function', '应导出 createThirdPartyApi');

  const passApi = moderation.createThirdPartyApi(
    { baseUrl: 'https://example.test/v1', apiKey: 'sk-test', model: 'm1' },
    async () => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: '{"allowed":true,"reason":"正常"}' } }] }) }),
  );
  const okRes = await moderation.checkUserText(passApi, '博雅楼拾获一把黑色雨伞', { timeoutMs: 200, openid: 'u1' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.checked, true);

  const rejectApi = moderation.createThirdPartyApi(
    { baseUrl: 'https://example.test/v1', apiKey: 'sk-test', model: 'm1' },
    async () => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: '{"allowed":false,"reason":"广告引流"}' } }] }) }),
  );
  const badRes = await moderation.checkUserText(rejectApi, '违规引流文本', { timeoutMs: 200, openid: 'u1' });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.failureClass, 'content_rejected');
  assert.equal(JSON.stringify(badRes).includes('违规引流文本'), false);

  const quotaApi = moderation.createThirdPartyApi(
    { baseUrl: 'https://example.test/v1', apiKey: 'sk-test', model: 'm1' },
    async () => ({ status: 402, text: '{"error":"insufficient_quota"}' }),
  );
  const quotaRes = await moderation.checkUserText(quotaApi, '正常文本', { timeoutMs: 200, openid: 'u1' });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.failureClass, 'quota_exhausted');

  const brokenApi = moderation.createThirdPartyApi(
    { baseUrl: 'https://example.test/v1', apiKey: 'sk-test', model: 'm1' },
    async () => ({ status: 200, text: '{"choices":[{"message":{"content":"not-json"}}]}' }),
  );
  const brokenRes = await moderation.checkUserText(brokenApi, '正常文本', { timeoutMs: 200, openid: 'u1' });
  assert.equal(brokenRes.ok, false);
  assert.equal(brokenRes.failureClass, 'internal');
  assert.equal(brokenRes.checked, false);

  // 配置不完整时返回 undefined，走 Fail-Closed
  assert.equal(moderation.createThirdPartyApi({ baseUrl: '', apiKey: 'sk', model: 'm1' }), undefined);
});

// ---------------------------------------------------------------------------
// 2. 安全区与键盘 cursor-spacing 静态守卫
// ---------------------------------------------------------------------------

test('安全区与键盘间距：新增与改造页面均保留 env(safe-area-inset-bottom) 与 cursor-spacing', () => {
  const toolsWxss = fs.readFileSync(path.resolve('miniprogram/pages/timetable/tools/index.wxss'), 'utf8');
  assert.ok(toolsWxss.includes('env(safe-area-inset-bottom)'), '课表工具箱不得覆盖底部安全区');

  const checkInputsHaveCursorSpacing = (rel) => {
    const wxml = fs.readFileSync(path.resolve(rel), 'utf8');
    const tags = [...wxml.matchAll(/<(input|textarea)\b[^>]*>/g)];
    assert.ok(tags.length > 0, `${rel} 应包含输入控件`);
    for (const match of tags) {
      assert.ok(match[0].includes('cursor-spacing='), `${rel} 存在缺少 cursor-spacing 的输入控件：${match[0].slice(0, 80)}`);
    }
  };

  checkInputsHaveCursorSpacing('miniprogram/pages/timetable/tools/index.wxml');
  checkInputsHaveCursorSpacing('miniprogram/pages/home/index.wxml');
  checkInputsHaveCursorSpacing('miniprogram/pages/defense/index.wxml');
  checkInputsHaveCursorSpacing('miniprogram/pages/news/index.wxml');
});

// ---------------------------------------------------------------------------
// 3. 首页 AI 分诊器 12 类意图全覆盖 + 无门禁死胡同
// ---------------------------------------------------------------------------

test('首页 AI 分诊器：新增课表工具箱、校历、体测、资讯 4 类意图，且快捷芯片无失物门禁死胡同', () => {
  const triage = loadDist('services/triage.js');
  assert.equal(triage.TRIAGE_SCENARIOS.length, 6);
  assert.equal(triage.TRIAGE_SCENARIOS.some((item) => item.key === 'lost-found'), false, '首页固定芯片不应直连受控门禁失物招领');
  assert.equal(triage.TRIAGE_SCENARIOS.some((item) => item.key === 'timetable-tools'), true, '首页固定芯片应包含共同空档与绩点入口');

  const slot = triage.classifyTriage('和室友比对共同空档约自习');
  assert.equal(slot.target, 'timetable-tools');
  assert.equal(triage.triageRouteUrl(slot), '/pages/timetable/tools/index');

  const gpa = triage.classifyTriage('帮我算一下这学期学分和GPA绩点');
  assert.equal(gpa.target, 'timetable-tools');
  assert.equal(triage.triageRouteUrl(gpa), '/pages/timetable/tools/index?tab=gpa');

  assert.equal(triage.classifyTriage('四六级什么时候考试，查一下校历').target, 'calendar');
  assert.equal(triage.classifyTriage('体测1000米和肺活量怎么算分').target, 'fitness');
  assert.equal(triage.classifyTriage('看最新的校园资讯和学校新闻').target, 'news');

  // 既有回归不能破坏
  assert.equal(triage.classifyTriage('帮我安排英语四级本周学习计划').target, 'plan');
  assert.equal(triage.classifyTriage('我在博雅楼丢了校园卡').target, 'lost-found');
});

// ---------------------------------------------------------------------------
// 4. 剩余 5 个核心页微信原生分享全覆盖
// ---------------------------------------------------------------------------

test('微信原生分享：课表、答辩、体测、目标日与 AI 透明看板全部补齐且零隐私泄漏', () => {
  const stub = makeWxStub();
  const routes = ['timetable', 'defense', 'fitness', 'goals', 'campus/ai-trust'];
  for (const route of routes) {
    const page = loadPage(route, stub);
    assert.equal(typeof page.onShareAppMessage, 'function', `${route} 缺少 onShareAppMessage`);
    const payload = page.onShareAppMessage();
    assert.ok(typeof payload.title === 'string' && payload.title.includes('岭南小栈'), `${route} 分享标题异常`);
    assert.match(payload.path, /^\/pages\//, `${route} 分享路径非法`);
  }
  for (const route of ['defense', 'fitness', 'campus/ai-trust']) {
    const page = loadPage(route, stub);
    assert.equal(typeof page.onShareTimeline, 'function', `${route} 公开页应提供 onShareTimeline`);
  }
  delete globalThis.wx;
});

// ---------------------------------------------------------------------------
// 5. 本机演示课表模式（默认关闭、零云写入、一键清除、真实课表自动退出）
// ---------------------------------------------------------------------------

test('本机演示课表：默认关闭，主动开启后零云写入并跨课表/首页/海报/工具箱联动，一键清除', async () => {
  const demo = loadDist('services/timetable/demo.js');
  const stub = makeWxStub({ courses: [] });
  globalThis.wx = stub.wx;

  assert.equal(demo.isDemoTimetableActive(), false, '默认必须关闭，绝不静默塞假课表');
  const bundle = demo.buildDemoTimetable();
  assert.ok(bundle.courses.length >= 8, '演示课表应包含多门示范课');
  assert.ok(bundle.courses.some((c) => c.weekday === 6 || c.weekday === 7), '演示课表应含周末选修课以演示周末边界');
  assert.ok(bundle.courses.some((c) => c.credits !== ''), '演示课表应含学分字段以演示 GPA 试算');

  // 课表页云端为空时默认仍是 empty，不塞假数据
  const ttPage = loadPage('timetable', stub);
  ttPage.onLoad({ today: '2026-12-03', clock: '09:00' });
  await ttPage.onShow();
  assert.equal(ttPage.data.status, 'empty');
  assert.equal(ttPage.data.demoMode, false);

  // 点击开启演示课表 → 进入 ready 且 demoMode=true，0 新增云写调用
  const cloudBefore = stub.calls.cloud.length;
  ttPage.enableDemoMode();
  assert.equal(demo.isDemoTimetableActive(), true);
  assert.equal(ttPage.data.status, 'ready');
  assert.equal(ttPage.data.demoMode, true);
  assert.ok(ttPage.data.courses.length >= 8);
  assert.equal(stub.calls.cloud.length, cloudBefore, '开启演示课表不得发起任何云调用');

  // 首页与海报页在云端为空且演示模式开启时衔接本机演示课表
  const homePage = loadPage('home', stub);
  await homePage.onLoad({ today: '2026-12-03', clock: '540' });
  assert.equal(homePage.data.demoMode, true);
  assert.notEqual(homePage.data.hero.mode, 'empty');

  const posterPage = loadPage('poster', stub);
  await posterPage.onLoad({ mode: 'timetable', today: '2026-12-03' });
  assert.equal(posterPage.data.demoMode, true);
  assert.ok(posterPage.data.timetableData.courseCount > 0);

  // 课表页点击退出清除 → 回到 empty 且本机标记清除
  ttPage.exitDemoMode();
  assert.equal(demo.isDemoTimetableActive(), false);
  assert.equal(ttPage.data.demoMode, false);
  assert.equal(ttPage.data.status, 'empty');

  // 云端已有真实课表时自动清除残留的演示标记
  demo.enableDemoTimetable();
  const realStub = makeWxStub({ courses: [bundle.courses[0]] });
  realStub.wx.setStorageSync(demo.DEMO_STORAGE_KEY, '1');
  const realPage = loadPage('timetable', realStub);
  realPage.onLoad({ today: '2026-12-03', clock: '09:00' });
  await realPage.onShow();
  assert.equal(realPage.data.demoMode, false, '云端有真实课表时不得显示演示态');
  assert.equal(demo.isDemoTimetableActive(), false, '云端有真实课表时应自动清理演示标记');
  delete globalThis.wx;
});

// ---------------------------------------------------------------------------
// 6. 课表页快捷入口 + 导入页 12 门课诚实边界提示
// ---------------------------------------------------------------------------

test('课表页直达工具箱与课表壁纸，导入页明示 12 门课截图识别边界', () => {
  const ttWxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
  assert.ok(ttWxml.includes('bindtap="openTools"'), '课表页应有直达工具箱入口');
  assert.ok(ttWxml.includes('bindtap="openPoster"'), '课表页应有直达课表壁纸入口');

  const stub = makeWxStub();
  const ttPage = loadPage('timetable', stub);
  ttPage.openTools();
  ttPage.openPoster();
  assert.ok(stub.calls.navigate.includes('/pages/timetable/tools/index'));
  assert.ok(stub.calls.navigate.includes('/pages/poster/index?mode=timetable'));

  const impWxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/import/index.wxml'), 'utf8');
  assert.match(impWxml, /12\s*门/, '导入页应提前明示约 12 门课清晰截图边界');
  assert.match(impWxml, /Excel/, '导入页应说明整学期多课表优先用 Excel');
  delete globalThis.wx;
});

// ---------------------------------------------------------------------------
// 7. 海报页切周与周末课提醒 + 工具箱周末课提醒与空档直达专注
// ---------------------------------------------------------------------------

test('海报页支持上一周/下一周切换，并诚实提示本周周末课程数', async () => {
  const poster = loadDist('services/poster/index.js');
  const demo = loadDist('services/timetable/demo.js');
  const { courses, settings } = demo.buildDemoTimetable();

  const data = poster.buildTimetablePosterData({ courses, settings, plan: null, today: '2026-12-03', week: 14 });
  assert.ok(data.weekendCourseCount >= 1, '应统计到当周周末课');
  assert.match(data.weekendNote, /周末课/);

  const stub = makeWxStub({ courses });
  const page = loadPage('poster', stub);
  await page.onLoad({ mode: 'timetable', today: '2026-12-03' });
  const startWeek = page.data.week;
  assert.ok(startWeek >= 1);
  page.onPrevWeek();
  assert.equal(page.data.week, Math.max(1, startWeek - 1));
  page.onNextWeek();
  assert.equal(page.data.week, startWeek);
  delete globalThis.wx;
});

test('课表工具箱提示周末课并可一键带共同空档进入专注计时页', async () => {
  const tools = loadDist('services/timetable/tools.js');
  const demo = loadDist('services/timetable/demo.js');
  const { courses } = demo.buildDemoTimetable();

  assert.ok(tools.countWeekendCourses(courses, 14) >= 1, '应准确统计当周周末课程数');

  const stub = makeWxStub({ courses });
  const page = loadPage('timetable/tools', stub);
  await page.onLoad({});
  assert.match(page.data.weekendNote, /周末课/, '工具箱当周有周末课时应明确提醒');
  page.openFocusWithSlot();
  assert.ok(
    stub.calls.navigate.some((url) => url.startsWith('/pages/study/focus/index?topic=')),
    '应携带共同空档主题跳转到专注计时页',
  );
  delete globalThis.wx;
});

// ---------------------------------------------------------------------------
// 8. 专注计时器防注水 + 承接自习主题
// ---------------------------------------------------------------------------

test('专注计时页：提前 0 秒完成不虚记 45 分钟，跑满才记满额，并承接 topic 参数', () => {
  const stub = makeWxStub();
  const focus = loadDist('services/goals/focus.js');
  const page = loadPage('study/focus', stub);

  page.onLoad({ topic: '周二 3–4 节共同空档约自习', today: '2026-12-03' });
  assert.match(page.data.boundLabel, /周二 3–4 节共同空档约自习/);
  assert.equal(page.data.durationMinutes, 45);

  // 未跑满直接点完成（0 秒经过）：只能记 1 分钟，绝不能虚记 45 分钟
  page.onCompleteAndCheckIn();
  const records1 = focus.loadFocusHistory();
  assert.equal(records1.length, 1);
  assert.equal(records1[0].minutes, 1, '0 秒提前完成不得虚记为 45 分钟');

  // 真正跑满 45 分钟（remainingSeconds = 0）才记 45 分钟
  page.onReset();
  page.setData({ remainingSeconds: 0 });
  page.onCompleteAndCheckIn();
  const records2 = focus.loadFocusHistory();
  assert.equal(records2[0].minutes, 45, '完整跑满倒计时应如实记满 45 分钟');
  delete globalThis.wx;
});

// ---------------------------------------------------------------------------
// 9. 校园资讯纯本机关键词与栏目筛选 + 校历过期手动目标日兜底
// ---------------------------------------------------------------------------

test('资讯列表页：纯本机关键词搜索与栏目筛选零云请求，清空后恢复全量', async () => {
  let cloudCalls = 0;
  const items = [
    { id: 'c1', title: '我校开展2026级新生入学教育', url: 'https://lnc.edu.cn/xyxw/xydt/content_1', date: '2026-09-12' },
    { id: 'c2', title: '关于志愿服务表彰工作的通知', url: 'https://lnc.edu.cn/tw/djxf/tqsd/content_2', date: '2026-09-18' },
    { id: 'c3', title: '校运会报名通知', url: 'https://lnc.edu.cn/xyxw/xydt/content_3', date: '2026-10-05' },
  ];
  const service = {
    listNews: async () => { cloudCalls += 1; return { items, meta: { label: '学校官网', syncedAt: '2026-12-01T00:00:00.000Z', fromServer: true } }; },
    formatSyncTime: () => '2026-12-01 08:00',
    messageOf: (e) => String(e),
    LIST_LIMIT: 20,
    SOURCE_LABEL: '学校官网',
  };
  const stub = makeWxStub();
  const page = loadPage('news', stub, {
    stubs: { '../../services/news/index': service },
  });
  await page.onLoad();
  assert.equal(cloudCalls, 1);
  assert.equal(page.data.rows.length, 3);

  page.onSearchInput({ detail: { value: '志愿' } });
  assert.equal(page.data.rows.length, 1);
  assert.equal(page.data.rows[0].id, 'c2');
  assert.equal(cloudCalls, 1, '本机搜索不得发起新云请求');

  page.onClearSearch();
  assert.equal(page.data.rows.length, 3);

  page.onPickColumn({ currentTarget: { dataset: { column: 'tw' } } });
  assert.equal(page.data.rows.length, 1);
  assert.equal(page.data.rows[0].id, 'c2');

  page.onPickColumn({ currentTarget: { dataset: { column: 'campus' } } });
  assert.equal(page.data.rows.length, 2);
  assert.equal(cloudCalls, 1, '栏目筛选不得发起新云请求');
  delete globalThis.wx;
});

test('校历页：2026-12-12 全部公布考试结束后提示已结束并提供手动新建目标日入口', () => {
  const stub = makeWxStub();
  const page = loadPage('calendar', stub);

  page.onLoad({ today: '2026-12-03' });
  assert.equal(page.data.allPublishedEnded, false);
  assert.equal(page.data.upcomingPublishedCount, 2);

  page.onLoad({ today: '2026-12-15' });
  assert.equal(page.data.allPublishedEnded, true);
  assert.equal(page.data.upcomingPublishedCount, 0);

  page.openCustomGoal();
  assert.ok(stub.calls.navigate.includes('/pages/goals/edit/index'));
  delete globalThis.wx;
});
