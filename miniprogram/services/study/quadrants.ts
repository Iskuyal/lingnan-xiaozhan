/**
 * 跨课程作业总览与四象限视图（`todo-quadrants/v1`）。
 *
 * 边界：
 * - 横向聚合 `ln_timetable_course_notes_v1` 全课程作业、`goal-days/v1` 未过期目标日与 `exam-cards/v1` 未结束考场卡；
 * - 四象限归属单独存在 `todo-quadrants/v1` 映射表，绝不修改既有冻结数据契约；
 * - 未手工指定象限时按截止紧急度自动给出合理默认象限（3 天内到期/逾期→重要且紧急；考试/目标→重要不紧急；其余→紧急或一般）。
 */
import { compareText, diffDays, shanghaiToday } from '../dates/index';
import { loadAllCourseNotes } from '../timetable/notes';
import { loadGoals } from '../goals/index';
import { loadExamCards } from '../../pages/goals/exams';
import { courseNameMapOf } from '../search';
import { GENERAL_COURSE_ID, GENERAL_COURSE_NAME } from './notes';

export const QUADRANT_STORAGE_KEY = 'todo-quadrants/v1';

export type QuadrantKey = 'q1' | 'q2' | 'q3' | 'q4';

export interface QuadrantMeta {
  key: QuadrantKey;
  title: string;
  shortTitle: string;
  desc: string;
}

export const QUADRANTS: readonly QuadrantMeta[] = [
  { key: 'q1', title: '重要且紧急', shortTitle: '重要紧急', desc: '立刻推进' },
  { key: 'q2', title: '重要不紧急', shortTitle: '重要不急', desc: '稳步安排' },
  { key: 'q3', title: '紧急不重要', shortTitle: '紧急一般', desc: '快手处理' },
  { key: 'q4', title: '不紧急不重要', shortTitle: '暂缓清单', desc: '有空再看' },
];

export type UnifiedTaskSource = 'course-todo' | 'goal' | 'exam';

export interface UnifiedTaskItem {
  /** 稳定键：`course-todo:<courseId>:<todoId>` / `goal:<id>` / `exam:<id>` */
  key: string;
  source: UnifiedTaskSource;
  sourceLabel: string;
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  /** 'YYYY-MM-DD' 或空串 */
  dueDate: string;
  dueLabel: string;
  overdue: boolean;
  dueSoon: boolean;
  dueUrgent: boolean;
  done: boolean;
  quadrant: QuadrantKey;
  quadrantLabel: string;
  createdAt: number;
}

export interface QuadrantBucket extends QuadrantMeta {
  items: UnifiedTaskItem[];
}

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

export function isQuadrantKey(raw: unknown): raw is QuadrantKey {
  return raw === 'q1' || raw === 'q2' || raw === 'q3' || raw === 'q4';
}

export function normalizeQuadrantMap(raw: unknown): Record<string, QuadrantKey> | null {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: Record<string, QuadrantKey> = {};
  for (const key of Object.keys(src)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const cleanKey = key.trim();
    const val = src[key];
    if (cleanKey !== '' && isQuadrantKey(val)) out[cleanKey] = val;
  }
  return out;
}

export function loadQuadrantMap(): Record<string, QuadrantKey> {
  if (!storageAvailable()) return {};
  try {
    const raw: unknown = wx.getStorageSync(QUADRANT_STORAGE_KEY);
    if (raw === '' || raw === null || raw === undefined) return {};
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return normalizeQuadrantMap(parsed) ?? {};
  } catch {
    return {};
  }
}

export function setItemQuadrant(itemKey: string, quadrant: QuadrantKey): Record<string, QuadrantKey> {
  const key = itemKey.trim();
  const map = loadQuadrantMap();
  if (key === '' || !isQuadrantKey(quadrant)) return map;
  map[key] = quadrant;
  if (storageAvailable()) {
    try {
      wx.setStorageSync(QUADRANT_STORAGE_KEY, JSON.stringify(map));
    } catch {
      throw new Error('保存四象限分类失败：本机存储不可写');
    }
  }
  return map;
}

export function nextQuadrantOf(current: QuadrantKey): QuadrantKey {
  if (current === 'q1') return 'q2';
  if (current === 'q2') return 'q3';
  if (current === 'q3') return 'q4';
  return 'q1';
}

export function quadrantLabelOf(key: QuadrantKey): string {
  return QUADRANTS.find((item) => item.key === key)?.shortTitle ?? '重要不急';
}

function defaultQuadrantFor(source: UnifiedTaskSource, dueDiff: number | null): QuadrantKey {
  if (dueDiff !== null && dueDiff <= 3) return 'q1';
  if (source === 'exam' || source === 'goal') return 'q2';
  if (dueDiff !== null && dueDiff <= 7) return 'q3';
  return 'q2';
}

function dueBadgeOf(dueDate: string, today: string): { label: string; diff: number | null; overdue: boolean; dueSoon: boolean } {
  if (dueDate === '') return { label: '无截止日', diff: null, overdue: false, dueSoon: false };
  const diff = diffDays(today, dueDate);
  if (diff === null) return { label: dueDate, diff: null, overdue: false, dueSoon: false };
  if (diff < 0) return { label: `已逾期 ${-diff} 天`, diff, overdue: true, dueSoon: true };
  if (diff === 0) return { label: '今天截止', diff: 0, overdue: false, dueSoon: true };
  if (diff === 1) return { label: '明天截止', diff: 1, overdue: false, dueSoon: true };
  if (diff <= 7) return { label: `${diff} 天后`, diff, overdue: false, dueSoon: true };
  return { label: dueDate, diff, overdue: false, dueSoon: false };
}

export function buildUnifiedTasks(
  today: string = shanghaiToday(),
  courseNameOverrides?: Record<string, string>,
): UnifiedTaskItem[] {
  const courseNames = { ...courseNameMapOf(), ...(courseNameOverrides ?? {}) };
  const quadrantMap = loadQuadrantMap();
  const items: UnifiedTaskItem[] = [];

  const allNotes = loadAllCourseNotes();
  for (const courseId of Object.keys(allNotes)) {
    const courseName = courseNames[courseId]
      ?? (courseId === GENERAL_COURSE_ID ? GENERAL_COURSE_NAME : '课程作业');
    for (const todo of allNotes[courseId].todos) {
      const key = `course-todo:${courseId}:${todo.id}`;
      const due = dueBadgeOf(todo.dueDate, today);
      const quadrant = quadrantMap[key] ?? defaultQuadrantFor('course-todo', due.diff);
      items.push({
        key,
        source: 'course-todo',
        sourceLabel: courseName,
        id: todo.id,
        courseId,
        courseName,
        title: todo.title,
        dueDate: todo.dueDate,
        dueLabel: due.label,
        overdue: !todo.done && due.overdue,
        dueSoon: !todo.done && due.dueSoon,
        dueUrgent: !todo.done && due.diff !== null && due.diff <= 1,
        done: todo.done,
        quadrant,
        quadrantLabel: quadrantLabelOf(quadrant),
        createdAt: todo.createdAt,
      });
    }
  }

  for (const exam of loadExamCards()) {
    const due = dueBadgeOf(exam.date, today);
    if (due.diff !== null && due.diff < 0) continue;
    const key = `exam:${exam.id}`;
    const quadrant = quadrantMap[key] ?? defaultQuadrantFor('exam', due.diff);
    items.push({
      key,
      source: 'exam',
      sourceLabel: `考场 · ${exam.room}`,
      id: exam.id,
      courseId: '',
      courseName: exam.subject,
      title: /[考试测]$/u.test(exam.subject) ? exam.subject : `${exam.subject} 考试`,
      dueDate: exam.date,
      dueLabel: due.label,
      overdue: false,
      dueSoon: due.dueSoon,
      dueUrgent: due.diff !== null && due.diff <= 1,
      done: false,
      quadrant,
      quadrantLabel: quadrantLabelOf(quadrant),
      createdAt: exam.createdAt,
    });
  }

  for (const goal of loadGoals()) {
    const due = dueBadgeOf(goal.date, today);
    if (due.diff !== null && due.diff < 0) continue;
    const key = `goal:${goal.id}`;
    const quadrant = quadrantMap[key] ?? defaultQuadrantFor('goal', due.diff);
    items.push({
      key,
      source: 'goal',
      sourceLabel: '目标日',
      id: goal.id,
      courseId: '',
      courseName: '备考目标',
      title: goal.name,
      dueDate: goal.date,
      dueLabel: due.label,
      overdue: false,
      dueSoon: due.dueSoon,
      dueUrgent: due.diff !== null && due.diff <= 1,
      done: false,
      quadrant,
      quadrantLabel: quadrantLabelOf(quadrant),
      createdAt: goal.createdAt,
    });
  }

  return items.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.dueDate !== '' && b.dueDate !== '' && a.dueDate !== b.dueDate) {
      return compareText(a.dueDate, b.dueDate);
    }
    if (a.dueDate !== '' && b.dueDate === '') return -1;
    if (a.dueDate === '' && b.dueDate !== '') return 1;
    return b.createdAt - a.createdAt;
  });
}

export function groupTasksByQuadrant(items: readonly UnifiedTaskItem[]): QuadrantBucket[] {
  const active = items.filter((item) => !item.done);
  return QUADRANTS.map((meta) => ({
    ...meta,
    items: active.filter((item) => item.quadrant === meta.key),
  }));
}
