/**
 * 前台可信证据条（Track B1，先写红用例；设计 03 屏）。
 *
 * 契约：
 * - `AiCallResult` 与 `aiResultOf` 补齐服务端已返回的 `elapsedMs`；
 * - 抽出一份**统一的视图逻辑**（`services/ai-trust.ts`），三个页面共用：
 *   部门问答、升学问答、课表助手；
 * - 已核验态：`safety.checked === true` 且有可核对的来源 → 「依据 N 条来源 · 内容安全已检 · X.Xs」；
 * - **`checked !== true` 或引用降级 → 琥珀警告态**，且文案里不得出现「已检」「已核验」这种绿标措辞。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ai = require('../dist/services/ai.js');
const trust = require('../dist/services/ai-trust.js');

/** 一份成功返回：来源 2 条、内容安全已检、耗时 2.4 秒。 */
function callWith(overrides = {}) {
  return {
    ok: true,
    failureClass: '',
    message: '',
    detail: '',
    text: '回答正文',
    capWarning: '',
    safety: { provider: 'wechat', api: 'security.msgSecCheck', passed: true, checked: true, detail: '' },
    warnings: [],
    citations: [],
    advancement: null,
    elapsedMs: 2400,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// elapsedMs
// ---------------------------------------------------------------------------

test('aiResultOf：收敛服务端返回的 elapsedMs', () => {
  const result = ai.aiResultOf({ ok: true, text: 'x', elapsedMs: 2400 });
  assert.equal(result.elapsedMs, 2400);
});

test('aiResultOf：elapsedMs 缺失或非法时记 0（不猜一个看起来正常的耗时）', () => {
  for (const value of [undefined, null, '2400', -5, Number.NaN]) {
    const result = ai.aiResultOf({ ok: true, text: 'x', elapsedMs: value });
    assert.equal(result.elapsedMs, 0, `elapsedMs=${String(value)} 应收敛为 0`);
  }
});

test('timedOutResult：超时结果的耗时为空（我们没等到返回，不该编一个数）', () => {
  assert.equal(ai.timedOutResult().elapsedMs, 0);
});

// ---------------------------------------------------------------------------
// 统一视图逻辑
// ---------------------------------------------------------------------------

test('trustBarOf：已检测 + 有来源 → 绿标「依据 N 条来源 · 内容安全已检 · X.Xs」', () => {
  const bar = trust.trustBarOf(callWith({
    citations: [
      { departmentId: 'd1', departmentName: '学生会', title: '招新通知', publishedAt: '2026-09-01', sourceUrl: 'https://a', score: 1 },
      { departmentId: 'd1', departmentName: '学生会', title: '活动回顾', publishedAt: '2026-09-02', sourceUrl: 'https://b', score: 0.8 },
    ],
  }));
  assert.equal(bar.tone, 'verified');
  assert.equal(bar.summary, '依据 2 条来源 · 内容安全已检 · 2.4s');
  assert.equal(bar.sources.length, 2);
  assert.equal(bar.expandable, true);
});

test('trustBarOf：safety.checked !== true 时必须是琥珀警告态，文案不得写「已检」', () => {
  for (const safety of [
    null,
    { provider: 'off', api: 'none', passed: true, checked: false, detail: '' },
    { provider: 'wechat', api: 'security.msgSecCheck', passed: true, checked: false, detail: '只检了前一段' },
  ]) {
    const bar = trust.trustBarOf(callWith({ safety }));
    assert.equal(bar.tone, 'warn', `safety=${JSON.stringify(safety)} 必须走琥珀态`);
    assert.equal(bar.summary.includes('内容安全已检'), false, `未检测不得写成已检：${bar.summary}`);
    assert.match(bar.summary, /未.{0,6}(检测|安全)|安全通道/);
  }
});

test('trustBarOf：引用降级（citation_unverified / 原文降级）同样是琥珀态', () => {
  const degraded = trust.trustBarOf(callWith({ ok: false, failureClass: 'citation_unverified', text: '' }));
  assert.equal(degraded.tone, 'warn');
  assert.match(degraded.summary, /未通过引用核对|退回原文/);

  const fallback = trust.trustBarOf(callWith({ citations: [] }), { degradedReason: 'reference' });
  assert.equal(fallback.tone, 'warn', '没有可核对的来源时同样不能画成已核验');
});

test('trustBarOf：已检测但没有任何来源 → 琥珀态，写明「无出处」', () => {
  const bar = trust.trustBarOf(callWith({ citations: [] }));
  assert.equal(bar.tone, 'warn');
  assert.match(bar.summary, /无出处|没有来源|未提供出处/);
});

test('trustBarOf：升学问答的来源来自 advancement.sources（逐字引文）', () => {
  const bar = trust.trustBarOf(callWith({
    advancement: {
      corpusVersion: 'v1',
      verified: true,
      refused: false,
      violations: [],
      sources: [{
        id: 'P-01', documentId: 'doc-1', title: '招生工作规定', documentNumber: '粤招〔2026〕1 号',
        issuer: '广东省教育考试院', publishedAt: '2026-03-01', applicableYear: 2026, applicableRegion: '广东',
        collectedAt: '2026-09-29', sourceUrl: 'https://example.invalid/a', quote: '原文摘录…',
      }],
    },
  }));
  assert.equal(bar.tone, 'verified');
  assert.match(bar.summary, /依据 1 条来源/);
  assert.equal(bar.sources[0].title, '招生工作规定');
  assert.equal(bar.sources[0].quote, '原文摘录…');
});

test('trustBarOf：升学研究 advancement.verified !== true 时必须降级', () => {
  const bar = trust.trustBarOf(callWith({
    advancement: { corpusVersion: 'v1', verified: false, refused: false, violations: ['年份不符'], sources: [] },
  }));
  assert.equal(bar.tone, 'warn');
});

test('trustBarOf：耗时格式一位小数；0 时显示「—」而不是「0.0s」', () => {
  assert.equal(trust.formatElapsed(2400), '2.4s');
  assert.equal(trust.formatElapsed(8000), '8.0s');
  assert.equal(trust.formatElapsed(0), '—');
  assert.equal(trust.formatElapsed(75), '0.1s');
});

test('trustBarOf：展开态默认收起，`expanded` 由页面控制（纯函数不改入参）', () => {
  const input = callWith({
    citations: [{ departmentId: 'd1', departmentName: '学生会', title: '招新通知', publishedAt: '2026-09-01', sourceUrl: 'https://a', score: 1 }],
  });
  const bar = trust.trustBarOf(input);
  assert.equal(bar.expanded, false);
  assert.equal(input.citations.length, 1, '不得改写调用方传入的结果对象');
});

test('trustToggleLabel：收起/展开的标签文案固定', () => {
  assert.equal(trust.trustToggleLabel(false), '展开原文 ▾');
  assert.equal(trust.trustToggleLabel(true), '收起出处 ▴');
});

// ---------------------------------------------------------------------------
// 三个页面落地 03 屏（WXML 结构断言）
// ---------------------------------------------------------------------------

const PAGES = [
  { label: '部门问答', file: 'miniprogram/pages/departments/qa.wxml', toggle: 'toggleTrust' },
  { label: '升学问答', file: 'miniprogram/pages/advancement/index.wxml', toggle: 'onToggleTrust' },
  { label: '课表助手', file: 'miniprogram/pages/timetable/index.wxml', toggle: 'toggleAssistantTrust' },
];

test('三个 AI 页面都渲染可信证据条（class 与展开动作齐全）', () => {
  for (const page of PAGES) {
    const markup = fs.readFileSync(path.resolve(page.file), 'utf8');
    assert.ok(markup.includes('trust-bar'), `${page.label}: 缺少 trust-bar`);
    assert.ok(markup.includes('trust-toggle'), `${page.label}: 缺少展开/收起动作`);
    assert.ok(markup.includes('trust-drawer'), `${page.label}: 缺少展开后的出处区`);
    assert.ok(markup.includes(`bindtap="${page.toggle}"`), `${page.label}: 缺少 ${page.toggle} 事件`);
  }
});

test('三个 AI 页面都区分已核验态与琥珀警告态（warn 分支存在）', () => {
  for (const page of PAGES) {
    const markup = fs.readFileSync(path.resolve(page.file), 'utf8');
    // class 由表达式拼出：`trust-bar {{... tone === 'warn' ? 'warn' : ''}}`。
    assert.match(
      markup,
      /class="trust-bar \{\{[^}]*'warn'[^}]*\}\}"/,
      `${page.label}: 缺少琥珀警告态分支`,
    );
    assert.ok(markup.includes("tone === 'warn'"), `${page.label}: 警告态必须按 tone 判定，不能写死`);
  }
});

test('课表助手页面把证据条挂在助手气泡上（不是另起一块全局区）', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
  const panel = markup.indexOf('id="assistant-panel"');
  const bar = markup.indexOf('trust-bar');
  assert.ok(panel >= 0 && bar > panel, '证据条必须在助手面板内');
});
