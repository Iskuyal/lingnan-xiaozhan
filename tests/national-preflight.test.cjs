const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

/**
 * 造一个只含国赛证据目录的临时 root，并把三份 usage 快照替换成给定内容。
 * 这样断言不依赖仓库当前登记状态（快照会随真实回填在 BLOCKED ↔ READY 之间变化）。
 */
function tempRootWithSnapshots(snapshotByFile) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-'));
  fs.cpSync(
    path.resolve(__dirname, '../docs/evidence'),
    path.join(tempRoot, 'docs/evidence'),
    { recursive: true },
  );
  const dir = path.join(tempRoot, 'docs/evidence/national-2026-12');
  for (const [name, content] of Object.entries(snapshotByFile)) {
    if (content === null) fs.rmSync(path.join(dir, name), { force: true });
    else fs.writeFileSync(path.join(dir, name), content);
  }
  return tempRoot;
}

/** 三份占位快照：有文件、无真实 result。 */
const PLACEHOLDER_SNAPSHOTS = {
  'usage-before-department.json': JSON.stringify({ status: 'BLOCKED_NO_CREDENTIAL', result: null }),
  'usage-before-advancement.json': JSON.stringify({ status: 'BLOCKED_NO_CREDENTIAL', result: null }),
  'usage-before-timetable.json': JSON.stringify({ status: 'BLOCKED_NO_CREDENTIAL', result: null }),
};

test('国赛预检:用量快照只有路径、没有真实用量时严格预检不通过', () => {
  const root = tempRootWithSnapshots(PLACEHOLDER_SNAPSHOTS);
  const report = preflight.runPreflight({ root, staticOnly: false, env: { WECHAT_DEVTOOLS_CLI_TOKEN: 'x' } });
  assert.equal(report.ok, false);
  const snapshotErrors = report.errors.filter((error) => error.includes('usageSnapshot 尚无真实用量'));
  assert.equal(snapshotErrors.length, 3, report.errors.join('; '));
});

test('国赛预检:用量快照缺文件时报不存在，缺凭证另报', () => {
  const root = tempRootWithSnapshots({
    'usage-before-department.json': null,
    'usage-before-advancement.json': null,
    'usage-before-timetable.json': null,
  });
  const missing = preflight.runPreflight({ root, staticOnly: false, env: { WECHAT_DEVTOOLS_CLI_TOKEN: 'x' } });
  assert.equal(missing.ok, false);
  assert.equal(missing.errors.filter((error) => error.includes('不存在')).length, 3, missing.errors.join('; '));
  // 凭证齐全时不应报凭证缺失。
  assert.equal(missing.errors.some((error) => error.includes('凭证缺失')), false);

  const noCred = preflight.runPreflight({ root, staticOnly: false, env: {} });
  assert.ok(noCred.errors.some((error) => error.includes('凭证缺失')));
});

test('国赛预检:快照齐备且为当日有余量时严格预检通过', () => {
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const ready = JSON.stringify({
    status: 'READY',
    result: {
      ok: true,
      usageSummary: { month: '2026-11', calls: 94, costYuan: 0.02, capYuan: 50, exceeded: false },
      capWarning: '',
      userDailyLimit: { day: today, used: 0, limit: 60, remaining: 60 },
    },
  });
  const root = tempRootWithSnapshots({
    'usage-before-department.json': ready,
    'usage-before-advancement.json': ready,
    'usage-before-timetable.json': ready,
  });
  const report = preflight.runPreflight({ root, staticOnly: false, env: { WECHAT_DEVTOOLS_CLI_TOKEN: 'x' } });
  assert.equal(report.ok, true, report.errors.join('; '));
});
