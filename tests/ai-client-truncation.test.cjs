/**
 * 客户端侧「回答被截断」与「失败阶段」的契约测试（2026-11-29，national 复盘修复项）。
 *
 * 这一层要证明四件事：
 * 1. 服务端返回 `truncated: true` 时客户端**解析出来**（不能当成完整回答悄悄上屏）；
 * 2. 没有这个字段时按老行为处理：`truncated` 为假值，且**不产生任何提示**；
 * 3. 客户端超时这条路能区分出来：`stage === 'client_timeout'`，warnings 仍带 `client_timeout` 短代码；
 * 4. 失败阶段的文案不一样（模型没返回 vs 额度用完），且额度用完**不给重试**——重试只会再扣一次；
 * 5. 服务端 `message`（负责人改云函数 `AI_MSG_*` 环境变量即可生效）**优先于**子系统的阶段文案：
 *    这一层同时锁定「AI_MSG_* 覆盖优先于阶段文案」这条契约，防止后人把顺序改回去。
 *
 * 仓库约定：测试 require **构建产物**（`npm test` 会先 `npm run build`）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ai = require('../dist/services/ai.js');

/** 装一个只有 `cloud.callFunction` 的 `wx` 桩；返回清理函数。 */
function stubCloud(callFunction) {
  const previous = global.wx;
  global.wx = { cloud: { callFunction } };
  return () => {
    if (previous === undefined) delete global.wx;
    else global.wx = previous;
  };
}

/** 永不 settle 的云调用：模拟「平台既没成功也没失败」。 */
const HANGING = () => new Promise(() => {});

const ANSWER = '周三下午第 3-4 节在 B203 上《高等数学》。';

test('truncated: true 会被解析出来，warnings 里的短代码原样保留', () => {
  const result = ai.aiResultOf({
    ok: true,
    text: ANSWER,
    capWarning: '',
    safety: { provider: 'wechat', api: 'msgSecCheck', passed: true, checked: true, detail: '' },
    warnings: ['output_truncated'],
    citations: [],
    advancement: null,
    truncated: true,
    stage: '',
  });
  assert.equal(result.ok, true);
  assert.equal(result.truncated, true);
  assert.equal(result.text, ANSWER, '被截断时正文仍是要展示的那一部分，不是空');
  assert.ok(result.warnings.includes('output_truncated'));
});

test('没有 truncated 字段时按老行为处理：解析为假值，且三处落点都不出现提示', () => {
  const result = ai.aiResultOf({ ok: true, text: ANSWER, warnings: [], citations: [], advancement: null });
  assert.ok(result.truncated === undefined || result.truncated === false, '缺字段不能变成 true');
  for (const feature of ['timetable-assistant', 'department-qa', 'advancement-qa']) {
    assert.equal(ai.truncationNotice(feature, result), null, `${feature}：完整回答不该挂提示条`);
  }
  assert.equal(ai.truncationNotice('department-qa', null), null, '没有返回结果时也不提示');
});

test('客户端超时：stage 是 client_timeout，warnings 里仍留 client_timeout 标记', async () => {
  const restore = stubCloud(HANGING);
  try {
    const result = await ai.callAi({ action: 'chat', feature: 'department-qa' }, 20);
    assert.equal(result.ok, false);
    assert.equal(result.stage, 'client_timeout', '超时要从服务端失败阶段里区分出来（服务端根本没被等到）');
    assert.ok(result.warnings.includes(ai.CLIENT_TIMEOUT_WARNING));
    assert.equal(ai.CLIENT_TIMEOUT_WARNING, 'client_timeout', '短代码是对外契约，改名会打断服务端对账');
  } finally {
    restore();
  }
});

test('失败阶段文案：模型没返回与额度用完不一样，额度用完不给重试', () => {
  const model = ai.failureNotice('model');
  const quota = ai.failureNotice('quota');
  assert.notEqual(model.text, quota.text, '两种失败要能一眼分清，不能共用一句');
  assert.equal(model.retry, true, '模型没返回可以重试');
  assert.equal(quota.retry, false, '额度用完重试只会再失败一次，不给入口');

  const words = [model.text, model.hint, quota.text, quota.hint].join(' ');
  for (const jargon of ['token', 'max_tokens', 'finish_reason', 'stage', 'quota', 'null']) {
    assert.equal(words.includes(jargon), false, `面向学生的文案里不该出现 ${jargon}`);
  }
  // 未知阶段（含老服务端不返回 stage）要有兜底，不能出现空文案。
  const unknown = ai.failureNotice('');
  assert.ok(unknown.text.length > 0, '未知阶段也要有一句能上屏的话');
});

test('截断提示按落点给不同补充说明：课表说重试、部门说原文仍可看、升学说是原文摘录', () => {
  const truncated = ai.aiResultOf({ ok: true, text: ANSWER, truncated: true, warnings: ['output_truncated'] });
  const timetable = ai.truncationNotice('timetable-assistant', truncated);
  const department = ai.truncationNotice('department-qa', truncated);
  const advancement = ai.truncationNotice('advancement-qa', truncated);
  for (const [label, notice] of [['课表助手', timetable], ['部门问答', department], ['升学问答', advancement]]) {
    assert.ok(notice !== null, `${label}：截断要能被识别`);
    assert.ok(notice.text.includes('不完整'), `${label}：主句要说清不完整`);
    assert.equal(notice.retry, true, `${label}：三处都复用页面已有的重发逻辑`);
  }
  assert.match(department.hint, /原文/);
  assert.match(advancement.text, /官方原文/);
  assert.notEqual(timetable.hint, department.hint, '两处提示不能一字不差：部门要说明原文仍在');
});

test('三处落点的模板与重试入口都接在 truncated 上，不复用别的状态', () => {
  const fs = require('node:fs');

  // 部门问答：截断标记逐条挂在 turn 上，模板只读 item.truncated。
  const qa = require('../dist/pages/departments/qa.js');
  const clean = qa.guardTurn('权益部负责失物招领。', 'student-union', '联系方式？', []);
  assert.equal(clean.truncated, undefined, '完整回答不留截断标记');
  const cut = qa.guardTurn('权益部负责失物招领。', 'student-union', '联系方式？', [], true);
  assert.equal(cut.truncated, true, '截断标记要跟着这一条回答走');

  const qaWxml = fs.readFileSync('miniprogram/pages/departments/qa.wxml', 'utf8');
  assert.match(qaWxml, /wx:if="\{\{item\.truncated\}\}"/u, '部门问答按每条的 truncated 决定是否提示');
  assert.match(qaWxml, /bindtap="onQaRetry"/u, '重试复用页面已有的重发逻辑');
  for (const file of ['miniprogram/pages/departments/index.ts', 'miniprogram/pages/departments/detail/index.ts']) {
    assert.match(fs.readFileSync(file, 'utf8'), /onQaRetry\(\)/u, file + ' 要提供 onQaRetry');
  }

  // 课表助手：截断态是单独的 data 字段，模板据此追加一条说明与重试。
  const ttWxml = fs.readFileSync('miniprogram/pages/timetable/index.wxml', 'utf8');
  assert.match(ttWxml, /wx:if="\{\{assistantTruncated\}\}"/u, '课表助手按 assistantTruncated 提示');
  assert.match(ttWxml, /bindtap="onAssistantRetry"/u, '重试复用 onAssistantRetry');
  assert.match(fs.readFileSync('miniprogram/pages/timetable/index.ts', 'utf8'), /assistantTruncated: result\.truncated === true/u, '成功分支把 truncated 写进 data');

  // 升学：降级态说明只在 modelTruncated 为真时出现，重试键沿用原入口。
  const advWxml = fs.readFileSync('miniprogram/pages/advancement/index.wxml', 'utf8');
  assert.match(advWxml, /wx:if="\{\{modelTruncated\}\}"/u, '升学问答按 modelTruncated 提示');
  assert.match(advWxml, /bindtap="onRetryModel"/u, '重试沿用已有的 onRetryModel');
});

test('服务端 message 非空时优先用它，不被子系统的阶段文案顶掉', () => {
  // 服务端默认长文案：负责人用 AI_MSG_* 改的就是这两句，客户端不能抢过来改写。
  const cases = [
    {
      stage: 'model',
      message: 'AI 模型暂时不可用或响应超时，请稍后重试；已保存的课表与部门资料仍可正常查看。',
    },
    {
      stage: 'quota',
      message: '本月 AI 使用额度已用尽，暂时无法使用 AI 功能，请下月再试或联系维护者。',
    },
  ];
  for (const item of cases) {
    const result = ai.aiResultOf({ ok: false, stage: item.stage, message: item.message });
    assert.equal(
      ai.failureText(result),
      result.message,
      `${item.stage}：服务端给了文案就上服务端那句，AI_MSG_* 的改动必须立刻可见`,
    );
    assert.notEqual(
      ai.failureText(result),
      ai.failureNotice(item.stage).text,
      `${item.stage}：不能被 failureNotice 的阶段文案顶掉（覆盖必须先于阶段文案）`,
    );
  }
});

test('message 为空时按阶段给一句话', () => {
  for (const stage of ['model', 'quota']) {
    const result = ai.aiResultOf({ ok: false, stage, message: '' });
    assert.ok(
      ai.failureText(result).includes(ai.failureNotice(stage).text),
      `${stage}：服务端没给文案时才由客户端按阶段说话`,
    );
  }

  // 额度用完即便服务端给了文案，也不给重试入口：重试只会再扣一次。
  const quota = ai.aiResultOf({
    ok: false,
    stage: 'quota',
    message: '本月 AI 使用额度已用尽，暂时无法使用 AI 功能，请下月再试或联系维护者。',
  });
  assert.equal(ai.failureRetryable(quota), false, '额度用完不给重试');
});

