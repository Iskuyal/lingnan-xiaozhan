/**
 * 跨帖 AI 可解释匹配（Track A3，先写红用例）。
 *
 * 三条硬边界（docs/domain/lost-found.md T1/T8 + 实施计划 A3）：
 * 1. **只传公开字段**：`verificationTraits`、精确时间地点绝不进模型请求；
 * 2. **零泄漏**：模型给出的 similarities/conflicts/uncertainties 必须过
 *    `security.ts` 的 `explanationsLeakPrivate`，泄漏即整条丢弃（不是截断遮掩）；
 * 3. **不裁定归属**：输出只排序与解释，`confidenceBand` 不带「已确认是你的」结论；
 *    失败/超时/被拒一律退回 `rules-v1`。
 *
 * 架构坑点：`lost-found` 云函数内部互调 `ai` 会丢云调用票据（-501001）。
 * 因此重排**由客户端发起**（`ai` 的 `chat`，feature `lost-found-match`），
 * 结果通过 `persistMatchRerank` 写回匹配表；服务端只做校验与落库，不自己调模型。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const matches = require('../dist/cloudfunctions/lost-found/matches.js');

const OWNER = 'openid-match-owner';
const OTHER = 'openid-match-other';
const NOW = Date.parse('2026-11-28T10:00:00Z');

const PRIVATE_TRAIT = '杯底贴有黄色卡通贴纸';

function postInput(overrides = {}) {
  return {
    type: 'lost',
    category: '其他',
    title: '在一教丢失一个白色保温杯',
    description: '白色圆柱形保温杯，磨砂杯身，带黑色便携提绳。',
    timeRange: { start: '2026-11-27', end: '2026-11-27' },
    locationArea: '一教',
    images: [],
    verificationTraits: PRIVATE_TRAIT,
    agree: true,
    ...overrides,
  };
}

/** 建一条源帖 + 一条候选帖（相反类型、同类别同区域、时间重叠）。 */
async function seedPair() {
  const { db, stores } = createDb();
  const source = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(source.ok, true, source.message);
  const candidate = await posts.createPost(db, OTHER, postInput({
    type: 'found',
    title: '一教走廊捡到白色磨砂保温杯',
    description: '白色圆柱杯身，带黑色便携提绳，已交至服务点。',
    verificationTraits: '另一条私密特征：杯盖内侧有刻字',
  }), { now: NOW + 10 });
  assert.equal(candidate.ok, true, candidate.message);
  const listed = await matches.listMatches(db, source.data.postId, { now: NOW + 20 }, OWNER);
  assert.equal(listed.ok, true, listed.message);
  return {
    db,
    stores,
    sourcePostId: source.data.postId,
    candidatePostId: candidate.data.postId,
    matchId: listed.data.matches[0].matchId,
  };
}

/** 一份合规的重排结果：只谈公开字段。 */
function rerank(overrides = {}) {
  return {
    rankOrder: [],
    explanations: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 服务端落库入口：校验、零泄漏、版本标记
// ---------------------------------------------------------------------------

test('persistMatchRerank：写入 AI 版本与结构化解释，rank 按给定顺序重排', async () => {
  const seed = await seedPair();
  const result = await matches.persistMatchRerank(seed.db, OWNER, seed.sourcePostId, rerank({
    modelVersion: 'model-x-2026-11',
    promptVersion: 'prompt-v1',
    explanations: [{
      matchId: seed.matchId,
      similarities: ['物品形态（白色磨砂杯身 + 黑色提绳）与一教区域均一致'],
      conflicts: ['拾获帖未说明杯盖材质，需口头核实'],
      uncertainties: ['两帖均未公开底部特征，留待人工核对'],
      confidenceBand: 'high',
    }],
  }), { now: NOW + 100 });
  assert.equal(result.ok, true, result.message);
  const row = allRows(seed.stores, 'lost_found_matches')[0];
  assert.equal(row.modelVersion, 'model-x-2026-11');
  assert.equal(row.promptVersion, 'prompt-v1');
  assert.equal(row.confidenceBand, 'high');
  assert.equal(row.ruleVersion, 'rules-v1', '规则版本保留：降级时页面要能说清来源');
  assert.equal(row.similarities.length, 1);
  // 不裁定归属：只保留「需要人工核验」这条结构性标记与提示。
  assert.equal(row.needsHumanVerification, true);
});

test('persistMatchRerank：解释里出现私密核验特征原文时整条落回 rules-v1', async () => {
  const seed = await seedPair();
  const result = await matches.persistMatchRerank(seed.db, OWNER, seed.sourcePostId, rerank({
    modelVersion: 'model-x',
    promptVersion: 'prompt-v1',
    explanations: [{
      matchId: seed.matchId,
      // 把发布者的私密特征抄进了公开解释——这是必须拦下的泄漏。
      similarities: [`候选描述与「${PRIVATE_TRAIT}」一致`],
      conflicts: [],
      uncertainties: [],
      confidenceBand: 'high',
    }],
  }), { now: NOW + 100 });

  assert.equal(result.ok, true, '泄漏不该让整次调用失败，而是降级');
  assert.equal(result.data.degraded, true, '必须明确告知这次降级了');
  const row = allRows(seed.stores, 'lost_found_matches')[0];
  assert.equal(row.modelVersion, '', '泄漏的那次重排不得落库');
  assert.equal(JSON.stringify(row).includes(PRIVATE_TRAIT), false, '私密特征不得进入候选记录');
  assert.equal(row.needsHumanVerification, true);
});

test('persistMatchRerank：候选帖不属于本次召回时拒绝（不能凭 matchId 改写别人的候选）', async () => {
  const seed = await seedPair();
  const result = await matches.persistMatchRerank(seed.db, OWNER, seed.sourcePostId, rerank({
    modelVersion: 'model-x',
    promptVersion: 'prompt-v1',
    explanations: [{
      matchId: 'match-not-in-this-post',
      similarities: ['编造的依据'],
      conflicts: [],
      uncertainties: [],
      confidenceBand: 'low',
    }],
  }), { now: NOW + 100 });
  // 未知 matchId 被丢弃，但不算整次失败：其余候选仍可重排。
  assert.equal(result.ok, true, result.message);
  assert.equal(result.data.applied, 0);
});

test('persistMatchRerank：非帖主不得重排他人帖子的候选', async () => {
  const seed = await seedPair();
  const result = await matches.persistMatchRerank(seed.db, OTHER, seed.sourcePostId, rerank({
    modelVersion: 'model-x',
    promptVersion: 'prompt-v1',
    explanations: [],
  }), { now: NOW + 100 });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'forbidden');
});

test('persistMatchRerank：没有 modelVersion 时不标 AI（不许空着声称比对过）', async () => {
  const seed = await seedPair();
  const result = await matches.persistMatchRerank(seed.db, OWNER, seed.sourcePostId, rerank({
    explanations: [{
      matchId: seed.matchId,
      similarities: ['类别一致'],
      conflicts: [],
      uncertainties: [],
      confidenceBand: 'low',
    }],
  }), { now: NOW + 100 });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.data.degraded, true);
  const row = allRows(seed.stores, 'lost_found_matches')[0];
  assert.equal(row.modelVersion, '');
});

// ---------------------------------------------------------------------------
// 客户端重排事件：只传公开字段
// ---------------------------------------------------------------------------

const rerankService = require('../dist/services/lost-found/match.js');

test('matchChatEvent：事件里只有公开字段，绝不出现私密核验特征', () => {
  const event = rerankService.matchChatEvent({
    source: {
      postId: 'post-1',
      type: 'lost',
      category: '其他',
      title: '在一教丢失一个白色保温杯',
      description: '白色圆柱形保温杯，磨砂杯身。',
      timeRange: { start: '2026-11-27', end: '2026-11-27' },
      timeSlot: 'afternoon',
      locationArea: '一教',
      // 调用方即使误传，也不许被拼进事件。
      verificationTraits: PRIVATE_TRAIT,
    },
    candidates: [{
      matchId: 'match-1',
      postId: 'post-2',
      title: '一教走廊捡到白色磨砂保温杯',
      description: '白色圆柱杯身，带黑色便携提绳。',
      locationArea: '一教',
      timeRange: { start: '2026-11-27', end: '2026-11-27' },
      timeSlot: 'afternoon',
      verificationTraits: '另一条私密特征',
    }],
  });
  assert.equal(event.action, 'chat');
  assert.equal(event.feature, 'lost-found-match');
  const serialized = JSON.stringify(event);
  assert.equal(serialized.includes(PRIVATE_TRAIT), false, `私密特征进了模型请求：${serialized}`);
  assert.equal(serialized.includes('另一条私密特征'), false, '候选的私密特征同样不得出现');
  // 送进模型的只有 matchId 与公开字段：postId 是站内标识，对模型判断没有用处，
  // 多传一个标识就多一处可以拼出内部结构的地方。
  assert.match(serialized, /matchId=match-1/, '候选的 matchId 要传进去（它是唯一能落库的键）');
  assert.equal(serialized.includes('post-2'), false, '不必把候选的 postId 送进模型');
  assert.match(serialized, /白色磨砂保温杯/, '候选的公开标题要传进去');
});

test('matchChatEvent：候选超过上限时截断（服务端召回 ≤10，重排只看前 5 条）', () => {
  const candidates = [];
  for (let index = 0; index < 12; index += 1) {
    candidates.push({
      matchId: `match-${index}`,
      postId: `post-${index}`,
      title: `候选 ${index}`,
      description: '描述',
      locationArea: '一教',
      timeRange: { start: '2026-11-27', end: '2026-11-27' },
      timeSlot: 'afternoon',
    });
  }
  const event = rerankService.matchChatEvent({
    source: {
      postId: 'post-src',
      type: 'lost',
      category: '其他',
      title: '标题',
      description: '描述',
      timeRange: { start: '2026-11-27', end: '2026-11-27' },
      timeSlot: 'afternoon',
      locationArea: '一教',
    },
    candidates,
  });
  assert.equal(rerankService.RERANK_TOP_K, 5, '重排只看前 5 条');
  const body = event.messages.map((one) => one.text).join('\n');
  const sent = [...body.matchAll(/候选 \d+｜matchId=match-(\d+)/g)].map((one) => Number(one[1]));
  assert.deepEqual(sent, [0, 1, 2, 3, 4], `只应发送前 5 条候选，实际 ${JSON.stringify(sent)}`);
});

test('matchChatEvent：提示词明确「只排序与解释，不裁定归属」', () => {
  const event = rerankService.matchChatEvent({
    source: {
      postId: 'post-1', type: 'lost', category: '其他', title: '标题', description: '描述',
      timeRange: { start: '2026-11-27', end: '2026-11-27' }, timeSlot: 'afternoon', locationArea: '一教',
    },
    candidates: [{
      matchId: 'match-1', postId: 'post-2', title: '候选', description: '描述',
      locationArea: '一教', timeRange: { start: '2026-11-27', end: '2026-11-27' }, timeSlot: 'afternoon',
    }],
  });
  const prompt = `${event.system}\n${event.messages.map((one) => one.text).join('\n')}`;
  assert.match(prompt, /不.*裁定|只.*排序|归属.*人工/);
  assert.match(prompt, /(不要|不得|绝不).*是.*(谁|你的)/, '提示词要有明确的不裁定归属禁令');
});

test('rerankOutcomeOf：模型输出解析成可落库的重排结果，非法条目丢弃', () => {
  const outcome = rerankService.rerankOutcomeOf(JSON.stringify({
    modelVersion: 'model-x',
    explanations: [
      { matchId: 'match-1', similarities: ['A'], conflicts: [], uncertainties: ['U'], confidenceBand: 'high' },
      { matchId: 'match-2', similarities: ['B'], conflicts: ['C'], uncertainties: [], confidenceBand: 'nonsense' },
      { matchId: '', similarities: [], conflicts: [], uncertainties: [], confidenceBand: 'low' },
    ],
  }));
  assert.equal(outcome.kind, 'rerank');
  assert.equal(outcome.result.modelVersion, 'model-x');
  assert.equal(outcome.result.explanations.length, 2, 'matchId 为空的条目要丢弃');
  assert.equal(outcome.result.explanations[1].confidenceBand, 'low', '非法 confidenceBand 收敛为 low');
});

test('rerankOutcomeOf：模型输出不是 JSON 时退回规则态', () => {
  const outcome = rerankService.rerankOutcomeOf('抱歉我无法比较这两条帖子。');
  assert.equal(outcome.kind, 'rules');
  assert.equal(outcome.result.explanations.length, 0);
});

test('rerankOutcomeOf：AI 失败（超时/被拒/额度）一律退回 rules-v1', () => {
  for (const failureClass of ['model_unavailable', 'content_rejected', 'quota_exhausted', 'internal']) {
    const outcome = rerankService.rerankOutcomeOf('', {
      ok: false,
      failureClass,
      message: '服务端文案',
      detail: '',
      text: '',
      capWarning: '',
      safety: null,
      warnings: [],
      citations: [],
      advancement: null,
    });
    assert.equal(outcome.kind, 'rules', `${failureClass} 必须退回规则态`);
    assert.equal(outcome.message, '服务端文案');
  }
});

// ---------------------------------------------------------------------------
// 02 屏：详情页的双态渲染
// ---------------------------------------------------------------------------

const fs = require('node:fs');
const path = require('node:path');

test('详情页 WXML 同时具备 AI 优选态与规则降级态，且写明不裁定归属', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/lost-found/detail/index.wxml'), 'utf8');
  assert.ok(markup.includes('AI 优选'), '要有 AI 优选徽章');
  assert.ok(markup.includes('仅用公开字段'), '要标注只用公开字段');
  assert.ok(markup.includes('规则候选'), '要有规则候选徽章');
  assert.ok(markup.includes('未经 AI 比对'), '规则态要显式说明没做 AI 比对（不能只靠颜色）');
  assert.ok(markup.includes('AI 只排序与解释，不裁定归属'), '必须显式写明不裁定归属');
  // 反馈动作两种态都要有。
  assert.ok(markup.includes('bindtap="sendFeedback"'), '要有「有帮助 / 不相关」反馈动作');
  assert.ok(markup.includes('data-feedback="helpful"') && markup.includes('data-feedback="irrelevant"'), '两个反馈动作都要绑上');
});
