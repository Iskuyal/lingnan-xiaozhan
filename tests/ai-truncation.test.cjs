/**
 * 输出被 max_tokens 截断的**可识别性**（docs/evidence/national-2026-12/fix-plan-20261129.md 第 1 条）。
 *
 * 现状问题：文本 chat 与 vision 单带都把 ModelCallResult.finishReason 丢掉，调用方只能看到
 * "回答看起来短了"却没有任何字段能判断是不是被上限截断；多带路径只给中文告警、没有机器可读标记。
 *
 * 契约：finishReason === 'length' ⇒ 返回值 truncated 为 true，warnings 里出现短代码 output_truncated，
 * 且**正文照样返回**（调用方需要把已生成的部分降级展示），ok / failureClass 不受影响。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, openAiTextResponse } = require('./ai-harness.cjs');

function wechatOk() {
  return {
    msgSecCheck: () => Promise.resolve({ errCode: 0 }),
    imgSecCheck: () => Promise.resolve({ errCode: 0 }),
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 手工造截断响应：夹具的 openAiTextResponse 固定 finish_reason 'stop'。 */
function truncatedResponse(text, usage) {
  return {
    status: 200,
    body: JSON.stringify({
      choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'length' }],
      usage: usage === undefined ? { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } : usage,
    }),
  };
}

function chatEvent(overrides = {}) {
  return {
    action: 'chat',
    feature: 'timetable-assistant',
    system: '你是课表助手',
    messages: [{ role: 'user', text: '第三节有课吗' }],
    ...overrides,
  };
}

const IMAGE = { base64: 'aGVsbG8=', mimeType: 'image/png' };

function visionEvent(overrides = {}) {
  return {
    action: 'vision',
    feature: 'timetable-screenshot',
    system: '你是课表截图识别器。只输出 JSON。',
    messages: [{ role: 'user', text: '请识别这张课表截图' }],
    image: IMAGE,
    maxTokens: 2048,
    ...overrides,
  };
}

function bandOf(request) {
  const body = JSON.parse(request.body);
  const match = /startSection 在 (\d+) 到 (\d+) 之间/u.exec(String(body.messages[0].content));
  assert.ok(match !== null, `系统提示词里应有节次区间：${String(body.messages[0].content).slice(0, 120)}`);
  return { from: Number(match[1]), to: Number(match[2]) };
}

function bandBody(from, to) {
  return JSON.stringify({
    semester: '2026-2027-1',
    school: '广东岭南职业技术学院',
    problems: [],
    courses: [{ name: `本带课${from}`, weekday: 1, startSection: from, endSection: to, weekText: '[1-16]周' }],
  });
}

// ---------- 文本 chat ----------

test('chat：finish_reason=length 时返回 truncated:true、短代码告警，正文照常返回', async () => {
  const harness = createHarness({
    security: wechatOk(),
    respond: () => truncatedResponse('第三节没有课，但后面的内容'),
  });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, true, '截断不是失败，调用方需要拿到已生成的部分');
  assert.equal(result.failureClass, '');
  assert.equal(result.truncated, true, 'finish_reason=length 必须能被识别为截断');
  assert.ok(result.text.length > 0, '截断时正文仍然返回');
  assert.ok(
    result.warnings.some((warning) => warning.startsWith('output_truncated')),
    `warnings 应含短代码 output_truncated：${plain(result.warnings).join('｜')}`,
  );
});

test('chat：finish_reason=stop 时不标记截断、也不带该告警', async () => {
  const harness = createHarness({
    security: wechatOk(),
    respond: () => openAiTextResponse('第三节没有课。'),
  });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, true);
  assert.notEqual(result.truncated, true, '正常结束不能标记成截断');
  assert.equal(
    result.warnings.some((warning) => warning.startsWith('output_truncated')),
    false,
    `正常结束不该有截断告警：${plain(result.warnings).join('｜')}`,
  );
});

// ---------- vision ----------

test('vision 单带：finish_reason=length 时返回 truncated:true', async () => {
  const harness = createHarness({
    security: wechatOk(),
    respond: () => truncatedResponse(bandBody(1, 12)),
  });
  const result = await harness.main(visionEvent());
  assert.equal(result.ok, true, `单带识别应成功：${result.message}`);
  assert.equal(result.truncated, true, '单带路径也必须把 finishReason 带出来');
  assert.ok(result.text.length > 0);
  assert.ok(
    result.warnings.some((warning) => warning.startsWith('output_truncated')),
    `warnings 应含短代码 output_truncated：${plain(result.warnings).join('｜')}`,
  );
});

test('vision 多带：其中一带被截断时合并结果照常返回，且标记 truncated', async () => {
  const harness = createHarness({
    security: wechatOk(),
    respond: (request) => {
      const band = bandOf(request);
      const text = bandBody(band.from, band.to);
      // 中间那一带被上限截断：结果本身仍是合法 JSON（截断发生在末尾之外），不能让它整带失败。
      return band.from === 7 ? truncatedResponse(text) : openAiTextResponse(text);
    },
  });
  const result = await harness.main(visionEvent({ bands: 4 }));
  assert.equal(result.ok, true, `分带识别应成功：${result.message}`);
  assert.equal(result.truncated, true, '任一带被截断，整体结果就要标记截断');
  assert.ok(result.text.includes('本带课1'), `合并结果应包含各带内容：${result.text.slice(0, 120)}`);
  assert.ok(
    result.warnings.some((warning) => warning.startsWith('output_truncated')),
    `多带也应有机器可读的短代码告警：${plain(result.warnings).join('｜')}`,
  );
  // 原有的中文告警（指明是哪一带、上限多少 token）保留：排查需要这一句。
  assert.ok(
    result.warnings.some((warning) => warning.includes('finish_reason=length')),
    `分带的中文截断告警应保留：${plain(result.warnings).join('｜')}`,
  );
});

test('vision 多带且每带都是 finish_reason=stop：不标记截断', async () => {
  const harness = createHarness({
    security: wechatOk(),
    respond: (request) => {
      const band = bandOf(request);
      return openAiTextResponse(bandBody(band.from, band.to));
    },
  });
  const result = await harness.main(visionEvent({ bands: 4 }));
  assert.equal(result.ok, true, `分带识别应成功：${result.message}`);
  assert.equal(result.truncated, false, '多带里没有一带被截断，就不能标记截断');
  assert.equal(
    result.warnings.some((warning) => warning.startsWith('output_truncated')),
    false,
    `全部正常结束时不该有截断告警：${plain(result.warnings).join('｜')}`,
  );
});

test('probe 分支的返回值也要有 truncated 字段（与其它动作同形状）', async () => {
  const harness = createHarness({
    security: { msgSecCheck: () => Promise.resolve({ errCode: 0 }), imgSecCheck: () => Promise.resolve({ errCode: 0 }) },
    respond: () => openAiTextResponse('不该被调用'),
  });
  const result = await harness.main({ action: 'probe' });
  assert.equal(result.truncated, false, 'probe 不调模型，截断恒为 false');
  assert.equal(result.stage, '', `probe 不是失败路径，阶段同样为空串：${plain(result.stage)}`);
});
