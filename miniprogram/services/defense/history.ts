/**
 * 答辩本机复盘本与自建项目提纲三维度演练（纯本机模块，不触碰云函数 G0 冻结素材白名单）。
 *
 * 边界约定：
 * - 只有用户主动点击「保存到本机复盘本」才写入 `defense-history/v1`，复制记录不自动落盘；
 * - 自建项目提纲完全在本机生成三轮结构化追问卡与讲稿草稿，0 云端调用、0 AI 额度消耗；
 * - 读取本机存储时忽略损坏条目，环境缺少存储能力时优雅返回空列表。
 */

const STORAGE_KEY = 'defense-history/v1';
export const MAX_DEFENSE_HISTORY = 20;

export type DefenseHistoryKind = 'ai' | 'custom';

export interface DefenseHistoryItem {
  id: string;
  kind: DefenseHistoryKind;
  title: string;
  summary: string;
  contentText: string;
  savedAt: number;
  createdAtText: string;
}

export interface CustomOutlineInput {
  projectName: string;
  coreFeature: string;
  keyTradeoff: string;
  knownLimit: string;
}

export interface CustomDrillCard {
  round: 1 | 2 | 3;
  dimension: string;
  question: string;
  hint: string;
}

let historySeq = 0;

function formatShanghaiTime(timestamp: number): string {
  const shanghai = new Date(timestamp + 8 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(shanghai.getUTCMonth() + 1)}-${pad(shanghai.getUTCDate())} ${pad(shanghai.getUTCHours())}:${pad(shanghai.getUTCMinutes())}`;
}

function nextHistoryId(now: number): string {
  historySeq += 1;
  return `df-${now.toString(36)}-${historySeq.toString(36)}`;
}

/** 校验自建项目提纲四要素：返回空串表示合法，否则返回可直接提示给用户的文案。 */
export function validateCustomOutline(input: CustomOutlineInput): string {
  const name = typeof input.projectName === 'string' ? input.projectName.trim() : '';
  const feature = typeof input.coreFeature === 'string' ? input.coreFeature.trim() : '';
  const tradeoff = typeof input.keyTradeoff === 'string' ? input.keyTradeoff.trim() : '';
  const limit = typeof input.knownLimit === 'string' ? input.knownLimit.trim() : '';

  if (name.length < 2) return '请填写项目名称（至少 2 个字）';
  if (feature.length < 4) return '请简述核心功能与解决的问题（至少 4 个字）';
  if (tradeoff.length < 4) return '请写明一个关键技术或方案取舍（至少 4 个字）';
  if (limit.length < 4) return '请如实写明一处已知局限或待验证边界（至少 4 个字）';
  return '';
}

/** 基于四要素在本机生成三维度答辩追问演练卡。 */
export function buildCustomDrill(input: CustomOutlineInput): CustomDrillCard[] {
  const name = input.projectName.trim();
  const feature = input.coreFeature.trim();
  const tradeoff = input.keyTradeoff.trim();
  const limit = input.knownLimit.trim();
  return [
    {
      round: 1,
      dimension: '目标与场景',
      question: `关于「${name}」，你说核心功能是「${feature}」——具体面向哪类同学，为什么不能只靠微信群通知或表格手工解决？`,
      hint: '答稿要点：说清高频痛点、使用场景，以及现有手工方式哪里容易出错。',
    },
    {
      round: 2,
      dimension: '关键取舍',
      question: `在方案设计里，为什么选择「${tradeoff}」？相比备选做法，你主动放弃了什么，换来了什么稳定性？`,
      hint: '答稿要点：对比备选方案的成本/风险，讲清为何在有限周期内优先保证主链路。',
    },
    {
      round: 3,
      dimension: '验证与边界',
      question: `你提到了已知局限「${limit}」——哪些部分已经实测验证，面对这项局限现场演示或上线后如何兜底？`,
      hint: '答稿要点：把「已实测」与「未覆盖边界」分开讲，并给出明确提示或降级方案。',
    },
  ];
}

/** 整理自建项目提纲的三轮答辩讲稿文本，便于一键复制或保存到本机复盘本。 */
export function formatCustomScript(
  input: CustomOutlineInput,
  cards: CustomDrillCard[],
  notes: readonly string[],
): string {
  const lines: string[] = [
    `答辩自建提纲演练 · ${input.projectName.trim()}`,
    `核心功能：${input.coreFeature.trim()}`,
    `关键取舍：${input.keyTradeoff.trim()}`,
    `已知局限：${input.knownLimit.trim()}`,
  ];
  cards.forEach((card, index) => {
    const answer = typeof notes[index] === 'string' ? notes[index].trim() : '';
    lines.push(
      '',
      `第 ${card.round} 轮 · ${card.dimension}`,
      `追问：${card.question}`,
      `我的讲稿：${answer === '' ? '（待补充现场讲稿）' : answer}`,
    );
  });
  return lines.join('\n');
}

export function normalizeItem(raw: unknown): DefenseHistoryItem | null {
  if (raw === null || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = typeof src.id === 'string' && src.id !== '' ? src.id : '';
  const kind: DefenseHistoryKind | null = src.kind === 'ai' || src.kind === 'custom' ? src.kind : null;
  const title = typeof src.title === 'string' ? src.title.trim() : '';
  const summary = typeof src.summary === 'string' ? src.summary.trim() : '';
  const contentText = typeof src.contentText === 'string' ? src.contentText : '';
  const savedAt = typeof src.savedAt === 'number' && Number.isFinite(src.savedAt) ? src.savedAt : 0;
  if (id === '' || kind === null || title === '' || contentText.trim() === '') return null;
  const createdAtText = typeof src.createdAtText === 'string' && src.createdAtText !== ''
    ? src.createdAtText
    : formatShanghaiTime(savedAt);
  return { id, kind, title, summary, contentText, savedAt, createdAtText };
}

function canReadStorage(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function';
}

function canWriteStorage(): boolean {
  return typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function';
}

/** 安全读取本机复盘本列表；环境不可用或数据损坏时降级为空数组。 */
export function loadDefenseHistory(): DefenseHistoryItem[] {
  if (!canReadStorage()) return [];
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    if (raw === '' || raw === null || raw === undefined) return [];
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const out: DefenseHistoryItem[] = [];
    const seen = new Set<string>();
    for (const entry of parsed) {
      const item = normalizeItem(entry);
      if (item === null || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out.sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_DEFENSE_HISTORY);
  } catch {
    return [];
  }
}

function persistHistory(items: DefenseHistoryItem[]): void {
  if (!canWriteStorage()) throw new Error('当前环境无法保存到本机复盘本');
  try {
    wx.setStorageSync(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_DEFENSE_HISTORY)));
  } catch {
    throw new Error('保存失败：本机存储空间不足或不可写');
  }
}

/** 仅由用户主动点击触发：将一条 AI 核对记录或自建提纲讲稿写入本机复盘本。 */
export function saveDefenseHistoryItem(
  entry: { kind: DefenseHistoryKind; title: string; summary: string; contentText: string },
  now: number = Date.now(),
): DefenseHistoryItem {
  const title = entry.title.trim().slice(0, 40);
  const contentText = entry.contentText.trim();
  if (title === '' || contentText === '') throw new Error('没有可保存的复盘内容');
  const item: DefenseHistoryItem = {
    id: nextHistoryId(now),
    kind: entry.kind,
    title,
    summary: entry.summary.trim().slice(0, 80),
    contentText,
    savedAt: now,
    createdAtText: formatShanghaiTime(now),
  };
  const current = loadDefenseHistory();
  const next = [item, ...current].slice(0, MAX_DEFENSE_HISTORY);
  persistHistory(next);
  return item;
}

/** 从本机复盘本删除一条记录，返回删除后的最新列表。 */
export function removeDefenseHistoryItem(id: string): DefenseHistoryItem[] {
  const current = loadDefenseHistory();
  const next = current.filter((item) => item.id !== id);
  if (next.length !== current.length) persistHistory(next);
  return next;
}
