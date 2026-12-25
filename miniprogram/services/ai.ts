/**
 * AI 云函数客户端封装（cloudfunctions/ai,Ticket 01 交付）。
 *
 * 产品里所有 AI 功能（部门问答 07 / 课表截图识别 05 / 课表助手 06）都经这里调用：
 * 密钥只在云函数环境变量，客户端只传 action / feature / 提示词与消息。
 * 三类用户可见失败（模型不可用 / 内容被拒 / 额度用尽）的文案各自独立，
 * 与两类技术失败（参数错误 / 内部错误）不合并（开发规格「AI 功能」）。
 *
 * 失败文案以**服务端返回的 `message` 为准**（服务端可用环境变量改措辞），
 * 本地 `AI_MESSAGES` 只在服务端没给文案时兜底；传输层错误映射见 `services/cloud.ts`。
 *
 * 三处 AI 功能共用的纯逻辑也放在这里，避免各票各写一份：
 * 对话历史裁剪与消息形状（`ChatMessage` / `chatMessages`）、从模型输出取 JSON（`extractJson`）、
 * 内容安全结论的用户提示（`safetyChecked` / `safetyNoteFor`）。
 */
import { requireCloud, transportMessage as sharedTransportMessage } from './cloud';
import { AI_PRIVACY_DISABLED_MESSAGE, AI_PRIVACY_DISABLED_STAGE, isAiEnabled } from './ai-privacy';

export const AI_FUNCTION = 'ai';

/**
 * 部门问答的 feature 名。服务端 `cloudfunctions/ai/index.ts` 有同名常量（跨包有意复制，
 * 项目惯例同 FAILURE_CLASSES：小程序不引用云函数目录）；两个部门页面组装 chat 事件时用它。
 */
export const DEPARTMENT_QA_FEATURE = 'department-qa';

/**
 * 课表助手的 feature 名（06）。集中在这里是为了让提示文案的分流（truncationNotice）
 * 不必在页面里猜字符串。
 */
export const TIMETABLE_ASSISTANT_FEATURE = 'timetable-assistant';

/**
 * 升学问答的 feature 名（08）。**唯一定义在 ai.ts**：services/advancement/model.ts 原样转出，
 * 页面与测试的引用路径不变，同时避免「提示文案」与「事件组装」各写一份字面量。
 */
export const ADVANCEMENT_QA_FEATURE = 'advancement-qa';

/**
 * 失败分类，与服务端 `cloudfunctions/ai/types.ts` 的 `FailureClass` 一一对应。
 *
 * 小程序**不引用云函数目录**（构建布局有断言），因此在这里同步一份联合类型：
 * 服务端改了分类名，`FAILURE_CLASSES` 与它的比对测试会失败（见
 * `tests/departments-qa.test.cjs`），而不是让客户端静默落到未知分类。
 */
export type FailureClass =
  | 'model_unavailable'
  | 'content_rejected'
  | 'quota_exhausted'
  | 'invalid_request'
  | 'internal'
  | 'citation_unverified';

/** 失败分类清单（运行时可用，供测试与服务端类型比对）。 */
export const FAILURE_CLASSES: FailureClass[] = [
  'model_unavailable',
  'content_rejected',
  'quota_exhausted',
  'invalid_request',
  'internal',
  'citation_unverified',
];

/**
 * 六类失败的用户兜底文案：前三类必须可区分，后三类只用于服务端没给 `message` 时兜底。
 *
 * 服务端返回的 `message` 非空时优先用它——负责人改云函数环境变量里的文案
 * （`AI_MSG_*`）应当立刻生效，「改措辞不用改代码」（docs/development/cloud/ai.md）。
 */
export const AI_MESSAGES: Record<FailureClass, string> = {
  model_unavailable: 'AI 暂时不可用，请稍后再试；已保存的内容不受影响',
  content_rejected: '这次输入没有通过内容安全检测，请换个说法再试',
  quota_exhausted: '本月的 AI 用量已达上限，下个月恢复后再试',
  invalid_request: 'AI 服务无法处理这次请求（例如内容过长或格式不支持），请调整后重试',
  internal: 'AI 服务开小差了，请稍后重试',
  citation_unverified: '这条回答没能核对上官方原文的出处，已改为展示检索到的原文摘录',
};

/**
 * 图片输入（课表截图）的兜底文案覆盖项。
 *
 * 「换个说法」是文字语义：图片被拒时用户能做的只有换一张图，因此图片路径的
 * `content_rejected` 兜底改为「换一张」。仍然只在**服务端没给 `message`** 时使用
 * （服务端文案优先，云函数侧另有图片专属默认文案 `AI_MSG_CONTENT_REJECTED_IMAGE`）。
 */
export const AI_IMAGE_MESSAGES: Partial<Record<FailureClass, string>> = {
  content_rejected: '这张图片没有通过内容安全检测，请换一张再试',
};

/** 本地兜底文案按输入类型选择：`image` 表示这次调用上传的是图片。 */
export type AiInputKind = 'text' | 'image';

/**
 * 服务端的内容安全结论（`safety` 字段）。
 *
 * `passed` 与 `checked` 是两件事：`passed: true` 只表示「检过的范围内没发现问题」，
 * `checked: false` 表示这次**没有真正检测**（`AI_SAFETY_PROVIDER=off`、
 * `AI_SAFETY_FAIL_MODE=open` 放行未检内容，或长文本只检了前一段）。
 * 调用方不得把「跳过」读成「干净」——页面上的做法见 `pages/departments/qa.ts`。
 */
export interface AiSafetyReport {
  provider: string;
  api: string;
  passed: boolean;
  checked: boolean;
  detail: string;
}

/** 云函数返回中页面需要的字段；记账与探测字段不引入客户端。 */
export interface AiCallResult {
  ok: boolean;
  failureClass: FailureClass | '';
  /** 服务端用户可见文案；成功时为空串。 */
  message: string;
  /**
   * 服务端排查细节（密钥已由服务端剔除）。**只用于控制台排查，不上屏**：
   * 里面常含「内容安全检测不可用：HTTP 401（鉴权失败…）」这类决定性信息，
   * 而用户可见的 `internal` 文案是同一句「稍后重试」——不看 detail 就无法区分
   * 「模型超时」「审核服务鉴权失效」「记账闸门占用」。
   *
   * 2026-10-29 的教训：客户端当时直接丢弃了这个字段，一次真实故障只能靠
   * `probe-ai-raw-response.cjs` 从端上抓原始返回才定位到根因。
   */
  detail: string;
  text: string;
  capWarning: string;
  /** 内容安全结论；服务端没返回时为 null（按「未检测」处理，不当作干净）。 */
  safety: AiSafetyReport | null;
  /** 服务端非致命告警（如记账失败、`checked=false`）。 */
  warnings: string[];
  /**
   * 部门动态检索注入的来源清单（仅部门问答可能有值）。
   *
   * 形状与服务端 `cloudfunctions/ai/types.ts` 的 DepartmentActivityCitation 一致；
   * 小程序不引用云函数目录，这里同步一份（服务端改字段名时由云函数侧的集成测试与
   * 本文件的解析断言共同拦住，注意保持两份同步）。
   */
  citations: DepartmentActivityCitation[];
  /**
   * 升学问答的引用与出处校验结论（仅 advancement-qa 有值，其余为 null）。
   *
   * **必须按校验结论上屏**：`verified !== true` 时服务端不会把模型回答当官方结论返回，
   * 页面要降级为本地原文摘录（见 `services/advancement/model.ts` 的 modelOutcome）。
   */
  advancement: AdvancementCallReport | null;
  /**
   * 服务端测得的端到端耗时（毫秒）。
   *
   * 这是**服务端自己量的**那一段（`cloudfunctions/ai` 的 `elapsedMs`），不含客户端与
   * 平台网络的往返；可信证据条上显示的「2.4s」就是它。缺失或非法一律收敛为 0，
   * 页面据此显示「—」——不猜一个看起来正常的耗时（那会让「实测时延」变成编的）。
   */
  elapsedMs: number;
  /**
   * 月度脱敏聚合（仅 `transparency` 动作有值，其余为 null）。
   *
   * 形状与云函数 `cloudfunctions/ai/types.ts` 的 `TransparencySummary` 一致；
   * 小程序不引用云函数目录，这里同步一份。字段白名单在**服务端**维护：
   * 客户端只做形状收敛，不新增字段。
   */
  transparency: TransparencyPayload | null;
  /**
   * 模型输出因单次上限被截断（服务端 `finish_reason=length`）。
   *
   * **正文仍是可用的一部分，不是失败**：但它一定不是完整结论，页面必须明说（文案见
   * {@link truncationNotice}），升学那条路还要降级为原文摘录——半句话读起来像结论，
   * 这才是真正的风险（2026-11-29 national 复盘）。
   */
  truncated?: boolean;
  /**
   * 失败阶段（服务端 `AiFailureStage`）：'quota' / 'input_length' / 'input_safety' /
   * 'image' / 'model' / 'output_safety' / 'citation' / 'defense' / 'budget' / ''。
   *
   * 只描述「卡在哪一步」，不新增失败分类：文案按它分化（见 {@link failureNotice}），
   * 客户端超时这一条服务端给不了，由 {@link timedOutResult} 补成 'client_timeout'。
   */
  stage?: string;
}

/** 月度脱敏聚合（04 屏看板的数据源；不含 userKey / 明细 / 个人日限额 / 密钥）。 */
export interface TransparencyPayload {
  month: string;
  calls: number;
  failures: number;
  costYuan: number;
  capYuan: number;
  warnThresholdYuan: number;
  warn: boolean;
  exceeded: boolean;
  safetyProvider: string;
  safetyFailMode: string;
}

/** 一条可信段落（服务端从它自己的语料里取出，形状与 cloudfunctions/ai/advancement.ts 一致）。 */
export interface AdvancementSource {
  id: string;
  documentId: string;
  title: string;
  documentNumber: string;
  issuer: string;
  publishedAt: string;
  applicableYear: number;
  applicableRegion: string;
  collectedAt: string;
  sourceUrl: string;
  quote: string;
}

/** 升学问答的校验结论（服务端 AdvancementResult 的客户端镜像）。 */
export interface AdvancementCallReport {
  corpusVersion: string;
  /** 服务端出处校验是否通过；不是 true 就不当官方结论用。 */
  verified: boolean;
  /** 模型自己回复「无法核实」。 */
  refused: boolean;
  /** 校验不过的原因（短代码，不含回答正文）。 */
  violations: string[];
  sources: AdvancementSource[];
}

/** 一条部门动态来源（服务端检索注入的引用清单元素，形状与服务端契约一致）。 */
export interface DepartmentActivityCitation {
  departmentId: string;
  departmentName: string;
  title: string;
  /** 官网文章发布日期，格式 YYYY-MM-DD。 */
  publishedAt: string;
  sourceUrl: string;
  score: number;
}

/**
 * 服务端内容安全没有真正执行时的提示行（`safety.checked !== true`）。
 *
 * 依据 docs/development/cloud/ai.md：`checked: false` 表示这次没有真正检测
 * （`AI_SAFETY_PROVIDER=off` 或 `AI_SAFETY_FAIL_MODE=open` 放行未检内容、长文本只检了前一段），
 * 调用方与日志都不得把「跳过」读成「干净」——07 与 06 都在对话里明说。
 */
export const UNCHECKED_SAFETY_NOTE = '⚠️ 本轮回答没有经过内容安全检测（服务端未执行或跳过了检测），请谨慎参考。';

/**
 * 服务端内容安全是否**真的执行过**。
 *
 * 只有 `safety.checked === true` 才算检测过：字段缺失、`safety` 为 null、
 * `checked: false`（检测被关闭/跳过/只检了一段）一律按「未检测」处理，
 * 宁可多提示一次，也不把跳过读成干净。
 */
export function safetyChecked(safety: { checked: boolean } | null | undefined): boolean {
  return safety !== null && safety !== undefined && safety.checked === true;
}

/** 未真正检测时对话里显示的提示行；检测过则为空串（页面据此隐藏该行）。 */
export function safetyNoteFor(safety: { checked: boolean } | null | undefined): string {
  return safetyChecked(safety) ? '' : UNCHECKED_SAFETY_NOTE;
}

/** 一条对话消息；07 部门问答与 06 课表助手共用（服务端 `messages` 的元素形状）。 */
export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** 多轮历史最多带多少条（与 ai 云函数 MAX_MESSAGES=20 对齐）；07 与 06 共用同一份。 */
export const MAX_HISTORY = 20;

/**
 * 服务端一次调用能过检的输入上限（字符），与 ai 云函数 `MAX_INPUT_CHARS` 对齐（2000 字 × 10 片）。
 *
 * 服务端的口径是：`system` 与全部消息拼起来超过这个数就**按参数错误拒绝**（窗口外的文字没法过检，
 * 不能送模型）。因此客户端必须在发之前把输入收敛到窗口内，见 {@link HISTORY_INPUT_BUDGET}。
 */
export const MAX_INPUT_CHARS = 20000;

/**
 * 客户端自剪预算：`MAX_INPUT_CHARS` 减掉留白。
 *
 * 留白有两个用途：服务端把 `system` 与消息用 `\n` 拼起来要占分隔符，命中部门动态时还会
 * 再往 `system` 注入检索结果（实测各组织最长约 380 字）。留够之后，客户端发出的输入
 * 不会撞上服务端的拒绝路径。
 *
 * 为什么要客户端剪而不是交给服务端拒：历史累积到超窗口时服务端只能整次拒绝，
 * 用户会在对话中途突然收不到回答；剪掉最旧的历史不影响本轮提问，对话还能继续。
 */
export const HISTORY_INPUT_BUDGET = MAX_INPUT_CHARS - 4000;

/** 服务端拼接后的输入长度（`system` 与各条消息用 `\n` 连起来送检）。 */
function assembledLength(system: string, messages: ChatMessage[]): number {
  const parts: string[] = [];
  if (system.trim() !== '') parts.push(system);
  for (const message of messages) {
    if (message.text !== '') parts.push(message.text);
  }
  return parts.join('\n').length;
}

/**
 * 页面上的多轮历史 → ai 云函数消息数组，只保留最近 `MAX_HISTORY` 条且不改变先后；
 * 再按 {@link HISTORY_INPUT_BUDGET} 从最旧的一条开始剪，保证拼起来不超服务端检测窗口
 * （最后一条是本轮提问，永远保留）。
 *
 * `system` 必传：它就是本轮要发的系统提示词，剪枝要把它算进去。故意不给默认值——
 * 漏传会静默跳过预算判断，把「装不下」留给服务端拒绝。
 *
 * 展示用的轮次可能比 `ChatMessage` 多带标记字段（如 07 的 `warning`），
 * 这里只取服务端认识的 `role` / `text` 两个字段，标记不混进送给模型的历史。
 */
export function chatMessages(history: ChatMessage[], system: string): ChatMessage[] {
  let kept = history.slice(-MAX_HISTORY).map((turn) => ({ role: turn.role, text: turn.text }));
  while (kept.length > 1 && assembledLength(system, kept) > HISTORY_INPUT_BUDGET) {
    kept = kept.slice(1);
  }
  return kept;
}

/**
 * 从模型输出文本里取出 JSON 对象：先整体解析，失败时截取第一个 `{` 到最后一个 `}` 再试。
 *
 * 模型常把 JSON 包在 ```json 代码块或一句解释里，因此两步容错；非对象（数组、字符串）
 * 一律返回 null，由各调用方按自己的纪律回退（05 留空草稿、06 回退普通消息）。
 */
export function extractJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const tryParse = (source: string): Record<string, unknown> | null => {
    try {
      const parsed: unknown = JSON.parse(source);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(trimmed);
  if (direct !== null) return direct;
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return tryParse(trimmed.slice(start, end + 1));
}

/** 只接受服务端声明的分类名；未知值收敛成空串，由服务端 `message` 兜底。 */
function failureClassOf(value: unknown): FailureClass | '' {
  return typeof value === 'string' && (FAILURE_CLASSES as string[]).includes(value)
    ? value as FailureClass
    : '';
}

function safetyOf(value: unknown): AiSafetyReport | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  return {
    provider: typeof source.provider === 'string' ? source.provider : '',
    api: typeof source.api === 'string' ? source.api : '',
    passed: source.passed === true,
    // 只有服务端明确回 true 才算真的检测过；字段缺失一律按未检测处理。
    checked: source.checked === true,
    detail: typeof source.detail === 'string' ? source.detail : '',
  };
}

/** 服务端返回的引用清单：逐条收敛形状，非法条目丢弃（多一条噪音不如少一条来源）。 */
function citationsOf(value: unknown): DepartmentActivityCitation[] {
  if (!Array.isArray(value)) return [];
  const citations: DepartmentActivityCitation[] = [];
  for (const item of value) {
    if (item === null || item === undefined || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    if (
      typeof source.departmentId !== 'string'
      || typeof source.departmentName !== 'string'
      || typeof source.title !== 'string'
      || typeof source.publishedAt !== 'string'
      || typeof source.sourceUrl !== 'string'
      || typeof source.score !== 'number'
    ) continue;
    citations.push({
      departmentId: source.departmentId,
      departmentName: source.departmentName,
      title: source.title,
      publishedAt: source.publishedAt,
      sourceUrl: source.sourceUrl,
      score: source.score,
    });
  }
  return citations;
}

/**
 * 升学问答的返回块：逐条收敛形状，缺字段的条目丢弃（少一条来源比多一条假来源好）。
 *
 * 导出供测试直接核对收敛规则（页面只经 `callAi` 拿结果）。
 */
export function advancementOf(value: unknown): AdvancementCallReport | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const sources: AdvancementSource[] = [];
  if (Array.isArray(source.sources)) {
    for (const item of source.sources) {
      if (item === null || item === undefined || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (
        typeof entry.id !== 'string'
        || typeof entry.documentId !== 'string'
        || typeof entry.title !== 'string'
        || typeof entry.documentNumber !== 'string'
        || typeof entry.issuer !== 'string'
        || typeof entry.publishedAt !== 'string'
        || typeof entry.applicableYear !== 'number'
        || typeof entry.applicableRegion !== 'string'
        || typeof entry.collectedAt !== 'string'
        || typeof entry.sourceUrl !== 'string'
        || typeof entry.quote !== 'string'
      ) continue;
      sources.push({
        id: entry.id,
        documentId: entry.documentId,
        title: entry.title,
        documentNumber: entry.documentNumber,
        issuer: entry.issuer,
        publishedAt: entry.publishedAt,
        applicableYear: entry.applicableYear,
        applicableRegion: entry.applicableRegion,
        collectedAt: entry.collectedAt,
        sourceUrl: entry.sourceUrl,
        quote: entry.quote,
      });
    }
  }
  return {
    corpusVersion: typeof source.corpusVersion === 'string' ? source.corpusVersion : '',
    // 只有服务端明确回 true 才算校验通过：字段缺失或 false 一律按「没通过」处理。
    verified: source.verified === true,
    refused: source.refused === true,
    violations: Array.isArray(source.violations)
      ? source.violations.filter((item): item is string => typeof item === 'string')
      : [],
    sources,
  };
}

/**
 * 客户端云调用超时（毫秒）。**阈值必须高于实测的正常时延上界**。
 *
 * 由来：设计契约 5.1 原写「超过 30 秒未返回，按 `model_unavailable` 结束本次并保留输入」。
 * 但 30 秒写在「12–23 秒」的年代；G4 实测（2026-10-02）正常时延已到 20–45 秒（真机 ≲45 秒/轮），
 * **照 30 秒实现会把正常请求砍掉**。这里取 75 秒：高于实测上界，也高于平台云调用超时（约 60 秒）。
 *
 * 定位是**兜底**而不是主路径：真机断网实测约 60 秒才失败，是平台先失败；服务端另有自己的
 * 总预算（`AI_TOTAL_DEADLINE_MS`）。这一层的价值是让「等待有上界」不再依赖平台行为。
 * 正常路径（20–45 秒内返回）**行为完全不变**。
 */
export const AI_CALL_TIMEOUT_MS = 75000;

/** 客户端超时标记（写在 `warnings` 里）：把「我们没等到」与「服务端说失败」分开排查。 */
export const CLIENT_TIMEOUT_WARNING = 'client_timeout';

/**
 * 客户端超时在 `stage` 里的取值。
 *
 * **故意与 `CLIENT_TIMEOUT_WARNING` 分开**：短代码是 warnings 的对外契约（服务端对账、
 * 既有测试都认它），阶段是给文案分流用的；两者取值恰好一样，但改一个不该连带改另一个。
 * 服务端的 `AiFailureStage` 里没有这一档——服务端根本没被等到。
 */
export const CLIENT_TIMEOUT_STAGE = 'client_timeout';

/** 超时哨兵：只在本模块内部流转，不传给调用方。 */
const TIMED_OUT = Symbol('ai-call-timeout');

/** 给云调用套一层客户端超时；`timeoutMs` 非正数时不设超时（留给直接观察原 promise 的场景）。 */
function withTimeout<T>(call: Promise<T>, timeoutMs: number): Promise<T | typeof TIMED_OUT> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return call;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    call.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * 超时后的返回：与 `model_unavailable` 走**同一条处置路径**（保留输入 + 可重试）。
 *
 * 契约要求超时「按 `model_unavailable` 结束」，所以这里不抛错：抛错会走 transportMessage 那套
 * 「没能发出去」的文案，而契约要的是「模型没有返回结果」这一条。
 */
export function timedOutResult(detail = ''): AiCallResult {
  return {
    ok: false,
    failureClass: 'model_unavailable',
    message: '',
    detail,
    text: '',
    capWarning: '',
    safety: null,
    warnings: [CLIENT_TIMEOUT_WARNING],
    citations: [],
    advancement: null,
    elapsedMs: 0,
    transparency: null,
    stage: CLIENT_TIMEOUT_STAGE,
  };
}

/**
 * 调用 ai 云函数；调用本身失败（未部署/权限/网络）时抛错，由 transportMessage 转文案。
 *
 * **超过 {@link AI_CALL_TIMEOUT_MS} 未返回时不抛错**，而是返回 `model_unavailable` 的结果——
 * 页面据此进失败态、保留草稿、给重试入口（答辩练习的契约见 `services/defense/index.ts`）。
 *
 * `timeoutMs` 默认就是生产阈值；留出这个参数只为让测试用很小的阈值验证这条路径，
 * 业务代码不要传别的值（那等于把契约阈值改在各个调用点上）。
 */
export async function callAi(data: Record<string, unknown>, timeoutMs: number = AI_CALL_TIMEOUT_MS): Promise<AiCallResult> {
  const action = typeof data.action === 'string' ? data.action : '';
  if (action !== 'transparency' && action !== 'usage' && !isAiEnabled()) {
    return {
      ok: false,
      failureClass: 'invalid_request',
      message: AI_PRIVACY_DISABLED_MESSAGE,
      detail: 'client_ai_privacy_disabled',
      text: '',
      capWarning: '',
      safety: null,
      warnings: [AI_PRIVACY_DISABLED_STAGE],
      citations: [],
      advancement: null,
      elapsedMs: 0,
      transparency: null,
      stage: AI_PRIVACY_DISABLED_STAGE,
    };
  }
  requireCloud();
  const response = await withTimeout(wx.cloud.callFunction({ name: AI_FUNCTION, data }), timeoutMs);
  if (response === TIMED_OUT) {
    // 平台调用无法取消：晚到的结果被丢掉（调用方另有请求代号，拦截过期结果上屏）。
    console.warn(`AI 调用超过 ${timeoutMs} 毫秒仍未返回，按 model_unavailable 结束`);
    return timedOutResult(`客户端在 ${timeoutMs} 毫秒内没有收到云函数返回`);
  }
  const result = aiResultOf(response === null || response === undefined ? undefined : response.result);
  // 失败原因只进控制台：`detail` 是维护者信息（服务端已剔除密钥），用户文案走 `userMessage`。
  // 没有这一行时，`internal` 的六种成因在端上完全同形，只能靠原始返回排查。
  if (!result.ok) {
    const feature = typeof data.feature === 'string' && data.feature !== '' ? data.feature : '(未标注)';
    console.error(`AI 调用失败：feature=${feature} failureClass=${result.failureClass === '' ? '(空)' : result.failureClass}`
      + ` detail=${result.detail === '' ? '(服务端未给 detail)' : result.detail}`);
  }
  return result;
}

/** 产品页与评测重放共用返回解析，保证上屏来源经过同一字段筛选。 */
export function aiResultOf(result: unknown): AiCallResult {
  if (result === null || result === undefined || typeof result !== 'object') {
    throw new Error('AI 服务返回了无法识别的结果');
  }
  const source = result as Record<string, unknown>;
  return {
    ok: source.ok === true,
    failureClass: failureClassOf(source.failureClass),
    message: typeof source.message === 'string' ? source.message : '',
    detail: typeof source.detail === 'string' ? source.detail : '',
    text: typeof source.text === 'string' ? source.text : '',
    capWarning: typeof source.capWarning === 'string' ? source.capWarning : '',
    safety: safetyOf(source.safety),
    warnings: Array.isArray(source.warnings)
      ? source.warnings.filter((item): item is string => typeof item === 'string')
      : [],
    citations: citationsOf(source.citations),
    advancement: advancementOf(source.advancement),
    // 只接受有限非负数：缺失、负数、NaN、字符串一律收敛为 0（页面显示「—」）。
    elapsedMs: typeof source.elapsedMs === 'number' && Number.isFinite(source.elapsedMs) && source.elapsedMs >= 0
      ? source.elapsedMs
      : 0,
    transparency: transparencyOf(source.transparency),
    // 只认严格的 true：缺字段、false、'true' 都按「没截断」处理，宁可少提示也别误报。
    truncated: source.truncated === true,
    stage: typeof source.stage === 'string' ? source.stage : '',
  };
}

/**
 * 收敛 `transparency` 块：`month` 缺失即当作没有（那说明服务端没给聚合）。
 *
 * 直接把 `Record<string, unknown>` 摊给页面会让「服务端多返回一个字段」立刻
 * 出现在学生页面上；这里逐字段挑，服务端加字段不会自动上屏。
 */
export function transparencyOf(value: unknown): TransparencyPayload | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  if (typeof source.month !== 'string' || source.month === '') return null;
  const count = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : 0);
  return {
    month: source.month,
    calls: count(source.calls),
    failures: count(source.failures),
    costYuan: count(source.costYuan),
    capYuan: count(source.capYuan),
    warnThresholdYuan: count(source.warnThresholdYuan),
    warn: source.warn === true,
    exceeded: source.exceeded === true,
    safetyProvider: typeof source.safetyProvider === 'string' ? source.safetyProvider : '',
    safetyFailMode: typeof source.safetyFailMode === 'string' ? source.safetyFailMode : '',
  };
}

/**
 * 业务失败的用户文案：**服务端 `message` 优先**（改措辞不用改代码），为空才回退本地表；
 * 本地表也没有时兜底内部错误文案。三类用户可见失败的服务端文案本就各自独立。
 *
 * `inputKind` 只影响本地兜底：图片输入时 `content_rejected` 用 `AI_IMAGE_MESSAGES` 的
 * 「换一张」而不是文字语义的「换个说法」。
 */
export function userMessage(result: AiCallResult, inputKind: AiInputKind = 'text'): string {
  if (result.ok) return '';
  if (result.message !== '') return result.message;
  if (result.failureClass !== '') {
    if (inputKind === 'image') {
      const forImage = AI_IMAGE_MESSAGES[result.failureClass];
      if (forImage !== undefined && forImage !== '') return forImage;
    }
    const known = AI_MESSAGES[result.failureClass];
    if (known !== '') return known;
  }
  return AI_MESSAGES.internal;
}

/**
 * 只有这三种阶段值得单独说一句话（设计图 04 的对照表）：没等到（可重试）、额度用完
 * （重试没用）、客户端超时（本质上和没等到一样）。其余阶段既有文案已经各自独立，
 * 这一版不动——改它们等于把已经验收过的措辞重写一遍。
 */
const ACTIONABLE_STAGES = ['model', 'quota', CLIENT_TIMEOUT_STAGE];

/**
 * 页面上屏的失败文案，优先级与 {@link userMessage} 一致：**服务端 `message` 优先**，
 * 其次才是阶段文案，最后才回退本地表。
 *
 * 真实顺序（与下方实现逐条对应）：
 * 1. 服务端 `message` 非空就直接用它——负责人改云函数的 `AI_MSG_*` 环境变量应当立刻生效，
 *    改措辞不用改代码（见 docs/development/cloud/ai.md）；
 * 2. `message` 为空、且 `stage` 属于 {@link ACTIONABLE_STAGES}（model / quota / client_timeout）
 *    时，用 {@link failureNotice} 的一句话：学生下一步动作不同（重试 ≠ 等下个月），
 *    只说「AI 暂时不可用」等于把判断丢给学生
 *    （设计图 docs/design/ai-truncation-20261129/04-failure-stage-copy.html）；
 * 3. 其余走 {@link userMessage} 的本地表兜底，既有文案一条都不变。
 *
 * 为什么不是「阶段优先」：服务端默认文案对 model / quota 这两档本来就已给出可执行的下一步，
 * 客户端抢过来改写会打断 `AI_MSG_*` 这条既有契约——负责人改了措辞，界面上却不是他写的那句。
 */
export function failureText(result: AiCallResult, inputKind: AiInputKind = 'text'): string {
  if (result.ok) return '';
  if (result.message !== '') return result.message;
  if (typeof result.stage === 'string' && ACTIONABLE_STAGES.indexOf(result.stage) >= 0) {
    const notice = failureNotice(result.stage);
    return notice.hint === '' ? notice.text : notice.text + '；' + notice.hint;
  }
  return userMessage(result, inputKind);
}

/**
 * 这次失败要不要给重试入口。
 *
 * 只有「额度用完」不给：重试会得到同一句，等于让学生白点（设计图 04 的 B）。
 * 服务端还没给 `stage` 的老版本连 `quota_exhausted` 分类都没有时，按可重试处理——
 * 宁可多给一个能用的按钮，也不要把一次偶发失败说成定局。
 */
export function failureRetryable(result: AiCallResult): boolean {
  if (result.ok) return false;
  const stage = typeof result.stage === 'string' ? result.stage : '';
  if (stage !== '') return failureNotice(stage).retry;
  return result.failureClass !== 'quota_exhausted';
}

/**
 * 调用未到达云端（未部署/超时/权限/网络）时的兜底文案；原始错误打控制台留排查。
 * 与五类业务失败文案分开：传输失败不是「AI 内部错误」，两者排查方向不同。
 */
export const AI_TRANSPORT_FALLBACK = 'AI 服务暂时不可用，请稍后重试';

/** 调用未到达云端（未部署/超时/权限/网络）时的可读文案，原始错误打控制台留排查。 */
export function transportMessage(error: unknown): string {
  return sharedTransportMessage(error, {
    service: 'AI 服务',
    logLabel: 'AI 调用失败',
    fallback: AI_TRANSPORT_FALLBACK,
  });
}

/** chat 动作的事件组装（07 部门问答、06 课表助手共用）。 */
export function chatEvent(feature: string, system: string, messages: ChatMessage[]): Record<string, unknown> {
  return { action: 'chat', feature, system, messages };
}

/**
 * vision 动作的事件组装（05 课表截图识别用）：图片走事件顶层 `image` 的 fileID。
 *
 * 客户端只上传到云存储再用 fileID 调用（服务端仍支持 base64，那是给控制台探测与其它
 * 调用方留的入口；客户端侧没有这条路径，因此这里不声明 base64 分支）。
 *
 * `bands` 交给服务端按节次分带并行识别（见 `services/timetable/photo.ts` 的 `VISION_BANDS`）：
 * 分带在**服务端**完成，图片只上传一次、内容安全只检一次，客户端拿到的仍是同一个 JSON 形状。
 */
export function visionEvent(
  feature: string,
  system: string,
  prompt: string,
  image: { fileID: string },
  maxTokens?: number,
  bands?: number | 'auto',
): Record<string, unknown> {
  const event: Record<string, unknown> = {
    action: 'vision',
    feature,
    system,
    messages: [{ role: 'user', text: prompt }],
    image,
  };
  if (maxTokens !== undefined) event.maxTokens = maxTokens;
  if (bands !== undefined) event.bands = bands;
  return event;
}

/**
 * 一条「低调提示」：主句 + 补充说明 + 是否给重试入口。
 *
 * 三处 AI 落点（课表助手、部门问答、升学降级）共用同一个形状，视觉语言也共用一套
 * （设计图 docs/design/ai-truncation-20261129/ 的琥珀提示条），不要在页面里各写一份。
 */
export interface AiNotice {
  /** 主句：一句话说清发生了什么，面向学生，不出现技术名词。 */
  text: string;
  /** 补充说明（可空串）：告诉学生现在还能看什么、下一步做什么。 */
  hint: string;
  /** 是否给重试入口。**额度用完不给**——重试只会再失败一次。 */
  retry: boolean;
}

/**
 * 「这次回答被截断了」要不要提示、提示什么。
 *
 * 刻意集中在服务层：三个页面各写一份的话，文案迟早分叉，而「半句话被当成结论」
 * 恰恰是这次要修的问题（见 docs/evidence/national-2026-12/fix-plan-20261129.md）。
 *
 * 只有 `truncated === true` 才返回提示；其它情况（完整回答、失败、没有结果）一律 null。
 * 三处的差异只在补充说明：课表助手没有原文可退；部门问答的检索原文仍在气泡下面；
 * 升学问答已经整条换成官方原文摘录，要说明「原文是完整的」。
 */
export function truncationNotice(feature: string, result: AiCallResult | null): AiNotice | null {
  if (result === null || result.truncated !== true) return null;
  if (feature === DEPARTMENT_QA_FEATURE) {
    return {
      text: '回答可能不完整，可点重试',
      hint: '已检索到的原文条目仍可查看，就在下面',
      retry: true,
    };
  }
  if (feature === ADVANCEMENT_QA_FEATURE) {
    return {
      text: 'AI 归纳的回答不完整，已改为展示官方原文',
      hint: '原文是完整的；想再看一次归纳，可以点重试。',
      retry: true,
    };
  }
  if (feature === TIMETABLE_ASSISTANT_FEATURE) {
    return {
      text: '回答可能不完整，可点重试',
      hint: '上面是这次已经写出来的部分',
      retry: true,
    };
  }
  // 未来新增的落点：不猜它有没有原文可退，只给最保守的一句。
  return { text: '回答可能不完整，可点重试', hint: '', retry: true };
}

/**
 * 失败阶段的一句话（服务端 `stage` / 客户端超时共用）。
 *
 * 只分化「学生能感知到差别」的几种：没等到、额度用完、输入有问题、内容没过检查、图片没认出来、
 * 出处没对上。其余阶段合并成一句兜底——**技术分类不进文案**，排查靠控制台里的 `detail`。
 */
export function failureNotice(stage: string): AiNotice {
  switch (stage) {
    case 'quota':
      return {
        text: '这个月的 AI 用量已经用完',
        hint: '下个月恢复；这段时间答案照旧可以看官方原文。',
        retry: false,
      };
    case 'model':
    case CLIENT_TIMEOUT_STAGE:
      return {
        text: '这次没等到回答，请再试一次',
        hint: '已经写好的内容都在，重试不会丢。',
        retry: true,
      };
    case 'budget':
      return {
        text: '这次等得有点久，先停下来了',
        hint: '已经写好的内容都在，请再试一次。',
        retry: true,
      };
    case 'input_length':
      return {
        text: '这句话有点长，暂时处理不了',
        hint: '换成短一些的说法再问一次。',
        retry: true,
      };
    case 'input_safety':
    case 'output_safety':
      return {
        text: '这次的内容没能通过安全检查',
        hint: '换个说法或换张图片再试一次。',
        retry: true,
      };
    case 'image':
      return {
        text: '这张图片没能认出来',
        hint: '换一张更清楚的截图再试一次。',
        retry: true,
      };
    case 'citation':
      return {
        text: '这条回答没对上官方原文',
        hint: '已经改为展示检索到的原文摘录，可以自己核对。',
        retry: true,
      };
    case 'defense':
      return {
        text: '这次没能点评出来',
        hint: '可以再说一遍，或者先把要点整理成小标题。',
        retry: true,
      };
    default:
      return { text: '这次没能完成，请再试一次', hint: '', retry: true };
  }
}
