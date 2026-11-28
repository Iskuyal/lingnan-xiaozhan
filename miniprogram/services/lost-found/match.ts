/**
 * 失物招领 · 跨帖 AI 可解释匹配（Track A3，设计 02 屏）。
 *
 * ## 为什么重排在客户端发起
 *
 * `lost-found` 云函数内部 `cloud.callFunction({ name: 'ai' })` 会丢掉小程序侧的云调用票据，
 * 内容安全随即返回 `-501001`。所以模型调用在这里（客户端 → `ai` 的 `chat`，
 * feature `lost-found-match`），服务端只做鉴权、校验与零泄漏检查后落库
 * （`persistMatchRerank`）。
 *
 * ## 三条边界
 *
 * 1. **只传公开字段**：`matchChatEvent` 逐字段挑选，`verificationTraits` 等私密字段
 *    即使调用方误传也不会进入事件（测试用 sentinel 守着）。
 * 2. **不裁定归属**：输出只有排序与三段解释 + 置信带；提示词与页面文案都写明
 *    「AI 只排序与解释，不裁定归属」，`needsHumanVerification` 恒为真。
 * 3. **失败即降级**：超时 / 被拒 / 额度用尽 / 输出不是 JSON，一律退回 `rules-v1`
 *    （`kind: 'rules'`），页面显示规则召回态，不显示半截 AI 结论。
 */
import { callAi, chatEvent, extractJson } from '../ai';
import { persistMatchRerank, userMessage as lostFoundMessage } from './index';
import type { AiCallResult } from '../ai';
import type { LostFoundResult, MatchView, PostView, TimeRange, TimeSlot } from './types';

/** 业务落点（服务端记账按它统计；与云函数侧同名，跨包有意复制）。 */
export const LOST_FOUND_MATCH_FEATURE = 'lost-found-match';

/** 重排只看前 K 条：召回上限 10 条，靠前的才值得花模型成本。 */
export const RERANK_TOP_K = 5;

/** 候选公开信息的上限：标题与描述按帖子校验的上限截断，避免把整段长文塞进提示词。 */
const MAX_TITLE_CHARS = 40;
const MAX_DESCRIPTION_CHARS = 200;

export const MATCH_SYSTEM_PROMPT = [
  '你是校园失物招领的候选比对助手。用户会给你一条「源帖」与若干「候选帖」的**公开信息**。',
  '你的唯一工作是：为每条候选给出可核验的相符点、冲突点与不确定性，并给出置信带。',
  '必须遵守：',
  '1. 只输出一个 JSON 对象，形如 {"modelVersion":"...","explanations":[{"matchId":"...","similarities":[],"conflicts":[],"uncertainties":[],"confidenceBand":"low|medium|high"}]}，不要输出其它文字；',
  '2. 只能依据给出的公开字段（类别、标题、公开描述、区域、时间范围、时段）判断，不要猜测任何未给出的信息；',
  '3. **不要裁定物品归属**：绝不能写「这就是你的」「已确认是同一件」这类结论；归属只能由双方按核验流程人工确认；',
  '4. 拿不准就写进 uncertainties；没有冲突也要在 conflicts 里留空数组，不要编造冲突；',
  '5. 每条候选的解释不超过 3 条，每条不超过 60 字，写清「哪一项特征对上了 / 缺了什么」。',
].join('\n');

/** 只挑公开字段的候选摘要。 */
export interface CandidatePublicView {
  matchId: string;
  postId: string;
  title: string;
  description: string;
  locationArea: string;
  timeRange: TimeRange;
  timeSlot: TimeSlot;
}

function clip(text: unknown, limit: number): string {
  return typeof text === 'string' ? text.trim().slice(0, limit) : '';
}

/**
 * 把一条候选收敛成**只含公开字段**的摘要。
 *
 * 入参刻意收成 `Record<string, unknown>`：调用方拿到的 `MatchView` 只有 matchId，
 * 候选正文要另外读；而这里必须能接受「任何形状」的入参，才能保证私密字段
 * 即使混进来也进不了下一步。
 */
export function candidateOf(raw: Record<string, unknown>, matchId: string): CandidatePublicView | null {
  const postId = typeof raw.postId === 'string' ? raw.postId.trim() : '';
  if (postId === '') return null;
  const range = raw.timeRange !== null && typeof raw.timeRange === 'object'
    ? raw.timeRange as Record<string, unknown>
    : {};
  const slot = typeof raw.timeSlot === 'string' ? raw.timeSlot : 'all';
  return {
    matchId,
    postId,
    title: clip(raw.title, MAX_TITLE_CHARS),
    description: clip(raw.description, MAX_DESCRIPTION_CHARS),
    locationArea: clip(raw.locationArea, 60),
    timeRange: {
      start: typeof range.start === 'string' ? range.start : '',
      end: typeof range.end === 'string' ? range.end : '',
    },
    timeSlot: (slot === 'morning' || slot === 'noon' || slot === 'afternoon' || slot === 'evening' ? slot : 'all') as TimeSlot,
  };
}

/** 源帖同样只取公开字段。 */
export function sourceOf(post: PostView): CandidatePublicView {
  return {
    matchId: '',
    postId: post.postId,
    title: clip(post.title, MAX_TITLE_CHARS),
    description: clip(post.description, MAX_DESCRIPTION_CHARS),
    locationArea: clip(post.locationArea, 60),
    timeRange: post.timeRange,
    timeSlot: post.timeSlot,
  };
}

/**
 * 一行候选的可读摘要（提示词里用的形状）。
 *
 * 用「编号 + 字段名」而不是 JSON：模型更容易稳定输出 matchId 而不是复述结构，
 * 而 matchId 是唯一能落库的键。
 */
function candidateLine(candidate: CandidatePublicView, index: number): string {
  return [
    `候选 ${index + 1}｜matchId=${candidate.matchId}`,
    `  标题：${candidate.title}`,
    `  公开描述：${candidate.description}`,
    `  区域：${candidate.locationArea}`,
    `  时间：${candidate.timeRange.start} 至 ${candidate.timeRange.end}｜时段 ${candidate.timeSlot}`,
  ].join('\n');
}

function sourceBlock(source: CandidatePublicView): string {
  return [
    '【源帖】',
    `  标题：${source.title}`,
    `  公开描述：${source.description}`,
    `  区域：${source.locationArea}`,
    `  时间：${source.timeRange.start} 至 ${source.timeRange.end}｜时段 ${source.timeSlot}`,
  ].join('\n');
}

/**
 * 组装 `ai` 的 chat 事件。**这是唯一一处把帖子内容写给模型的地方**，
 * 因此字段白名单也只在这里维护：`verificationTraits`、`ownerOpenId` 等一律不取。
 */
export function matchChatEvent(input: {
  source: PostView | Record<string, unknown>;
  candidates: (CandidatePublicView | Record<string, unknown>)[];
}): Record<string, unknown> {
  const source = 'postId' in input.source && 'type' in input.source && 'category' in input.source
    ? sourceOf(input.source as PostView)
    : candidateOf(input.source as Record<string, unknown>, '') ?? sourceOf(input.source as unknown as PostView);
  const candidates: CandidatePublicView[] = [];
  for (const [index, raw] of input.candidates.entries()) {
    const matchId = typeof (raw as Record<string, unknown>).matchId === 'string'
      ? String((raw as Record<string, unknown>).matchId)
      : `candidate-${index}`;
    const candidate = candidateOf(raw as Record<string, unknown>, matchId);
    if (candidate === null) continue;
    candidates.push(candidate);
    if (candidates.length >= RERANK_TOP_K) break;
  }
  const lines = [sourceBlock(source), '', '【候选帖】'];
  for (const [index, candidate] of candidates.entries()) {
    lines.push(candidateLine(candidate, index));
  }
  lines.push('', '请为上面每条候选输出 JSON 解释，matchId 必须原样抄回。');
  return chatEvent(LOST_FOUND_MATCH_FEATURE, MATCH_SYSTEM_PROMPT, [{ role: 'user', text: lines.join('\n') }]);
}

/** 一条解释（与云函数侧 `RerankExplanation` 同形）。 */
export interface MatchExplanation {
  matchId: string;
  similarities: string[];
  conflicts: string[];
  uncertainties: string[];
  confidenceBand: 'low' | 'medium' | 'high';
}

export interface RerankResult {
  modelVersion: string;
  promptVersion: string;
  explanations: MatchExplanation[];
}

export type RerankOutcome =
  | { kind: 'rerank'; result: RerankResult; message: string }
  | { kind: 'rules'; result: RerankResult; message: string };

/** 空结果（降级态用它，页面不必判 null）。 */
export function emptyRerank(): RerankResult {
  return { modelVersion: '', promptVersion: '', explanations: [] };
}

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const rows: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (text === '') continue;
    rows.push(text.slice(0, 160));
    if (rows.length >= 4) break;
  }
  return rows;
}

/**
 * 把 `ai` 的返回收敛成重排结果或降级结论。
 *
 * 参数 `call` 省略时表示「还没有调用」（例如没开 AI 或被页面主动跳过），
 * 同样走 `rules`：没有结果就是没有结果，不能假装比过。
 */
export function rerankOutcomeOf(text: string, call?: AiCallResult): RerankOutcome {
  if (call !== undefined && call.ok !== true) {
    return {
      kind: 'rules',
      result: emptyRerank(),
      message: call.message !== '' ? call.message : 'AI 比对暂时不可用，下面是规则召回的候选',
    };
  }
  const parsed = extractJson(typeof text === 'string' ? text : '');
  if (parsed === null) {
    return { kind: 'rules', result: emptyRerank(), message: 'AI 输出无法解析，已退回规则召回' };
  }
  const modelVersion = typeof parsed.modelVersion === 'string' ? parsed.modelVersion.trim().slice(0, 60) : '';
  const promptVersion = typeof parsed.promptVersion === 'string' ? parsed.promptVersion.trim().slice(0, 60) : '';
  const explanations: MatchExplanation[] = [];
  if (Array.isArray(parsed.explanations)) {
    for (const item of parsed.explanations) {
      if (item === null || typeof item !== 'object') continue;
      const source = item as Record<string, unknown>;
      const matchId = typeof source.matchId === 'string' ? source.matchId.trim() : '';
      if (matchId === '') continue;
      const band = typeof source.confidenceBand === 'string' ? source.confidenceBand : '';
      explanations.push({
        matchId,
        similarities: stringsOf(source.similarities),
        conflicts: stringsOf(source.conflicts),
        uncertainties: stringsOf(source.uncertainties),
        confidenceBand: band === 'high' || band === 'medium' ? band : 'low',
      });
    }
  }
  if (explanations.length === 0) {
    return { kind: 'rules', result: emptyRerank(), message: '这次没有得到可用的 AI 解释，已退回规则召回' };
  }
  return {
    kind: 'rerank',
    result: { modelVersion, promptVersion, explanations },
    message: '',
  };
}

export interface RerankServices {
  callAi?: typeof callAi;
  persistMatchRerank?: typeof persistMatchRerank;
}

/**
 * 一次完整的跨帖重排：组装事件 → 调 `ai` → 收敛 → 写回匹配表。
 *
 * 写回失败不影响页面：本地已经拿到解释，可以先显示；下一次重进会重新写。
 * 调用方据此把 `outcome.kind === 'rerank'` 的候选渲染成金色 AI 态。
 */
export async function rerankMatches(
  sourcePostId: string,
  input: { source: PostView; candidates: CandidatePublicView[] },
  services: RerankServices = {},
): Promise<RerankOutcome> {
  const ask = services.callAi === undefined ? callAi : services.callAi;
  const persist = services.persistMatchRerank === undefined
    ? (postId: string, rerank: RerankResult) => persistMatchRerank(postId, rerank)
    : services.persistMatchRerank;

  let call: AiCallResult;
  try {
    call = await ask(matchChatEvent({ source: input.source, candidates: input.candidates }));
  } catch (error) {
    return {
      kind: 'rules',
      result: emptyRerank(),
      message: 'AI 比对暂时不可用，下面是规则召回的候选',
    };
  }
  const outcome = rerankOutcomeOf(call.text, call);
  if (outcome.kind === 'rules') return outcome;
  try {
    await persist(sourcePostId, outcome.result);
  } catch {
    // 写回失败只影响「下次重进还能不能看到 AI 解释」，不影响这次上屏。
  }
  return outcome;
}

/** 页面用的降级提示；有结果时为空串。 */
export function rerankNote(outcome: RerankOutcome): string {
  return outcome.kind === 'rerank' ? '' : outcome.message;
}

/** 背景说明（02 屏顶部那句）：两条路径都要能说清「这次是怎么排的」。 */
export function matchStageNote(matches: MatchView[]): string {
  const ai = matches.filter((match) => match.modelVersion !== '').length;
  if (ai === 0) return '规则召回 · 未经 AI 比对';
  if (ai === matches.length) return `AI 证据重排 · 仅用公开字段 · 不含私密特征`;
  return `AI 证据重排 ${ai}/${matches.length} 条 · 其余为规则召回`;
}

/** 一条候选该不该按 AI 态渲染：有 modelVersion 才算。 */
export function isAiRanked(match: MatchView): boolean {
  return match.modelVersion !== '';
}

/** 反馈动作的可用性（只有帖主能反馈；这里只做展示层判断）。 */
export function canFeedback(match: MatchView): boolean {
  return match.matchId !== '';
}
