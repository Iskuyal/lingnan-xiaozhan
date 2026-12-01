/**
 * 失败**阶段**可定位（docs/evidence/national-2026-12/fix-plan-20261129.md 第 2 条）。
 *
 * 现状问题：所有失败只有一个 failureClass，「输入太长」「等额度」「模型网关没响应」
 * 在客户端看起来一模一样，只能提示用户笼统重试。
 *
 * 契约：失败时 stage 给短代码（quota / input_length / input_safety / image / model /
 * output_safety / citation / defense / budget），成功时为空串；failureClass 取值不变。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, openAiTextResponse, currentMonth } = require('./ai-harness.cjs');

function wechatOk() {
  return {
    msgSecCheck: () => Promise.resolve({ errCode: 0 }),
    imgSecCheck: () => Promise.resolve({ errCode: 0 }),
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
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

// ---------- input_length ----------

test('输入超过单次检测窗口：invalid_request + stage input_length', async () => {
  // 每条 7000 字（未超单条上限 8000），三条合计 21000 > 20000 的输入上限。
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') });
  const messages = [0, 1, 2].map((index) => ({ role: 'user', text: String(index).repeat(7000) }));
  const result = await harness.main(chatEvent({ messages }));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.equal(result.stage, 'input_length', `输入超长要能定位到 input_length：${result.stage}`);
  assert.equal(harness.http.length, 0, '输入超长不得送模型');
});

// ---------- model ----------

test('模型超时：stage model（超时是模型阶段，不是输入或额度）', async () => {
  const harness = createHarness({ env: { AI_TIMEOUT_MS: '1000' }, security: wechatOk(), respond: () => undefined });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'model_unavailable');
  assert.equal(result.stage, 'model', `模型超时要定位到 model：${result.stage}`);
  assert.match(result.detail, /超时/u);
});

test('模型网关拒绝响应：stage model', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => ({ status: 503, body: 'relay down' }) });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'model_unavailable');
  assert.equal(result.stage, 'model');
});

// ---------- citation ----------

test('升学问答声明的范围与段落不符：stage citation', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main({
    action: 'chat',
    feature: 'advancement-qa',
    system: '你是升学助手，只依据给出的段落回答。',
    messages: [{ role: 'user', text: '2026年广东普通专升本网上缴费什么时候截止？' }],
    scope: { category: 'ordinary_专升本', year: 2026, region: '广东省' },
    // 段落在实习就业文档里：与声明的类别不符。
    passageIds: ['gd-employment-2026#civil-servant'],
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.equal(result.stage, 'citation', `范围/出处校验要定位到 citation：${result.stage}`);
  assert.equal(harness.http.length, 0);
});

test('升学回答未通过出处校验：citation_unverified + stage citation', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('网上缴费截止时间为1月30日17:00[S1]。') });
  const result = await harness.main({
    action: 'chat',
    feature: 'advancement-qa',
    system: '你是升学助手，只依据给出的段落回答。',
    messages: [{ role: 'user', text: '2026年广东普通专升本网上缴费什么时候截止？' }],
    scope: { category: 'ordinary_专升本', year: 2026, region: '广东省' },
    passageIds: ['gd-zsb-2026#fee-deadline'],
  });
  assert.equal(result.failureClass, 'citation_unverified');
  assert.equal(result.stage, 'citation');
});

// ---------- defense ----------

test('答辩练习缺材料 id：stage defense', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main(chatEvent({ feature: 'project-defense' }));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.equal(result.stage, 'defense', `答辩参数问题要定位到 defense：${result.stage}`);
});

// ---------- image ----------

test('chat 带图片：stage image（这是走错了动作，不是输入太长）', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main(chatEvent({ image: IMAGE }));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.equal(result.stage, 'image');
});

// ---------- quota / budget ----------

test('月度成本已达上限：quota_exhausted + stage quota', async () => {
  const month = currentMonth();
  const harness = createHarness({
    security: wechatOk(),
    monthly: { [month]: { month, calls: 3, costYuan: 1, failures: 0 } },
    env: { AI_MONTHLY_CAP_YUAN: '1' },
    respond: () => openAiTextResponse('不应到达'),
  });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'quota_exhausted');
  assert.equal(result.stage, 'quota', `额度用尽要定位到 quota：${result.stage}`);
  assert.equal(harness.http.length, 0);
});

test('调用记录未进月度汇总：记账闸门挡住下一次请求，stage budget', async () => {
  const month = currentMonth();
  const harness = createHarness({
    security: wechatOk(),
    monthly: { [month]: { month, calls: 0, failures: 0, costYuan: 0 } },
    monthlyUpdateError: new Error('collection.update:fail network timeout'),
    respond: () => openAiTextResponse('正常回答'),
  });
  const first = await harness.main(chatEvent());
  assert.equal(first.ok, true, '第一次模型调用已发生，不能撤销');
  assert.equal(first.stage, '', `成功时 stage 为空串：${first.stage}`);
  const requestsBeforeRetry = harness.http.length;
  await harness.db.collection('ai_usage_monthly').doc(`accounting-gate:${month}`).remove();

  const second = await harness.main(chatEvent());
  assert.equal(second.ok, false);
  assert.equal(second.stage, 'budget', `记账闸门属于 budget 阶段（成本核算），不是模型阶段：${second.stage}`);
  assert.match(second.detail, /调用记录|月度汇总/u);
  assert.equal(harness.http.length, requestsBeforeRetry);
});

// ---------- 成功路径 ----------

test('成功时不带失败阶段（stage 为空串或不存在）', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('第三节没有课。') });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, true);
  assert.ok(result.stage === undefined || result.stage === '', `成功不该有阶段：${result.stage}`);
});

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

/** 微信侧「检测服务不可用」的桩：48001 是未声明 openapi 权限时的常见返回。 */
function wechatBroken(which) {
  const unauthorized = () => Promise.reject({ errCode: 48001, errMsg: 'api unauthorized' });
  return {
    msgSecCheck: which === 'text' ? unauthorized : () => Promise.resolve({ errCode: 0 }),
    imgSecCheck: which === 'image' ? unauthorized : () => Promise.resolve({ errCode: 0 }),
  };
}

function wechatRejecting(which) {
  const riskyText = () => Promise.resolve({ errCode: 0, result: { suggest: 'risky', label: 20002 } });
  const riskyImage = () => Promise.resolve({ errCode: 87014, errMsg: 'risky image' });
  return {
    msgSecCheck: which === 'text' ? riskyText : () => Promise.resolve({ errCode: 0 }),
    imgSecCheck: which === 'image' ? riskyImage : () => Promise.resolve({ errCode: 0 }),
  };
}

// ---------- 内容安全不可用（检测失败那一支也要带阶段） ----------

test('输入文字内容安全不可用：stage input_safety，不送模型', async () => {
  const harness = createHarness({ security: wechatBroken('text'), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal', `检测不可用仍是 internal（分类不变）：${result.failureClass}`);
  assert.equal(result.stage, 'input_safety', `检测不可用要能定位到 input_safety，实际：${plain(result.stage)}`);
  assert.equal(harness.http.length, 0);
});

test('图片内容安全不可用：stage image（与文字检测分开定位）', async () => {
  const harness = createHarness({ security: wechatBroken('image'), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main(visionEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(result.stage, 'image', `图片检测不可用要定位到 image，实际：${plain(result.stage)}`);
});

test('上游 429 限流：stage model，不是 quota（quota 只表示本项目的月度上限）', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => ({ status: 429, body: 'rate limited' }) });
  const result = await harness.main(chatEvent());
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'model_unavailable');
  assert.equal(result.stage, 'model', `上游 429 属于模型阶段：${plain(result.stage)}`);
});

// ---------- 管理动作：ok=false 时阶段不能留空 ----------

test('moderateText 命中违规：ok=false 且 stage input_safety', async () => {
  const harness = createHarness({ security: wechatRejecting('text'), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main({ action: 'moderateText', text: '违规文本' });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(result.stage, 'input_safety', `文字命中要定位到 input_safety，实际：${plain(result.stage)}`);
});

test('moderateImage 命中违规：ok=false 且 stage image', async () => {
  const harness = createHarness({ security: wechatRejecting('image'), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main({ action: 'moderateImage', image: IMAGE });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(result.stage, 'image', `图片命中要定位到 image，实际：${plain(result.stage)}`);
});

test('失败的 stage 取值都在固定集合里', async () => {
  const allowed = ['quota', 'input_length', 'input_safety', 'image', 'model', 'output_safety', 'citation', 'defense', 'budget', ''];
  const month = currentMonth();
  // 九项各一例（外加成功时的空串）：既要落在固定集合里，也要落在**对的那一项**上。
  const cases = [
    {
      label: '模型超时',
      stage: 'model',
      run: () => createHarness({ env: { AI_TIMEOUT_MS: '1000' }, security: wechatOk(), respond: () => undefined }).main(chatEvent()),
    },
    {
      label: '网关 503',
      stage: 'model',
      run: () => createHarness({ security: wechatOk(), respond: () => ({ status: 503, body: 'relay down' }) }).main(chatEvent()),
    },
    {
      label: '输入超长',
      stage: 'input_length',
      run: () => createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') })
        .main(chatEvent({ messages: [0, 1, 2].map((index) => ({ role: 'user', text: String(index).repeat(7000) })) })),
    },
    {
      label: '输入文字判违规',
      stage: 'input_safety',
      run: () => createHarness({ security: wechatRejecting('text'), respond: () => openAiTextResponse('不应到达') }).main(chatEvent()),
    },
    {
      label: '输入图片判违规',
      stage: 'image',
      run: () => createHarness({ security: wechatRejecting('image'), respond: () => openAiTextResponse('不应到达') }).main(visionEvent()),
    },
    {
      label: '输出文字判违规',
      stage: 'output_safety',
      run: () => {
        // 输入那一遍放行、输出那一遍判违规：两次检测共用同一个桩，用调用次数区分先后。
        let calls = 0;
        const harness = createHarness({
          security: {
            msgSecCheck: () => {
              calls += 1;
              return calls <= 1
                ? Promise.resolve({ errCode: 0 })
                : Promise.resolve({ errCode: 0, result: { suggest: 'risky', label: 20002 } });
            },
            imgSecCheck: () => Promise.resolve({ errCode: 0 }),
          },
          respond: () => openAiTextResponse('第三节没有课。'),
        });
        return harness.main(chatEvent());
      },
    },
    {
      label: '升学范围/出处不符',
      stage: 'citation',
      run: () => createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') }).main({
        action: 'chat',
        feature: 'advancement-qa',
        system: '你是升学助手，只依据给出的段落回答。',
        messages: [{ role: 'user', text: '2026年广东普通专升本网上缴费什么时候截止？' }],
        scope: { category: 'ordinary_专升本', year: 2026, region: '广东省' },
        passageIds: ['gd-employment-2026#civil-servant'],
      }),
    },
    {
      label: '答辩缺材料 id',
      stage: 'defense',
      run: () => createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') })
        .main(chatEvent({ feature: 'project-defense' })),
    },
    {
      label: '月度上限',
      stage: 'quota',
      run: () => createHarness({
        security: wechatOk(),
        monthly: { [month]: { month, calls: 3, costYuan: 1, failures: 0 } },
        env: { AI_MONTHLY_CAP_YUAN: '1' },
        respond: () => openAiTextResponse('不应到达'),
      }).main(chatEvent()),
    },
    {
      label: '记账闸门',
      stage: 'budget',
      run: async () => {
        const harness = createHarness({
          security: wechatOk(),
          monthly: { [month]: { month, calls: 0, failures: 0, costYuan: 0 } },
          monthlyUpdateError: new Error('collection.update:fail network timeout'),
          respond: () => openAiTextResponse('正常回答'),
        });
        await harness.main(chatEvent());
        await harness.db.collection('ai_usage_monthly').doc(`accounting-gate:${month}`).remove();
        return harness.main(chatEvent());
      },
    },
    {
      label: '成功（空串）',
      stage: '',
      ok: true,
      run: () => createHarness({ security: wechatOk(), respond: () => openAiTextResponse('第三节没有课。') }).main(chatEvent()),
    },
  ];
  for (const item of cases) {
    const result = await item.run();
    assert.equal(result.ok, item.ok === true, `${item.label}：ok 与预期不一致（${result.message}）`);
    assert.ok(allowed.includes(result.stage), `${item.label}：stage 必须来自固定集合，实际 ${plain(result.stage)}`);
    assert.equal(result.stage, item.stage, `${item.label}：stage 落错了位置（实际 ${plain(result.stage)}）`);
  }
});

// ---------- 升学默认范围：说明文案要写出「为什么是这一年/这一地区」 ----------

const advancement = require('../dist/services/advancement/index.js');

test('升学默认范围：note 写出默认年份与实际年份、默认地区为广东', async () => {
  const result = advancement.ask('普通专升本考试科目有哪些');
  assert.equal(result.behavior, 'answer', `这道题应该能直接答：${result.note}`);
  assert.equal(result.assumedYear, true);
  assert.equal(result.assumedRegion, true);
  // 年份取的是**实际使用**的那一年，不是写死的 2026。
  assert.match(
    result.note,
    new RegExp(`问题未写年份，按语料最新收录的 ${result.resolvedScope.year} 年回答`),
    `note 要写清默认年份是 ${result.resolvedScope.year}：${result.note}`,
  );
  assert.match(result.note, /问题未写地区，语料只收录广东省/, `note 要写清默认地区：${result.note}`);
  // 原有说明不能被顶掉。
  assert.match(result.note, /原文摘录 · 未改写 · 语料核查于/, `原有 note 内容要保留：${result.note}`);
});

test('升学显式给了年份和地区：note 不提默认值', async () => {
  const result = advancement.ask('2026年广东省普通专升本考试科目有哪些');
  assert.equal(result.behavior, 'answer', `显式范围的题应该能答：${result.note}`);
  assert.equal(result.assumedYear, false);
  assert.equal(result.assumedRegion, false);
  assert.equal(
    /问题未写(年份|地区)/.test(result.note),
    false,
    `用户自己写了范围就不能说「未写」：${result.note}`,
  );
});

