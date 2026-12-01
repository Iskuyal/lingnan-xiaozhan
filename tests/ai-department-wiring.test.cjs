/**
 * 部门问答事件的 departmentId 接线（客户端侧）。
 *
 * 背景：cloudfunctions/ai 已按 event.departmentId 把动态检索限定在该部门内
 * （docs/evidence/national-2026-12/fix-plan-20261129.md 第 4 条），
 * 但客户端一直没把这个字段发出去，这条修复在产品路径上等于没生效。
 *
 * 这里只测「事件组装」这一层，不碰 AI harness（不需要真实模型调用）：
 * 1. 老调用方（不带第二参）的事件形状不变——没有 departmentId 键，
 *    老云函数与 scripts/eval-department-cloud.cjs 的调用方式不受影响；
 * 2. 带部门 id 时事件携带它，其余字段（action/feature/system/messages）不变；
 * 3. 空串与不带第二参等价（列表页未选定部门时自然退化为不限定检索）；
 * 4. 两个页面各自把「本地真实部门 id」传下去：真实驱动页面到 sendQuestion，
 *    从云函数调用的入参上断言，而不是断言页面源码里出现了某个变量名。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

/** 直接跑构建产物：页面与测试看到的是同一份实现（与 tests/departments-qa.test.cjs 一致）。 */
function loadCompiled(relative) {
  const filename = path.resolve(relative);
  const compiled = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: compiled,
    exports: compiled.exports,
    require: createRequire(filename),
  }, { filename });
  return compiled.exports;
}

/**
 * 装载一页构建产物。
 *
 * 构建产物里的 services/ai.js 读的是**外层运行环境的全局 wx**（requireCloud 看 wx.cloud），
 * 所以这里同时写 globalThis.wx；vm 沙箱里的 wx 供页面自己的 wx.navigateTo 等调用。
 */
function loadPage(route, wx, stack = [{}, {}]) {
  const filename = path.resolve('dist/pages/' + route + '/index.js');
  let page;
  globalThis.wx = wx;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = options; },
    wx,
    getCurrentPages: () => stack,
    require: createRequire(filename),
    exports: {},
  }, { filename });
  page.setData = (patch) => Object.assign(page.data, patch);
  return page;
}

const qa = () => loadCompiled('dist/pages/departments/qa.js');
const ai = () => loadCompiled('dist/services/ai.js');

/** 只有一条用户提问的历史：事件组装与部门 id 无关，够用即可。 */
const history = () => [{ role: 'user', text: '校学生会最近有什么活动？' }];

test('部门问答事件：不带部门 id 时没有 departmentId 键，与旧事件逐字节一致', () => {
  const { buildSystemPrompt, historyMessages, qaChatEvent } = qa();
  const event = qaChatEvent(history());
  assert.equal('departmentId' in event, false, '老调用方（脚本/旧云函数）的事件形状必须不变');
  const system = buildSystemPrompt();
  assert.equal(
    JSON.stringify(event),
    JSON.stringify(ai().chatEvent('department-qa', system, historyMessages(history(), system))),
    '不传部门 id 时必须与 chatEvent 的原始输出完全一致',
  );
});

test('部门问答事件：带部门 id 时携带该 id，动作/功能/提示词/历史不变', () => {
  const event = qa().qaChatEvent(history(), 'student-union');
  assert.equal(event.departmentId, 'student-union');
  assert.equal(event.action, 'chat');
  assert.equal(event.feature, 'department-qa');
  assert.equal(typeof event.system, 'string');
  assert.ok(event.system.length > 0, '系统提示词仍要随事件发出');
  assert.deepEqual(JSON.parse(JSON.stringify(event.messages)), history());
});

test('部门问答事件：空串与不传等价，不写这个字段（列表页未选定部门时不限定检索）', () => {
  const event = qa().qaChatEvent(history(), '');
  assert.equal('departmentId' in event, false);
});

// ---------- 页面侧：两个页面各自把「本地真实部门 id」传下去 ----------

function cloudStub(handler) {
  const calls = [];
  return {
    calls,
    callFunction(options) {
      calls.push({ name: options.name, data: options.data });
      const result = typeof handler === 'function' ? handler(options.data) : handler;
      return Promise.resolve({ result });
    },
  };
}

const CHECKED_SAFETY = {
  provider: 'wechat',
  api: 'security.msgSecCheck',
  passed: true,
  checked: true,
  detail: '',
};

function okAnswer(text) {
  return { ok: true, failureClass: '', message: '', text, capWarning: '', safety: CHECKED_SAFETY, warnings: [] };
}

function baseWx(cloud) {
  const store = new Map();
  return {
    cloud,
    navigateTo: () => {},
    navigateBack: () => {},
    showToast: () => {},
    pageScrollTo: () => {},
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, value) => { store.set(key, value); },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** 取页面真正发出去的那次 chat 调用；缺失时给出全部调用名，便于定位是没发还是发错。 */
function chatCallOf(cloud) {
  const call = cloud.calls.find((item) => item.name === 'ai' && item.data.action === 'chat');
  assert.ok(call, '没有发出 chat 调用，实际调用：' + JSON.stringify(cloud.calls.map((item) => item.name)));
  return call.data;
}

test('列表页：已选定部门时追问事件带上该部门 id', async () => {
  qa().resetAllConversations();
  const cloud = cloudStub(() => okAnswer('校学生会设权益部等 5 个部门。'));
  const page = loadPage('departments', baseWx(cloud));
  page.setData({ qaDepartmentId: 'student-union' });
  page.openQa();
  page.onQaInput({ detail: { value: '校学生会下设哪些部门？' } });
  page.sendQuestion();
  await tick();
  const data = chatCallOf(cloud);
  assert.equal(data.departmentId, 'student-union');
  assert.equal(data.feature, 'department-qa');
});

test('列表页：还没选定部门时事件不带 departmentId（退化为不限定检索）', async () => {
  qa().resetAllConversations();
  const cloud = cloudStub(() => okAnswer('你想了解哪个部门？'));
  const page = loadPage('departments', baseWx(cloud));
  assert.equal(page.data.qaDepartmentId, '', '列表页初始就是未选定部门');
  page.openQa();
  page.onQaInput({ detail: { value: '学生会有哪些部门？' } });
  page.sendQuestion();
  await tick();
  const data = chatCallOf(cloud);
  assert.equal('departmentId' in data, false);
});

test('详情页：追问事件带上 URL 里的部门 id', async () => {
  qa().resetAllConversations();
  const cloud = cloudStub(() => okAnswer('青年志愿者联合会设青枢部等 4 个部门。'));
  const page = loadPage('departments/detail', baseWx(cloud));
  page.onLoad({ id: 'young-volunteers' });
  page.openQa();
  page.onQaInput({ detail: { value: '青志联有哪些下设部门？' } });
  page.sendQuestion();
  await tick();
  const data = chatCallOf(cloud);
  assert.equal(data.departmentId, 'young-volunteers');
  assert.equal(data.feature, 'department-qa');
});
