/**
 * 可信 AI 透明卡片 · 统一视图逻辑（Track B1，设计 03 屏）。
 *
 * 部门问答、升学问答、课表助手三处的回复气泡底部共用这一条摘要：
 *
 * ```
 * 依据 2 条来源 · 内容安全已检 · 2.4s          收起出处 ▴
 * ```
 *
 * ## 两种态，绝不混用
 *
 * - **已核验态**（`tone: 'verified'`）：`safety.checked === true` **且**有可核对的来源。
 * - **琥珀警告态**（`tone: 'warn'`）：其余一切——检测没真跑、来源缺失、引用降级、
 *   升学的出处校验没过。警告态的文案里**不出现「已检」「已核验」**：设计稿的原话是
 *  「绝不把跳过画成已核验」，做到这一点靠的是「同一句话不可能同时出现在两种态里」，
 *  而不是靠颜色——色弱用户与截图评审都读不出颜色差别。
 *
 * 纯函数：不改写入参，也不读全局状态，三个页面各自把结果 setData 进自己的字段。
 */
import type { AdvancementCallReport, AiCallResult, DepartmentActivityCitation } from './ai';

/** 一条可展开的出处（部门动态与升学原文共用一个形状）。 */
export interface TrustSource {
  title: string;
  /** 发布方 / 文号 / 日期等副标题，一行内可读。 */
  meta: string;
  /** 原文摘录；部门动态没有逐字引文时为空串。 */
  quote: string;
  sourceUrl: string;
}

export interface TrustBar {
  tone: 'verified' | 'warn';
  /** 一行摘要（就是 03 屏那句）。 */
  summary: string;
  /** 可展开的出处清单。 */
  sources: TrustSource[];
  /** 有没有可展开的东西（决定是否渲染「展开原文」）。 */
  expandable: boolean;
  /** 当前的展开状态（由页面控制，纯函数里永远是 false）。 */
  expanded: boolean;
  /** 展开动作的标签。 */
  toggleLabel: string;
}

/** 耗时格式：一位小数；0 表示「没量到」，显示破折号而不是 0.0s。 */
export function formatElapsed(elapsedMs: number): string {
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return '—';
  return `${(Math.round(elapsedMs / 100) / 10).toFixed(1)}s`;
}

/** 展开/收起的标签（与设计稿逐字一致）。 */
export function trustToggleLabel(expanded: boolean): string {
  return expanded ? '收起出处 ▴' : '展开原文 ▾';
}

/** 部门动态来源 → 出处卡片。 */
function fromCitations(citations: DepartmentActivityCitation[]): TrustSource[] {
  return citations.map((citation) => ({
    title: citation.title,
    meta: `${citation.departmentName} · 官网发布 ${citation.publishedAt}`,
    quote: '',
    sourceUrl: citation.sourceUrl,
  }));
}

/** 升学原文来源 → 出处卡片（带逐字引文与文号）。 */
function fromAdvancement(report: AdvancementCallReport): TrustSource[] {
  return report.sources.map((source) => ({
    title: source.title,
    meta: [source.issuer, source.documentNumber, `发布 ${source.publishedAt}`, `适用 ${source.applicableRegion}${source.applicableYear > 0 ? `${source.applicableYear} 年` : ''}`]
      .filter((part) => part !== '')
      .join(' · '),
    quote: source.quote,
    sourceUrl: source.sourceUrl,
  }));
}

/** 内容安全是否真的执行过（与 `services/ai.ts` 的 `safetyChecked` 同口径，独立实现以免循环引用）。 */
function checkedOf(call: AiCallResult): boolean {
  return call.safety !== null && call.safety.checked === true;
}

function countLabel(count: number): string {
  return `依据 ${count} 条来源`;
}

export interface TrustBarOptions {
  /**
   * 页面侧的降级原因：`ok: true` 的返回也可能被页面降级（例如模型解释没过出处校验，
   * 页面改显示本地原文摘录）。这时证据条必须跟着变成琥珀态，否则屏幕上会出现
   * 「AI 解释」位置写着原文、旁边却挂绿标的组合。
   */
  degradedReason?: 'reference' | '';
}

/**
 * 一次调用 → 证据条。
 *
 * 判定顺序刻意如此：**先判有没有真的检测**（最硬的约束），再判来源。
 * 顺序反过来会让「检测没跑但来源齐」被画成绿标——那正是设计稿点名的错。
 */
export function trustBarOf(call: AiCallResult, options: TrustBarOptions = {}): TrustBar {
  const elapsed = formatElapsed(call.elapsedMs);
  const checked = checkedOf(call);
  const advancement = call.advancement;
  const sources = advancement !== null && advancement.sources.length > 0
    ? fromAdvancement(advancement)
    : fromCitations(call.citations);
  const count = sources.length;
  const degraded = options.degradedReason === 'reference'
    || (advancement !== null && advancement.verified !== true)
    || (call.ok !== true && call.failureClass === 'citation_unverified');

  let tone: TrustBar['tone'] = 'verified';
  let summary = '';

  if (!checked) {
    tone = 'warn';
    // 「未检测」与「安全通道：已检」是两句不同的话：这里只允许前者。
    // 措辞统一用「未执行内容安全检测」，与 `UNCHECKED_SAFETY_NOTE` 同义不同场合。
    summary = count > 0
      ? `${countLabel(count)} · 未执行内容安全检测，请谨慎参考 · ${elapsed}`
      : `未执行内容安全检测，也没有给出可核对的出处 · ${elapsed}`;
  } else if (degraded) {
    tone = 'warn';
    summary = count > 0
      ? `未通过引用核对（已退回原文）· 安全通道：已检 · ${countLabel(count)} · ${elapsed}`
      : `未通过引用核对（已退回原文）· 安全通道：已检 · 无出处 · ${elapsed}`;
  } else if (count === 0) {
    // 检测过了、但一句话都说不出「依据哪条」：这类回答不能画绿标。
    tone = 'warn';
    summary = `内容安全已检，但这条回答无出处可核对 · ${elapsed}`;
  } else {
    summary = `${countLabel(count)} · 内容安全已检 · ${elapsed}`;
  }

  return {
    tone,
    summary,
    sources,
    expandable: count > 0,
    expanded: false,
    toggleLabel: trustToggleLabel(false),
  };
}

/** 展开/收起后的证据条（页面把它 setData 回去）。 */
export function toggleTrustBar(bar: TrustBar, expanded: boolean): TrustBar {
  return { ...bar, expanded, toggleLabel: trustToggleLabel(expanded) };
}

/**
 * 一次聊天的证据条（课表助手与部门问答共用）。
 *
 * 失败时没有回答可挂，返回 `null`：调用方据此不渲染证据条，而不是渲染一条
 * 「0 条来源 · 未检测」的空壳。
 */
export function trustBarForChat(call: AiCallResult, options: TrustBarOptions = {}): TrustBar | null {
  if (call.ok !== true && call.failureClass !== 'citation_unverified') return null;
  return trustBarOf(call, options);
}
