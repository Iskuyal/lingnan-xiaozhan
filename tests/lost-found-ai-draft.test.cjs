/**
 * 失物招领 · AI 拍照脱敏起草（Track A2 客户端，先写红用例）。
 *
 * 契约（设计 01 屏 + 实施计划 A2）：
 * - 调用 `ai` 云函数的 `vision`（`feature: 'lost-found-draft'`），图片走事件顶层 fileID；
 * - 返回**结构化建议**：类别/标题/公开描述 + 敏感信息脱敏提醒 + 建议隐藏的私密核验特征；
 * - 结果必须带上「图片是否真的过了内容安全」（`safety.checked`），页面据此决定金色 tag
 *   还是琥珀警告，不许把未检画成已检；
 * - 用完删除临时云图（成功、失败、解析不出都要删）；
 * - **绝不允许把私密核验特征送进模型**：这一点用「发出去的事件里不能出现 sentinel」证明。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const draft = require('../dist/services/lost-found/ai.js');
const { POST_CATEGORIES } = require('../dist/services/lost-found/types.js');

const FILE_ID = 'cloud://env-1.abc/lost-found-drafts/0123456789abcdef/abc123-12345678.png';

/** 一次成功草稿返回的模型 JSON（图片是样品图的描述）。 */
function modelJson(overrides = {}) {
  return JSON.stringify({
    category: '其他',
    title: '在一教丢失一个白色保温杯',
    description: '白色圆柱形保温杯，磨砂杯身，带黑色便携提绳。',
    sensitiveHints: ['杯底贴纸上的编号属于可识别信息，建议不要写入公开描述'],
    privateTraits: ['杯底贴有黄色卡通贴纸', '侧面有轻微磕碰划痕'],
    ...overrides,
  });
}

/**
 * 桩：`callAi` 返回给定结果；同时记录发出去的事件与删除调用。
 *
 * `DraftServices` 是**扁平**的注入点（`callAi` / `userMessage` / `discardDraftPhoto`），
 * 刻意不做成 `{ ai, lostFound }` 两个子对象：服务层只需要这三个函数，
 * 多一层分组会让「到底注入了哪个依赖」变得含糊。
 */
function stubModules(callResult, options = {}) {
  const calls = [];
  const discarded = [];
  return {
    calls,
    discarded,
    services: {
      async callAi(data) {
        calls.push(data);
        return callResult;
      },
      userMessage(result) {
        if (result.ok) return '';
        return result.message !== '' ? result.message : `失败:${result.failureClass}`;
      },
      async discardDraftPhoto(fileID) {
        discarded.push(fileID);
        if (options.discardFails === true) return { ok: false, failureClass: 'internal', message: '删除失败', data: {} };
        return { ok: true, failureClass: '', message: '', data: { fileID, deleted: 1 } };
      },
    },
  };
}

function okCall(text, safety = { checked: true, passed: true }) {
  return {
    ok: true,
    failureClass: '',
    message: '',
    detail: '',
    text,
    capWarning: '',
    safety: { provider: 'wechat', api: 'security.msgSecCheck', passed: safety.passed, checked: safety.checked, detail: '' },
    warnings: [],
    citations: [],
    advancement: null,
  };
}

function failedCall(failureClass, message = '') {
  return {
    ok: false,
    failureClass,
    message,
    detail: 'detail-from-server',
    text: '',
    capWarning: '',
    safety: null,
    warnings: [],
    citations: [],
    advancement: null,
  };
}

test('draftFromPhoto：调用 vision 且 feature 是 lost-found-draft，图片走事件顶层 fileID', async () => {
  const stub = stubModules(okCall(modelJson()));
  await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(stub.calls.length, 1);
  const event = stub.calls[0];
  assert.equal(event.action, 'vision');
  assert.equal(event.feature, 'lost-found-draft');
  assert.deepEqual(event.image, { fileID: FILE_ID });
  assert.equal(Array.isArray(event.messages) && event.messages.length, 1);
});

test('draftFromPhoto：解析出类别/标题/描述与脱敏提醒、私密特征建议', async () => {
  const stub = stubModules(okCall(modelJson()));
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'draft', JSON.stringify(outcome));
  assert.equal(outcome.suggestion.category, '其他');
  assert.equal(outcome.suggestion.title, '在一教丢失一个白色保温杯');
  assert.match(outcome.suggestion.description, /磨砂杯身/);
  assert.equal(outcome.suggestion.sensitiveHints.length, 1);
  assert.equal(outcome.suggestion.privateTraits.length, 2);
  assert.equal(outcome.checked, true, '图片真的过了内容安全时才允许画金色 tag');
});

test('draftFromPhoto：真实模型把 sensitiveHints/privateTraits 返回为字符串时也能按分号/换行收敛保留', async () => {
  // 2026-12-03 真云冒烟实际返回的形态：模型内容准确但把两个数组字段写成了字符串。
  const realCloudShape = JSON.stringify({
    category: '其他',
    title: '深蓝色保温杯，黑色杯盖',
    description: '深蓝色不锈钢保温杯，黑色杯盖，杯身中部贴有一张白色长方形标签（内容已隐去）。',
    sensitiveHints: '杯身白色标签上印有姓名和学号，公开发布前请打码或遮挡。',
    privateTraits: '杯身下部黄色圆形五角星贴纸的位置与大小；白色标签贴在杯身上的高度和倾斜角度。',
  });
  const stub = stubModules(okCall(realCloudShape));
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'found', services: stub.services });
  assert.equal(outcome.kind, 'draft');
  assert.deepEqual(outcome.suggestion.sensitiveHints, ['杯身白色标签上印有姓名和学号，公开发布前请打码或遮挡。']);
  assert.deepEqual(outcome.suggestion.privateTraits, [
    '杯身下部黄色圆形五角星贴纸的位置与大小',
    '白色标签贴在杯身上的高度和倾斜角度。',
  ]);
  assert.match(draft.DRAFT_SYSTEM_PROMPT, /"sensitiveHints":\s*\[/, '提示词应明示 sensitiveHints 为数组');
  assert.match(draft.DRAFT_SYSTEM_PROMPT, /"privateTraits":\s*\[/, '提示词应明示 privateTraits 为数组');
});

test('draftFromPhoto：类别不在白名单时清空，不把任意串塞进表单', async () => {
  const stub = stubModules(okCall(modelJson({ category: '保温杯（不在白名单）' })));
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'draft');
  assert.equal(outcome.suggestion.category, '');
  assert.ok(POST_CATEGORIES.length > 0);
});

test('draftFromPhoto：内容安全未真正执行时 checked=false（页面必须走琥珀态）', async () => {
  const stub = stubModules(okCall(modelJson(), { checked: false, passed: true }));
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'draft');
  assert.equal(outcome.checked, false);
});

test('draftFromPhoto：模型输出不是 JSON 时给可读失败，不让页面崩', async () => {
  const stub = stubModules(okCall('抱歉，我看不清这张图片。'));
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'unavailable');
  assert.notEqual(outcome.message, '');
});

test('draftFromPhoto：AI 失败时返回可读结果而不是抛错（手工发布不受阻）', async () => {
  for (const [failureClass, expected] of [['model_unavailable', /AI|稍后|重试/], ['content_rejected', /内容|换一张|安全/], ['quota_exhausted', /上限|额度|稍后/]]) {
    const stub = stubModules(failedCall(failureClass));
    const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
    assert.equal(outcome.kind, 'unavailable', `${failureClass} 应走降级`);
    assert.match(outcome.message, expected, `${failureClass} 的文案要能指导学生下一步: ${outcome.message}`);
  }
});

test('draftFromPhoto：无论成功失败都删掉临时云图', async () => {
  const success = stubModules(okCall(modelJson()));
  await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: success.services });
  assert.deepEqual(success.discarded, [FILE_ID], '成功后必须删除临时图');

  const failed = stubModules(failedCall('model_unavailable'));
  await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: failed.services });
  assert.deepEqual(failed.discarded, [FILE_ID], '失败后同样要删除临时图');
});

test('draftFromPhoto：删除失败不影响草稿结果（临时图待后台清理）', async () => {
  const stub = stubModules(okCall(modelJson()), { discardFails: true });
  const outcome = await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'draft');
  assert.deepEqual(stub.discarded, [FILE_ID]);
});

test('draftFromPhoto：绝不把私密核验特征送进模型（sentinel 不得出现在事件里）', async () => {
  const sentinel = '杯底贴有只属于失主的黄色贴纸';
  const stub = stubModules(okCall(modelJson()));
  await draft.draftFromPhoto(FILE_ID, {
    type: 'lost',
    // 即使调用方误传了私密特征，服务层也不许把它放进事件。
    verificationTraits: sentinel,
    services: stub.services,
  });
  const serialized = JSON.stringify(stub.calls[0]);
  assert.equal(serialized.includes(sentinel), false, `私密特征不得进入模型请求：${serialized}`);
});

test('draftFromPhoto：fileID 为空时直接降级，不发起任何云调用', async () => {
  const stub = stubModules(okCall(modelJson()));
  const outcome = await draft.draftFromPhoto('', { type: 'lost', services: stub.services });
  assert.equal(outcome.kind, 'unavailable');
  assert.equal(stub.calls.length, 0);
  assert.deepEqual(stub.discarded, []);
});

test('draftFromPhoto：提示词要求「不要把私密特征写进公开描述」', async () => {
  const stub = stubModules(okCall(modelJson()));
  await draft.draftFromPhoto(FILE_ID, { type: 'lost', services: stub.services });
  const event = stub.calls[0];
  const prompt = `${event.system}\n${event.messages.map((one) => one.text).join('\n')}`;
  assert.match(prompt, /私密|核验/, '提示词要点明公私分离');
  assert.match(prompt, /(不要|不得|禁止)/, '提示词要有明确的禁令措辞');
});

// ---------------------------------------------------------------------------
// 上传前准备：只经云函数拿路径
// ---------------------------------------------------------------------------

test('prepareDraftUpload：经云函数拿本人路径，扩展名不支持时给可读原因', () => {
  const pathModule = require('../dist/cloudfunctions/lost-found/drafts.js');
  const prefix = pathModule.draftOwnerPrefix('openid-demo');

  const good = pathModule.draftCloudPath('openid-demo', 'cup.PNG', 1700000000000);
  assert.equal(good.ok, true);
  assert.match(good.cloudPath, new RegExp(`^lost-found-drafts/${prefix}/[a-z0-9]+-[a-f0-9]{8}\\.png$`), good.cloudPath);

  const bad = pathModule.draftCloudPath('openid-demo', 'cup.gif');
  assert.equal(bad.ok, false);
  assert.notEqual(bad.reason, '');

  // 服务端的删除判据与上传形状必须同源。
  assert.equal(pathModule.isOwnDraftFile(`cloud://env.abc/${good.cloudPath.replace(/\.png$/, '.png')}`, 'openid-demo'), true);
  assert.equal(pathModule.isOwnDraftFile(`cloud://env.abc/${good.cloudPath}`, 'someone-else'), false);
});

test('发布页 WXML 落地 01 屏的 AI 拍照卡片要素', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/lost-found/publish/index.wxml'), 'utf8');
  for (const marker of [
    'AI 拍照脱敏起草',
    'ai-draft-card',
    'takeDraftPhoto',
    'adoptDraft',
    'ignoreDraft',
    // 降级约定：AI 或审核失败不影响手工文字发布
    /拍照识别|图片安全/,
  ]) {
    if (typeof marker === 'string') assert.ok(markup.includes(marker), `发布页缺少「${marker}」`);
    else assert.match(markup, marker, '发布页缺少降级说明');
  }
});
