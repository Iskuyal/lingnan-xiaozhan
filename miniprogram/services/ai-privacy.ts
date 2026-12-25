/**
 * 本机 AI 隐私与数据范围控制（`ai-privacy-prefs/v1`）+ 本机快捷提案卡解析。
 *
 * 边界：
 * - 所有隐私开关仅保存在本机，默认全部开启以保持既有行为完全向后兼容；
 * - 关闭全局 AI 开关后，前端在发起云调用前直接拦截，严格做到 0 云调用、0 AI 额度消耗；
 * - 快捷提案卡采用纯本机规则解析自然语言，输出待确认的目标日或作业待办卡片，经用户点「确认写入」后才落盘。
 */
import { addDays } from './timetable/semester';
import { isValidDate, shanghaiToday } from './dates/index';

export const AI_PRIVACY_STORAGE_KEY = 'ai-privacy-prefs/v1';
export const AI_PRIVACY_DISABLED_STAGE = 'privacy_disabled';
export const AI_PRIVACY_DISABLED_MESSAGE = '已在「AI 服务透明度与隐私控制」中关闭本机 AI 调用，已保持 0 云调用；可随时重新开启或直接使用手工功能';

export interface AiPrivacyPrefs {
  /** 全局 AI 能力总开关；关闭后拦截全部付费 AI 云调用（保留透明看板只读查询）。 */
  enabled: boolean;
  /** 课表助手是否允许携带当前个人课表上下文。 */
  attachTimetableContext: boolean;
  /** 效率看板可选 AI 深化复盘是否允许携带汇总统计数字。 */
  attachStudyContext: boolean;
}

export const DEFAULT_AI_PRIVACY_PREFS: AiPrivacyPrefs = {
  enabled: true,
  attachTimetableContext: true,
  attachStudyContext: true,
};

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

export function normalizeAiPrivacyPrefs(raw: unknown): AiPrivacyPrefs | null {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  if (typeof src.enabled !== 'boolean'
    || typeof src.attachTimetableContext !== 'boolean'
    || typeof src.attachStudyContext !== 'boolean') {
    return null;
  }
  return {
    enabled: src.enabled,
    attachTimetableContext: src.attachTimetableContext,
    attachStudyContext: src.attachStudyContext,
  };
}

export function loadAiPrivacyPrefs(): AiPrivacyPrefs {
  if (!storageAvailable()) return { ...DEFAULT_AI_PRIVACY_PREFS };
  try {
    const raw: unknown = wx.getStorageSync(AI_PRIVACY_STORAGE_KEY);
    if (raw === '' || raw === null || raw === undefined) return { ...DEFAULT_AI_PRIVACY_PREFS };
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return normalizeAiPrivacyPrefs(parsed) ?? { ...DEFAULT_AI_PRIVACY_PREFS };
  } catch {
    return { ...DEFAULT_AI_PRIVACY_PREFS };
  }
}

export function saveAiPrivacyPrefs(next: AiPrivacyPrefs): AiPrivacyPrefs {
  const clean: AiPrivacyPrefs = {
    enabled: next.enabled === true,
    attachTimetableContext: next.attachTimetableContext === true,
    attachStudyContext: next.attachStudyContext === true,
  };
  if (storageAvailable()) {
    try {
      wx.setStorageSync(AI_PRIVACY_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      throw new Error('保存 AI 隐私设置失败：本机存储不可写');
    }
  }
  return clean;
}

export function isAiEnabled(): boolean {
  return loadAiPrivacyPrefs().enabled;
}

export function isTimetableContextAttached(): boolean {
  const prefs = loadAiPrivacyPrefs();
  return prefs.enabled && prefs.attachTimetableContext;
}

export function isStudyContextAttached(): boolean {
  const prefs = loadAiPrivacyPrefs();
  return prefs.enabled && prefs.attachStudyContext;
}

export interface QuickActionProposal {
  kind: 'goal' | 'course-todo';
  title: string;
  date: string;
  summary: string;
  sourceText: string;
}

function resolveDateHint(text: string, today: string): string {
  const iso = text.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/u);
  if (iso !== null) {
    const candidate = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    if (isValidDate(candidate)) return candidate;
  }
  const md = text.match(/(?<!\d)(\d{1,2})月(\d{1,2})[日号]?/u);
  if (md !== null) {
    const year = today.slice(0, 4);
    const candidate = `${year}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    if (isValidDate(candidate)) return candidate;
  }
  if (/后天/u.test(text)) return addDays(today, 2);
  if (/明天/u.test(text)) return addDays(today, 1);
  if (/今天|今晚|本日/u.test(text)) return today;
  const daysLater = text.match(/(\d{1,2})\s*天后/u);
  if (daysLater !== null) {
    const n = Number(daysLater[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 90) return addDays(today, n);
  }
  return '';
}

function cleanActionTitle(raw: string): string {
  return raw
    .replace(/^(?:帮我|请|记一下|添加|新建|创建|提醒我)\s*/u, '')
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/gu, '')
    .replace(/(?<!\d)\d{1,2}月\d{1,2}[日号]?/gu, '')
    .replace(/(?:今天|今晚|明天|后天|\d{1,2}\s*天后)/gu, '')
    .replace(/(?:前|之前|截止|交|提交|考|目标日|作业|待办)\s*$/u, '')
    .replace(/^[，,：:、\s]+|[，,：:、\s。！!]+$/gu, '')
    .trim();
}

/**
 * 纯本机快捷提案卡解析：把「明天交数据库实验报告」「2026-12-30 专升本模拟考」
 * 解析为待确认的目标日或作业待办提案卡，0 云调用；无法明确判定时返回 null。
 */
export function parseQuickLocalProposal(
  rawText: string,
  today: string = shanghaiToday(),
): QuickActionProposal | null {
  const sourceText = typeof rawText === 'string' ? rawText.trim() : '';
  if (sourceText.length < 3 || sourceText.length > 120) return null;
  const isTodo = /作业|实验|报告|提交|上交|待办|ddl|交一份|写完/iu.test(sourceText);
  const isGoal = /目标日|考试|答辩|面试|测验|演讲|比赛|截稿|倒计时/u.test(sourceText);
  if (!isTodo && !isGoal) return null;

  const date = resolveDateHint(sourceText, today);
  const cleaned = cleanActionTitle(sourceText);
  const title = (cleaned.length >= 2 ? cleaned : sourceText).slice(0, 30);

  if (isTodo) {
    return {
      kind: 'course-todo',
      title,
      date,
      summary: date !== '' ? `生成待办「${title}」，截止 ${date}` : `生成待办「${title}」（未设截止日）`,
      sourceText,
    };
  }
  if (date === '') return null;
  return {
    kind: 'goal',
    title,
    date,
    summary: `生成目标日「${title}」，日期 ${date}`,
    sourceText,
  };
}
