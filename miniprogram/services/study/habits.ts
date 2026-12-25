/**
 * 自定义日常习惯打卡与漏签补签（纯本机存储 `study-habits/v1`）。
 *
 * 边界：
 * - 与 ADR-0005 的 `study-plan/v1` 完全解耦，不修改正式课表与备考计划快照；
 * - 支持自定义起止日期、连续天数计算、近 14 天/月度打卡记录与漏签补签；
 * - 严格禁止为未来日期或起止范围外日期补签，坏数据按条过滤。
 */
import { readLocalList } from '../local-list';
import { compareText, diffDays, isValidDate, shanghaiToday } from '../dates/index';
import { addDays } from '../timetable/semester';

export const HABITS_STORAGE_KEY = 'study-habits/v1';
export const MAX_HABITS = 30;
export const MAX_HABIT_TITLE_LENGTH = 24;
export const MAX_BACKFILL_LOOKBACK_DAYS = 30;

export type HabitCategory = 'study' | 'english' | 'fitness' | 'life';

export const HABIT_CATEGORIES: readonly { key: HabitCategory; label: string }[] = [
  { key: 'study', label: '专业学习' },
  { key: 'english', label: '英语背词' },
  { key: 'fitness', label: '体测锻炼' },
  { key: 'life', label: '作息自习' },
];

export interface HabitCheckLog {
  at: number;
  backfill?: boolean;
}

export interface HabitItem {
  id: string;
  title: string;
  category: HabitCategory;
  /** 'YYYY-MM-DD' */
  startDate: string;
  /** 可选结束日期 'YYYY-MM-DD'，空串表示长期习惯。 */
  endDate: string;
  /** 'YYYY-MM-DD' -> 打卡记录 */
  logs: Record<string, HabitCheckLog>;
  createdAt: number;
  updatedAt: number;
}

export interface HabitInput {
  title: string;
  category: HabitCategory;
  startDate: string;
  endDate?: string;
}

export interface HabitDayChip {
  date: string;
  dayNum: string;
  checked: boolean;
  backfill: boolean;
  canToggle: boolean;
}

let habitSeq = 0;

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

function isHabitCategory(raw: unknown): raw is HabitCategory {
  return raw === 'study' || raw === 'english' || raw === 'fitness' || raw === 'life';
}

function normalizeLogs(raw: unknown): Record<string, HabitCheckLog> {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, HabitCheckLog> = {};
  for (const key of Object.keys(src)) {
    if (!isValidDate(key)) continue;
    const val = src[key];
    if (val === null || typeof val !== 'object' || Array.isArray(val)) continue;
    const rec = val as { at?: unknown; backfill?: unknown };
    const at = typeof rec.at === 'number' && Number.isFinite(rec.at) && rec.at > 0 ? Math.round(rec.at) : 0;
    if (at <= 0) continue;
    out[key] = rec.backfill === true ? { at, backfill: true } : { at };
  }
  return out;
}

export function normalizeHabits(raw: unknown): HabitItem[] {
  if (!Array.isArray(raw)) return [];
  const rows: HabitItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const src = item as Record<string, unknown>;
    const id = typeof src.id === 'string' && src.id.trim() !== '' ? src.id.trim().slice(0, 64) : '';
    const title = typeof src.title === 'string' ? src.title.trim().slice(0, MAX_HABIT_TITLE_LENGTH) : '';
    const startDate = typeof src.startDate === 'string' && isValidDate(src.startDate.trim()) ? src.startDate.trim() : '';
    if (id === '' || title === '' || startDate === '' || seen.has(id)) continue;
    const rawEnd = typeof src.endDate === 'string' ? src.endDate.trim() : '';
    const endDate = rawEnd !== '' && isValidDate(rawEnd) && compareText(rawEnd, startDate) >= 0 ? rawEnd : '';
    const category: HabitCategory = isHabitCategory(src.category) ? src.category : 'study';
    const createdAt = typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) ? src.createdAt : 0;
    const updatedAt = typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : createdAt;
    seen.add(id);
    rows.push({
      id,
      title,
      category,
      startDate,
      endDate,
      logs: normalizeLogs(src.logs),
      createdAt,
      updatedAt,
    });
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_HABITS);
}

function readHabits(mode: 'display' | 'write'): HabitItem[] {
  return readLocalList(HABITS_STORAGE_KEY, '习惯打卡', normalizeHabits, mode);
}

export function loadHabits(): HabitItem[] {
  return readHabits('display');
}

function saveHabits(items: HabitItem[]): void {
  if (!storageAvailable()) throw new Error('当前环境无法保存习惯记录');
  try {
    wx.setStorageSync(HABITS_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HABITS)));
  } catch {
    throw new Error('保存习惯失败：本机存储不可写');
  }
}

export function validateHabitInput(input: HabitInput): string {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title === '') return '请填写习惯名称';
  if (title.length > MAX_HABIT_TITLE_LENGTH) return `习惯名称最多 ${MAX_HABIT_TITLE_LENGTH} 字`;
  if (!isValidDate(input.startDate)) return '开始日期格式应为 YYYY-MM-DD';
  const endDate = typeof input.endDate === 'string' ? input.endDate.trim() : '';
  if (endDate !== '' && !isValidDate(endDate)) return '结束日期格式应为 YYYY-MM-DD';
  if (endDate !== '' && compareText(endDate, input.startDate) < 0) return '结束日期不能早于开始日期';
  return '';
}

export function addHabit(input: HabitInput, nowMs: number = Date.now()): HabitItem {
  const err = validateHabitInput(input);
  if (err !== '') throw new Error(err);
  const current = readHabits('write');
  if (current.length >= MAX_HABITS) throw new Error(`最多创建 ${MAX_HABITS} 项习惯，请先整理旧习惯`);
  habitSeq += 1;
  const item: HabitItem = {
    id: `hab-${nowMs.toString(36)}-${habitSeq.toString(36)}`,
    title: input.title.trim().slice(0, MAX_HABIT_TITLE_LENGTH),
    category: isHabitCategory(input.category) ? input.category : 'study',
    startDate: input.startDate.trim(),
    endDate: typeof input.endDate === 'string' ? input.endDate.trim() : '',
    logs: {},
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  saveHabits([item, ...current]);
  return item;
}

export function toggleHabitDate(
  habitId: string,
  date: string,
  options: { today?: string; nowMs?: number } = {},
): { ok: true; item: HabitItem; checked: boolean; backfill: boolean } | { ok: false; error: string } {
  const today = options.today ?? shanghaiToday(options.nowMs ?? Date.now());
  const nowMs = options.nowMs ?? Date.now();
  if (!isValidDate(date)) return { ok: false, error: '打卡日期不合法' };
  const diffFromToday = diffDays(today, date);
  if (diffFromToday === null || diffFromToday > 0) return { ok: false, error: '不能提前为未来日期打卡' };
  if (diffFromToday < -MAX_BACKFILL_LOOKBACK_DAYS) {
    return { ok: false, error: `最多仅支持补签最近 ${MAX_BACKFILL_LOOKBACK_DAYS} 天内的记录` };
  }
  const current = readHabits('write');
  const idx = current.findIndex((item) => item.id === habitId);
  if (idx < 0) return { ok: false, error: '该习惯已不存在' };
  const habit = current[idx];
  if (compareText(date, habit.startDate) < 0) return { ok: false, error: '不能早于该习惯的开始日期补签' };
  if (habit.endDate !== '' && compareText(date, habit.endDate) > 0) return { ok: false, error: '该日期已超出习惯结束日期' };

  const nextLogs: Record<string, HabitCheckLog> = { ...habit.logs };
  let checked = false;
  const backfill = date !== today;
  if (Object.prototype.hasOwnProperty.call(nextLogs, date)) {
    delete nextLogs[date];
    checked = false;
  } else {
    nextLogs[date] = backfill ? { at: nowMs, backfill: true } : { at: nowMs };
    checked = true;
  }
  const updated: HabitItem = { ...habit, logs: nextLogs, updatedAt: nowMs };
  const nextList = [...current];
  nextList[idx] = updated;
  saveHabits(nextList);
  return { ok: true, item: updated, checked, backfill };
}

export function removeHabit(habitId: string): HabitItem | null {
  const current = readHabits('write');
  const target = current.find((item) => item.id === habitId) ?? null;
  if (target === null) return null;
  saveHabits(current.filter((item) => item.id !== habitId));
  return target;
}

export function restoreHabit(raw: HabitItem): { ok: true } | { ok: false; error: string } {
  const normalized = normalizeHabits([raw]);
  if (normalized.length === 0) return { ok: false, error: '原习惯数据损坏，无法恢复' };
  const habit = normalized[0];
  const current = readHabits('write');
  if (current.some((item) => item.id === habit.id)) return { ok: true };
  if (current.length >= MAX_HABITS) return { ok: false, error: `习惯已达上限 ${MAX_HABITS} 项，请先删除旧习惯` };
  saveHabits([habit, ...current]);
  return { ok: true };
}

/** 计算单条习惯的当前连续打卡天数（今天未打卡时仍衔接至昨天，次日未打才断）。 */
export function habitStreakOf(habit: HabitItem, today: string = shanghaiToday()): number {
  let cursor = Object.prototype.hasOwnProperty.call(habit.logs, today) ? today : addDays(today, -1);
  let streak = 0;
  while (Object.prototype.hasOwnProperty.call(habit.logs, cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
    if (streak > 3660) break;
  }
  return streak;
}

/** 生成最近 7 天打卡与漏签补签格。 */
export function recentHabitChips(habit: HabitItem, today: string = shanghaiToday()): HabitDayChip[] {
  const chips: HabitDayChip[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = addDays(today, offset);
    const log = habit.logs[date];
    const inRange = compareText(date, habit.startDate) >= 0 && (habit.endDate === '' || compareText(date, habit.endDate) <= 0);
    chips.push({
      date,
      dayNum: String(Number(date.slice(8, 10))),
      checked: log !== undefined,
      backfill: log?.backfill === true,
      canToggle: inRange,
    });
  }
  return chips;
}

export function habitCategoryLabel(category: HabitCategory): string {
  return HABIT_CATEGORIES.find((item) => item.key === category)?.label ?? '学习';
}
