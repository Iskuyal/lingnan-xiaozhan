/**
 * Apple HIG 去 AI 味与 Liquid Glass 控件层双层秩序重设计回归测试
 * （Round 1: docs/design/apple-craft-2026-12；Round 2: docs/design/apple-typography-motion-2026-12；
 *   Round 3: docs/design/liquid-glass-2026-12）：
 * 1) 核心语义令牌 WCAG 2.1 AA 对比度全部 >= 4.5:1（含 --text-3 守住 #6e6e73，不退化到 3.62:1）；
 * 2) 全局同心圆角、液态玻璃控件令牌、三条液态阻尼曲线、prefers-reduced-motion 与 prefers-reduced-transparency 降级生效；
 * 3) 核心样式表零 < 12px 字号，仅使用 400 / 600 / 700 三档字重，且所有过渡限定在三条标准曲线内；
 * 4) 四个主入口、专注页与 AI 透明页保持去 AI 味结构并落地 Share / Find / Travel / Merge / Arrive / Rise 构件。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CORE_WXSS_FILES = [
  'miniprogram/app.wxss',
  'miniprogram/styles/ui.wxss',
  'miniprogram/pages/home/index.wxss',
  'miniprogram/pages/study/index.wxss',
  'miniprogram/pages/campus/index.wxss',
  'miniprogram/pages/timetable/index.wxss',
  'miniprogram/ui/timetable/page.wxss',
  'miniprogram/pages/study/focus/index.wxss',
  'miniprogram/pages/campus/ai-trust/index.wxss',
];

function relativeLuminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readAppTokens() {
  const src = fs.readFileSync(path.resolve('miniprogram/app.wxss'), 'utf8');
  const map = new Map();
  for (const [, name, value] of src.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(name, value.trim());
  }
  return map;
}

test('核心语义令牌对比度全部达到 WCAG AA（≥ 4.5:1）', () => {
  const tokens = readAppTokens();
  const pairs = [
    ['--text', '--surface'],
    ['--text', '--canvas'],
    ['--text-2', '--surface'],
    ['--text-2', '--canvas'],
    ['--text-3', '--surface'],
    ['--text-3', '--canvas'],
    ['--brand', '--surface'],
    ['--brand', '--brand-soft'],
    ['--ai', '--ai-soft'],
    ['--ai', '--surface'],
    ['--warn', '--warn-soft'],
    ['--success', '--surface'],
    ['--success', '--success-soft'],
  ];
  for (const [fgName, bgName] of pairs) {
    const fg = tokens.get(fgName);
    const bg = tokens.get(bgName);
    assert.match(fg ?? '', /^#[0-9a-f]{6}$/i, `令牌 ${fgName} 应为 6 位十六进制色值`);
    assert.match(bg ?? '', /^#[0-9a-f]{6}$/i, `令牌 ${bgName} 应为 6 位十六进制色值`);
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `${fgName}(${fg}) on ${bgName}(${bg}) 对比度 ${ratio.toFixed(2)}:1 低于 AA 4.5:1`);
  }
});

test('Liquid Glass 同心圆角、控件层材质令牌与双降级分支生效', () => {
  const appJson = JSON.parse(fs.readFileSync(path.resolve('miniprogram/app.json'), 'utf8'));
  const theme = JSON.parse(fs.readFileSync(path.resolve('miniprogram/theme.json'), 'utf8'));
  assert.equal(appJson.window.navigationBarBackgroundColor, '@navBgColor');
  assert.equal(appJson.window.navigationBarTextStyle, '@navTxtStyle');
  assert.equal(appJson.window.backgroundColor, '@bgColor');
  assert.equal(theme.light.navBgColor, '#f5f5f7');
  assert.equal(theme.light.bgColor, '#f5f5f7');
  assert.equal(theme.dark.navBgColor, '#0b0b0e');

  const tokens = readAppTokens();
  const expected = {
    '--canvas': '#f5f5f7',
    '--surface': '#ffffff',
    '--surface-alt': '#fafafc',
    '--fill': '#e8e8ed',
    '--divider': '#e8e8ed',
    '--panel-edge': 'rgba(29, 29, 31, 0.06)',
    '--text': '#1d1d1f',
    '--text-2': '#6e6e73',
    '--text-3': '#6e6e73',
    '--icon-muted': '#86868b',
    '--accent-orange': '#f56300',
    '--brand': '#c41c23',
    '--gap': '12px',
    '--r-chip': '6px',
    '--r-sm': '8px',
    '--r-md': '12px',
    '--r-tile': '16px',
    '--r-card': '20px',
    '--r-hero': '20px',
    '--r-dialog': '28px',
    '--r-pill': '999px',
    '--glass-blur': '22px',
    '--glass-blur-sheet': '30px',
    '--t-color': '0.38s cubic-bezier(0.2, 0.8, 0.2, 1)',
    '--t-opacity': '0.25s cubic-bezier(0.23, 1, 0.32, 1)',
    '--t-press': '0.08s cubic-bezier(0.23, 1, 0.32, 1)',
  };
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(tokens.get(name), value, `app.wxss 中令牌 ${name} 应为 ${value}`);
  }

  const appWxss = fs.readFileSync(path.resolve('miniprogram/app.wxss'), 'utf8');
  assert.match(
    appWxss,
    /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{[\s\S]*?transition-duration\s*:\s*0s/u,
    'app.wxss 必须包含 prefers-reduced-motion 降级分支',
  );
  assert.match(
    appWxss,
    /@media\s*\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)\s*\{[\s\S]*?backdrop-filter\s*:\s*none/u,
    'app.wxss 必须包含 prefers-reduced-transparency 实体回退分支',
  );

  // 防止微信 style:v2 基础库 button:not([size='mini']) { width: 184px } 把自定义玻璃按钮撑宽溢出
  const uiWxss = fs.readFileSync(path.resolve('miniprogram/styles/ui.wxss'), 'utf8');
  for (const sel of [
    "button.u2-btn:not([size='mini'])",
    "button.lg-ic-btn:not([size='mini'])",
    "button.lg-group-item:not([size='mini'])",
    "button.lg-dialog-btn:not([size='mini'])",
  ]) {
    assert.ok(uiWxss.includes(sel), `styles/ui.wxss 必须覆写微信 v2 按钮默认宽度：${sel}`);
  }
});

test('核心样式表不含低于 12px 的字号，且仅使用 400 / 600 / 700 字重与三条标准过渡曲线', () => {
  const allowedWeights = new Set(['400', '600', '700']);
  for (const rel of CORE_WXSS_FILES) {
    const css = fs.readFileSync(path.resolve(rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of css.matchAll(/font-size\s*:\s*([0-9.]+)px/gi)) {
      const px = Number(match[1]);
      assert.ok(px >= 12, `${rel} 出现低于 12px 的字号：${match[0]}`);
    }
    for (const match of css.matchAll(/font-weight\s*:\s*([^;}\n]+)/gi)) {
      const weight = match[1].trim();
      assert.ok(allowedWeights.has(weight), `${rel} 出现允许列表外的字重：font-weight: ${weight}`);
    }
    for (const match of css.matchAll(/transition\s*:\s*([^;}\n]+)/gi)) {
      const value = match[1].trim();
      assert.match(
        value,
        /var\(--t-(?:color|opacity|press),/u,
        `${rel} 出现三条标准曲线之外的过渡：transition: ${value}`,
      );
    }
  }
});

test('四个主入口与核心子页保持去 AI 味结构并落地 Liquid Glass 交互动词', () => {
  const homeWxml = fs.readFileSync(path.resolve('miniprogram/pages/home/index.wxml'), 'utf8');
  assert.ok(homeWxml.includes('class="home-search"'), '首页应保留 48px 搜索栏');
  assert.ok(homeWxml.includes('lg-group'), '首页顶栏关联按钮应归入 GlassButtonGroup');
  assert.ok(homeWxml.includes('id="home-search-layers"'), '首页搜索聚焦态应支持 Find 图层芽点');
  assert.equal(homeWxml.includes('本机分诊 · 0 额度'), false, '首页不得再展示工程徽章');
  assert.equal(homeWxml.includes('home-triage-chips'), false, '首页静息态不得铺设旧版 6 枚金胶囊');

  const studyWxml = fs.readFileSync(path.resolve('miniprogram/pages/study/index.wxml'), 'utf8');
  assert.ok(studyWxml.includes('class="lg-ic-btn"'), '学习页单项图标应使用 40px 正圆玻璃钮');
  assert.equal(studyWxml.includes('学习，也有好安排。'), false, '学习页移除营销体句号口号');
  assert.equal(studyWxml.includes('Canvas 2D'), false, '学习页移除技术术语');
  assert.equal(studyWxml.includes('study-tile-ic'), false, '学习页移除单字方块图标');

  const campusWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/index.wxml'), 'utf8');
  assert.equal(campusWxml.includes('校园里的事。'), false, '校园页移除营销体句号口号');
  assert.equal(campusWxml.includes('campus-mark'), false, '校园页移除占屏非交互校徽名片');
  assert.equal(campusWxml.includes('campus-tile-accent'), false, '课表工具箱不再错误借用 AI 金框');

  const ttWxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
  assert.ok(ttWxml.includes('tt2-merge-orb'), '课表调课提交应落地 Merge 液滴融合按钮');
  assert.ok(ttWxml.includes('id="course-delete-dialog"'), '课表详情删课应落地 Rise 28px 磨砂弹窗');
  assert.equal(ttWxml.includes('✦'), false, '课表页移除通用 AI 星星图标');
  assert.equal(ttWxml.includes('Canvas 2D'), false, '课表页移除技术术语');
  assert.equal(ttWxml.includes('30 位空档口令'), false, '课表页移除技术术语');
  assert.equal(ttWxml.includes('课表里的事，直接问。'), false, '课表助手移除营销体句号口号');

  const focusWxml = fs.readFileSync(path.resolve('miniprogram/pages/study/focus/index.wxml'), 'utf8');
  assert.ok(focusWxml.includes('id="focus-toast"'), '专注计时页应落地 Arrive 悬浮磨砂撤销提示');

  const aiTrustWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.wxml'), 'utf8');
  const aiTrustWxss = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.wxss'), 'utf8');
  assert.equal(aiTrustWxml.includes('工程护城河'), false, 'AI 透明页移除评委黑话');
  assert.equal(aiTrustWxml.includes('可控、可核对、可降级。'), false, 'AI 透明页移除营销体句号口号');
  assert.equal(aiTrustWxss.includes('linear-gradient'), false, 'AI 透明页改用纯净白面储存条，不再使用深色渐变仪表盘');
});

test('Liquid Glass 新增交互闭环：专注 Arrive 撤销、首页 Find 聚焦预览与课表 Rise 删除弹窗', async () => {
  const store = new Map();
  const calls = { cloud: [], toast: [] };
  globalThis.wx = {
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: (k) => { store.delete(k); },
    setKeepScreenOn: () => {},
    showToast: (opts) => { calls.toast.push(opts.title); },
    showModal: () => {},
    navigateTo: () => {},
    cloud: {
      callFunction: (req) => {
        calls.cloud.push(req);
        return Promise.resolve({ result: { ok: true, courses: [] } });
      },
    },
  };

  let captured = null;
  globalThis.Page = (def) => {
    captured = {
      ...def,
      data: JSON.parse(JSON.stringify(def.data)),
      setData(patch) { Object.assign(this.data, patch); },
    };
  };

  // 1) 专注页：完成打卡出现 Arrive 撤销浮条，点击撤销后移除记录且清零时长（0 云调用）
  const focusJs = path.resolve('dist/pages/study/focus/index.js');
  const focusSvcJs = path.resolve('dist/services/goals/focus.js');
  delete require.cache[focusJs];
  delete require.cache[focusSvcJs];
  require(focusJs);
  const focusPage = captured;
  focusPage.onLoad({ today: '2026-12-11' });
  focusPage.setData({ remainingSeconds: 0 });
  focusPage.onCompleteAndCheckIn();
  assert.ok(focusPage.data.focusToast !== null, '完成专注后应展示 Arrive 悬浮撤销提示');
  assert.equal(focusPage.data.todayMinutes, 45);
  focusPage.onUndoFocusToast();
  assert.equal(focusPage.data.focusToast, null, '撤销后应关闭提示浮条');
  assert.equal(focusPage.data.todayMinutes, 0, '撤销后应清零刚写入的专注分钟');
  assert.equal(calls.cloud.length, 0, '专注打卡与撤销全程 0 云调用');

  // 2) 首页：Find 聚焦展开并实时给出本机分诊预览，清空后恢复静息态
  const homeJs = path.resolve('dist/pages/home/index.js');
  delete require.cache[homeJs];
  require(homeJs);
  const homePage = captured;
  homePage.onTriageFocus();
  assert.equal(homePage.data.triageFocused, true);
  homePage.onTriageInput({ detail: { value: '周五有哪些空课' } });
  assert.ok(homePage.data.triagePreview !== null, '输入查询后应展示本机实时分诊预览');
  homePage.onTriageClear();
  assert.equal(homePage.data.triageText, '');
  assert.equal(homePage.data.triageFocused, false);
  assert.equal(homePage.data.triagePreview, null);

  // 3) 课表详情删课：打开 Rise 28px 磨砂弹窗，取消不写云端，确认才调用 deleteCourse
  const ttJs = path.resolve('dist/pages/timetable/index.js');
  delete require.cache[ttJs];
  require(ttJs);
  const ttPage = captured;
  ttPage.setData({ sheetOpen: true, sheetCourse: { id: 'tc_demo', name: '移动应用开发实训' } });
  ttPage.removeSheetCourse();
  assert.deepEqual(ttPage.data.deleteDialog, { id: 'tc_demo', name: '移动应用开发实训' });
  ttPage.cancelDeleteDialog();
  assert.equal(ttPage.data.deleteDialog, null);
  assert.equal(calls.cloud.length, 0, '取消磨砂弹窗不得触发云端删除');
  ttPage.removeSheetCourse();
  await ttPage.confirmDeleteDialog();
  assert.equal(ttPage.data.deleteDialog, null);
  assert.ok(
    calls.cloud.some((c) => c.data && c.data.action === 'deleteCourse' && c.data.id === 'tc_demo'),
    '确认磨砂弹窗应调用 deleteCourse 删除对应课程',
  );

  delete globalThis.Page;
  delete globalThis.wx;
});

function createMiniProgramHarness() {
  const store = new Map();
  const calls = { toast: [], navigateTo: [], switchTab: [], cloud: [] };
  globalThis.wx = {
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: (k) => { store.delete(k); },
    setKeepScreenOn: () => {},
    showToast: (opts) => { calls.toast.push(opts.title); },
    showModal: () => {},
    navigateTo: (opts) => { calls.navigateTo.push(opts.url); },
    switchTab: (opts) => { calls.switchTab.push(opts.url); if (opts.success) opts.success(); },
    cloud: {
      callFunction: (req) => {
        calls.cloud.push(req);
        return Promise.resolve({ result: { ok: true, courses: [] } });
      },
    },
  };
  let captured = null;
  globalThis.Page = (def) => {
    captured = {
      ...def,
      data: JSON.parse(JSON.stringify(def.data)),
      setData(patch) { Object.assign(this.data, patch); },
    };
  };
  return {
    calls,
    loadFresh(relPath) {
      const full = path.resolve(relPath);
      delete require.cache[full];
      return require(full);
    },
    loadPage(relPath) {
      const full = path.resolve(relPath);
      delete require.cache[full];
      captured = null;
      require(full);
      return captured;
    },
    cleanup() {
      delete globalThis.Page;
      delete globalThis.wx;
    },
  };
}

test('专注页回归：完成只出 Arrive 悬浮条不叠原生 toast，防重复入账，切预设清旧浮条', () => {
  const h = createMiniProgramHarness();
  try {
    const focusWxml = fs.readFileSync(path.resolve('miniprogram/pages/study/focus/index.wxml'), 'utf8');
    assert.match(focusWxml, /id="focus-complete"[^>]*disabled="\{\{finished\}\}"/, '完成后必须禁用 #focus-complete 防止重复点击');

    const focusSvc = h.loadFresh('dist/services/goals/focus.js');
    const focusPage = h.loadPage('dist/pages/study/focus/index.js');
    focusPage.onLoad({ today: '2026-12-17' });

    // 0 秒提前完成，仅记 1 分钟
    focusPage.onCompleteAndCheckIn();
    assert.equal(h.calls.toast.length, 0, '完成专注已展示 Arrive 悬浮撤销条，不得再叠原生 wx.showToast');
    const firstToast = focusPage.data.focusToast;
    assert.ok(firstToast !== null && firstToast.recordId !== '');
    assert.equal(focusPage.data.todayMinutes, 1);

    // 完成后再次点击必须被忽略，不能因 remainingSeconds=0 补记 45 分钟或覆写 recordId
    focusPage.onCompleteAndCheckIn();
    assert.equal(focusSvc.loadFocusHistory().length, 1, '已完成态重复点击不得重复入账');
    assert.equal(focusPage.data.todayMinutes, 1, '已完成态重复点击不得按满时长追加分钟');
    assert.equal(focusPage.data.focusToast.recordId, firstToast.recordId, '已完成态重复点击不得覆写撤销目标 recordId');

    // 切换时长预设应清除旧悬浮条并恢复可计时态
    focusPage.onPickPreset({ currentTarget: { dataset: { minutes: 25 } } });
    assert.equal(focusPage.data.focusToast, null, '切换预设后应清除旧 Arrive 撤销浮条');
    assert.equal(focusPage.data.finished, false);
  } finally {
    h.cleanup();
  }
});

test('首页回归：Find 搜索芽点失焦不立即卸载，贴调课通知直达 notice 意图，点选后清空输入', async () => {
  const h = createMiniProgramHarness();
  try {
    const homeWxml = fs.readFileSync(path.resolve('miniprogram/pages/home/index.wxml'), 'utf8');
    assert.match(homeWxml, /class="lg-layer-pill[\s\S]*?data-layer="\{\{item\.key\}\}"/, '搜索芽点必须透传 data-layer 以区分通知与查课');

    const nav = h.loadFresh('dist/ui/navigation.js');
    const homePage = h.loadPage('dist/pages/home/index.js');

    homePage.onTriageFocus();
    homePage.onTriageBlur();
    assert.equal(homePage.data.triageFocused, true, '空输入失焦后不得同步卸载芽点，须留出 bindtap 触发窗口');

    homePage.setData({ triageText: '周五调课通知' });
    await homePage.onTriageScenario({ currentTarget: { dataset: { layer: 'notice', target: 'timetable' } } });
    assert.equal(homePage.data.triageText, '', '点选芽点后必须清空 triageText，避免展开面板残留');
    assert.equal(homePage.data.triageFocused, false);
    assert.deepEqual(nav.consumeTimetableIntent(), { kind: 'notice' }, '点「贴调课通知」应写入 notice 意图而非普通 assistant');

    await homePage.onTriageScenario({ currentTarget: { dataset: { layer: 'timetable', target: 'timetable' } } });
    assert.deepEqual(nav.consumeTimetableIntent(), { kind: 'assistant' });

    // 无点击时失焦延时后应自动收起
    homePage.onTriageFocus();
    homePage.onTriageBlur();
    await new Promise((resolve) => setTimeout(resolve, 260));
    assert.equal(homePage.data.triageFocused, false, '失焦后未点击芽点应自动收起展开面板');
    if (typeof homePage.onUnload === 'function') homePage.onUnload();
  } finally {
    h.cleanup();
  }
});

test('课表页回归：Rise 删除弹窗主体阻断冒泡，且消费 notice 意图直达贴调课通知入口', async () => {
  const h = createMiniProgramHarness();
  try {
    const ttWxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
    const dialogMatch = ttWxml.match(/<view class="lg-dialog"[^>]*catchtap="([^"]*)"/);
    assert.ok(dialogMatch !== null && dialogMatch[1].trim() !== '', 'Rise 删除弹窗主体必须绑定非空 catchtap 方法以阻断冒泡');

    const nav = h.loadFresh('dist/ui/navigation.js');
    const ttPage = h.loadPage('dist/pages/timetable/index.js');
    assert.equal(typeof ttPage[dialogMatch[1]], 'function', `课表页必须实现 ${dialogMatch[1]} 空方法`);

    await nav.openTimetable({ kind: 'notice' });
    await ttPage.load();
    assert.equal(ttPage.data.assistantOpen, true, '消费 notice 意图应打开课表助手层');
    assert.equal(ttPage.data.noticeOpen, true, '消费 notice 意图应直接展开贴调课通知入口');
    if (typeof ttPage.onUnload === 'function') ttPage.onUnload();
  } finally {
    h.cleanup();
  }
});

test('样式回归：禁止非文本色 --icon-muted 用于 .edit2-wk.outside 周次文字', () => {
  const ttPageWxss = fs.readFileSync(path.resolve('miniprogram/ui/timetable/page.wxss'), 'utf8');
  const outsideMatch = ttPageWxss.match(/\.edit2-wk\.outside\s*\{([^}]+)\}/);
  assert.ok(outsideMatch !== null, '应存在 .edit2-wk.outside 规则');
  assert.equal(outsideMatch[1].includes('--icon-muted'), false, '.edit2-wk.outside 不得将非文本色 --icon-muted 用于文字');
  assert.equal(outsideMatch[1].includes('#86868b'), false, '.edit2-wk.outside 不得使用低于 AA 对比度的 #86868b');
});

test('样式回归：全站玻璃样式类均纳入 app.wxss prefers-reduced-transparency 降级', () => {

  const appWxss = fs.readFileSync(path.resolve('miniprogram/app.wxss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const reduceMatch = appWxss.match(/@media\s*\(\s*prefers-reduced-transparency\s*:\s*reduce\s*\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(reduceMatch !== null, 'app.wxss 必须包含 prefers-reduced-transparency 降级块');
  const reduceHeader = reduceMatch[1].split('{')[0];
  const coveredSelectors = new Set(
    reduceHeader
      .split(',')
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean),
  );

  const missing = new Set();
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.wxss')) continue;
      if (path.resolve(full) === path.resolve('miniprogram/app.wxss')) continue;
      const css = fs.readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
        const body = m[2];
        if (!/--glass-bg|backdrop-filter/.test(body)) continue;
        if (/backdrop-filter\s*:\s*none/.test(body)) continue;
        for (const rawSel of m[1].split(',')) {
          const sel = rawSel.trim().replace(/\s+/g, ' ');
          if (!sel) continue;
          const base = sel.replace(/^button(?=\.)/, '').replace(/:not\(\[size='mini'\]\)/g, '');
          if (!coveredSelectors.has(sel) && !coveredSelectors.has(base)) {
            missing.add(`${path.relative(process.cwd(), full)} -> ${base}`);
          }
        }
      }
    }
  }
  walk(path.resolve('miniprogram'));
  const missingList = [...missing];
  assert.deepEqual(missingList, [], `以下玻璃样式类未纳入 app.wxss prefers-reduced-transparency 降级：${missingList.join('; ')}`);
});
