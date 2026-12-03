/**
 * AI 云函数性能与并发加固测试（先写红用例）：
 * 1. AI_SAFETY_EXTRA_BODY_JSON 透传至第三方审核请求体（用于关闭审核模型思考模式）；
 * 2. 正常并发请求命中在途记账闸门时短暂排队并重读最新汇总后成功；
 * 3. 记账失败留下的故障闸门立即 fail-closed 拒止，不排队也不放行；
 * 4. 排队超时仍遇在途闸门时返回可重试的 model_unavailable（stage=budget）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, currentMonth } = require('./ai-harness.cjs');

function openAiResponse(text, usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }) {
  return {
    status: 200,
    body: JSON.stringify({
      choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      usage,
    }),
  };
}

function wechatOk() {
  return {
    msgSecCheck: async () => ({ errCode: 0, result: { suggest: 'pass', label: 100 } }),
    imgSecCheck: async () => ({ errCode: 0 }),
  };
}

test('AI_SAFETY_EXTRA_BODY_JSON：透传至第三方审核请求体，缺省为空对象，非法 JSON 报 internal', async () => {
  const harness = createHarness({
    env: {
      AI_SAFETY_PROVIDER: 'openai',
      AI_SAFETY_MODEL: 'safety-fast',
      AI_SAFETY_EXTRA_BODY_JSON: '{"chat_template_kwargs":{"thinking":false}}',
    },
    respond: () => openAiResponse('{"allowed":true,"reason":"合规"}'),
  });
  const configMod = harness.load('config.js');
  const safetyMod = harness.load('safety.js');
  const config = configMod.loadConfig(harness.env);
  const target = configMod.resolveSafetyTarget(config);
  assert.deepEqual(JSON.parse(JSON.stringify(target.extraBody)), { chat_template_kwargs: { thinking: false } });

  const outcome = await safetyMod.checkText(config, { text: '图书馆几点关门？' });
  assert.equal(outcome.rejected, false);
  assert.equal(harness.http.length, 1);
  const sentBody = JSON.parse(harness.http[0].body);
  assert.deepEqual(sentBody.chat_template_kwargs, { thinking: false }, '第三方审核请求体必须带上 AI_SAFETY_EXTRA_BODY_JSON');

  // 非法 JSON 必须明确报 internal，不静默忽略。
  assert.throws(
    () => configMod.loadConfig({ ...harness.env, AI_SAFETY_EXTRA_BODY_JSON: 'not-json' }),
    (error) => error.failureClass === 'internal',
  );
});

test('并发排队：两位正常同学同时调用 AI，第二位短暂排队等闸门释放后成功', async () => {
  let releaseFirst;
  const firstInModel = new Promise((resolve) => { releaseFirst = resolve; });
  let firstStarted;
  const firstEntered = new Promise((resolve) => { firstStarted = resolve; });

  let calls = 0;
  const harness = createHarness({
    env: { AI_GATE_WAIT_MS: '2000' },
    security: {
      msgSecCheck: async () => {
        calls += 1;
        if (calls === 1) {
          firstStarted();
          await firstInModel;
        }
        return { errCode: 0, result: { suggest: 'pass', label: 100 } };
      },
      imgSecCheck: async () => ({ errCode: 0 }),
    },
    respond: () => openAiResponse('第 3-4 节有高等数学。'),
  });

  const firstPromise = harness.main({
    action: 'chat',
    feature: 'timetable-assistant',
    messages: [{ role: 'user', text: '周三上午有什么课？' }],
  });
  await firstEntered;

  // 第一位还在执行中（持有 accounting-gate），此时第二位进入：
  const secondPromise = harness.main({
    action: 'chat',
    feature: 'department-qa',
    messages: [{ role: 'user', text: '学生会有哪些部门？' }],
  });

  // 稍后释放第一位，第二位应自动拿到闸门并成功返回。
  setTimeout(() => releaseFirst(), 60);

  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  assert.equal(first.ok, true, `第一位应成功：${first.detail}`);
  assert.equal(second.ok, true, `第二位排队后应成功：${second.failureClass} ${second.detail}`);
  assert.equal(harness.http.length, 2, '两位同学都应成功拿到模型回复');
});

test('故障闸门 fail-closed：上一笔记账失败后，新请求立即被拒（不排队、不放行）', async () => {
  const harness = createHarness({
    env: { AI_GATE_WAIT_MS: '2000' },
    security: wechatOk(),
    recordAddError: new Error('db write error'),
    respond: () => openAiResponse('正常回答'),
  });
  const first = await harness.main({
    action: 'chat',
    feature: 'department-qa',
    messages: [{ role: 'user', text: '问题一' }],
  });
  assert.equal(first.ok, true);
  const month = currentMonth();
  assert.equal(harness.monthly[`accounting-gate:${month}`]?.status, 'failed', '记账失败须将闸门标为 failed');

  const startedAt = Date.now();
  const second = await harness.main({
    action: 'chat',
    feature: 'department-qa',
    messages: [{ role: 'user', text: '问题二' }],
  });
  const elapsed = Date.now() - startedAt;
  assert.equal(second.ok, false);
  assert.equal(second.failureClass, 'internal');
  assert.ok(elapsed < 500, `故障闸门必须立刻 fail-closed，不应盲目等待（实耗 ${elapsed}ms）`);
  assert.equal(harness.http.length, 1, '不得再发模型请求');
});

test('并发排队超时：闸门持续在途超过 AI_GATE_WAIT_MS 时返回可重试的 model_unavailable', async () => {
  const month = currentMonth();
  const harness = createHarness({
    env: { AI_GATE_WAIT_MS: '120' },
    security: wechatOk(),
    monthly: {
      [`accounting-gate:${month}`]: {
        _id: `accounting-gate:${month}`,
        requestId: 'req-other-live',
        status: 'inflight',
        createdAt: new Date().toISOString(),
      },
    },
    respond: () => openAiResponse('不应到达'),
  });

  const result = await harness.main({
    action: 'chat',
    feature: 'department-qa',
    messages: [{ role: 'user', text: '并发排队超时测试' }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'model_unavailable', '健康在途排队超时应归为可重试的 model_unavailable');
  assert.equal(result.stage, 'budget');
  assert.equal(harness.http.length, 0);
});
