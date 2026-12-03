/**
 * 校园只读 AI 成本看板（Track B2，先写红用例；设计 04 屏）。
 *
 * 云侧的契约：
 * - 新增 `action: 'transparency'`，**免管理员校验**但要求 openid 有效；
 * - **跳过**个人日/分限额扣减（只读，不该消耗额度）；
 * - 只返回月度**脱敏聚合**字段：`month / calls / failures / costYuan / capYuan /
 *   warnThresholdYuan / warn / exceeded / safetyProvider / safetyFailMode`；
 * - 绝不返回 `userKey`、明细、个人日限额或密钥；
 * - 原有 `usage` 动作保持「仅维护者可用」（回归）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createHarness, currentMonth } = require('./ai-harness.cjs');

/** 当月已发生过一些调用的月度文档。 */
function monthlyFixture(month) {
  return {
    [month]: {
      _id: month,
      month,
      calls: 613,
      failures: 7,
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      costYuan: 0.12,
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
  };
}

/** 普通学生（不在 AI_ADMIN_OPENIDS 里）。 */
const STUDENT = 'openid-student-plain';

test('transparency：普通学生可用（免管理员校验），只返回脱敏聚合字段', async () => {
  const month = currentMonth();
  const harness = createHarness({ openid: STUDENT, monthly: monthlyFixture(month) });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, true, `${result.failureClass}: ${result.message}`);

  const transparency = result.transparency;
  assert.ok(transparency !== null && typeof transparency === 'object', '必须返回 transparency 块');
  assert.deepEqual(Object.keys(transparency).sort(), [
    'calls', 'capYuan', 'costYuan', 'exceeded', 'failures', 'month',
    'safetyFailMode', 'safetyProvider', 'warn', 'warnThresholdYuan',
  ], `字段集合必须固定，实际 ${JSON.stringify(transparency)}`);
  assert.equal(transparency.month, month);
  assert.equal(transparency.calls, 613);
  assert.equal(transparency.failures, 7);
  assert.equal(transparency.costYuan, 0.12);
  assert.equal(transparency.capYuan, 50);
  assert.equal(transparency.safetyProvider, 'wechat');
  assert.equal(transparency.safetyFailMode, 'closed');
});

test('transparency：返回值里不出现 userKey、明细、个人日限额与密钥', async () => {
  const month = currentMonth();
  const harness = createHarness({ openid: STUDENT, monthly: monthlyFixture(month) });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, true);
  const serialized = JSON.stringify(result);
  for (const forbidden of ['userKey', 'test-key-000000000000', 'userDailyLimit', 'records']) {
    assert.equal(serialized.includes(forbidden), false, `响应里出现了「${forbidden}」：${serialized.slice(0, 400)}`);
  }
  assert.equal(result.userDailyLimit, undefined, '不得返回个人日限额');
  assert.equal(result.usageSummary, null, '聚合摘要挂在 transparency 上，不挂在维护者字段上');
});

test('transparency：不消耗个人日/分限额（只读，不该扣额度）', async () => {
  const month = currentMonth();
  const harness = createHarness({ openid: STUDENT, monthly: monthlyFixture(month) });
  await harness.main({ action: 'transparency' });
  // 计数集合里不该出现任何 limit: 文档。
  const counters = Object.keys(harness.monthly).filter((key) => key.startsWith('limit:'));
  assert.deepEqual(counters, [], `只读动作不得写入限流计数：${counters.join(', ')}`);
});

test('transparency：没有 openid 时拒绝（这条动作仍要真实身份）', async () => {
  const harness = createHarness({ openid: '', monthly: {} });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.equal(result.transparency, null);
});

test('transparency：月度读数失败时如实报 internal，不返回 0 元假数据', async () => {
  const harness = createHarness({
    openid: STUDENT,
    monthlyReadError: new Error('database temporarily unavailable'),
  });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(result.transparency, null, '读不到就不给数字，免得看板显示「本月 0 元」');
});

test('transparency：超过上限时 exceeded=true（看板要说清「后续调用会被拒」）', async () => {
  const month = currentMonth();
  const document = monthlyFixture(month)[month];
  document.costYuan = 50;
  const harness = createHarness({ openid: STUDENT, monthly: { [month]: document } });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, true);
  assert.equal(result.transparency.exceeded, true);
  assert.equal(result.transparency.warn, false);
});

test('transparency：达到告警线时 warn=true 且未 exceeded', async () => {
  const month = currentMonth();
  const document = monthlyFixture(month)[month];
  document.costYuan = 40;
  const harness = createHarness({ openid: STUDENT, monthly: { [month]: document } });
  const result = await harness.main({ action: 'transparency' });
  assert.equal(result.ok, true);
  assert.equal(result.transparency.warn, true);
  assert.equal(result.transparency.exceeded, false);
});

test('transparency：安全策略如实反映环境配置（不写死「Fail-Closed」）', async () => {
  const month = currentMonth();
  const open = createHarness({
    openid: STUDENT,
    env: { AI_SAFETY_FAIL_MODE: 'open', AI_SAFETY_PROVIDER: 'openai' },
    monthly: monthlyFixture(month),
  });
  const result = await open.main({ action: 'transparency' });
  assert.equal(result.ok, true);
  assert.equal(result.transparency.safetyFailMode, 'open');
  assert.equal(result.transparency.safetyProvider, 'openai');
});

test('usage：仍然只有维护者可用（既有边界不放宽）', async () => {
  const month = currentMonth();
  const student = createHarness({ openid: STUDENT, monthly: monthlyFixture(month) });
  const denied = await student.main({ action: 'usage' });
  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'invalid_request');

  const admin = createHarness({ openid: 'test-admin-openid', monthly: monthlyFixture(month) });
  const allowed = await admin.main({ action: 'usage' });
  assert.equal(allowed.ok, true);
});

// ---------------------------------------------------------------------------
// 04 屏页面
// ---------------------------------------------------------------------------

const fs = require('node:fs');
const path = require('node:path');

test('校园 AI 看板页四件套与路由都就位', () => {
  for (const ext of ['ts', 'wxml', 'wxss', 'json']) {
    assert.ok(fs.existsSync(path.resolve(`miniprogram/pages/campus/ai-trust/index.${ext}`)), `缺少 index.${ext}`);
  }
  const app = JSON.parse(fs.readFileSync(path.resolve('miniprogram/app.json'), 'utf8'));
  assert.ok(app.pages.includes('pages/campus/ai-trust/index'), 'app.json 必须注册该路由');
});

test('04 屏 WXML 覆盖成本熔断、聚合指标、落点矩阵与「不含个人数据」声明', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.wxml'), 'utf8');
  assert.ok(markup.includes('月度成本硬熔断'), '要有熔断进度');
  assert.ok(markup.includes('meter-fill'), '要有进度条');
  assert.ok(markup.includes('kpi-box'), '要有聚合指标卡');
  assert.ok(markup.includes('产品内 AI 落点与降级矩阵'), '要有 5 个落点矩阵');
  assert.ok(markup.includes('不含任何学生个人数据') || markup.includes('不含个人'), '要明确声明不含个人数据');
  assert.ok(markup.includes('refreshUsage'), '要有刷新入口');
  // 矩阵文案由页面脚本提供（WXML 只 wx:for），因此落点清单在 TS 里断言。
  const script = fs.readFileSync(path.resolve('miniprogram/pages/campus/ai-trust/index.ts'), 'utf8');
  for (const name of ['部门问答', '升学与实习', '课表截图识别', '课表助手', '班群通知调课', '学习计划约束', '答辩练习陪练', '失物招领']) {
    assert.ok(script.includes(name), `落点矩阵缺少「${name}」`);
  }
});

test('校园页底部有轻量只读入口指向看板', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/campus/index.wxml'), 'utf8');
  assert.ok(markup.includes('/pages/campus/ai-trust/index'), '校园页要有看板入口');
  assert.ok(markup.includes('AI 服务透明度'), '入口文案要说清这是只读看板');
});
