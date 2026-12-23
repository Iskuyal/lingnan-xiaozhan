/**
 * 学习专注计时器（设计稿 experience-upgrade-2026-12 / 02 屏，2026-12-03 定稿）。
 *
 * 边界：
 * - 纯本机存储（`study-focus/v1`），0 云端写入、0 AI 请求；
 * - 脏数据按条目过滤，整串损坏时退回空数组，绝不把页面搞崩。
 */
import { readLocalList } from '../local-list';
import { isValidDate } from '../dates/index';
import { addDays, weekdayOf } from '../timetable/semester';

export const FOCUS_STORAGE_KEY = 'study-focus/v1';
export const FOCUS_PRESETS = [25, 45, 60] as const;
export const MAX_HISTORY_RECORDS = 120;

export interface FocusSessionRecord {
  id: string;
  /** 'YYYY-MM-DD'（北京时间）。 */
  date: string;
  /** 真实记录的分钟数，1..180。 */
  minutes: number;
  /** 绑定的学习计划段 id，自由专注时为空串。 */
  blockId: string;
  /** 专注主题，最多 40 字。 */
  topic: string;
  /** 完成时间戳（毫秒）。 */
  finishedAt: number;
}

export interface FocusStats {
  todayMinutes: number;
  weekMinutes: number;
  totalSessions: number;
}

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

/** 剩余秒数格式化为「MM:SS」，负数按 00:00 收敛。 */
export function formatClock(remainingSeconds: number): string {
  const safe = Number.isFinite(remainingSeconds) ? Math.max(0, Math.floor(remainingSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 计时进度百分比（0..100）。 */
export function progressPercent(totalSeconds: number, remainingSeconds: number): number {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return 0;
  const safeRemain = Number.isFinite(remainingSeconds) ? Math.min(totalSeconds, Math.max(0, remainingSeconds)) : 0;
  return Math.round(((totalSeconds - safeRemain) / totalSeconds) * 100);
}

/** 收敛并过滤非法专注记录，保留最近 120 条。 */
export function normalizeFocusHistory(raw: unknown): FocusSessionRecord[] {
  if (!Array.isArray(raw)) return [];
  const rows: FocusSessionRecord[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const source = item as Record<string, unknown>;
    const date = typeof source.date === 'string' ? source.date.trim() : '';
    const minutes = typeof source.minutes === 'number' && Number.isInteger(source.minutes) ? source.minutes : 0;
    const finishedAt = typeof source.finishedAt === 'number' && Number.isFinite(source.finishedAt) ? Math.round(source.finishedAt) : 0;
    if (!isValidDate(date) || minutes < 1 || minutes > 180 || finishedAt <= 0) continue;
    const id = typeof source.id === 'string' && source.id.trim() !== '' ? source.id.trim().slice(0, 64) : `focus-${finishedAt}`;
    const blockId = typeof source.blockId === 'string' ? source.blockId.trim().slice(0, 64) : '';
    const topic = typeof source.topic === 'string' ? source.topic.trim().slice(0, 40) : '';
    rows.push({ id, date, minutes, blockId, topic, finishedAt });
  }
  rows.sort((a, b) => b.finishedAt - a.finishedAt);
  return rows.slice(0, MAX_HISTORY_RECORDS);
}

function readFocusHistory(mode: 'display' | 'write'): FocusSessionRecord[] {
  return readLocalList(FOCUS_STORAGE_KEY, '专注记录', normalizeFocusHistory, mode);
}

export function loadFocusHistory(): FocusSessionRecord[] {
  return readFocusHistory('display');
}

interface FocusSessionInput {
  date: string;
  minutes: number;
  blockId?: string;
  topic?: string;
  finishedAt?: number;
}

export function recordFocusSession(input: FocusSessionInput): FocusSessionRecord[] {
  return saveFocusSession(input).history;
}

/** 单独返回本次记录，时钟回拨时它未必排在历史首位。 */
export function saveFocusSession(input: FocusSessionInput) {
  if (!storageAvailable()) throw new Error('当前环境无法保存专注记录');
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  const minutes = Math.round(input.minutes);
  const finishedAt = typeof input.finishedAt === 'number' && Number.isFinite(input.finishedAt) && input.finishedAt > 0
    ? Math.round(input.finishedAt)
    : Date.now();
  if (!isValidDate(date) || !Number.isFinite(minutes) || minutes < 1 || minutes > 180
    || !Number.isFinite(finishedAt) || finishedAt <= 0) {
    throw new Error('专注记录数据不完整，无法保存');
  }
  const current = readFocusHistory('write');
  const ids = new Set(current.map(row => row.id));
  const prefix = `focus-${finishedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  let id = prefix;
  for (let i = 1; ids.has(id); i++) id = `${prefix}-${i}`;
  const entry: FocusSessionRecord = {
    id,
    date,
    minutes,
    blockId: typeof input.blockId === 'string' ? input.blockId.trim().slice(0, 64) : '',
    topic: typeof input.topic === 'string' ? input.topic.trim().slice(0, 40) : '',
    finishedAt,
  };
  // 先为刚完成的专注留一个位置，再按时间展示。保留被挤出的旧记录供页面即时撤销。
  const displaced = current.length === MAX_HISTORY_RECORDS ? current.pop() : undefined;
  const next = normalizeFocusHistory([entry, ...current]);
  try {
    wx.setStorageSync(FOCUS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    throw new Error('保存专注记录失败：本机存储不可写');
  }
  return { history: next, entry, displaced };
}

/** 撤销指定 id 的本机专注记录（配合 Arrive 悬浮撤销提示使用，0 云调用）。 */
export function removeFocusSession(id: string, displaced?: FocusSessionRecord): FocusSessionRecord[] {
  const target = typeof id === 'string' ? id.trim() : '';
  const current = readFocusHistory('write');
  if (target === '') return current;
  if (!storageAvailable()) throw new Error('当前环境无法撤销专注记录');
  const next = current.filter((item) => item.id !== target);
  if (next.length === current.length) return current;
  if (displaced && !next.some(row => row.id === displaced.id)) {
    next.push(displaced);
    next.sort((a, b) => b.finishedAt - a.finishedAt);
  }
  try {
    wx.setStorageSync(FOCUS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    throw new Error('撤销专注记录失败：本机存储不可写');
  }
  return next;
}

/** 汇总今天与当前自然周（周一至周日）的本机专注分钟数。 */
export function focusStatsOf(history: FocusSessionRecord[], today: string): FocusStats {
  const wd = weekdayOf(today);
  const monday = wd === null ? today : addDays(today, 1 - wd);
  const sunday = wd === null ? today : addDays(monday, 6);
  let todayMinutes = 0;
  let weekMinutes = 0;
  for (const row of history) {
    if (row.date === today) todayMinutes += row.minutes;
    if (row.date >= monday && row.date <= sunday) weekMinutes += row.minutes;
  }
  return {
    todayMinutes,
    weekMinutes,
    totalSessions: history.length,
  };
}
