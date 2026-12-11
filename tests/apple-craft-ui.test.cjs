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
  assert.equal(appJson.window.navigationBarBackgroundColor, '#f5f5f7');
  assert.equal(appJson.window.backgroundColor, '#f5f5f7');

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
