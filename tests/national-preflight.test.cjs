const { test } = require('node:test');
const assert = require('node:assert/strict');
const preflight = require('../scripts/national-preflight.cjs');

test('国赛预检:三套题、预算与课表快照能通过静态校验', () => {
  const data = preflight.loadNationalEvidence();
  assert.equal(data.departmentQuestions.questions.length, 14);
  assert.equal(data.advancementQuestions.questions.filter((q) => q.type.startsWith('fact_')).length, 10);
  assert.equal(data.advancementQuestions.questions.filter((q) => q.type.startsWith('gate_')).length, 4);
  assert.equal(data.timetableQuestions.questions.length, 12);
  assert.equal(data.timetableFixture.courses.length, 13);
  assert.deepEqual(preflight.validateStatic(data), []);
});

test('国赛预检:重复题号会被拒绝', () => {
  const data = preflight.loadNationalEvidence();
  data.departmentQuestions.questions[1].id = data.departmentQuestions.questions[0].id;
  assert.ok(preflight.validateStatic(data).some((error) => error.includes('题目 id 重复')));
});

test('国赛预检:预算次数与题数不一致会被拒绝', () => {
  const data = preflight.loadNationalEvidence();
  data.timetableBudget.maxCloudCalls = 13;
  assert.ok(preflight.validateStatic(data).some((error) => error.includes('maxCloudCalls=13')));
});

test('国赛预检:课表快照缺关键课程会被拒绝', () => {
  const data = preflight.loadNationalEvidence();
  data.timetableFixture.courses = data.timetableFixture.courses.filter((course) => course.name !== '形势与政策');
  assert.ok(preflight.validateStatic(data).some((error) => error.includes('形势与政策')));
});

test('国赛预检:课表 t02/t05 用周五空档、t07 用周三有课格', () => {
  const data = preflight.loadNationalEvidence();
  const byId = new Map(data.timetableQuestions.questions.map((question) => [question.id, question.question]));
  assert.match(byId.get('t02'), /星期五第9-10节/u);
  assert.match(byId.get('t05'), /星期五第9-10节/u);
  assert.match(byId.get('t07'), /星期三第11-12节/u);
});

test('国赛预检:凭证缺失即不通过，任一凭证齐全才放行', () => {
  assert.equal(preflight.checkCredentials({}).ok, false);
  assert.equal(preflight.checkCredentials({ WECHAT_DEVTOOLS_CLI_TOKEN: 'x' }).ok, true);
  assert.equal(preflight.checkCredentials({ TCB_ENV_ID: 'e', TCB_SECRET_ID: 'i', TCB_SECRET_KEY: 'k' }).ok, true);
});

test('国赛预检:静态模式不要求凭证', () => {
  const report = preflight.runPreflight({ staticOnly: true, env: {} });
  assert.equal(report.ok, true, report.errors.join('; '));
});
