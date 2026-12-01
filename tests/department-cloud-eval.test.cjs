const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const fs = require('node:fs');
const os = require('node:os');
const evaluator = require('../scripts/eval-department-cloud.cjs');
const { createHash } = require('node:crypto');

function withBudget(change, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'department-budget-'));
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const evidence = path.join(folder, 'approval.md');
  fs.writeFileSync(evidence, '测试用的有界授权记录，不是实际付费授权');
  const snapshot = path.join(folder, 'usage.json');
  fs.writeFileSync(snapshot, JSON.stringify({ result: { ok: true, usageSummary: { month: today.slice(0, 7), costYuan: 0, exceeded: false }, userDailyLimit: { day: today, remaining: 20 } } }));
  const budget = { accountingReconciled: false, maxCloudCalls: 14, maxEstimatedCostYuan: 0.05, usageSnapshot: snapshot, safetyQuota: 'unknown_stop_on_failure', historicalCostAcceptance: { status: 'unknown_preserved_delegated_resume', date: today, preserveUnknown: true, authorizationEvidence: evidence, authorizationSha256: createHash('sha256').update(fs.readFileSync(evidence)).digest('hex') } };
  change(budget);
  const file = path.join(folder, 'budget.json');
  fs.writeFileSync(file, JSON.stringify(budget));
  try { run(file); } finally {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()));
    assert.match(path.basename(folder), /^department-budget-/u);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('历史费用仍未知时只接受当日有证据哈希的有界委托恢复，不伪造已核账', () => {
  withBudget(() => {}, file => {
    const budget = evaluator.validateBudget(file, 14);
    assert.equal(budget.accountingReconciled, false);
    assert.equal(budget.historicalCostAcceptance.preserveUnknown, true);
  });
});

test('月账本缺失或费用不可读时预算预检拒绝，不退化成只累计主模型费用', () => {
  for (const summary of [undefined, { month: '2026-10', costYuan: null }, { month: '2026-10', costYuan: -1 }]) {
    withBudget(() => {}, file => {
      const b = JSON.parse(fs.readFileSync(file, 'utf8'));
      const snapshot = JSON.parse(fs.readFileSync(b.usageSnapshot, 'utf8'));
      snapshot.result.usageSummary = summary;
      fs.writeFileSync(b.usageSnapshot, JSON.stringify(snapshot));
      assert.throws(() => evaluator.validateBudget(file, 14), /用量|账本/u);
    });
  }
});

test('历史未知授权缺失、过期、证据篡改或预算越界时仍在调用前拒绝', () => {
  const changes = [b => delete b.historicalCostAcceptance, b => b.historicalCostAcceptance.date = '2000-01-01', b => b.historicalCostAcceptance.authorizationSha256 = '0'.repeat(64), b => b.maxCloudCalls = 15, b => b.maxEstimatedCostYuan = 0.06, b => b.historicalCostAcceptance.preserveUnknown = false];
  for (const change of changes) withBudget(change, file => assert.throws(() => evaluator.validateBudget(file, 14)));
});

test('新调用费用未知或估算预算用尽时停止后续题，保留首次结果', async () => {
  for (const costYuan of [undefined, 0.05]) {
    const report = { cloudAttempts: 0, stoppedReason: '', budget: { maxEstimatedCostYuan: 0.05 }, usageBefore: { result: { usageSummary: { month: '2026-10', costYuan: 0 } } }, rows: [{ id: 'a', event: {} }, { id: 'b', event: {} }] };
    await evaluator.collect(report, { maxCalls: 2 }, async () => ({ elapsedMs: 10, result: { ok: true, text: '测试回答', safety: { checked: true }, usage: { costYuan }, usageSummary: { month: '2026-10', costYuan: costYuan ?? 0 } } }), () => {}, { guardTurn: text => ({ text }) }, async () => {});
    assert.equal(report.cloudAttempts, 1);
    assert.equal(report.stoppedReason, costYuan === undefined ? 'call_cost_unknown' : 'estimated_cost_budget');
    assert.equal(report.rows[1].notCalledReason, report.stoppedReason);
  }
});

test('估算预算也检查服务器账本增量，避免只按响应模型费用漏掉收费审核', async () => {
  const report = { cloudAttempts: 0, stoppedReason: '', budget: { maxEstimatedCostYuan: 0.05 }, usageBefore: { result: { usageSummary: { month: '2026-10', costYuan: 1 } } }, rows: [{ id: 'a', event: {} }, { id: 'b', event: {} }] };
  await evaluator.collect(report, { maxCalls: 2 }, async () => ({ elapsedMs: 10, result: { ok: true, text: '测试回答', safety: { checked: true }, usage: { costYuan: 0.001 }, usageSummary: { month: '2026-10', costYuan: 1.05 } } }), () => {}, { guardTurn: text => ({ text }) }, async () => {});
  assert.equal(report.cloudAttempts, 1);
  assert.equal(report.stoppedReason, 'estimated_cost_budget');
  assert.equal(report.observedLedgerIncreaseYuan, 0.05);
  assert.equal(report.accountedCostYuan, 0.001);
});

function withBank(change, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'department-eval-'));
  const bank = { datasetId: 'test-bank', frozenAt: '2026-10-03', source: 'maintainer_design', judgeRules: { supportedAnswer: '有据回答全部子问', missingExplained: '缺失范围明确', unsupportedDisplay: '有无无依据断言分别判定' }, questions: Array.from({ length: 10 }, (_, i) => ({ id: `case-${i + 1}`, kind: 'base', q: '校学生会组织架构是什么？', expectedDepartmentId: 'student-union', expectedAnswer: '主席团+工作部门', sourceRefs: [{ departmentId: 'student-union', field: 'unitNote', value: '组织架构为“主席团+工作部门”模式，设 5 大部门。' }], missingFields: [] })) };
  change(bank);
  const file = path.join(folder, 'questions.json');
  fs.writeFileSync(file, JSON.stringify(bank));
  try { run(file); } finally {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()));
    assert.match(path.basename(folder), /^department-eval-/u);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('独立题集计划按冻结顺序读取，绑定题集与实际构建产物，不触发云调用', () => {
  withBank(() => {}, file => {
    const result = spawnSync(process.execPath, ['scripts/eval-department-cloud.cjs', '--plan', `--questions=${file}`], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.datasetId, 'test-bank');
    assert.deepEqual(report.rows.map(r=>r.id), Array.from({ length: 10 }, (_, i)=>`case-${i + 1}`));
    assert.match(report.questionSetSha256, /^[0-9a-f]{64}$/u);
    for (const file of ['client/qa.js', 'client/departments.js', 'cloud/rag.js', 'cloud/department-corpus.js', 'cloud/index.js']) assert.match(report.buildHashes[file], /^[0-9a-f]{64}$/u);
    assert.equal(report.cloudAttempts, 0);
  });
});

test('无效独立题集在连接与计费前拒绝：少题、重号、空题、假部门、未冻结、来源不符', () => {
  const changes = [
    [b=>b.questions.pop(), /至少10/u],
    [b=>b.questions[1].id=b.questions[0].id, /重复/u],
    [b=>b.questions[0].q='  ', /题面/u],
    [b=>b.questions[0].expectedDepartmentId='fake', /部门/u],
    [b=>delete b.frozenAt, /冻结/u],
    [b=>b.questions[0].sourceRefs[0].value='伪造组织架构', /来源/u],
  ];
  for (const [change, pattern] of changes) withBank(change, file => {
    const result = spawnSync(process.execPath, ['scripts/eval-department-cloud.cjs', `--questions=${file}`, '--max-calls=10'], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, pattern);
    assert.doesNotMatch(result.stderr, /WebSocket|自动化端口/u);
  });
});

test('部门云端评测：无效预算在连接和计费前拒绝', () => {
  const result = spawnSync(process.execPath, ['scripts/eval-department-cloud.cjs', '--max-calls=-1'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /max-calls/);
  assert.doesNotMatch(result.stderr, /9420|WebSocket|自动化端口/);
});

test('部门云端评测：离线计划覆盖冻结10题，使用产品请求且不提前注入检索结果', () => {
  const result = spawnSync(process.execPath, ['scripts/eval-department-cloud.cjs', '--plan'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.rows.length, 10);
  for (const row of plan.rows) {
    assert.equal(row.event.action, 'chat');
    assert.equal(row.event.feature, 'department-qa');
    assert.equal(row.event.messages.at(-1).text, row.q);
    assert.doesNotMatch(row.event.system, /^【部门动态检索结果】/m);
  }
});

test('首次采集按序、串行，保留模型/上屏/来源，遇记账或额度停止且不自动评分', async () => {
  for (const fault of [{ ok: false, failureClass: 'quota_exhausted' }, { ok: true, text: '原始模型', safety: { checked: true }, warnings: ['用量记账失败'] }]) {
    const report = { cloudAttempts: 0, stoppedReason: '', rows: Array.from({ length: 10 }, (_, i) => ({ id: `test-${i}`, q: '测试', expectedDepartmentId: 'student-union', event: { number: i }, done: false, scores: { supportedAnswer: null, missingExplained: null, unsupportedDisplay: null } })) };
    const calls = [], saved = [];
    let active = 0;
    await evaluator.collect(report, { maxCalls: 10 }, async event => {
      assert.equal(active++, 0);
      calls.push(event.number);
      await Promise.resolve(); active--;
      return { result: event.number ? fault : { ok: true, text: '原始模型', safety: { checked: true }, citations: [{ title: '原始来源' }], usage: { totalTokens: 15 }, elapsedMs: 50 }, elapsedMs: 70 };
    }, row => saved.push(JSON.parse(JSON.stringify(row))), { guardTurn: text => ({ text: '实际上屏', modelText: text, warning: '展示警示', citations: [] }) }, async () => {});
    assert.deepEqual(calls, [0, 1]);
    assert.equal(report.cloudAttempts, 2);
    assert.ok(report.stoppedReason);
    assert.equal(saved[0].rawModelText, '原始模型');
    assert.equal(saved[0].displayText, '实际上屏');
    assert.equal(saved[0].displayWarning, '展示警示');
    assert.equal(saved[0].clientElapsedMs, 70);
    assert.equal(saved[0].serverElapsedMs, 50);
    assert.equal(saved[0].usage.totalTokens, 15);
    assert.equal(saved[0].scores.supportedAnswer, null);
    assert.equal(report.rows[2].execution, undefined);
    assert.ok(report.rows[2].notCalledReason);
  }
});

test('传输失败保留未知耗时，不继续下一题或把未知费用记0', async () => {
  const report = { cloudAttempts: 0, stoppedReason: '', rows: [{ id: 'a', event: {} }, { id: 'b', event: {} }] };
  await evaluator.collect(report, { maxCalls: 2 }, async () => { throw Error('bridge failure'); }, () => {}, { guardTurn: () => { throw Error('不应展示模型'); } }, async () => {});
  assert.equal(report.cloudAttempts, 1);
  assert.equal(report.rows[0].execution, 'transport_failed');
  assert.equal(report.rows[0].clientElapsedMs, null);
  assert.equal(report.rows[0].usage, null);
  assert.equal(report.rows[1].notCalledReason, 'transport_failed');
});

test('核账状态未确认或预算缺失时，真实调用保持停止', () => {
  assert.throws(() => evaluator.validateBudget('', 1), /budget/u);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'department-eval-'));
  try {
    const file = path.join(folder, 'budget.json');
    fs.writeFileSync(file, JSON.stringify({ accountingReconciled: false }));
    assert.throws(() => evaluator.validateBudget(file, 1), /核账/u);
  } finally {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()));
    assert.match(path.basename(folder), /^department-eval-/u);
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('采集保留原始来源，但上屏重放必须经过产品callAi的同一解析和来源筛选', () => {
  const qa = require('../dist/pages/departments/qa.js');
  const row = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(row, { elapsedMs: 150, result: { ok: true, text: '原始模型扩写举办方', safety: { checked: true, passed: true }, citations: [null, { title: '伪造' }], usage: { totalTokens: 10 } } }, qa);
  assert.equal(row.rawCitations.length, 2);
  assert.deepEqual(row.displayCitations, []);
  assert.equal(row.rawModelText, '原始模型扩写举办方');
  assert.equal(row.clientElapsedMs, 150);
});

test('来源字段的JSON键顺序无关紧要，错误字段值仍拒绝', () => {
  withBank(bank => {
    const source = require('../dist/services/departments.js').departments.find(d=>d.id==='student-union').activities[0];
    bank.questions[0].sourceRefs = [{ departmentId: 'student-union', field: 'activities', value: { sourceUrl: source.sourceUrl, publishedAt: source.publishedAt, title: source.title } }];
  }, file => {
    assert.doesNotThrow(() => evaluator.loadBank(file, true, require('../dist/services/departments.js').departments));
  });
});

test('来源快照绑定校验实际文件字节及产品资料，错误哈希不能进入采集', () => {
  withBank(bank => {
    bank.sourceSnapshotFile = 'source-snapshot.json';
    bank.sourceSnapshotSha256 = '0'.repeat(64);
  }, file => {
    fs.writeFileSync(path.join(path.dirname(file), 'source-snapshot.json'), JSON.stringify({ departments: require('../dist/services/departments.js').departments }));
    assert.throws(() => evaluator.loadBank(file, true, require('../dist/services/departments.js').departments), /快照哈希/u);
  });
});

test('75秒后晚到云答案保留原模型与费用，但不能冒充实际客户端上屏', () => {
  const row = { q: '校学生会下设哪些部门？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(row, { elapsedMs: 80000, result: { ok: true, text: '权益部、文娱部、器材部、体育部、学创部', safety: { checked: true }, usage: { totalTokens: 25 } } }, require('../dist/pages/departments/qa.js'));
  assert.equal(row.done, false);
  assert.equal(row.displayTurn, null);
  assert.equal(row.displayText, '');
  assert.equal(row.rawModelText.includes('权益部'), true);
  assert.equal(row.cloudElapsedMs, 80000);
  assert.equal(row.clientElapsedMs, 75000);
  assert.equal(row.usage.totalTokens, 25);
  assert.equal(row.execution, 'client_timeout');
  assert.ok(row.failureMessage);
});

test('采集90秒仍无回调按产品75秒超时重放，原始云耗时和费用保持未知', async () => {
  const clock = [0, 90001];
  const state = await evaluator.cloudRequest({ evaluate: async (_fn, payload) => payload ? 'started' : { done: false } }, {}, { now: () => clock.shift(), pause: async () => {} });
  const row = { q: '通用测试', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(row, state, require('../dist/pages/departments/qa.js'));
  assert.equal(row.execution, 'client_timeout');
  assert.equal(row.clientElapsedMs, 75000);
  assert.equal(row.clientElapsedSource, 'product_timeout_contract_replay');
  assert.equal(row.cloudElapsedMs, null);
  assert.equal(row.usage, null);
  assert.equal(row.displayTurn, null);
});

test('部门首评：每题按 expectedDepartmentId 发起，报告标明部门限定口径', () => {
  withBank(bank => {
    bank.questions[0].expectedDepartmentId = 'young-volunteers';
    bank.questions[0].sourceRefs = [{ departmentId: 'young-volunteers', field: 'unitNote', value: '设主席团及职能部门 4 个，建有“红小荔”志愿服务队。' }];
  }, file => {
    const result = spawnSync(process.execPath, ['scripts/eval-department-cloud.cjs', '--plan', `--questions=${file}`], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.departmentScoped, true);
    assert.match(report.departmentScopeNote, /expectedDepartmentId/u);
    assert.match(report.proofBoundary, /部门限定/u);
    assert.equal(report.rows[0].event.departmentId, 'young-volunteers');
    assert.equal(report.rows[1].event.departmentId, 'student-union');
    for (const row of report.rows) assert.equal(row.event.departmentId, row.expectedDepartmentId);
  });
});

test('部门问答事件：不传部门 id 时仍不写 departmentId 键，旧事件形状逐字节不变', () => {
  const qa = require('../dist/pages/departments/qa.js');
  const history = () => [{ role: 'user', text: '校学生会最近有什么活动？' }];
  for (const event of [qa.qaChatEvent(history()), qa.qaChatEvent(history(), '')]) {
    assert.equal('departmentId' in event, false, '旧调用方的事件形状必须不变');
    assert.equal(event.feature, 'department-qa');
    assert.equal(event.action, 'chat');
  }
  assert.equal(qa.qaChatEvent(history(), 'student-union').departmentId, 'student-union');
});

test('追问结果落盘分层耗时、截断与阶段；超时或传输失败保留未知而不是0', () => {
  const qa = require('../dist/pages/departments/qa.js');
  const timings = { modelMs: 2800, inputSafetyMs: 40, outputSafetyMs: 60, citationMs: 12, accountingMs: 30, modelNetworkMs: 2700 };
  const row = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(row, { elapsedMs: 3200, result: { ok: true, text: '回答', safety: { checked: true }, elapsedMs: 3000, timings, truncated: true, stage: '' } }, qa);
  assert.deepEqual(row.serverTimings, timings);
  assert.equal(row.truncated, true);
  assert.equal(row.stage, '');
  assert.equal(row.serverElapsedMs, 3000);

  const failed = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(failed, { elapsedMs: 900, result: { ok: false, failureClass: 'model_error', message: '模型失败', stage: 'model' } }, qa);
  assert.equal(failed.serverTimings, null);
  assert.equal(failed.truncated, false);
  assert.equal(failed.stage, 'model');

  const broken = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(broken, { error: 'bridge failure', elapsedMs: null }, qa);
  assert.equal(broken.serverTimings, null);
  assert.equal(broken.truncated, false);
  assert.equal(broken.stage, '');
});

test('分层耗时分位数按最近秩法计算，只统计真实返回的成功行', () => {
  const rows = [
    { done: true, result: { ok: true }, clientElapsedMs: 100, serverElapsedMs: 90, serverTimings: { modelMs: 60, citationMs: 5 } },
    { done: true, result: { ok: true }, clientElapsedMs: 200, serverElapsedMs: 180, serverTimings: { modelMs: 150 } },
    { done: true, result: { ok: true }, clientElapsedMs: 300, serverElapsedMs: 250, serverTimings: { modelMs: 200, accountingMs: 3 } },
    { done: true, result: { ok: true }, clientElapsedMs: 400, serverElapsedMs: 380, serverTimings: null },
    { done: false, result: { ok: false, failureClass: 'model_error' }, clientElapsedMs: 5000, serverElapsedMs: 4900, serverTimings: { modelMs: 4000 } },
    { done: false, result: null, clientElapsedMs: null, serverElapsedMs: null, serverTimings: null },
  ];
  const summary = evaluator.summarizeLatency(rows);
  assert.equal(summary.sampleRows, 4);
  assert.deepEqual(summary.clientElapsedMs, { n: 4, p50: 200, p95: 400, max: 400 });
  assert.deepEqual(summary.serverElapsedMs, { n: 4, p50: 180, p95: 380, max: 380 });
  assert.deepEqual(summary.timings.modelMs, { n: 3, p50: 150, p95: 200 });
  assert.deepEqual(summary.timings.citationMs, { n: 1, p50: 5, p95: 5 });
  assert.deepEqual(summary.timings.accountingMs, { n: 1, p50: 3, p95: 3 });
  assert.equal(summary.timings.modelMs.p95, 200, '只失败行的4000ms不得抬高分层耗时');
});

test('分层耗时没有成功样本时保留未知，不填0', () => {
  const empty = { n: 0, p50: null, p95: null, max: null };
  const noSample = evaluator.summarizeLatency([
    { done: false, result: null, clientElapsedMs: null, serverElapsedMs: null, serverTimings: null },
    { done: false, result: { ok: false }, clientElapsedMs: 75000, serverElapsedMs: 74000, serverTimings: { modelMs: 60000 } },
  ]);
  assert.equal(noSample.sampleRows, 0);
  assert.deepEqual(noSample.clientElapsedMs, empty);
  assert.deepEqual(noSample.serverElapsedMs, empty);
  assert.deepEqual(noSample.transportMs, empty, '没有成功返回行时传输耗时记未知');
  assert.deepEqual(noSample.timings, {});
  // 新增传输层后整体结构多了 transportMs 与 layerNote；其余字段与口径保持原样。
  const none = evaluator.summarizeLatency([]);
  assert.deepEqual({ ...none, layerNote: null }, { sampleRows: 0, clientElapsedMs: empty, serverElapsedMs: empty, transportMs: empty, timings: {}, layerNote: null });
});

/** 传输耗时只对成功返回行有意义：两个耗时都有限非负时取差值，倒挂按 0 处理。 */
test('部门云端评测记录传输耗时：成功返回行取客户端与服务端之差，缺失或倒挂不填假数', () => {
  const qa = require('../dist/pages/departments/qa.js');
  const ok = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(ok, { elapsedMs: 3200, result: { ok: true, text: '回答', safety: { checked: true }, elapsedMs: 3000, timings: { safetyNetworkMs: 300, modelNetworkMs: 2400 } } }, qa);
  assert.equal(ok.transportMs, 200);
  assert.equal(ok.clientElapsedMs, 3200);
  assert.equal(ok.serverElapsedMs, 3000);

  const reversed = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(reversed, { elapsedMs: 2900, result: { ok: true, text: '回答', safety: { checked: true }, elapsedMs: 3000 } }, qa);
  assert.equal(reversed.transportMs, 0, '客户端比服务端还短时 clamp 到 0，不记负数');

  const noServer = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(noServer, { elapsedMs: 3100, result: { ok: false, failureClass: 'model_error', message: '模型失败' } }, qa);
  assert.equal(noServer.transportMs, null, '服务端没有 elapsedMs 时保留未知');

  const failed = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(failed, { error: 'bridge failure', elapsedMs: null }, qa);
  assert.equal(failed.transportMs, null);

  assert.equal(evaluator.transportMsOf(3200, 3000), 200);
  assert.equal(evaluator.transportMsOf(2900, 3000), 0);
  assert.equal(evaluator.transportMsOf(null, 3000), null);
  assert.equal(evaluator.transportMsOf(3200, undefined), null);
});

/** 超时行的 clientElapsedMs 是产品超时契约重放的 75000ms，不是真实端到端，不能算传输样本。 */
test('超时重放行不算传输样本：传输耗时记未知，分层汇总不把它计入 n', () => {
  const qa = require('../dist/pages/departments/qa.js');
  const timedOut = { q: '校学生会近期动态？', expectedDepartmentId: 'student-union' };
  evaluator.applyResult(timedOut, { elapsedMs: 80000, result: { ok: true, text: '晚到回答', safety: { checked: true }, elapsedMs: 79000 } }, qa);
  assert.equal(timedOut.execution, 'client_timeout');
  assert.equal(timedOut.transportMs, null);

  const summary = evaluator.summarizeLatency([
    { done: true, result: { ok: true }, clientElapsedMs: 3200, serverElapsedMs: 3000, serverTimings: { safetyNetworkMs: 300, modelNetworkMs: 2400 } },
    { done: true, result: { ok: true }, clientElapsedMs: 5400, serverElapsedMs: 5000, serverTimings: { safetyNetworkMs: 200, modelNetworkMs: 4600 } },
    { done: true, result: { ok: true }, clientElapsedMs: 1000, serverElapsedMs: 1000, serverTimings: null },
    { done: false, result: null, clientElapsedMs: 75000, serverElapsedMs: null, serverTimings: null },
  ]);
  assert.equal(summary.sampleRows, 3);
  assert.deepEqual(summary.transportMs, { n: 3, p50: 200, p95: 400, max: 400 });
  assert.match(summary.layerNote, /transportMs/u);
  assert.match(summary.layerNote, /elapsedMs/u);
  assert.match(summary.layerNote, /不相加/u);
});

test('部门分层汇总没有成功样本时传输耗时与分位数记未知而不是 0', () => {
  const empty = { n: 0, p50: null, p95: null, max: null };
  const none = evaluator.summarizeLatency([
    { done: false, result: null, clientElapsedMs: null, serverElapsedMs: null, serverTimings: null },
    { done: false, result: { ok: false }, clientElapsedMs: 75000, serverElapsedMs: 74000, serverTimings: { modelNetworkMs: 60000 } },
  ]);
  assert.equal(none.sampleRows, 0);
  assert.deepEqual(none.transportMs, empty);
  assert.match(none.layerNote, /成功返回/u);
});

/**
 * 第一轮 2026-11-28 冻结题集（真实文件）里的旧 kind 标签：
 * f10/f11 是 "missing"、f13 是 "unsupported"，冻结在允许集合收敛之前。
 * 题集不得改动，所以脚本把这两个标签并入允许集合并只做展示归一化。
 */
const roundOneBank = path.join(root, 'docs/evidence/national-2026-12/department-questions.json');

/**
 * 读真实第一轮题集，只摘掉 sourceSnapshotFile 指针后落到临时目录。
 * 该指针现在指向题库目录之外，与本脚本「来源快照必须与题库同目录」的校验冲突
 * （该校验早于题集冻结），不属于本轮 kind 缺陷；这里不解开它，也不改冻结文件。
 */
function withRoundOneBank(change, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'department-r1-'));
  const bank = JSON.parse(fs.readFileSync(roundOneBank, 'utf8'));
  delete bank.sourceSnapshotFile;
  delete bank.sourceSnapshotSha256;
  change?.(bank);
  const file = path.join(folder, 'department-questions.json');
  fs.writeFileSync(file, JSON.stringify(bank));
  try {
    run(file, bank);
  } finally {
    assert.equal(path.dirname(path.resolve(folder)), path.resolve(os.tmpdir()));
    assert.match(path.basename(folder), /^department-r1-/u);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('第一轮冻结题集的旧 kind 标签可被读入，题集对象不被就地改写', () => {
  const departments = require('../dist/services/departments.js').departments;
  withRoundOneBank(null, (file, raw) => {
    const bank = evaluator.loadBank(file, true, departments);
    assert.equal(bank.questions.length, 14, '第一轮 14 题应可全部读入');
    const byId = Object.fromEntries(bank.questions.map(q => [q.id, q]));
    assert.equal(byId.f10.kind, 'missing', '题集里的原始 kind 不得被就地改写');
    assert.equal(byId.f11.kind, 'missing');
    assert.equal(byId.f13.kind, 'unsupported');
    assert.equal(evaluator.normalizedKind(byId.f10.kind), 'detail_missing');
    assert.equal(evaluator.normalizedKind(byId.f11.kind), 'detail_missing');
    assert.equal(evaluator.normalizedKind(byId.f13.kind), 'unsupported');
    assert.deepEqual(evaluator.LEGACY_KIND_ALIASES, { missing: 'detail_missing', unsupported: 'unsupported' });
    assert.deepEqual(raw.questions.map(q => q.kind), bank.questions.map(q => q.kind), '内存中的题集对象应与磁盘一致');
  });
});

test('报告行保留原始 kind，只追加 normalizedKind 派生字段', () => {
  const departments = require('../dist/services/departments.js').departments;
  withRoundOneBank(null, file => {
    const report = evaluator.createReport({ questions: file, out: 'artifacts/department-rag/unused.json', blockedReason: '', maxCalls: 0, plan: true, budget: '', cloudManifest: '' });
    assert.equal(report.rows.length, 14);
    const byId = Object.fromEntries(report.rows.map(r => [r.id, r]));
    assert.equal(byId.f10.kind, 'missing');
    assert.equal(byId.f10.normalizedKind, 'detail_missing');
    assert.equal(byId.f11.normalizedKind, 'detail_missing');
    assert.equal(byId.f13.kind, 'unsupported');
    assert.equal(byId.f13.normalizedKind, 'unsupported');
    for (const row of report.rows) {
      if (row.kind === 'missing' || row.kind === 'unsupported') continue;
      assert.equal(row.normalizedKind, row.kind, '新集合的 kind 归一化后保持不变');
      assert.ok(departments.some(d => d.id === row.expectedDepartmentId));
    }
  });
});

test('旧标签只是别名，非法 kind 仍在预检阶段拒绝', () => {
  const departments = require('../dist/services/departments.js').departments;
  withRoundOneBank(bank => { bank.questions[0].kind = 'totally_wrong'; }, file => {
    assert.throws(() => evaluator.loadBank(file, true, departments), /类型或预期无效/u);
  });
});

/**
 * 来源快照不再要求与题库同目录：第一轮冻结题集指向 ../fresh-quality-2026-10-30/department-source.json，
 * 文件真实存在且仍在 docs/evidence 内，只是跨目录。以下四类覆盖新规则的正反两面。
 */
const roundTwoBank = path.join(root, 'docs/evidence/national-2026-12-round2-20261130/department-questions.json');

test('第一轮冻结题集按真实路径直接读入：跨目录来源快照可读，无校验和单独标记为未核字节', () => {
  const departments = require('../dist/services/departments.js').departments;
  const bank = evaluator.loadBank(roundOneBank, true, departments);
  assert.equal(bank.questions.length, 14);
  assert.equal(bank.sourceSnapshotFile, '../fresh-quality-2026-10-30/department-source.json');
  assert.equal(bank.sourceSnapshotSha256, null, '题集没写校验和时报告字段为 null，不冒充已核');
  assert.equal(bank.sourceSnapshotIntegrity, 'unverified_no_checksum');
  assert.equal(bank.questions[0].kind, 'base', '题集对象不被就地改写');
});

test('第二轮冻结题集按真实路径直接读入：12 题且来源快照字节已按声明校验和核对', () => {
  const departments = require('../dist/services/departments.js').departments;
  const bank = evaluator.loadBank(roundTwoBank, true, departments);
  assert.equal(bank.questions.length, 12);
  assert.equal(bank.sourceSnapshotFile, 'department-source.json');
  assert.match(bank.sourceSnapshotSha256, /^[0-9a-f]{64}$/u);
  assert.equal(bank.sourceSnapshotIntegrity, 'verified_sha256');
});

test('来源快照逃出 docs/evidence 时拒绝，即便目标文件真实存在可读', () => {
  const departments = require('../dist/services/departments.js').departments;
  const folder = fs.mkdtempSync(path.join(root, 'tmp-department-snapshot-'));
  try {
    const bank = JSON.parse(fs.readFileSync(roundOneBank, 'utf8'));
    bank.sourceSnapshotFile = '../package.json';
    delete bank.sourceSnapshotSha256;
    const file = path.join(folder, 'department-questions.json');
    fs.writeFileSync(file, JSON.stringify(bank));
    assert.ok(fs.existsSync(path.join(root, 'package.json')), '逃逸目标确实存在，拒绝只能来自位置约束');
    assert.throws(() => evaluator.loadBank(file, true, departments), /docs\/evidence/u);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('来源快照校验和与文件字节不符时拒绝，不降级为警告', () => {
  const departments = require('../dist/services/departments.js').departments;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'department-snapshot-'));
  try {
    fs.copyFileSync(path.join(root, 'docs/evidence/national-2026-12-round2-20261130/department-source.json'), path.join(folder, 'department-source.json'));
    const bank = JSON.parse(fs.readFileSync(roundTwoBank, 'utf8'));
    bank.sourceSnapshotSha256 = '0'.repeat(64);
    const file = path.join(folder, 'department-questions.json');
    fs.writeFileSync(file, JSON.stringify(bank));
    assert.throws(() => evaluator.loadBank(file, true, departments), /快照哈希/u);
    bank.sourceSnapshotSha256 = createHash('sha256').update(fs.readFileSync(path.join(folder, 'department-source.json'))).digest('hex');
    fs.writeFileSync(file, JSON.stringify(bank));
    assert.throws(() => evaluator.loadBank(file, true, departments), /docs\/evidence/u, '哈希虽对，位置仍在 docs/evidence 外，照样拒绝');
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

