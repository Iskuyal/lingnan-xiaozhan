/**
 * 国赛 vision 首评执行器（scripts/eval-national-vision.cjs）的**前置闸门**与停止条件。
 *
 * 这些断言守的是计划第 3 节的止损规则：缺用量快照、日余量不足、图超 1MB、
 * 命中 quota / 云调用票据异常，都必须挡住或立即停止，不能"跑完再说"。
 * 测试不发起任何云调用。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  IMAGE_LIMIT_BYTES, extractCourses, stopReason, percentile, todayShanghai, preflight,
} = require('../scripts/eval-national-vision.cjs');

function tempFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-eval-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

function sample(overrides = {}) {
  return {
    file: 'x.png', variantTag: 'original', variant: 'grid',
    bytes: 200_000, sha256: 'a'.repeat(64), absolute: '', truth: { courses: [] },
    ...overrides,
  };
}

function usageSnapshot(overrides = {}) {
  return JSON.stringify({
    result: {
      ok: true,
      usageSummary: { month: '2026-11', calls: 10, costYuan: 0.2, capYuan: 50, exceeded: false },
      capWarning: '',
      userDailyLimit: { day: todayShanghai(), limit: 60, used: 3, remaining: 57 },
      ...overrides,
    },
  });
}

/** 前置检查里凭证那条与本机环境无关，测试时统一给一个占位令牌。 */
function withToken(work) {
  const previous = process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  process.env.WECHAT_DEVTOOLS_CLI_TOKEN = 'test-token-not-real';
  try {
    return work();
  } finally {
    if (previous === undefined) delete process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
    else process.env.WECHAT_DEVTOOLS_CLI_TOKEN = previous;
  }
}

test('国赛vision首评:缺用量快照即挡住，不发起调用', () => {
  withToken(() => {
    const blockers = preflight({ usage: path.join(os.tmpdir(), 'no-such-usage.json') }, [sample()]);
    assert.ok(blockers.some((item) => item.includes('缺少用量快照')), blockers.join('; '));
  });
});

test('国赛vision首评:用量快照齐备时前置通过', () => {
  withToken(() => {
    const usage = tempFile('usage.json', usageSnapshot());
    assert.deepEqual(preflight({ usage }, [sample()]), []);
  });
});

test('国赛vision首评:日余量不足本次调用数即挡住', () => {
  withToken(() => {
    const usage = tempFile('usage.json', usageSnapshot({ userDailyLimit: { day: todayShanghai(), limit: 60, used: 58, remaining: 2 } }));
    const blockers = preflight({ usage }, [sample(), sample({ file: 'y.png' }), sample({ file: 'z.png' })]);
    assert.ok(blockers.some((item) => item.includes('个人日余量')), blockers.join('; '));
  });
});

test('国赛vision首评:快照不是当日即挡住', () => {
  withToken(() => {
    const usage = tempFile('usage.json', usageSnapshot({ userDailyLimit: { day: '2026-01-01', limit: 60, used: 3, remaining: 57 } }));
    const blockers = preflight({ usage }, [sample()]);
    assert.ok(blockers.some((item) => item.includes('不是当日')), blockers.join('; '));
  });
});

test('国赛vision首评:当月已达上限或过告警线即挡住', () => {
  withToken(() => {
    const exceeded = tempFile('a.json', usageSnapshot({ usageSummary: { calls: 1, costYuan: 60, capYuan: 50, exceeded: true } }));
    assert.ok(preflight({ usage: exceeded }, [sample()]).some((item) => item.includes('已达上限')));
    const warned = tempFile('b.json', usageSnapshot({ capWarning: '已达告警线' }));
    assert.ok(preflight({ usage: warned }, [sample()]).some((item) => item.includes('告警线')));
  });
});

test('国赛vision首评:图片超过 1MB 上限即挡住（上传阶段就会被拒）', () => {
  withToken(() => {
    const usage = tempFile('usage.json', usageSnapshot());
    const blockers = preflight({ usage }, [sample({ bytes: IMAGE_LIMIT_BYTES + 1 })]);
    assert.ok(blockers.some((item) => item.includes('AI_MAX_IMAGE_BYTES')), blockers.join('; '));
  });
});

test('国赛vision首评:缺少 CLI 令牌即挡住并给出真实报错', () => {
  const previous = process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  delete process.env.WECHAT_DEVTOOLS_CLI_TOKEN;
  try {
    const usage = tempFile('usage.json', usageSnapshot());
    const blockers = preflight({ usage }, [sample()]);
    assert.ok(blockers.some((item) => item.includes('WECHAT_DEVTOOLS_CLI_TOKEN')), blockers.join('; '));
    assert.ok(blockers.some((item) => item.includes('CLI access token validation is enabled')));
  } finally {
    if (previous !== undefined) process.env.WECHAT_DEVTOOLS_CLI_TOKEN = previous;
  }
});

test('国赛vision首评:额度用尽与票据异常都归为停止条件', () => {
  assert.equal(stopReason({ failureClass: 'quota_exhausted', detail: '' }, { stage: 'vision' }), 'quota_exhausted');
  assert.equal(stopReason({ failureClass: 'internal', detail: '45009 fail reach max api daily quota limit' }, { stage: 'vision' }), 'quota_exhausted');
  assert.equal(stopReason({ failureClass: 'internal', detail: 'invalid code -501001' }, { stage: 'vision' }), 'safety_channel_invalid_ticket');
  assert.equal(stopReason({ failureClass: 'internal', detail: '内容安全检测不可用：HTTP 401' }, { stage: 'vision' }), 'safety_channel_auth_error');
  assert.equal(stopReason({ failureClass: 'model_unavailable', detail: '请求超时' }, { stage: 'vision' }), '');
  assert.equal(stopReason(null, { stage: 'upload' }), 'client_pipeline_upload');
  assert.equal(stopReason({ callError: 'x' }, { stage: 'vision', callError: 'boom' }), 'call_error');
});

test('国赛vision首评:模型输出能被解析为 courses，取不到时留原文', () => {
  assert.deepEqual(extractCourses({ ok: true, text: '{"courses":[{"name":"高等数学"}]}' }).courses, [{ name: '高等数学' }]);
  assert.deepEqual(extractCourses({ ok: true, text: '```json\n{"courses":[]}\n```' }).courses, []);
  const broken = extractCourses({ ok: true, text: '这不是 JSON' });
  assert.deepEqual(broken.courses, []);
  assert.equal(broken.raw, '这不是 JSON');
  assert.deepEqual(extractCourses({ ok: false, failureClass: 'internal' }).courses, []);
});

test('国赛vision首评:百分位按最近秩取，空数组不给数', () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([100], 0.5), 100);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
});

test('国赛vision首评:评测 feature 名固定，便于按 feature 归集成本', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../scripts/eval-national-vision.cjs'), 'utf8');
  assert.match(source, /const FEATURE = 'national-vision-eval'/u);
  assert.match(source, /bands: 'auto'/u);
});

test('国赛vision首评:bands 必须走 evaluate 的 payload，不能闭包引用', () => {
  // 2026-11-28 首跑的真实缺陷：automator 序列化函数体后在模拟器执行，
  // 闭包里的 bands 变成 ReferenceError，整条链一句都没写回，表现成「无响应」。
  const source = fs.readFileSync(path.resolve(__dirname, '../scripts/eval-national-vision.cjs'), 'utf8');
  assert.match(source, /const \{ base64, system, feature, bands, maxTokens \} = payload;/u);
  assert.match(source, /\}, \{ base64, system, feature: FEATURE, bands, maxTokens \}\);/u);
});

test('国赛vision首评:管线失败要留下阶段与错误，不能只取 result.detail', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../scripts/eval-national-vision.cjs'), 'utf8');
  assert.match(source, /pipelineStage: captured\?\.stage/u);
  assert.match(source, /pipelineError: captured\?\.error \?\? captured\?\.callError/u);
  // detail 必须能在 result 为空时回退到客户端管线错误。
  assert.match(source, /detail: result\?\.detail \?\? captured\?\.error/u);
});

test('国赛vision首评:管线已启动但无结果与管线未启动都算失败，且区分开', () => {
  assert.equal(stopReason(null, { stage: 'started' }), 'client_pipeline_no_response');
  assert.equal(stopReason(null, null), 'client_pipeline_no_response');
  assert.equal(stopReason(null, { stage: 'prepare-call', error: 'boom' }), 'client_pipeline_prepare-call');
  assert.equal(stopReason(null, { stage: 'upload', error: 'boom' }), 'client_pipeline_upload');
  assert.equal(stopReason(null, { stage: 'write', error: 'boom' }), 'client_pipeline_write');
});
