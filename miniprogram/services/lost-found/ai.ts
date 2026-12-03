/**
 * 失物招领 · AI 拍照脱敏起草（Track A2，设计 01 屏）。
 *
 * 一次起草是「临时图 → 内容安全 → 视觉模型 → 结构化建议 → 删图」的过程：
 *
 * 1. 先经 `lost-found` 的 `prepareDraftPhoto` 拿**本人**的上传路径（形状由服务端定，
 *    因为 `ai` 云函数的 `assertOwnPhotoFile` 只认 `lost-found-drafts/{16位hex}/…`）；
 * 2. 上传后调 `ai` 的 `vision`（`feature: 'lost-found-draft'`）：图片内容安全在云函数里
 *    先过一遍，再过视觉模型；
 * 3. 模型返回的 JSON 收敛成本页可用的建议：类别（白名单外清空）、标题、公开描述、
 *    敏感信息提醒、**建议留作私密核验特征**的条目；
 * 4. **无论成功还是失败都删临时图**——临时图是一次起草的中间物，留着只是垃圾。
 *
 * 三条硬边界：
 * - **绝不把私密核验特征送进模型**。本模块的入参 `verificationTraits` 有意**不使用**：
 *   它存在只是为了在测试里放一个 sentinel，证明它确实没被拼进事件。模型只能看图片本身。
 * - 建议只是建议：采纳与否由用户点，页面不会自动改写已填内容。
 * - 失败一律降级成可读结果，不抛错——拍照起草不可用时，手工文字发布必须照常可用。
 */
import { AI_MESSAGES, callAi, visionEvent } from '../ai';
import { discardDraftPhoto } from './index';
import { extractJson } from '../ai';
import { POST_CATEGORIES } from './types';
import type { AiCallResult, FailureClass } from '../ai';

/** 本次业务落点（服务端记账按它统计；与云函数侧同名，跨包有意复制）。 */
export const LOST_FOUND_DRAFT_FEATURE = 'lost-found-draft';

/**
 * 拍照起草的兜底文案：在 AI 通用文案之后补一句「手工仍可用」。
 *
 * 为什么不用 `services/ai` 的 `userMessage` 原文：那句是为对话场景写的（「换个说法再试」），
 * 而这里的用户手上是一张照片和一张空表单，需要知道的是「还能不能发布」。
 * 服务端给了 `message` 时仍然优先用它（改措辞不用改代码）。
 */
const DRAFT_FALLBACK: Record<FailureClass, string> = {
  model_unavailable: 'AI 起草暂时不可用，可以先手工填写；已填的内容不会丢',
  content_rejected: '这张照片没有通过内容安全检测，请换一张，或直接手工填写',
  quota_exhausted: '本月 AI 用量已达上限，可以先用文字发布',
  invalid_request: '这张照片没能被 AI 处理，可以换个角度重拍，或直接手工填写',
  internal: 'AI 起草暂时不可用，可以先手工填写',
  citation_unverified: 'AI 起草暂时不可用，可以先手工填写',
};

/** 视觉调用的输出上限：只要一段短 JSON。 */
const DRAFT_MAX_TOKENS = 700;

/**
 * 视觉识别最多试几带。
 *
 * 物品照片不需要按节次分带（那是课表页的手段），这里显式给 1：分带会让同一张图片
 * 被模型读多遍，成本与耗时都翻倍，而对「一只杯子」没有收益。
 */
const DRAFT_BANDS = 1;

/** 系统提示词：只描述可见特征，公私分离，看不出就说看不出。 */
export const DRAFT_SYSTEM_PROMPT = [
  '你是校园失物招领的图片起草助手。用户会给你一张物品照片，你只根据照片里**看得见**的内容起草信息。',
  '必须遵守：',
  '1. 只输出一个 JSON 对象，形如 {"category":"","title":"","description":"","sensitiveHints":[""],"privateTraits":[""]}，其中 sensitiveHints 与 privateTraits 为字符串数组（无内容时给空数组 []），不要输出其它文字；',
  '2. category 只能取以下之一：' + POST_CATEGORIES.join('、') + '；判断不出就留空字符串；',
  '3. title 不超过 30 字，description 不超过 120 字，只写外观与形态，不写任何联系方式、姓名、学号、证件号；',
  '4. sensitiveHints 放「照片里出现的、不适合公开的信息」（例如贴纸上的编号、行李牌上的姓名），写成给用户看的一句提醒；',
  '5. privateTraits 放「适合留作私密核验特征的细节」（例如杯底贴纸的颜色、划痕位置），这些**不会**写进公开描述；',
  '6. 看不到的细节不要编造；照片模糊或不是物品时，把对应字段留空并在 sensitiveHints 里说明看不清。',
  '7. 不要判断物品是谁的，也不要在 description 里写「已确认是你的」这类结论。',
].join('\n');

/** 用户消息：说明这是哪一类帖子，避免模型把拾获写成丢失。 */
function draftPrompt(type: 'lost' | 'found'): string {
  const side = type === 'lost' ? '寻物（我丢了东西）' : '拾获（我捡到了东西）';
  return `这是一条${side}的帖子配图。请按系统要求输出 JSON 建议，只描述照片中可见的外观特征。`;
}

/** 收敛后的起草建议（页面直接可用）。 */
export interface DraftSuggestion {
  /** 白名单内则在列表里，否则空串。 */
  category: string;
  title: string;
  description: string;
  /** 敏感信息脱敏提醒（给用户看的一句句说明）。 */
  sensitiveHints: string[];
  /** 建议隐藏、留作私密核验特征的细节。 */
  privateTraits: string[];
}

export type DraftOutcome =
  | {
    kind: 'draft';
    suggestion: DraftSuggestion;
    /** 图片是否**真的**过了内容安全；false 时页面必须走琥珀警告态。 */
    checked: boolean;
    /** 服务端给出的草稿级提示（如「内容安全未完整执行」），一般直接上屏。 */
    note: string;
  }
  | {
    kind: 'unavailable';
    /** 可直接展示给用户的原因。 */
    message: string;
    /** 排查细节（不上屏）。 */
    detail: string;
  };

/** 依赖注入点：调用方给桩，测试不必假装有云环境。 */
export interface DraftServices {
  callAi?: typeof callAi;
  discardDraftPhoto?: typeof discardDraftPhoto;
}

function resolve(services: DraftServices | undefined): Required<DraftServices> {
  return {
    callAi: services === undefined || services.callAi === undefined ? callAi : services.callAi,
    discardDraftPhoto: services === undefined || services.discardDraftPhoto === undefined
      ? discardDraftPhoto
      : services.discardDraftPhoto,
  };
}

/** 只留非空字符串，并按长度上限截断（模型可能写长句或把数组字段写成单条字符串）。 */
function strings(value: unknown, maxLength: number, limit: number): string[] {
  const source = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[；;\n]+/u)
      : [];
  const rows: string[] = [];
  for (const item of source) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (text === '') continue;
    rows.push(text.slice(0, maxLength));
    if (rows.length >= limit) break;
  }
  return rows;
}

/** 把模型输出收敛成建议；字段与长度上限对应服务端的帖子校验。 */
export function suggestionOf(raw: Record<string, unknown>): DraftSuggestion {
  const category = typeof raw.category === 'string' ? raw.category.trim() : '';
  return {
    category: (POST_CATEGORIES as readonly string[]).includes(category) ? category : '',
    title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 30) : '',
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : '',
    sensitiveHints: strings(raw.sensitiveHints, 120, 3),
    privateTraits: strings(raw.privateTraits, 100, 3),
  };
}

/** 建议里有没有任何可采纳的内容（全空时不值得占用屏幕）。 */
export function hasSuggestion(suggestion: DraftSuggestion): boolean {
  return suggestion.category !== '' || suggestion.title !== '' || suggestion.description !== ''
    || suggestion.sensitiveHints.length > 0 || suggestion.privateTraits.length > 0;
}

/**
 * 失败文案：服务端 `message` 优先，其次拍照起草专用兜底，最后才是通用 AI 文案。
 *
 * 顺序不能反：负责人改云函数环境变量里的文案应当立刻生效；而「换个说法再试」
 * 这种对话语义的兜底不能落到拍照路径上。
 */
export function draftFailureMessage(call: AiCallResult): string {
  if (call.ok) return '';
  if (call.message !== '') return call.message;
  const specific = call.failureClass === '' ? '' : DRAFT_FALLBACK[call.failureClass];
  if (specific !== undefined && specific !== '') return specific;
  return AI_MESSAGES.internal;
}

/**
 * 一次拍照脱敏起草。
 *
 * `options.verificationTraits` **故意不使用**：私密核验特征不进模型。参数保留是为了让
 * 「送进去了没有」这件事可被测试断言，而不是靠读代码相信。
 */
export async function draftFromPhoto(
  fileID: string,
  options: {
    type: 'lost' | 'found';
    verificationTraits?: string;
    services?: DraftServices;
  },
): Promise<DraftOutcome> {
  const deps = resolve(options.services);
  const id = typeof fileID === 'string' ? fileID.trim() : '';
  if (id === '') {
    return { kind: 'unavailable', message: '这张照片没有上传成功，请重拍或先用文字填写', detail: 'fileID 为空' };
  }

  let call: AiCallResult;
  try {
    call = await deps.callAi(visionEvent(
      LOST_FOUND_DRAFT_FEATURE,
      DRAFT_SYSTEM_PROMPT,
      draftPrompt(options.type),
      { fileID: id },
      DRAFT_MAX_TOKENS,
      DRAFT_BANDS,
    ));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // 调用没到达云端（未部署/断网/权限）：一样要清临时图，一样降级。
    await deps.discardDraftPhoto(id);
    return { kind: 'unavailable', message: 'AI 起草暂时不可用，可以先手工填写', detail };
  }

  // 无论下面的解析成不成功，这次起草的临时图都已经用完了。
  await deps.discardDraftPhoto(id);

  if (!call.ok) {
    return {
      kind: 'unavailable',
      message: draftFailureMessage(call),
      detail: call.detail,
    };
  }

  const parsed = extractJson(call.text);
  if (parsed === null) {
    return {
      kind: 'unavailable',
      message: '这张照片没能识别出可用信息，可以换个角度重拍，或直接手工填写',
      detail: call.text.slice(0, 200),
    };
  }
  const suggestion = suggestionOf(parsed);
  if (!hasSuggestion(suggestion)) {
    return {
      kind: 'unavailable',
      message: '这张照片没能识别出可用信息，可以换个角度重拍，或直接手工填写',
      detail: call.text.slice(0, 200),
    };
  }
  // `safety.checked !== true` 说明这次没有真正过检（通道关闭或降级放行）：
  // 页面必须走琥珀警告态，绝不能画成「图片已过安全检测」。
  const checked = call.safety !== null && call.safety.checked === true;
  return {
    kind: 'draft',
    suggestion,
    checked,
    note: checked ? '' : '这次的图片没有经过完整的内容安全检测，采纳前请自行确认照片内容。',
  };
}

/** 采纳时拼给页面的补丁：只写公开字段与私密特征，不动类型与时间。 */
export function adoptPatch(suggestion: DraftSuggestion): {
  category: string;
  title: string;
  description: string;
  verificationTraits: string;
} {
  return {
    category: suggestion.category,
    title: suggestion.title,
    description: suggestion.description,
    verificationTraits: suggestion.privateTraits.join('；').slice(0, 200),
  };
}
