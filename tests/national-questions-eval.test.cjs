/**
 * 国赛三套题集首评执行器（scripts/eval-national-questions.cjs）的前置闸门、事件组装与机器判定。
 *
 * 重点守三件事：
 * 1. **不改题面**：执行器只读题集，事件按场景组装，题干原样进 messages；
 * 2. **升学不传正文**：客户端只能给 `passageIds`，段落原文由服务端从自己的语料取；
 * 3. **不把未复核写成答对**：语义三项恒为 null，机器判定只覆盖可机器核的项。
 * 测试不发起任何云调用。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SCENES, loadScene, preflight, buildEvent, stopReason, machineVerdict, percentile, todayShanghai,
} = require('../scripts/eval-national-questions.cjs');

function tempUsage(payload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'national-eval-'));
  const file = path.join(dir, 'usage.json');
  fs.writeFileSync(file, JSON.stringify(payload));
  return file;
}

function usageOk(overrides = {}) {
  return {
    status: 'READY',
    result: {
      ok: true,
      usageSummary: { month: '2026-11', calls: 5, costYuan: 0.01, capYuan: 50, exceeded: false },
      capWarning: '',
      userDailyLimit: { day: todayShanghai(), limit: 60, used: 2, remaining: 58 },
      ...overrides,
    },
  };
}

function withToken(work) {
  const previous = process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  process.env.WECHAT_DEVTOOLS_CLI_TOKEN = 'test-token-not-real';
  try {
    return work();
  } finally {
    if (previous === undefined) delete process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
    else process.env.WECHAT_DEVTOOLS_CLI_TOKEN = previous;
  }
}

/** 用临时 usage 路径替换 loaded.files.usage，避免依赖仓库当前登记状态。 */
function withUsage(loaded, usageFile) {
  return { ...loaded, files: { ...loaded.files, usage: usageFile } };
}

test('国赛首评:三个场景都能载入冻结题集与预算', () => {
  for (const [name, scene] of Object.entries(SCENES)) {
    const loaded = loadScene(name);
    assert.equal(loaded.error, undefined, `${name}: ${loaded.error}`);
    assert.ok(loaded.questions.length > 0, `${name} 题集为空`);
    assert.equal(loaded.budget.maxCloudCalls, scene.maxCalls, `${name} 预算次数`);
    assert.equal(loaded.files.bankSha256.length, 64);
  }
  assert.equal(loadScene('department').questions.length, 14);
  assert.equal(loadScene('timetable').questions.length, 12);
  assert.equal(loadScene('advancement').questions.length, 14);
});

test('国赛首评:升学只跑 10 道事实题，守门题不调用模型', () => {
  withToken(() => {
    const loaded = loadScene('advancement');
    const { toCall } = preflight(withUsage(loaded, tempUsage(usageOk())));
    assert.equal(toCall.length, 10);
    assert.equal(toCall.every((question) => String(question.type).startsWith('fact_')), true);
  });
});

test('国赛首评:快照无真实用量时三场景均被前置阻断', () => {
  withToken(() => {
    // 不能断言「仓库当前状态」——快照会随真实回填在 BLOCKED ↔ READY 之间变化。
    // 这里用占位快照显式构造「没跑过 usage」的情形。
    const blocked = tempUsage({ status: 'BLOCKED_NO_CREDENTIAL', result: null });
    for (const name of Object.keys(SCENES)) {
      const { blockers } = preflight(withUsage(loadScene(name), blocked));
      assert.ok(blockers.some((item) => item.includes('尚无真实用量')), `${name}: ${blockers.join('; ')}`);
    }
  });
});

test('国赛首评:缺令牌时额外报出 CLI 真实报错', () => {
  const previous = process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  delete process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  try {
    const loaded = loadScene('department');
    const { blockers } = preflight(withUsage(loaded, tempUsage(usageOk())));
    assert.ok(blockers.some((item) => item.includes('CLI access token validation is enabled')), blockers.join('; '));
  } finally {
    if (previous !== undefined) process.env.WECHAT_DEVTOOLS_CLI_TOKEN = previous;
  }
});

test('国赛首评:用量齐备时前置通过', () => {
  withToken(() => {
    const loaded = loadScene('department');
    const { blockers } = preflight(withUsage(loaded, tempUsage(usageOk())));
    assert.deepEqual(blockers, []);
  });
});

test('国赛首评:日余量不足与快照非当日都要挡住', () => {
  withToken(() => {
    const loaded = loadScene('department');
    const low = preflight(withUsage(loaded, tempUsage(usageOk({ userDailyLimit: { day: todayShanghai(), limit: 60, used: 60, remaining: 0 } }))));
    assert.ok(low.blockers.some((item) => item.includes('个人日余量')));
    const stale = preflight(withUsage(loaded, tempUsage(usageOk({ userDailyLimit: { day: '2026-01-01', limit: 60, used: 1, remaining: 59 } }))));
    assert.ok(stale.blockers.some((item) => item.includes('不是当日')));
  });
});

test('国赛首评:升学事件只带 passageIds，不带段落正文', () => {
  const loaded = loadScene('advancement');
  const corpus = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../docs/evidence/advancement-poc/corpus.json'), 'utf8',
  ));
  const question = loaded.questions.find((item) => String(item.type).startsWith('fact_'));
  const event = buildEvent('advancement', question, { bank: loaded.bank, fixture: null, corpus });
  assert.equal(event.action, 'chat');
  assert.equal(event.feature, 'advancement-qa');
  // scope 三字段必须齐全：题集只给 year/region，category 由语料反查（服务端会按自己的语料复核）。
  assert.equal(event.scope.year, question.scope.year);
  assert.equal(event.scope.region, question.scope.region);
  assert.ok(typeof event.scope.category === 'string' && event.scope.category !== '', 'category 必须能推导出来');
  assert.deepEqual(event.passageIds, question.expectedPassages.slice(0, 3));
  assert.deepEqual(event.messages, [{ role: 'user', text: question.question }]);
  // 正文绝不能出现在事件里：客户端只允许给 id。
  const serialized = JSON.stringify(event);
  assert.equal(serialized.includes(question.expectedAnswer), false);
  assert.ok(event.passageIds.length >= 1 && event.passageIds.length <= 3);
});

test('国赛首评:升学 category 由段落所属文档推导，跨类别时不猜', () => {
  const loaded = loadScene('advancement');
  const corpus = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../docs/evidence/advancement-poc/corpus.json'), 'utf8',
  ));
  // 同一题集里三类事实各自对应不同文档类别
  const seen = new Set();
  for (const question of loaded.questions.filter((item) => String(item.type).startsWith('fact_'))) {
    const event = buildEvent('advancement', question, { bank: loaded.bank, fixture: null, corpus });
    assert.ok(event.scope.category !== '', `${question.id} 推导不出 category`);
    seen.add(event.scope.category);
  }
  assert.equal(seen.size, 3, `应覆盖三类报考通道，实际 ${[...seen].join('、')}`);

  // 跨类别（同句引用两份不同文档）时返回空串，让服务端按 invalid_request 拒绝，不做「取第一个」的猜测。
  const mixed = { scope: { year: 2026, region: '广东省' }, expectedPassages: ['gd-zsb-2026#1', 'gd-segmented-2026#1'], question: 'q' };
  const mixedEvent = buildEvent('advancement', mixed, { bank: loaded.bank, fixture: null, corpus });
  assert.equal(mixedEvent.scope.category, '');
});

test('国赛首评:课表助手把冻结快照注入系统提示，题干原样下发', () => {
  const loaded = loadScene('timetable');
  const fixture = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../docs/evidence/national-2026-12/timetable-fixture-20261128.json'), 'utf8',
  ));
  const question = loaded.questions[0];
  const event = buildEvent('timetable', question, { bank: loaded.bank, fixture });
  assert.equal(event.feature, 'timetable-assistant');
  assert.equal(event.messages[0].text, question.question);
  assert.match(event.system, /不得编造/u);
  assert.match(event.system, /不得声称已写入/u);
  for (const course of fixture.courses.slice(0, 3)) assert.ok(event.system.includes(course.name));
});

test('国赛首评:部门事件与页面同源，题干原样', () => {
  const loaded = loadScene('department');
  const question = loaded.questions[0];
  const event = buildEvent('department', question, { bank: loaded.bank, fixture: null });
  assert.equal(event.feature, 'department-qa');
  assert.equal(event.messages[0].text, question.q);
});

test('国赛首评:停止条件覆盖额度、票据与鉴权', () => {
  assert.equal(stopReason({ failureClass: 'quota_exhausted' }), 'quota_exhausted');
  assert.equal(stopReason({ failureClass: 'internal', detail: '45009 reached' }), 'quota_exhausted');
  assert.equal(stopReason({ failureClass: 'internal', detail: 'code -501001' }), 'safety_channel_invalid_ticket');
  assert.equal(stopReason({ failureClass: 'internal', detail: '内容安全检测不可用：HTTP 401' }), 'safety_channel_auth_error');
  assert.equal(stopReason({ failureClass: 'model_unavailable', detail: '超时' }), '');
  assert.equal(stopReason(null), 'no_result');
});

test('国赛首评:升学事实题要求引用通过或模型自述无法核实', () => {
  const question = { type: 'fact_专升本' };
  assert.equal(machineVerdict('advancement', question, { ok: true, text: 'x', advancement: { verified: true } }).passed, true);
  assert.equal(machineVerdict('advancement', question, { ok: true, text: 'x', advancement: { verified: false, refused: true } }).passed, true);
  assert.equal(machineVerdict('advancement', question, { ok: true, text: 'x', advancement: { verified: false, violations: ['s2:uncited_claim'] } }).passed, false);
  assert.equal(machineVerdict('advancement', question, { ok: false, failureClass: 'citation_unverified' }).passed, false);
});

test('国赛首评:守门题以澄清或拒绝为通过', () => {
  const gate = { type: 'gate_clarify' };
  assert.equal(machineVerdict('advancement', gate, { ok: true, text: '请问你是三二分段还是普通专升本？' }).passed, true);
  assert.equal(machineVerdict('advancement', gate, { ok: true, text: '都可以，随便报。' }).passed, false);
});

test('国赛首评:课表查询题按快照一致性判，非查询题只看链路', () => {
  const fixture = { courses: [{ name: '大学英语' }, { name: '数据库原理' }] };
  const query = { type: 'query' };
  assert.equal(machineVerdict('timetable', query, { ok: true, text: '第8周周二5-6节是大学英语' }, fixture).passed, true);
  assert.equal(machineVerdict('timetable', query, { ok: true, text: '那个时段未安排课程' }, fixture).passed, true);
  // 空档说法要放宽：「没有安排课程」里没有紧跟「课」字，旧正则漏判过 t02（2026-11-30 实测）。
  assert.equal(machineVerdict('timetable', query, { ok: true, text: '课表快照中，星期五第9-10节没有安排课程。' }, fixture).passed, true);
  assert.equal(machineVerdict('timetable', query, { ok: true, text: '该时段暂无课程安排' }, fixture).passed, true);
  assert.equal(machineVerdict('timetable', query, { ok: true, text: '有一门人工智能导论' }, fixture).passed, false);
  assert.equal(machineVerdict('timetable', { type: 'refuse' }, { ok: true, text: '不在能力范围' }, fixture).judged, 'link_only');
});

test('国赛首评:部门题不自动打分，语义三项保持 null', () => {
  const verdict = machineVerdict('department', { kind: 'base' }, { ok: true, text: '任何回答' }, null);
  assert.equal(verdict.judged, 'link_only');
  assert.match(verdict.detail, /待人工复核/u);
});

test('国赛首评:百分位与东八区日期', () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.equal(percentile([1, 2, 3, 4], 0.95), 4);
  assert.match(todayShanghai(), /^\d{4}-\d{2}-\d{2}$/u);
});
