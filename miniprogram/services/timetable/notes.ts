/**
 * 单门课程本机随手记（作业 DDL + 缺勤/请假计数）。
 *
 * 严格纯本机存储，不改动云端课表 schema，不上传个人隐私记录。
 * 缓存损坏时静默降级为空记录，保证课表详情抽屉不崩。
 */
import { compareText, isValidDate } from '../dates/index';

export const COURSE_NOTES_STORAGE_KEY = 'ln_timetable_course_notes_v1';
export const MAX_COURSE_TODOS = 30;
export const MAX_TODO_TITLE_LENGTH = 60;

export interface CourseTodoItem {
  id: string;
  title: string;
  /** 可选截止日期 YYYY-MM-DD，未填为空字符串。 */
  dueDate: string;
  done: boolean;
  createdAt: number;
}

export interface CourseNoteRecord {
  absenceCount: number;
  todos: CourseTodoItem[];
}

export type AddCourseTodoResult =
  | { ok: true; todo: CourseTodoItem; note: CourseNoteRecord }
  | { ok: false; error: string };

type NoteStoreMap = Record<string, CourseNoteRecord>;

function sortTodos(todos: CourseTodoItem[]): CourseTodoItem[] {
  return [...todos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.dueDate !== '' && b.dueDate !== '' && a.dueDate !== b.dueDate) {
      return compareText(a.dueDate, b.dueDate);
    }
    if (a.dueDate !== '' && b.dueDate === '') return -1;
    if (a.dueDate === '' && b.dueDate !== '') return 1;
    return b.createdAt - a.createdAt;
  });
}

function emptyRecord(): CourseNoteRecord {
  return { absenceCount: 0, todos: [] };
}

function sanitizeRecord(raw: unknown): CourseNoteRecord {
  if (raw === null || typeof raw !== 'object') return emptyRecord();
  const obj = raw as { absenceCount?: unknown; todos?: unknown };
  const count = typeof obj.absenceCount === 'number' && Number.isInteger(obj.absenceCount) && obj.absenceCount > 0
    ? Math.min(obj.absenceCount, 99)
    : 0;
  const todos: CourseTodoItem[] = [];
  if (Array.isArray(obj.todos)) {
    for (const item of obj.todos) {
      if (item === null || typeof item !== 'object') continue;
      const t = item as { id?: unknown; title?: unknown; dueDate?: unknown; done?: unknown; createdAt?: unknown };
      if (typeof t.id !== 'string' || t.id === '' || typeof t.title !== 'string' || t.title.trim() === '') continue;
      const dueDate = typeof t.dueDate === 'string' && isValidDate(t.dueDate) ? t.dueDate : '';
      todos.push({
        id: t.id,
        title: t.title.trim().slice(0, MAX_TODO_TITLE_LENGTH),
        dueDate,
        done: t.done === true,
        createdAt: typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) ? t.createdAt : 0,
      });
      if (todos.length >= MAX_COURSE_TODOS) break;
    }
  }
  return { absenceCount: count, todos: sortTodos(todos) };
}

function readAllNotes(): NoteStoreMap {
  if (typeof wx === 'undefined') return {};
  const raw: unknown = wx.getStorageSync(COURSE_NOTES_STORAGE_KEY);
  if (raw === '' || raw == null) return {};
  if (typeof raw !== 'string') throw new Error('随手记格式异常');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('随手记格式异常');
  return parsed as NoteStoreMap;
}

function writeAllNotes(map: NoteStoreMap): void {
  if (typeof wx === 'undefined') return;
  wx.setStorageSync(COURSE_NOTES_STORAGE_KEY, JSON.stringify(map));
}

function normalizeCourseId(courseId: string): string {
  return typeof courseId === 'string' ? courseId.trim() : '';
}

export function loadCourseNote(courseId: string): CourseNoteRecord {
  const id = normalizeCourseId(courseId);
  if (id === '') return emptyRecord();
  try { return sanitizeRecord(readAllNotes()[id]); }
  catch { return emptyRecord(); }
}

/** 删除整门课程对应的本机随手记（删课成功后调用，避免孤儿记录残留）。 */
export function removeCourseNote(courseId: string): void {
  const id = normalizeCourseId(courseId);
  if (id === '') return;
  const map = readAllNotes();
  if (!Object.prototype.hasOwnProperty.call(map, id)) return;
  delete map[id];
  writeAllNotes(map);
}

function saveCourseNote(map: NoteStoreMap, courseId: string, record: CourseNoteRecord): CourseNoteRecord {
  const id = normalizeCourseId(courseId);
  const clean = sanitizeRecord(record);
  if (id === '') return clean;
  if (clean.absenceCount === 0 && clean.todos.length === 0) {
    delete map[id];
  } else {
    map[id] = clean;
  }
  writeAllNotes(map);
  return clean;
}

/** 调整考勤/缺勤计数（下限为 0，上限 99）。 */
export function adjustCourseAbsence(courseId: string, delta: number): CourseNoteRecord {
  const map = readAllNotes();
  const current = sanitizeRecord(map[normalizeCourseId(courseId)]);
  const step = Number.isInteger(delta) ? delta : 0;
  const nextCount = Math.max(0, Math.min(99, current.absenceCount + step));
  return saveCourseNote(map, courseId, { ...current, absenceCount: nextCount });
}

/** 清零考勤/缺勤计数。 */
export function resetCourseAbsence(courseId: string): CourseNoteRecord {
  const map = readAllNotes();
  const current = sanitizeRecord(map[normalizeCourseId(courseId)]);
  return saveCourseNote(map, courseId, { ...current, absenceCount: 0 });
}

let todoSeq = 0;

/** 添加一条本课待办 / 作业 DDL。 */
export function addCourseTodo(courseId: string, titleRaw: string, dueDateRaw: string): AddCourseTodoResult {
  const id = normalizeCourseId(courseId);
  if (id === '') return { ok: false, error: '当前课程标识无效' };
  const title = typeof titleRaw === 'string' ? titleRaw.trim() : '';
  if (title === '') return { ok: false, error: '请先输入作业或待办内容' };
  const dueDate = typeof dueDateRaw === 'string' ? dueDateRaw.trim() : '';
  if (dueDate !== '' && !isValidDate(dueDate)) {
    return { ok: false, error: '截止日期格式应为 YYYY-MM-DD' };
  }
  let map: NoteStoreMap;
  try { map = readAllNotes(); }
  catch { return { ok: false, error: '读取随手记失败，未写入，请重试' }; }
  const current = sanitizeRecord(map[id]);
  if (current.todos.length >= MAX_COURSE_TODOS) {
    return { ok: false, error: `单门课程最多保留 ${MAX_COURSE_TODOS} 条待办，请先清理已完成项` };
  }
  todoSeq += 1;
  const todo: CourseTodoItem = {
    id: `todo_${Date.now().toString(36)}_${todoSeq}`,
    title: title.slice(0, MAX_TODO_TITLE_LENGTH),
    dueDate,
    done: false,
    createdAt: Date.now(),
  };
  try {
    const saved = saveCourseNote(map, id, { ...current, todos: [...current.todos, todo] });
    return { ok: true, todo, note: saved };
  } catch {
    return { ok: false, error: '未能保存随手记，请检查本机存储后重试' };
  }
}

/** 切换待办完成状态并按「未完成优先」重新排序。 */
export function toggleCourseTodo(courseId: string, todoId: string): CourseNoteRecord {
  const map = readAllNotes();
  const current = sanitizeRecord(map[normalizeCourseId(courseId)]);
  const nextTodos = current.todos.map((item) => (
    item.id === todoId ? { ...item, done: !item.done } : item
  ));
  return saveCourseNote(map, courseId, { ...current, todos: nextTodos });
}

/** 删除一条待办。 */
export function removeCourseTodo(courseId: string, todoId: string): CourseNoteRecord {
  const map = readAllNotes();
  const current = sanitizeRecord(map[normalizeCourseId(courseId)]);
  const nextTodos = current.todos.filter((item) => item.id !== todoId);
  return saveCourseNote(map, courseId, { ...current, todos: nextTodos });
}
