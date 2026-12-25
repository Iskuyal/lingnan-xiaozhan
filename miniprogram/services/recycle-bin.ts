/**
 * 本机 30 天软删除回收站（`local-recycle-bin/v1`）。
 *
 * 边界：
 * - 纯本机存储，0 云端写入、不参与跨机迁移备份；
 * - 覆盖 6 类本机记录：目标日、考场卡、课程作业、答辩复盘、课堂笔记、自定义习惯；
 * - 读取时自动清理超过 30 天的过期条目；恢复时严格走各模块校验与上限守卫，绝不静默截断。
 */
import { GoalDay, MAX_GOALS, loadGoals, normalizeGoal, saveGoals } from './goals/index';
import { DefenseHistoryItem, MAX_DEFENSE_HISTORY, loadDefenseHistory, normalizeItem as normalizeDefenseItem } from './defense/history';
import { ExamCard, EXAM_CARDS_STORAGE_KEY, MAX_EXAM_CARDS, loadExamCards, normalizeExamCards } from '../pages/goals/exams';
import { CourseTodoItem, restoreCourseTodo } from './timetable/notes';
import { ClassNote, restoreClassNote } from './study/notes';
import { HabitItem, restoreHabit } from './study/habits';

export const RECYCLE_BIN_STORAGE_KEY = 'local-recycle-bin/v1';
export const MAX_RECYCLE_ITEMS = 100;
export const RECYCLE_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RecycleKind = 'goal' | 'exam' | 'course-todo' | 'defense' | 'class-note' | 'habit';

export const RECYCLE_KIND_LABELS: Record<RecycleKind, string> = {
  goal: '目标日',
  exam: '考场卡',
  'course-todo': '课程作业',
  defense: '答辩复盘',
  'class-note': '课堂笔记',
  habit: '习惯打卡',
};

export interface RecycleEntry {
  id: string;
  kind: RecycleKind;
  title: string;
  subtitle: string;
  /** 仅用于 course-todo 归属课程标识。 */
  courseId?: string;
  payload: unknown;
  deletedAt: number;
  expireAt: number;
}

export interface RecycleRestoreResult {
  ok: boolean;
  message: string;
}

let seq = 0;

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

function isValidKind(value: unknown): value is RecycleKind {
  return value === 'goal'
    || value === 'exam'
    || value === 'course-todo'
    || value === 'defense'
    || value === 'class-note'
    || value === 'habit';
}

function normalizeEntries(raw: unknown, nowMs: number): { entries: RecycleEntry[]; pruned: boolean } {
  if (!Array.isArray(raw)) return { entries: [], pruned: false };
  const out: RecycleEntry[] = [];
  const seen = new Set<string>();
  let pruned = false;
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      pruned = true;
      continue;
    }
    const src = item as Record<string, unknown>;
    const id = typeof src.id === 'string' && src.id.trim() !== '' ? src.id.trim() : '';
    const title = typeof src.title === 'string' ? src.title.trim().slice(0, 48) : '';
    const subtitle = typeof src.subtitle === 'string' ? src.subtitle.trim().slice(0, 80) : '';
    const deletedAt = typeof src.deletedAt === 'number' && Number.isFinite(src.deletedAt) && src.deletedAt > 0
      ? src.deletedAt
      : 0;
    const expireAt = typeof src.expireAt === 'number' && Number.isFinite(src.expireAt) && src.expireAt > deletedAt
      ? src.expireAt
      : deletedAt + RECYCLE_RETENTION_DAYS * DAY_MS;
    if (id === '' || !isValidKind(src.kind) || title === '' || deletedAt === 0 || seen.has(id)) {
      pruned = true;
      continue;
    }
    if (expireAt <= nowMs) {
      pruned = true;
      continue;
    }
    seen.add(id);
    const entry: RecycleEntry = {
      id,
      kind: src.kind,
      title,
      subtitle,
      payload: src.payload,
      deletedAt,
      expireAt,
    };
    if (typeof src.courseId === 'string' && src.courseId.trim() !== '') {
      entry.courseId = src.courseId.trim();
    }
    out.push(entry);
  }
  out.sort((a, b) => b.deletedAt - a.deletedAt);
  return { entries: out.slice(0, MAX_RECYCLE_ITEMS), pruned };
}

function writeBin(entries: RecycleEntry[]): void {
  if (!storageAvailable()) return;
  try {
    wx.setStorageSync(RECYCLE_BIN_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_RECYCLE_ITEMS)));
  } catch {
    // 回收站属于软删除保护层，写入受限时不阻断主流程
  }
}

export function loadRecycleBin(nowMs: number = Date.now()): RecycleEntry[] {
  if (!storageAvailable()) return [];
  try {
    const raw: unknown = wx.getStorageSync(RECYCLE_BIN_STORAGE_KEY);
    if (raw === '' || raw === null || raw === undefined) return [];
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const { entries, pruned } = normalizeEntries(parsed, nowMs);
    if (pruned) writeBin(entries);
    return entries;
  } catch {
    return [];
  }
}

export function recycleBinCount(nowMs: number = Date.now()): number {
  return loadRecycleBin(nowMs).length;
}

export function remainingDaysOf(entry: RecycleEntry, nowMs: number = Date.now()): number {
  const diff = entry.expireAt - nowMs;
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / DAY_MS));
}

export function pushToRecycleBin(
  input: {
    kind: RecycleKind;
    title: string;
    subtitle: string;
    courseId?: string;
    payload: unknown;
  },
  nowMs: number = Date.now(),
): RecycleEntry | null {
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 48) : '';
  if (title === '') return null;
  seq += 1;
  const entry: RecycleEntry = {
    id: `rb-${nowMs.toString(36)}-${seq.toString(36)}`,
    kind: input.kind,
    title,
    subtitle: typeof input.subtitle === 'string' ? input.subtitle.trim().slice(0, 80) : '',
    payload: input.payload,
    deletedAt: nowMs,
    expireAt: nowMs + RECYCLE_RETENTION_DAYS * DAY_MS,
  };
  if (typeof input.courseId === 'string' && input.courseId.trim() !== '') {
    entry.courseId = input.courseId.trim();
  }
  const current = loadRecycleBin(nowMs);
  writeBin([entry, ...current].slice(0, MAX_RECYCLE_ITEMS));
  return entry;
}

export function permanentlyDeleteRecycleItem(id: string, nowMs: number = Date.now()): RecycleEntry[] {
  const current = loadRecycleBin(nowMs);
  const next = current.filter((item) => item.id !== id);
  writeBin(next);
  return next;
}

export function clearRecycleBin(): void {
  if (!storageAvailable()) return;
  try {
    if (typeof wx.removeStorageSync === 'function') wx.removeStorageSync(RECYCLE_BIN_STORAGE_KEY);
    else wx.setStorageSync(RECYCLE_BIN_STORAGE_KEY, '[]');
  } catch {
    // 忽略清理异常
  }
}

function restorePayload(entry: RecycleEntry): RecycleRestoreResult {
  if (entry.kind === 'goal') {
    const goal: GoalDay | null = normalizeGoal(entry.payload);
    if (goal === null) return { ok: false, message: '原目标日数据损坏，无法恢复' };
    const existing = loadGoals();
    if (existing.some((g) => g.id === goal.id)) return { ok: true, message: '该目标日已存在，已清理回收站重复项' };
    if (existing.length >= MAX_GOALS) return { ok: false, message: `目标日已达上限 ${MAX_GOALS} 条，请先整理后再恢复` };
    saveGoals([...existing, goal]);
    return { ok: true, message: `已恢复目标日「${goal.name}」` };
  }
  if (entry.kind === 'exam') {
    const list: ExamCard[] = normalizeExamCards([entry.payload]);
    if (list.length === 0) return { ok: false, message: '原考场卡数据损坏，无法恢复' };
    const card = list[0];
    const existing = loadExamCards();
    if (existing.some((item) => item.id === card.id)) return { ok: true, message: '该考场卡已存在，已清理回收站重复项' };
    if (existing.length >= MAX_EXAM_CARDS) return { ok: false, message: `考场卡已达上限 ${MAX_EXAM_CARDS} 场` };
    wx.setStorageSync(EXAM_CARDS_STORAGE_KEY, JSON.stringify([...existing, card]));
    return { ok: true, message: `已恢复考场卡「${card.subject}」` };
  }
  if (entry.kind === 'course-todo') {
    const courseId = entry.courseId ?? '';
    const todo = entry.payload as CourseTodoItem;
    if (courseId === '' || !todo || typeof todo !== 'object') {
      return { ok: false, message: '原课程作业缺少课程归属，无法恢复' };
    }
    const res = restoreCourseTodo(courseId, todo);
    return res.ok ? { ok: true, message: `已恢复作业「${entry.title}」` } : { ok: false, message: res.error };
  }
  if (entry.kind === 'defense') {
    const item: DefenseHistoryItem | null = normalizeDefenseItem(entry.payload);
    if (item === null) return { ok: false, message: '原答辩复盘数据损坏，无法恢复' };
    const existing = loadDefenseHistory();
    if (existing.some((row) => row.id === item.id)) return { ok: true, message: '该复盘记录已存在' };
    if (existing.length >= MAX_DEFENSE_HISTORY) return { ok: false, message: `复盘本已达上限 ${MAX_DEFENSE_HISTORY} 条` };
    wx.setStorageSync('defense-history/v1', JSON.stringify([item, ...existing].sort((a, b) => b.savedAt - a.savedAt)));
    return { ok: true, message: `已恢复复盘「${item.title}」` };
  }
  if (entry.kind === 'class-note') {
    const res = restoreClassNote(entry.payload as ClassNote);
    return res.ok ? { ok: true, message: `已恢复笔记「${entry.title}」` } : { ok: false, message: res.error };
  }
  if (entry.kind === 'habit') {
    const res = restoreHabit(entry.payload as HabitItem);
    return res.ok ? { ok: true, message: `已恢复习惯「${entry.title}」` } : { ok: false, message: res.error };
  }
  return { ok: false, message: '不支持的恢复类型' };
}

export function restoreRecycleItem(id: string, nowMs: number = Date.now()): RecycleRestoreResult {
  const current = loadRecycleBin(nowMs);
  const entry = current.find((item) => item.id === id);
  if (entry === undefined) return { ok: false, message: '该记录已不在回收站中' };
  try {
    const result = restorePayload(entry);
    if (result.ok) {
      writeBin(current.filter((item) => item.id !== id));
    }
    return result;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '恢复失败，请重试' };
  }
}

export function restoreMultipleRecycleItems(
  ids: readonly string[],
  nowMs: number = Date.now(),
): { restored: number; failed: number; errors: string[] } {
  let restored = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const id of ids) {
    const res = restoreRecycleItem(id, nowMs);
    if (res.ok) restored += 1;
    else {
      failed += 1;
      errors.push(res.message);
    }
  }
  return { restored, failed, errors };
}
