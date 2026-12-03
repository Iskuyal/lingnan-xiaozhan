/**
 * 升学问答：模型回答被截断时的降级行为（2026-11-29，national 复盘修复项）。
 *
 * 要害只有一句：**截断的回答不是完整结论**。服务端已经核过出处的模型文字，
 * 只要这次输出顶到了单次上限（`truncated === true`），就不再当结论上屏——
 * 主语仍是本地检索到的官方原文摘录，并在说明里点明「不完整」。
 *
 * 同时守一条回归：服务端不返回 `truncated`（或返回 false）时，老路径一字不变。
 *
 * 页面部分用 vm 加载编译产物、桩掉 `callAi`，与 tests/advancement-model.test.cjs 同一套装法。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const model = require('../dist/services/advancement/model.js');
const ai = require('../dist/services/ai.js');
const advancement = require('../dist/services/advancement/index.js');

const PAGE_FILE = path.resolve('dist/pages/advancement/index.js');
const QUESTION = '2026年广东普通专升本什么时候网上预报名？';

/** 一次成功的服务端返回（`advancement` 里带校验结论，形状与云函数一致）。 */
function callResult(overrides = {}) {
  const sources = advancement.ask(QUESTION).citations.map((citation) => ({
    id: citation.passageId,
    documentId: citation.documentId,
    title: citation.title,
    documentNumber: citation.documentNumber,
    issuer: citation.issuer,
    publishedAt: citation.publishedAt,
    applicableYear: citation.applicableYear,
    applicableRegion: citation.applicableRegion,
    collectedAt: citation.collectedAt,
    sourceUrl: citation.sourceUrl,
    quote: citation.quote,
  }));
  return {
    ok: true,
    failureClass: '',
    message: '',
    text: '网上预报名时间为2026年1月12日09:00至19日18:00[S1]。',
    capWarning: '',
    safety: { provider: 'wechat', api: 'msgSecCheck', passed: true, checked: true, detail: '' },
    warnings: [],
    citations: [],
    advancement: { corpusVersion: 'adv-corpus-34e8bcf7a71c', verified: true, refused: false, violations: [], sources },
    ...overrides,
  };
}

/** 装载页面：桩掉 wx 与 callAi，返回页面对象、请求记录与未决请求。 */
function loadPage() {
  const calls = { ai: [], toast: [], clipboard: [], navigate: [] };
  const pending = [];
  ai.callAi = (event) => {
    calls.ai.push(event);
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    pending.push({ event, resolve, reject, promise });
    return promise;
  };
  const wx = {
    setClipboardData: (options) => { calls.clipboard.push(options.data); if (options.success) options.success(); },
    showToast: (options) => calls.toast.push(options.title),
    navigateBack: () => calls.navigate.push('back'),
    reLaunch: (options) => calls.navigate.push(options.url),
  };
  let page;
  vm.runInNewContext(fs.readFileSync(PAGE_FILE, 'utf8'), {
    Page: (options) => {
      page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
      page.setData = (patch) => {
        for (const [key, value] of Object.entries(patch)) page.data[key] = value;
      };
    },
    wx,
    getCurrentPages: () => [{}, {}],
    require: createRequire(PAGE_FILE),
    exports: {},
    console,
  }, { filename: PAGE_FILE });
  return { page, calls, pending };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('truncated + verified：仍降级为官方原文摘录，并说明归纳不完整', () => {
  const result = advancement.ask(QUESTION);
  const outcome = model.modelOutcome({
    call: callResult({ truncated: true, warnings: ['output_truncated'] }),
    transportNote: '',
    result,
  });
  assert.equal(outcome.kind, 'fallback', '截断的回答不能当结论上屏');
  assert.equal(outcome.text, result.answer, '上屏的是本地官方原文摘录');
  assert.match(outcome.note, /不完整/, '说明里要出现「不完整」，学生才知道不是完整结论');
  assert.equal(outcome.text.includes('2026年1月12日09:00至19日18:00[S1]'), false, '模型那半句话不该留在主文本里');
  assert.equal(outcome.violations.length, 0, '截断不是出处问题，不点名校验失败原因');
});

test('回归：truncated 缺失或 false 时，有效回答照旧上屏为模型解释', () => {
  const result = advancement.ask(QUESTION);
  for (const [label, patch] of [['缺字段', {}], ['显式 false', { truncated: false }]]) {
    const outcome = model.modelOutcome({ call: callResult(patch), transportNote: '', result });
    assert.equal(outcome.kind, 'model', label);
    assert.match(outcome.text, /2026年1月12日/, label);
    assert.equal(/不完整/.test(outcome.note), false, `${label}：没有截断就不该出现「不完整」`);
  }
});

test('页面：返回 truncated 时主文本是原文摘录，并渲染不完整提示 + 复用已有重试入口', async () => {
  const { page, calls, pending } = loadPage();
  page.onLoad();
  await flush();
  assert.equal(calls.ai.length, 0, '进入页面先展示本地原文，不自动消耗 AI 额度');
  page.onRetryModel();
  await flush();
  assert.equal(calls.ai.length, 1, '点击 AI 解释后发一次模型请求');
  pending[0].resolve(callResult({ truncated: true, warnings: ['output_truncated'] }));
  await flush();
  assert.equal(page.data.modelPhase, 'fallback', '截断后落回降级态');
  assert.equal(page.data.modelLabel, '原文摘录');
  assert.match(page.data.modelNote, /不完整/);
  assert.equal(page.data.modelTruncated, true, '模板据此显示提示条');
  // 重试沿用页面已有的 onRetryModel（不新造一套请求）。
  page.onRetryModel();
  await flush();
  assert.equal(calls.ai.length, 2, '重试就是再发一次同样的请求');
});

test('页面：没写年份/地区时把默认范围说出来，写全了就不提示', async () => {
  const { page } = loadPage();
  // 这句话没写年份也没写地区：检索会取默认值，页面必须让学生看见「这是替你补的」。
  page.ask('转段考核包括哪几个部分？');
  await flush();
  const result = page.data.result;
  assert.equal(result.behavior, 'answer', '新契约下这句话直接回答，不再反问');
  assert.equal(typeof result.assumedYear, 'boolean', '未写年份要能被看见（标记在 result 上）');
  assert.equal(typeof result.assumedRegion, 'boolean', '未写地区要能被看见');
  const note = page.data.scopeAssumedNote;
  assert.equal(typeof note, 'string');
  assert.match(note, /默认|没写|未写/, '默认范围要有一句明确说明');
  assert.match(note, /2026/, '说明里要给出实际用的年份，不能只说「默认」');

  // 写全了年份与地区就不该再挂这句提示（否则每屏都在念一句废话）。
  page.ask('2026年广东普通专升本什么时候网上预报名？');
  await flush();
  assert.equal(page.data.scopeAssumedNote, '', '用户自己写明了范围，就不再提示默认值');
});
