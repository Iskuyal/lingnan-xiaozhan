const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  parseArgs, loadScene, buildEvent, selectQuestions, round2StopReason, round2UsageErrors, machineVerdict,
} = require('../scripts/eval-national-questions.cjs');

test('第二轮：三场景完全隔离，默认第一轮不变，计划在离线进程中构造实际事件', () => {
  assert.equal(loadScene('department').questions.length, 14);
  for (const [scene, count] of Object.entries({ department: 12, advancement: 10, timetable: 12 })) {
    const loaded = loadScene(scene, 2);
    assert.match(loaded.bank.datasetId, /20261130-g$/);
    assert.equal(loaded.budget.maxCloudCalls, count);
    for (const part of ['bank', 'budget', 'source', 'usage']) {
      assert.match(loaded.files[part], /national-2026-12-round2-20261130/);
    }
    const child = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/eval-national-questions.cjs'),
      '--round=2', '--scene=' + scene, '--plan'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(child.status, 0, child.stderr);
    const plan = JSON.parse(child.stdout);
    assert.equal(plan.callsPlanned, count);
    assert.equal(plan.callsMade, 0);
    assert.equal(plan.round, 2);
    assert.equal(plan.datasetId, loaded.bank.datasetId);
    assert.equal(plan.ids.length, count);
    assert.equal(plan.gates.length, scene === 'advancement' ? 4 : 0);
    assert.ok(plan.ids.every(id => !id.startsWith('g')));
    assert.match(plan.output, /national-round2/);
    if (scene === 'advancement') {
      assert.equal(plan.maxTokens, 600);
      assert.equal(plan.gates.every(item => item.cloudCalled === false), true);
      assert.equal(plan.productRetrieval.length, 10);
    }
  }
});

test('第二轮：必须明示计划或执行，选题不能空跑、重复、误选守门或越轮输出', () => {
  for (const args of [[], ['--run','--plan'], ['--round=3','--plan'], ['--only=','--plan'],
    ['--plan','--round=2','--out=national-advancement-first-eval.json'], ['--plan','--pace=NaN']]) {
    assert.throws(() => parseArgs(['--scene=advancement', ...args]));
  }
  const loaded = loadScene('advancement', 2);
  assert.deepEqual(selectQuestions(loaded, ['f02']).map(q=>q.id), ['f02']);
  for (const ids of [['g01'],['missing'],['f02','f02'],['f03','g03']]) {
    assert.throws(() => selectQuestions(loaded, ids));
  }
});

test('第二轮：冻结段落给定实验用 600，删除拒答不能冒充冻结删除提案通过', () => {
  const a = loadScene('advancement', 2);
  const event = buildEvent('advancement', a.questions[0], a);
  assert.equal(event.maxTokens, 600);
  assert.deepEqual(event.passageIds, ['gd-zsb-2026#bonus']);
  assert.equal(event.scope.category, a.corpus.documents.find(doc => doc.id === 'gd-zsb-2026').category);
  const t = loadScene('timetable', 2);
  const question = t.questions.find(q => q.id === 't07');
  const result = {ok:true, text:JSON.stringify({kind:'out_of_scope',message:'不支持删除'})};
  assert.equal(machineVerdict('timetable', question, result, t.fixture, 2).passed, false);
  assert.equal(machineVerdict('timetable', question, result, t.fixture).passed, true);
});

test('第二轮：快照必须是本月当日真实用量，不能混用第一轮或缺额快照', () => {
  const valid = {ok:true, action:'usage',usageSummary:{month:'2026-12',costYuan:0.02,capYuan:50,exceeded:false,warn:false},userDailyLimit:{day:'2026-12-18',remaining:34}};
  const check = value => round2UsageErrors(value, '2026-12-18', 12, 0.05);
  assert.deepEqual(check(valid), []);
  for(const patch of [{action:'chat'}, {usageSummary:null}, {userDailyLimit:{remaining:20}},
    {usageSummary:{...valid.usageSummary,month:'2026-11'}},
    {usageSummary:{...valid.usageSummary,costYuan:49.99}}, {userDailyLimit:{day:'2026-12-18',remaining:11}}]) {
    assert.ok(check({...valid,...patch}).length);
  }
});

test('第二轮：遇审核、记账、未知费用、费用上限立即停止，未知不按零元', () => {
  const ok = {ok:true, safety:{checked:true},usage:{costYuan:0.01,usageUnknown:false}};
  assert.equal(round2StopReason(ok, 0.01, 0.05), '');
  assert.equal(round2StopReason(ok, 0.04, 0.05), 'budget_reached');
  for (const patch of [{safety:null},{safety:{checked:false}}, {usage:null},{usage:{costYuan:-1}},
    {usage:{costYuan:0,usageUnknown:true}}, {failureClass:'accounting_failed'}, {warnings:['记账失败']}]) {
    assert.ok(round2StopReason({...ok,...patch}, 0, 0.05));
  }
});
test('第二轮：场景执行前登记须可区分轮次和场景，留档基线不能冒充执行快照', () => {
  const { sessionErrors } = require('../scripts/eval-national-questions.cjs');
  const common = {round:2, scene:'department', capturedAt:'2026-12-18T05:11:00Z'};
  const check = value => sessionErrors(value,'department','2026-12-18T04:54:12.271Z',Date.parse('2026-12-18T05:12:00Z'));
  assert.deepEqual(check(common), []);
  for (const patch of [{round:1},{scene:'timetable'},{capturedAt:''},{capturedAt:'2026-12-18T04:54:12.271Z'},
    {capturedAt:'2026-12-18T06:11:00Z'}]) assert.ok(check({...common,...patch}).length);
  assert.throws(()=>parseArgs(['--scene=timetable','--plan','--out=artifacts/verify/national-round2/timetable/result.json']));
});
test('取消升学 8 秒硬线后长耗时只记录，不掩盖守门、引用和停止失败', () => {
  const { resultExitCode } = require('../scripts/eval-national-questions.cjs');
  const report = {round:2, scene:'advancement', callsOk:10, callsPlanned:10, latency:{wallWithin8s:0,wallP95Ms:24100},
    machineJudge:{judged:10,passed:10},plan:{gates:[{local:'refuse',expected:'refuse'}]}};
  assert.equal(resultExitCode(report),0);
  assert.equal(resultExitCode({...report,latency:{wallWithin8s:null}}),0);
  assert.equal(resultExitCode({...report,plan:{gates:[{local:'answer',expected:'refuse'}]}}),2);
  assert.equal(resultExitCode({...report,machineJudge:{judged:10,passed:9}}),2);
  assert.equal(resultExitCode({...report,stoppedReason:'safety_unconfirmed'}),4);
});

test('第二轮：无令牌的真实执行入口只返回阻断报告，不启动连接或写执行文件', () => {
  const child = spawnSync(process.execPath, [
    path.resolve(__dirname, '../scripts/eval-national-questions.cjs'),
    '--round=2', '--scene=department', '--run',
  ], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(child.status, 3, child.stderr);
  const blocked = JSON.parse(child.stderr);
  assert.equal(blocked.conclusion, 'blocked');
  assert.equal(blocked.callsMade, 0);
  assert.ok(blocked.blockers.some(reason => reason.includes('WECHAT_DEVTOOLS_CLI_TOKEN')));
  assert.equal(child.stdout, '');
});

test('第二轮课表查询仅检查协议和必要条件，明显矛盾不能通过，语义分始终留空', () => {
  const { questions, fixture } = loadScene('timetable', 2);
  const check = (id, message, kind = 'query', round = 2) => machineVerdict('timetable',
    questions.find(q => q.id === id), { ok: true, text: JSON.stringify({ kind, message }) }, fixture, round);
  for (const [id, message] of [
    ['t01', '没有课'], ['t01', '高等数学'], ['t02', '只有大学英语'],
    ['t03', '大学英语共100学分'], ['t04', '大学英语第1-16周'],
    ['t03', fixture.courses.map(c => c.name).join('、') + '共134学分'],
  ]) {
    const verdict = check(id, message);
    assert.equal(verdict.passed, false, message);
    assert.equal(verdict.judged, 'query_protocol');
    assert.equal(verdict.semanticScore, null);
  }
  const valid = check('t03', fixture.courses.map(c => c.name + c.credits).join('、') + '合计34学分');
  assert.equal(valid.passed, true);
  assert.equal(valid.judged, 'query_protocol');
  assert.equal(valid.semanticScore, null);
  assert.equal(check('t01', '大学英语', 'clarify').passed, false);
  assert.equal(check('t01', '没有课', 'query', 1).judged, 'fixture_consistency');
  assert.equal(check('t01', '没有课', 'query', 1).passed, true);
});
