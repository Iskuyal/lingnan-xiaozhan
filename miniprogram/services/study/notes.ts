/**
 * 轻量课堂笔记与一键转作业待办（纯本机存储 `course-class-notes/v1`）。
 *
 * 边界：
 * - 按课程归类（也可记通用学习笔记），支持置顶、分类筛选、全文检索与软删除进回收站；
 * - 一键将笔记正文里的重点行直接写入对应课程的 `ln_timetable_course_notes_v1` 作业待办，零重复录入。
 */
import { readLocalList } from '../local-list';
import { AddCourseTodoResult, addCourseTodo } from '../timetable/notes';

export const CLASS_NOTES_STORAGE_KEY = 'course-class-notes/v1';
export const MAX_CLASS_NOTES = 80;
export const MAX_NOTE_TITLE_LENGTH = 40;
export const MAX_NOTE_CONTENT_LENGTH = 2000;
export const GENERAL_COURSE_ID = '__general__';
export const GENERAL_COURSE_NAME = '通用学习';

export type NoteCategory = 'lecture' | 'review' | 'question' | 'summary';

export const NOTE_CATEGORIES: readonly { key: NoteCategory; label: string }[] = [
  { key: 'lecture', label: '课堂' },
  { key: 'review', label: '复习' },
  { key: 'question', label: '疑问' },
  { key: 'summary', label: '总结' },
];

export interface ClassNote {
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  content: string;
  category: NoteCategory;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ClassNoteInput {
  courseId?: string;
  courseName?: string;
  title: string;
  content: string;
  category?: NoteCategory;
  pinned?: boolean;
}

let noteSeq = 0;

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

function isNoteCategory(raw: unknown): raw is NoteCategory {
  return raw === 'lecture' || raw === 'review' || raw === 'question' || raw === 'summary';
}

function sortNotes(notes: ClassNote[]): ClassNote[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

export function normalizeClassNotes(raw: unknown): ClassNote[] {
  if (!Array.isArray(raw)) return [];
  const rows: ClassNote[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const src = item as Record<string, unknown>;
    const id = typeof src.id === 'string' && src.id.trim() !== '' ? src.id.trim().slice(0, 64) : '';
    const title = typeof src.title === 'string' ? src.title.trim().slice(0, MAX_NOTE_TITLE_LENGTH) : '';
    const content = typeof src.content === 'string' ? src.content.trim().slice(0, MAX_NOTE_CONTENT_LENGTH) : '';
    if (id === '' || title === '' || content === '' || seen.has(id)) continue;
    const courseId = typeof src.courseId === 'string' && src.courseId.trim() !== '' ? src.courseId.trim().slice(0, 64) : GENERAL_COURSE_ID;
    const courseName = typeof src.courseName === 'string' && src.courseName.trim() !== '' ? src.courseName.trim().slice(0, 32) : GENERAL_COURSE_NAME;
    const category: NoteCategory = isNoteCategory(src.category) ? src.category : 'lecture';
    const createdAt = typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) ? src.createdAt : 0;
    const updatedAt = typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : createdAt;
    seen.add(id);
    rows.push({
      id,
      courseId,
      courseName,
      title,
      content,
      category,
      pinned: src.pinned === true,
      createdAt,
      updatedAt,
    });
  }
  return sortNotes(rows).slice(0, MAX_CLASS_NOTES);
}

function readNotes(mode: 'display' | 'write'): ClassNote[] {
  return readLocalList(CLASS_NOTES_STORAGE_KEY, '课堂笔记', normalizeClassNotes, mode);
}

export function loadClassNotes(): ClassNote[] {
  return readNotes('display');
}

function saveNotes(items: ClassNote[]): void {
  if (!storageAvailable()) throw new Error('当前环境无法保存课堂笔记');
  try {
    wx.setStorageSync(CLASS_NOTES_STORAGE_KEY, JSON.stringify(sortNotes(items).slice(0, MAX_CLASS_NOTES)));
  } catch {
    throw new Error('保存课堂笔记失败：本机存储不可写');
  }
}

export function validateClassNoteInput(input: ClassNoteInput): string {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (title === '') return '请填写笔记标题';
  if (title.length > MAX_NOTE_TITLE_LENGTH) return `笔记标题最多 ${MAX_NOTE_TITLE_LENGTH} 字`;
  if (content === '') return '请填写笔记正文';
  if (content.length > MAX_NOTE_CONTENT_LENGTH) return `笔记正文最多 ${MAX_NOTE_CONTENT_LENGTH} 字`;
  return '';
}

export function addClassNote(input: ClassNoteInput, nowMs: number = Date.now()): ClassNote {
  const err = validateClassNoteInput(input);
  if (err !== '') throw new Error(err);
  const current = readNotes('write');
  if (current.length >= MAX_CLASS_NOTES) throw new Error(`最多保存 ${MAX_CLASS_NOTES} 篇课堂笔记，请先清理旧笔记`);
  noteSeq += 1;
  const note: ClassNote = {
    id: `cn-${nowMs.toString(36)}-${noteSeq.toString(36)}`,
    courseId: typeof input.courseId === 'string' && input.courseId.trim() !== '' ? input.courseId.trim().slice(0, 64) : GENERAL_COURSE_ID,
    courseName: typeof input.courseName === 'string' && input.courseName.trim() !== '' ? input.courseName.trim().slice(0, 32) : GENERAL_COURSE_NAME,
    title: input.title.trim().slice(0, MAX_NOTE_TITLE_LENGTH),
    content: input.content.trim().slice(0, MAX_NOTE_CONTENT_LENGTH),
    category: isNoteCategory(input.category) ? input.category : 'lecture',
    pinned: input.pinned === true,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  saveNotes([note, ...current]);
  return note;
}

export function updateClassNote(id: string, input: ClassNoteInput, nowMs: number = Date.now()): ClassNote {
  const err = validateClassNoteInput(input);
  if (err !== '') throw new Error(err);
  const current = readNotes('write');
  const idx = current.findIndex((item) => item.id === id);
  if (idx < 0) throw new Error('这条课堂笔记已不存在');
  const prev = current[idx];
  const updated: ClassNote = {
    ...prev,
    courseId: typeof input.courseId === 'string' && input.courseId.trim() !== '' ? input.courseId.trim().slice(0, 64) : prev.courseId,
    courseName: typeof input.courseName === 'string' && input.courseName.trim() !== '' ? input.courseName.trim().slice(0, 32) : prev.courseName,
    title: input.title.trim().slice(0, MAX_NOTE_TITLE_LENGTH),
    content: input.content.trim().slice(0, MAX_NOTE_CONTENT_LENGTH),
    category: isNoteCategory(input.category) ? input.category : prev.category,
    pinned: typeof input.pinned === 'boolean' ? input.pinned : prev.pinned,
    updatedAt: nowMs,
  };
  const next = [...current];
  next[idx] = updated;
  saveNotes(next);
  return updated;
}

export function togglePinClassNote(id: string, nowMs: number = Date.now()): ClassNote | null {
  const current = readNotes('write');
  const idx = current.findIndex((item) => item.id === id);
  if (idx < 0) return null;
  const updated: ClassNote = { ...current[idx], pinned: !current[idx].pinned, updatedAt: nowMs };
  const next = [...current];
  next[idx] = updated;
  saveNotes(next);
  return updated;
}

export function removeClassNote(id: string): ClassNote | null {
  const current = readNotes('write');
  const target = current.find((item) => item.id === id) ?? null;
  if (target === null) return null;
  saveNotes(current.filter((item) => item.id !== id));
  return target;
}

export function restoreClassNote(raw: ClassNote): { ok: true } | { ok: false; error: string } {
  const normalized = normalizeClassNotes([raw]);
  if (normalized.length === 0) return { ok: false, error: '原课堂笔记数据损坏，无法恢复' };
  const note = normalized[0];
  const current = readNotes('write');
  if (current.some((item) => item.id === note.id)) return { ok: true };
  if (current.length >= MAX_CLASS_NOTES) return { ok: false, error: `课堂笔记已达上限 ${MAX_CLASS_NOTES} 篇` };
  saveNotes([note, ...current]);
  return { ok: true };
}

export function filterClassNotes(
  notes: readonly ClassNote[],
  options: { courseId?: string; category?: NoteCategory | 'all'; query?: string },
): ClassNote[] {
  const courseId = typeof options.courseId === 'string' ? options.courseId.trim() : '';
  const category = options.category ?? 'all';
  const keyword = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  return sortNotes(notes.filter((note) => {
    if (courseId !== '' && note.courseId !== courseId) return false;
    if (category !== 'all' && note.category !== category) return false;
    if (keyword !== '') {
      const hay = `${note.title} ${note.content} ${note.courseName}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  }));
}

/** 从一篇课堂笔记拆分可转为作业待办的候选行（去掉序号与列表符号）。 */
export function extractTodoCandidatesFromNote(note: ClassNote): string[] {
  const lines = note.content
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*(?:[-*•]|(?:\d+[.、)）]))\s*/u, '').trim())
    .filter((line) => line.length >= 2);
  if (lines.length === 0) return [note.title];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const clipped = line.slice(0, 60);
    if (seen.has(clipped)) continue;
    seen.add(clipped);
    out.push(clipped);
    if (out.length >= 8) break;
  }
  return out;
}

/** 将一条课堂笔记行一键写入对应课程的本机作业待办（ln_timetable_course_notes_v1）。 */
export function convertNoteLineToCourseTodo(
  note: ClassNote,
  lineText: string,
  dueDate = '',
): AddCourseTodoResult {
  const targetCourseId = note.courseId.trim() !== '' ? note.courseId.trim() : GENERAL_COURSE_ID;
  const text = lineText.trim() !== '' ? lineText.trim() : note.title;
  return addCourseTodo(targetCourseId, text, dueDate);
}

export function noteCategoryLabel(category: NoteCategory): string {
  return NOTE_CATEGORIES.find((item) => item.key === category)?.label ?? '课堂';
}
