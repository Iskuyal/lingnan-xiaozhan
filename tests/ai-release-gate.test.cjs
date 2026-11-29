/**
 * `releaseGate`：维护者核对账目后清理记账闸门（先写红用例）。
 *
 * ## 为什么需要这个动作
 *
 * 2026-11-29 的真实故障：一次 `vision` 撞上云函数 60 秒硬顶被强制中断，
 * 记账已写入但闸门没来得及删，此后**所有收费动作**都返回
 * 「AI 记账闸门正在使用或待核对」。文档规定「不得未核账就删闸门」，
 * 但当时没有任何云端入口能做「核对 + 清理」——只能去控制台手工删文档。
 *
 * ## 契约（本文件即定义）
 *
 * - **仅维护者**（`AI_ADMIN_OPENIDS`）：与 `usage` 同口径（`assertAdmin` 用 `invalid_request`）；
 * - **先核对再清**：`ai_usage_records` 当月记录数必须 **不大于** 月度汇总的 `calls`
 *   （记录数 > 汇总说明有漏记，必须拒绝并让人先查账，不能顺手把闸门放掉）；
 * - **只删闸门文档**，不动月度汇总、不动明细；
 * - **不记账、不占闸门**：它本身是清理动作，若也走闸门就永远解不开；
 * - 没有闸门时返回 `released: false` 而不是报错（幂等，可安全重试）；
 * - 返回值不得包含 openid、`userKey` 或密钥。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHarness, currentMonth } = require('./ai-harness.cjs');

const ADMIN = 'openid-admin-release';
const STUDENT = 'openid-student-plain';

function monthlyFixture(month, overrides = {}) {
  return {
    [month]: {
      _id: month,
      month,
      calls: 10,
      failures: 2,
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      costYuan: 0.12,
      updatedAt: '2026-11-29T00:00:00.000Z',
      ...overrides,
    },
  };
}

function gateDoc(month) {
  return {
    [`accounting-gate:${month}`]: {
      _id: `accounting-gate:${month}`,
      requestId: 'req-stuck',
      createdAt: '2026-11-29T00:00:00.000Z',
    },
  };
}

/** 明细桩只接受运行期 push（harness 的 records 数组从空开始）。 */
function seedRecords(harness, month, count) {
  for (let index = 0; index < count; index += 1) harness.records.push({ month, ok: true, index });
}

test('releaseGate：普通用户被拒绝，且不清理闸门', async () => {
  const month = currentMonth();
  const harness = createHarness({
    openid: STUDENT,
    monthly: { ...monthlyFixture(month), ...gateDoc(month) },
  });
  const result = await harness.main({ action: 'releaseGate' });
  assert.equal(result.ok, false);
  // 与 usage / moderateText 同一口径：维护者门禁沿用 `invalid_request`
  // （access.ts 的 assertAdmin 既有约定，不在这里另造分类）。
  assert.equal(result.failureClass, 'invalid_request');
  // 具体原因在 detail（message 是 invalid_request 的通用文案）。
  assert.match(String(result.detail), /仅向维护者开放/u);
  const gate = await harness.db.collection('ai_usage_monthly').doc(`accounting-gate:${month}`).get();
  assert.ok(gate.data, '闸门不应被非维护者删除');
});

test('releaseGate：记录数不大于汇总时清理闸门，且只删闸门', async () => {
  const month = currentMonth();
  const harness = createHarness({
    openid: ADMIN,
    env: { AI_ADMIN_OPENIDS: ADMIN },
    monthly: { ...monthlyFixture(month), ...gateDoc(month) },
  });
  // 汇总 calls=10，明细只有 3 条 => 没有漏记（记录数 <= 汇总）
  seedRecords(harness, month, 3);

  const result = await harness.main({ action: 'releaseGate' });
  assert.equal(result.ok, true, `${result.failureClass}: ${result.message}`);
  assert.equal(result.gate?.released, true);
  assert.equal(result.gate?.month, month);
  assert.equal(result.gate?.held, true);
  assert.equal(result.gate?.unaccountedRecords, -7);
  assert.equal(result.gate?.summaryCalls, 10);

  // 桩的 doc.get() 对不存在的文档抛错，所以直接看 monthly 映射（真云同样是「文档不存在」）。
  assert.equal(harness.monthly[`accounting-gate:${month}`], undefined, '闸门应已删除');
  assert.ok(harness.monthly[month], '月度汇总不能被改动');
  assert.equal(harness.monthly[month].calls, 10, '月度汇总不能被改动');
});

test('releaseGate：记录数多于汇总时拒绝清理（有漏记要先查账）', async () => {
  const month = currentMonth();
  const harness = createHarness({
    openid: ADMIN,
    env: { AI_ADMIN_OPENIDS: ADMIN },
    monthly: { ...monthlyFixture(month, { calls: 2 }), ...gateDoc(month) },
  });
  seedRecords(harness, month, 5);

  const result = await harness.main({ action: 'releaseGate' });
  assert.equal(result.ok, false);
  assert.match(String(result.detail), /漏记|记录多于/u);
  const gate = await harness.db.collection('ai_usage_monthly').doc(`accounting-gate:${month}`).get();
  assert.ok(gate.data, '漏记时不得清理闸门');
});

test('releaseGate：没有闸门时幂等返回 released=false，不报错', async () => {
  const month = currentMonth();
  const harness = createHarness({
    openid: ADMIN,
    env: { AI_ADMIN_OPENIDS: ADMIN },
    monthly: monthlyFixture(month),
  });
  seedRecords(harness, month, 1);

  const result = await harness.main({ action: 'releaseGate' });
  assert.equal(result.ok, true, `${result.failureClass}: ${result.message}`);
  assert.equal(result.gate?.released, false);
  assert.equal(result.gate?.held, false);
});

test('releaseGate：返回值不含 openid、userKey 或密钥', async () => {
  const month = currentMonth();
  const harness = createHarness({
    openid: ADMIN,
    env: { AI_ADMIN_OPENIDS: ADMIN },
    monthly: { ...monthlyFixture(month), ...gateDoc(month) },
  });
  seedRecords(harness, month, 1);

  const result = await harness.main({ action: 'releaseGate' });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(ADMIN), false, '不得回显维护者 openid');
  assert.equal(serialized.includes('userKey'), false);
  assert.equal(/sk-|Bearer /u.test(serialized), false, '不得回显密钥');
});
