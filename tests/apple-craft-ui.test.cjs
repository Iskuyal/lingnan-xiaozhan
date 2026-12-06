/**
 * Apple HIG 去 AI 味与 apple.com 精密排印动效重设计回归测试
 * （Round 1: docs/design/apple-craft-2026-12；Round 2: docs/design/apple-typography-motion-2026-12）：
 * 1) 核心语义令牌 WCAG 2.1 AA 对比度全部 >= 4.5:1（含 --text-3 守住 #6e6e73，不退化到 3.62:1）；
 * 2) 重构后的核心样式表零 < 12px 字号，仅使用 400 / 600 / 700 三档字重；
 * 3) 全局令牌、零圆角平面、980px 胶囊、唯一浮层阴影与三条实测动效曲线 + prefers-reduced-motion 生效；
 * 4) 四个主入口、专注页与 AI 透明页去除模板化营销口号、工程黑话与多余装饰。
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

test('精密排印、零圆角平面、980px 胶囊与三条动效曲线全局令牌生效', () => {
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
    '--text': '#1d1d1f',
    '--text-2': '#6e6e73',
    '--text-3': '#6e6e73',
    '--icon-muted': '#86868b',
    '--accent-orange': '#f56300',
    '--brand': '#c41c23',
    '--gap': '12px',
    '--r-card': '0px',
    '--r-hero': '0px',
    '--r-sm': '5px',
    '--r-md': '8px',
    '--r-pill': '980px',
    '--shadow-float': '3px 5px 30px rgba(0, 0, 0, 0.22)',
    '--t-color': '0.32s cubic-bezier(0.4, 0, 0.6, 1)',
    '--t-opacity': '0.4s cubic-bezier(0.4, 0, 0.6, 1)',
    '--t-press': '0.02s cubic-bezier(0.4, 0, 0.6, 1)',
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
});

test('核心样式表不含低于 12px 的字号，且仅使用 400 / 600 / 700 字重、零卡片投影与三条过渡曲线', () => {
  const allowedWeights = new Set(['400', '600', '700']);
  const allowedShadow = 'var(--shadow-float, 3px 5px 30px rgba(0, 0, 0, 0.22))';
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
    for (const match of css.matchAll(/box-shadow\s*:\s*([^;}\n]+)/gi)) {
      const value = match[1].trim();
      assert.ok(
        value === 'none' || value === allowedShadow,
        `${rel} 出现禁止的装饰阴影：box-shadow: ${value}`,
      );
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

test('四个主入口与核心子页去除 AI 模板口号、工程黑话与多余装饰', () => {
  const homeWxml = fs.readFileSync(path.resolve('miniprogram/pages/home/index.wxml'), 'utf8');
  assert.ok(homeWxml.includes('class="home-search"'), '首页应使用静默单行搜索直达栏');
  assert.equal(homeWxml.includes('本机分诊 · 0 额度'), false, '首页不得再展示工程徽章');
  assert.equal(homeWxml.includes('home-triage-chips'), false, '首页搜索栏保持静默单行，不铺 6 枚金胶囊');

  const studyWxml = fs.readFileSync(path.resolve('miniprogram/pages/study/index.wxml'), 'utf8');
  assert.equal(studyWxml.includes('学习，也有好安排。'), false, '学习页移除营销体句号口号');
  assert.equal(studyWxml.includes('Canvas 2D'), false, '学习页移除技术术语');
  assert.equal(studyWxml.includes('study-tile-ic'), false, '学习页移除单字方块图标');

  const campusWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/index.wxml'), 'utf8');
  assert.equal(campusWxml.includes('校园里的事。'), false, '校园页移除营销体句号口号');
  assert.equal(campusWxml.includes('campus-mark'), false, '校园页移除占屏非交互校徽名片');
  assert.equal(campusWxml.includes('campus-tile-accent'), false, '课表工具箱不再错误借用 AI 金框');

  const ttWxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
  assert.equal(ttWxml.includes('✦'), false, '课表页移除通用 AI 星星图标');
  assert.equal(ttWxml.includes('Canvas 2D'), false, '课表页移除技术术语');
  assert.equal(ttWxml.includes('30 位空档口令'), false, '课表页移除技术术语');
  assert.equal(ttWxml.includes('课表里的事，直接问。'), false, '课表助手移除营销体句号口号');

  const aiTrustWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.wxml'), 'utf8');
  const aiTrustWxss = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.wxss'), 'utf8');
  assert.equal(aiTrustWxml.includes('工程护城河'), false, 'AI 透明页移除评委黑话');
  assert.equal(aiTrustWxml.includes('可控、可核对、可降级。'), false, 'AI 透明页移除营销体句号口号');
  assert.equal(aiTrustWxss.includes('linear-gradient'), false, 'AI 透明页改用纯净白面储存条，不再使用深色渐变仪表盘');
});
