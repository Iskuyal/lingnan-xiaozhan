/**
 * D4 评测口径的回归测试。
 *
 * 评测脚本本身也要有护栏:阶段一的问题是「不隔离 → negative-01 召回别的案例的帖子」,
 * 以及「固定账号 → 撞上生产日发布上限」。这两条都容易被以后「顺手简化」改回去,
 * 所以在这里锁住:
 * - 按案例隔离后,negative 案例的候选数必须是 0;
 * - 每个案例的候选只可能来自本案例(跨案例泄漏即失败);
 * - 限额复核用例必须真的拒绝第 DAILY_POST_LIMIT + 1 条;
 * - 负样本漏入为 0、正例召回齐全。
 *
 * 做法:直接跑脚本,读它落盘的 artifacts/lost-found/recall.json 做断言——这样断言的是
 * 「实际产出」,不是脚本内部实现。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REPORT = path.join(ROOT, 'artifacts', 'lost-found', 'recall.json');

function runEval() {
  const result = spawnSync(process.execPath, ['scripts/eval-lost-found.cjs', 'recall'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
  });
  return result;
}

test('评测按案例隔离:negative 案例候选为 0,负样本不漏入', () => {
  const run = runEval();
  assert.equal(run.status, 0, `评测应以 0 退出:\n${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));

  assert.equal(report.isolation, 'per-case-db', '必须声明按案例隔离');
  const negative = report.rows.find((row) => row.id === 'negative-01');
  assert.ok(negative !== undefined, '报告里应有 negative-01');
  assert.equal(negative.candidateCount, 0, '隔离后 negative-01 的候选必须是 0(阶段一的 1 条来自别的案例)');
  assert.equal(negative.noCandidateOk, true);
  assert.equal(negative.negativesLeaked, 0, '明确负样本一条都不能漏进候选');
  assert.equal(report.summary.negativesLeaked, 0);
});

test('评测按案例隔离:候选只来自本案例,没有跨案例泄漏', () => {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
  for (const row of report.rows) {
    if (row.candidateCount === null) continue;
    const ownTotal = (row.expectedRanks ?? []).length + (row.distractorRanks ?? []).length + (row.negativesTotal ?? 0);
    assert.ok(
      row.candidateCount <= ownTotal,
      `${row.id}: 候选 ${row.candidateCount} 条多于本案例候选总数 ${ownTotal},说明读到了别的案例的帖子`,
    );
  }
});

test('评测保留业务限额:第 11 条被拒,且样本入库没撞上限', () => {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
  assert.equal(report.limitHits, 0, '样本组织方式不应触发限额(超出就派生账号)');
  assert.equal(report.limitCheck.limit, 10, '限额值必须与 posts.ts 的 DAILY_POST_LIMIT 一致');
  assert.equal(report.limitCheck.rejectedAt, 11, '同账号第 11 条必须被拒');
});

test('评测报告四类指标齐全:正例召回、干扰排名、无候选、负样本漏入', () => {
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
  assert.ok(report.summary.recallable >= 3, '可答题至少有 3 个正例案例');
  assert.equal(report.summary.recallAt1, report.summary.recallable, '规则阶段正例应全部进 top-1');
  assert.equal(report.summary.recallAt3, report.summary.recallable);
  assert.equal(report.summary.recallAt5, report.summary.recallable);
  assert.equal(report.summary.noCandidateOk, report.summary.noCandidateCases, '无候选样本应全部判对');

  const distractor = report.rows.find((row) => row.id === 'distractor-01');
  assert.ok(distractor !== undefined);
  assert.deepEqual(distractor.expectedRanks, [1], '正例应排第 1');
  assert.deepEqual(distractor.distractorRanks, [2], '干扰应排在正例之后');
  assert.equal(distractor.distractorsAheadOfExpected, 0, '干扰不得排在正例之前');
});
