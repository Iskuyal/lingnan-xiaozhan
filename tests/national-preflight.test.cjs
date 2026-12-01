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

const REPO_ROOT = path.resolve(__dirname, '..');
const ROUND1 = 'national-2026-12';
const ROUND2 = 'national-2026-12-round2-20261130';

/** 把两批证据复制到临时根目录，返回 { root, cleanup }；改动只发生在副本上。 */
function makeTempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'national-preflight-'));
  // 整棵 docs/evidence 一起复制：第一批的题集文件用 ../fresh-quality-2026-10-30/ 相对路径引用来源快照。
  fs.cpSync(path.join(REPO_ROOT, 'docs/evidence'), path.join(root, 'docs/evidence'), { recursive: true });
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function editJson(root, dir, file, mutate) {
  const target = path.join(root, 'docs/evidence', dir, file);
  const data = JSON.parse(fs.readFileSync(target, 'utf8'));
  mutate(data);
  fs.writeFileSync(target, JSON.stringify(data, null, 2));
}

/**
 * 造一个只含国赛证据目录的临时 root，并把第一批三份 usage 快照替换成给定内容。
 * 这样断言不依赖仓库当前登记状态（快照会随真实回填在 BLOCKED ↔ READY 之间变化）。
 */
function tempRootWithSnapshots(snapshotByFile, { readyRound2 = false } = {}) {
  const { root } = makeTempRoot();
  const dir = path.join(root, 'docs/evidence', ROUND1);
  for (const [name, content] of Object.entries(snapshotByFile)) {
    if (content === null) fs.rmSync(path.join(dir, name), { force: true });
    else fs.writeFileSync(path.join(dir, name), content);
  }
  if (readyRound2) {
    const ready = snapshotByFile['usage-before-department.json'];
    const r2File = `docs/evidence/${ROUND2}/usage-before-ready.json`;
    fs.writeFileSync(path.join(root, r2File), ready);
    for (const file of ['department-budget.json', 'advancement-budget.json', 'timetable-budget.json']) {
      editJson(root, ROUND2, file, (budget) => { budget.usageSnapshot = r2File; });
    }
  }
  return root;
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
  }, { readyRound2: true });
  const report = preflight.runPreflight({ root, staticOnly: false, env: { WECHAT_DEVTOOLS_CLI_TOKEN: 'x' } });
  assert.equal(report.ok, true, report.errors.join('; '));
});

test('国赛预检(两批):第二批预算与题数不符时报错带 round2 前缀', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    editJson(root, ROUND2, 'department-budget.json', (budget) => { budget.maxCloudCalls = 15; });
    const report = preflight.runPreflight({ root, staticOnly: true, env: {} });
    assert.equal(report.ok, false);
    assert.ok(
      report.errors.some((error) => error.startsWith('round2/') && error.includes('maxCloudCalls=15')),
      report.errors.join('; '),
    );
    assert.ok(!report.errors.some((error) => error.startsWith('round1/')), report.errors.join('; '));
    assert.equal(report.batches.length, 2);
    assert.equal(report.batches[0].dir, ROUND1);
    assert.equal(report.batches[1].dir, ROUND2);
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):第二批文件缺失时报错点名具体文件，不静默跳过', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    fs.rmSync(path.join(root, 'docs/evidence', ROUND2, 'timetable-budget.json'));
    const report = preflight.runPreflight({ root, staticOnly: true, env: {} });
    assert.equal(report.ok, false);
    assert.ok(
      report.errors.some((error) => error.startsWith('round2/')
        && error.includes('timetable-budget.json')
        && error.includes(ROUND2)),
      report.errors.join('; '),
    );
    assert.equal(report.batches[1].summary, null);
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):usageSnapshot 是占位文本时，静态通过、严格失败（两批同口径）', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    const placeholder = '待执行前登记（docs/evidence/<批次>/usage-before-<场景>.json）';
    for (const dir of [ROUND1, ROUND2]) {
      for (const file of ['department-budget.json', 'advancement-budget.json', 'timetable-budget.json']) {
        editJson(root, dir, file, (budget) => { budget.usageSnapshot = placeholder; });
      }
    }

    const staticReport = preflight.runPreflight({ root, staticOnly: true, env: {} });
    assert.equal(staticReport.ok, true, staticReport.errors.join('; '));

    // 凭证齐全，只让 usageSnapshot 占位成为唯一差异。
    const strictReport = preflight.runPreflight({ root, env: { WECHAT_DEVTOOLS_CLI_TOKEN: 'x' } });
    assert.equal(strictReport.ok, false);
    for (const label of ['round1/', 'round2/']) {
      assert.ok(
        strictReport.errors.some((error) => error.startsWith(label)
          && error.includes('usageSnapshot')
          && error.includes('占位文本')),
        strictReport.errors.join('; '),
      );
    }
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):严格模式凭证缺失只汇总成一条全局错误', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    for (const dir of [ROUND1, ROUND2]) {
      for (const file of ['department-budget.json', 'advancement-budget.json', 'timetable-budget.json']) {
        editJson(root, dir, file, (budget) => { budget.usageSnapshot = '已登记：真实调用 0 次，成本 0 元'; });
      }
    }
    const report = preflight.runPreflight({ root, env: {} });
    assert.equal(report.ok, false);
    const credentialErrors = report.errors.filter((error) => error.includes('凭证缺失'));
    assert.equal(credentialErrors.length, 1, report.errors.join('; '));
    assert.equal(credentialErrors[0], '凭证缺失：需要 WECHAT_DEVTOOLS_CLI_TOKEN 或 TCB_ENV_ID+TCB_SECRET_ID+TCB_SECRET_KEY');
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):导出面 BATCHES 顺序固定，validateBatch 可独立调用', () => {
  assert.equal(preflight.BATCHES.length, 2);
  assert.deepEqual(preflight.BATCHES, [ROUND1, ROUND2]);

  const first = preflight.validateBatch(ROUND1, { strict: false });
  assert.deepEqual(first.errors, []);
  assert.ok(first.dir.endsWith(path.join('docs', 'evidence', ROUND1)));
  assert.deepEqual(first.warnings, []);
  assert.equal(first.summary.department, 14);
  assert.equal(first.summary.advancementFacts, 10);
  assert.equal(first.summary.advancementGates, 4);
  assert.equal(first.summary.timetable, 12);
  assert.equal(first.summary.fixtureCourses, 13);

  const second = preflight.validateBatch(ROUND2, { strict: false });
  assert.deepEqual(second.errors, []);
  assert.equal(second.summary.department, 12);
  assert.equal(second.summary.advancementFacts, 10);
  assert.equal(second.summary.advancementGates, 4);
  assert.equal(second.summary.timetable, 12);
  assert.equal(second.summary.fixtureCourses, 13);
  const keys = Object.keys(second);
  assert.deepEqual(keys.sort(), ['dir', 'errors', 'summary', 'warnings']);

  const missing = preflight.validateBatch('national-2026-12-not-exist', { strict: false });
  assert.equal(missing.summary, null);
  assert.ok(missing.errors[0].includes('national-2026-12-not-exist'), missing.errors.join('; '));
});

test('国赛预检(两批):runPreflight 顶层 summary 仍取第一批，另附 batches', () => {
  const report = preflight.runPreflight({ staticOnly: true, env: {} });
  assert.equal(report.ok, true, report.errors.join('; '));
  assert.deepEqual(Object.keys(report.summary).sort(), [
    'advancementFacts', 'advancementGates', 'department', 'fixtureCourses', 'staticOnly', 'timetable',
  ]);
  assert.deepEqual(report.batches.map((batch) => batch.dir), [ROUND1, ROUND2]);
  assert.equal(report.summary.department, 14);
  assert.equal(report.batches[0].summary.department, 14);
  assert.equal(report.batches[1].summary.department, 12);
});

test('国赛预检(两批):第二批题干漏写必需定位文字时报错，带 round2 前缀与题号', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    editJson(root, ROUND2, 'timetable-assistant-questions.json', (bank) => {
      const t06 = bank.questions.find((question) => question.id === 't06');
      t06.question = '把形势与政策挪到别的时间，其他都不变。';
    });
    const report = preflight.runPreflight({ root, staticOnly: true, env: {} });
    assert.equal(report.ok, false);
    assert.ok(
      report.errors.some((error) => error.startsWith('round2/')
        && error.includes('t06')
        && error.includes('星期五第9-10节')),
      report.errors.join('; '),
    );
    assert.ok(!report.errors.some((error) => error.startsWith('round1/')), report.errors.join('; '));
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):第一批同样的漏字场景仍然报错（守卫是加回而不是挪走）', () => {
  const { root, cleanup } = makeTempRoot();
  try {
    editJson(root, ROUND1, 'timetable-assistant-questions.json', (bank) => {
      const t05 = bank.questions.find((question) => question.id === 't05');
      t05.question = '在周五下午加一节课，课程名高等数学，教师李老师，地点博雅楼B601，每周都上。';
    });
    const report = preflight.runPreflight({ root, staticOnly: true, env: {} });
    assert.equal(report.ok, false);
    assert.ok(
      report.errors.some((error) => error.startsWith('round1/')
        && error.includes('t05')
        && error.includes('星期五第9-10节')),
      report.errors.join('; '),
    );
    assert.ok(!report.errors.some((error) => error.startsWith('round2/')), report.errors.join('; '));
  } finally {
    cleanup();
  }
});

test('国赛预检(两批):批次在题面文字锚点表里没有条目时报错，不静默跳过', () => {
  const data = preflight.loadNationalEvidence();
  const errors = [];
  preflight.validateFixture(data, errors, 'national-2026-12-unregistered');
  assert.ok(errors.length > 0, '未登记的批次必须报错而不是放行');
  assert.ok(
    errors.some((error) => error.includes('national-2026-12-unregistered')
      && error.includes('未登记题面文字断言')),
    errors.join('; '),
  );
  // 对照：同一份数据、已登记的批次不产生任何 fixture 错误。
  const known = [];
  preflight.validateFixture(data, known, ROUND1);
  assert.deepEqual(known, []);
});
