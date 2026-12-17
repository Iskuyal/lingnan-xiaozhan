/**
 * 失物招领真机缺陷与 100 条截断修复回归测试（先写红用例）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const trace = require('../dist/services/lost-found/trace.js');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const matches = require('../dist/cloudfunctions/lost-found/matches.js');
const { createDb } = require('./lost-found-db-stub.cjs');

const NOW = Date.parse('2026-12-03T08:00:00Z');

test('trace：识别本校真实课表楼宇（博雅楼/崇礼楼/体育馆/运动场/创新应用中心）且不泄门牌', () => {
  assert.equal(trace.areaOfLocation('博雅楼-B604'), '博雅楼');
  assert.equal(trace.areaOfLocation('崇礼楼-306'), '崇礼楼');
  assert.equal(trace.areaOfLocation('体育馆主馆'), '体育馆');
  assert.equal(trace.areaOfLocation('足球篮球场'), '足球篮球场');
  assert.equal(trace.areaOfLocation('运动场'), '运动场');
  assert.equal(trace.areaOfLocation('创新应用中心 201'), '创新应用中心');
  // 既有防错边界保持不变
  assert.equal(trace.areaOfLocation('第一教学楼 A305'), '');

  const suggestions = trace.traceSuggestions([
    {
      id: 'c-real',
      name: '使用JSP开发Web应用系统',
      credits: '4',
      teacher: '师A',
      weekday: 3,
      startSection: 1,
      endSection: 2,
      sectionRanges: [{ start: 1, end: 2 }],
      weeks: [14],
      weeksRecognized: true,
      weekText: '[1-16]周',
      location: '博雅楼-B604',
      campus: '清远校区',
      siteNumber: '38',
      note: '',
      warnings: [],
      source: 'excel',
      semester: '2026-2027学年第一学期',
      rawText: '',
      createdAt: '',
      updatedAt: '',
    },
  ], { today: '2026-12-03', currentWeek: 14 });
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].locationArea, '博雅楼');
  assert.equal(suggestions[0].timeSlot, 'morning');
  assert.equal(JSON.stringify(suggestions[0]).includes('B604'), false, '绝不暴露教室门牌');
});

function loadLostFoundPage(route, wx, overrides = {}) {
  const filename = path.resolve(`dist/pages/lost-found/${route}/index.js`);
  const localRequire = createRequire(filename);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => {
      page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
      page.setData = (patch) => Object.assign(page.data, patch);
    },
    wx,
    getCurrentPages: () => [{}, {}],
    require(name) {
      const resolved = localRequire(name);
      for (const [key, value] of Object.entries(overrides)) {
        if (name.includes(key)) return { ...resolved, ...value };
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

test('发布页：带 ?type=lost 直达且放行时自动触发本机课表回溯；受控拒绝时不读取课表', async () => {
  let traceCalls = 0;
  const page = loadLostFoundPage('publish', {}, {
    'services/lost-found/index': {
      getMyPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [] } }),
    },
    'services/lost-found/trace': {
      loadTraceSuggestions: async () => {
        traceCalls += 1;
        return { suggestions: [{ locationArea: '博雅楼', timeSlot: 'morning', label: '昨天 1–2 节 · 博雅楼' }], error: '' };
      },
    },
  });
  await page.onLoad({ type: 'lost' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.data.type, 'lost');
  assert.equal(traceCalls, 1, '带 type=lost 直达放行后必须自动触发 loadTrace');
  assert.equal(page.data.traceSuggestions.length, 1);

  let blockedTraceCalls = 0;
  const blockedPage = loadLostFoundPage('publish', {}, {
    'services/lost-found/index': {
      getMyPosts: async () => ({ ok: false, failureClass: 'forbidden', message: '未开放', data: {} }),
    },
    'services/lost-found/trace': {
      loadTraceSuggestions: async () => {
        blockedTraceCalls += 1;
        return { suggestions: [], error: '' };
      },
    },
  });
  await blockedPage.onLoad({ type: 'lost' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(blockedPage.data.gateBlocked, true);
  assert.equal(blockedTraceCalls, 0, '受控拒绝态不应读取本机课表');
});

test('发布页：AI 拍照起草对超过 1MB 的实拍图先压缩再上传，仍超限时阻断上传', async () => {
  const uploaded = [];
  const compressed = [];
  const sizes = { '/tmp/raw.jpg': 2_400_000, '/tmp/small.jpg': 600_000 };
  const wx = {
    getFileSystemManager: () => ({
      getFileInfo: ({ filePath, success }) => success({ size: sizes[filePath] ?? 2_400_000 }),
    }),
    compressImage: ({ src, quality, success }) => {
      compressed.push({ src, quality });
      success({ tempFilePath: '/tmp/small.jpg' });
    },
  };
  const page = loadLostFoundPage('publish', wx, {
    'services/lost-found/index': {
      prepareDraftPhoto: async () => ({ ok: true, failureClass: '', message: '', data: { cloudPath: 'lost-found-drafts/a/b.jpg' } }),
      uploadDraftPhoto: async (cloudPath, tempPath) => {
        uploaded.push({ cloudPath, tempPath });
        return 'cloud://env/lost-found-drafts/a/b.jpg';
      },
    },
    'services/lost-found/ai': {
      draftFromPhoto: async () => ({
        kind: 'draft',
        checked: true,
        note: '',
        suggestion: { category: '其他', title: '白色水杯', description: '白色磨砂水杯', sensitiveHints: [], privateTraits: [] },
      }),
    },
  });

  await page.runDraft('/tmp/raw.jpg');
  assert.ok(compressed.length >= 1, '超过 1MB 的图片必须先走压缩');
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].tempPath, '/tmp/small.jpg', '上传的必须是压缩后的小图路径');

  // 压缩全部失败仍超 1MB 时直接提示，绝不发起无谓的云上传。
  let preparedOnTooLarge = 0;
  const tooLargePage = loadLostFoundPage('publish', {
    getFileSystemManager: () => ({
      getFileInfo: ({ success }) => success({ size: 3_000_000 }),
    }),
    compressImage: ({ fail }) => fail(new Error('compress fail')),
  }, {
    'services/lost-found/index': {
      prepareDraftPhoto: async () => {
        preparedOnTooLarge += 1;
        return { ok: true, failureClass: '', message: '', data: { cloudPath: 'x' } };
      },
    },
  });
  await tooLargePage.runDraft('/tmp/huge.jpg');
  assert.equal(preparedOnTooLarge, 0, '压不下 1MB 时不该申请上传路径');
  assert.match(tooLargePage.data.draftError, /1MB|压缩|手工/);
});

test('发布页 WXML：去掉与顶部 AI 拍照起草冲突的「暂未开放」旧文案', () => {
  const wxml = fs.readFileSync(path.resolve('miniprogram/pages/lost-found/publish/index.wxml'), 'utf8');
  assert.equal(wxml.includes('图片上传在原型验证阶段暂未开放'), false, '不应与顶部 AI 拍照起草卡片文案冲突');
  assert.match(wxml, /公开帖子仅展示文字|自动删除临时云图/);
});

test('匹配候选返回公开摘要 candidateBrief 且绝不含私密核验特征，详情页正确呈现', async () => {
  const { db } = createDb();
  const secretOwner = '杯底黄色卡通贴纸';
  const secretOther = '耳机盒内侧刻有学号后四位';
  const source = await posts.createPost(db, 'openid-a', {
    type: 'lost',
    category: '电子设备',
    title: '在博雅楼丢失白色蓝牙耳机',
    description: '白色充电仓，外观有轻微使用痕迹。',
    timeRange: { start: '2026-12-02', end: '2026-12-03' },
    locationArea: '博雅楼',
    images: [],
    verificationTraits: secretOwner,
    agree: true,
  }, { now: NOW });
  assert.equal(source.ok, true);

  const candidate = await posts.createPost(db, 'openid-b', {
    type: 'found',
    category: '电子设备',
    title: '博雅楼楼梯间捡到白色无线耳机',
    description: '白色圆角耳机盒，已暂存一楼值班处。',
    timeRange: { start: '2026-12-02', end: '2026-12-03' },
    locationArea: '博雅楼',
    images: [],
    verificationTraits: secretOther,
    agree: true,
  }, { now: NOW + 10 });
  assert.equal(candidate.ok, true);

  const listed = await matches.listMatches(db, source.data.postId, { now: NOW + 20 }, 'openid-a');
  assert.equal(listed.ok, true);
  assert.equal(listed.data.matches.length, 1);
  const first = listed.data.matches[0];
  assert.equal(typeof first.candidateBrief, 'string');
  assert.match(first.candidateBrief, /博雅楼楼梯间捡到白色无线耳机/);
  assert.equal(JSON.stringify(first).includes(secretOwner), false);
  assert.equal(JSON.stringify(first).includes(secretOther), false);

  // 详情页 applyMatches 应保留服务端给的 candidateBrief，而不是覆盖成空串。
  const detailPage = loadLostFoundPage('detail', {});
  detailPage.applyMatches(listed.data.matches);
  assert.match(detailPage.data.matches[0].candidateBrief, /博雅楼楼梯间捡到白色无线耳机/);

  // 详情页 WXML 在 candidateBrief 为空时不渲染空白「公开描述：」。
  const detailWxml = fs.readFileSync(path.resolve('miniprogram/pages/lost-found/detail/index.wxml'), 'utf8');
  assert.match(detailWxml, /wx:if="\{\{item\.candidateBrief !== ''\}\}"[^>]*>公开描述：\{\{item\.candidateBrief\}\}/);
});

function localDayOffset(nowMs, offsetDays) {
  const date = new Date(nowMs);
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

test('云数据库分批读取：超过 100 条活跃帖时 listPosts 不静默截断', async () => {
  // 构造支持 CloudBase 100 条上限的集合桩：不带 skip/limit 直接 get() 只返前 100 条。
  // listPosts 按当前本地日期筛选 recent（近 7 天），用相对当天日期避免跨周漂移。
  const runNow = Date.now();
  const recentStart = localDayOffset(runNow, -2);
  const recentEnd = localDayOffset(runNow, 0);
  const all = [];
  for (let i = 0; i < 125; i += 1) {
    all.push({
      _id: `p-${i}`,
      postId: `p-${i}`,
      ownerOpenId: 'u1',
      type: 'found',
      category: '其他',
      title: `物品 ${i}`,
      description: '公开描述',
      images: [],
      timeRange: { start: recentStart, end: recentEnd },
      timeSlot: 'all',
      locationArea: '博雅楼',
      status: 'open',
      closeReason: '',
      version: 1,
      deleted: false,
      createdAt: runNow + i,
      updatedAt: runNow + i,
      closedAt: null,
    });
  }
  const pagedDb = {
    collection() {
      const makeQuery = (offset = 0, limitCount = 100) => ({
        skip(n) { return makeQuery(n, limitCount); },
        limit(n) { return makeQuery(offset, Math.min(n, 100)); },
        async get() { return { data: all.slice(offset, offset + limitCount) }; },
      });
      return {
        where() { return makeQuery(0, 100); },
      };
    },
  };
  const listed = await posts.listPosts(pagedDb, { page: 0, pageSize: 20, dateRange: 'recent' });
  assert.equal(listed.ok, true);
  assert.equal(listed.data.total, 125, '必须读全超过 100 条的活跃帖子，不能被云数据库单次上限静默截断');
});
