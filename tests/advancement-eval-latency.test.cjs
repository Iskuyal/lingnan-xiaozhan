const { test } = require('node:test');
const assert = require('node:assert/strict');
const evaluator = require('../scripts/eval-advancement-model.cjs');

/** 分位数只统计有限值；n=0 时未知记 null，不填 0。 */
const empty = { n: 0, p50: null, p95: null, max: null };

test('升学评测的传输耗时为客户端端到端减服务端 elapsedMs，缺失或倒挂不填假数', () => {
  const measured = evaluator.summarizeCall({ invoked: true, result: { ok: true, text: '回答', elapsedMs: 3000 }, elapsedMs: 3250 });
  assert.equal(measured.serverElapsedMs, 3000);
  assert.equal(measured.clientElapsedMs, 3250);
  assert.equal(measured.transportMs, 250);
  assert.equal(measured.elapsedMs, 3000, '原有 elapsedMs 字段语义不变');

  const reversed = evaluator.summarizeCall({ invoked: true, result: { ok: true, text: '回答', elapsedMs: 3200 }, elapsedMs: 3100 });
  assert.equal(reversed.transportMs, 0, '客户端比服务端还短时按 0 处理，不记负数');

  const noServer = evaluator.summarizeCall({ invoked: true, result: { ok: false, failureClass: 'model_error' }, elapsedMs: 3100 });
  assert.equal(noServer.serverElapsedMs, null);
  assert.equal(noServer.transportMs, null, '服务端没回 elapsedMs 时不猜传输耗时');

  const notInvoked = evaluator.summarizeCall({ invoked: false, err: 'bridge failure', elapsedMs: null });
  assert.equal(notInvoked.transportMs, null);
  assert.equal(evaluator.transportMsOf(3250, 3000), 250);
  assert.equal(evaluator.transportMsOf(3100, 3200), 0);
  assert.equal(evaluator.transportMsOf(undefined, 3000), null);
  assert.equal(evaluator.transportMsOf(3250, -1), null);
});

test('升学评测分层耗时把审核与模型取自 timings，不重复计入服务端总耗时', () => {
  const layers = evaluator.summarizeLayers([
    { serverElapsedMs: 3000, clientElapsedMs: 3250, transportMs: 250, timings: { safetyNetworkMs: 300, modelNetworkMs: 2500, accountingMs: 40 } },
    { serverElapsedMs: 5000, clientElapsedMs: 5400, transportMs: 400, timings: { safetyNetworkMs: 200, modelNetworkMs: 4600 } },
    { serverElapsedMs: 1000, clientElapsedMs: 1000, transportMs: 0, timings: null },
  ]);
  assert.deepEqual(layers.auditMs, { n: 2, p50: 200, p95: 300, max: 300 });
  assert.deepEqual(layers.modelMs, { n: 2, p50: 2500, p95: 4600, max: 4600 });
  assert.deepEqual(layers.serverMs, { n: 3, p50: 3000, p95: 5000, max: 5000 });
  assert.deepEqual(layers.clientMs, { n: 3, p50: 3250, p95: 5400, max: 5400 });
  assert.deepEqual(layers.transportMs, { n: 3, p50: 250, p95: 400, max: 400 });
  assert.notEqual(layers.modelMs.max, layers.serverMs.max, '模型网络耗时取自 timings.modelNetworkMs，不与服务端总耗时混同');
  assert.match(layers.layerNote, /safetyNetworkMs/u, '分层说明须写明审核层来源');
  assert.match(layers.layerNote, /不相加|子项/u);
});

test('升学评测分层耗时没有样本时分位数记未知而不是 0', () => {
  const layers = evaluator.summarizeLayers([]);
  for (const key of ['auditMs', 'modelMs', 'serverMs', 'clientMs', 'transportMs'])
    assert.deepEqual(layers[key], empty, key);
  assert.match(layers.layerNote ?? '', /timings/u);
  assert.deepEqual(evaluator.summarizeLayers([{ timings: { safetyNetworkMs: null } }]).auditMs, empty);
});
