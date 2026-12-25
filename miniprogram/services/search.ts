/**
 * 首页零云调用本机全文检索 + 本机课表只读检索缓存（`timetable-search-cache/v1`）。
 *
 * 边界：
 * - 检索完全在本机内存与本地存储完成，0 云函数调用、0 AI 消耗；
 * - 覆盖 8 类校园与学习记录：已缓存课程、课程作业待办、目标日、考场卡、课堂笔记、习惯打卡、答辩复盘、双校区黄页；
 * - 课表检索缓存只存展示所需轻量字段且排除出备份白名单（云端课表仍为唯一真相）。
 */
import { Course } from './timetable/types';
import { WEEKDAY_SHORT } from './timetable/view';
import { loadAllCourseNotes } from './timetable/notes';
import { loadGoals } from './goals/index';
import { loadExamCards } from '../pages/goals/exams';
import { loadClassNotes, GENERAL_COURSE_ID, GENERAL_COURSE_NAME } from './study/notes';
import { loadHabits } from './study/habits';
import { loadDefenseHistory } from './defense/history';
import { CAMPUS_DIRECTORY } from '../data/campus-directory';

export const TIMETABLE_SEARCH_CACHE_KEY = 'timetable-search-cache/v1';

export interface CachedCourseLite {
  id: string;
  name: string;
  teacher: string;
  location: string;
  weekday: number;
  startSection: number;
  endSection: number;
  weekText: string;
}

export type LocalSearchKind =
  | 'course'
  | 'course-todo'
  | 'goal'
  | 'exam'
  | 'class-note'
  | 'habit'
  | 'defense'
  | 'directory';

export interface LocalSearchHit {
  id: string;
  kind: LocalSearchKind;
  kindLabel: string;
  title: string;
  sub: string;
  route: string;
}

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

export function saveTimetableSearchCache(courses: readonly Course[]): void {
  if (!storageAvailable()) return;
  const lite: CachedCourseLite[] = courses.slice(0, 120).map((course) => ({
    id: course.id,
    name: course.name,
    teacher: course.teacher,
    location: course.location,
    weekday: course.weekday,
    startSection: course.startSection,
    endSection: course.endSection,
    weekText: course.weekText,
  }));
  try {
    wx.setStorageSync(TIMETABLE_SEARCH_CACHE_KEY, JSON.stringify(lite));
  } catch {
    // 检索缓存属于只读派生层，写失败不影响主流程
  }
}

export function loadTimetableSearchCache(): CachedCourseLite[] {
  if (!storageAvailable()) return [];
  try {
    const raw: unknown = wx.getStorageSync(TIMETABLE_SEARCH_CACHE_KEY);
    if (raw === '' || raw === null || raw === undefined) return [];
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const out: CachedCourseLite[] = [];
    for (const item of parsed) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
      const src = item as Record<string, unknown>;
      if (typeof src.id !== 'string' || typeof src.name !== 'string' || src.name.trim() === '') continue;
      out.push({
        id: src.id,
        name: src.name.trim(),
        teacher: typeof src.teacher === 'string' ? src.teacher.trim() : '',
        location: typeof src.location === 'string' ? src.location.trim() : '',
        weekday: typeof src.weekday === 'number' ? src.weekday : 1,
        startSection: typeof src.startSection === 'number' ? src.startSection : 1,
        endSection: typeof src.endSection === 'number' ? src.endSection : 2,
        weekText: typeof src.weekText === 'string' ? src.weekText.trim() : '',
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function courseNameMapOf(courses?: readonly CachedCourseLite[]): Record<string, string> {
  const list = courses ?? loadTimetableSearchCache();
  const map: Record<string, string> = { [GENERAL_COURSE_ID]: GENERAL_COURSE_NAME };
  for (const item of list) {
    if (item.id && item.name) map[item.id] = item.name;
  }
  return map;
}

function matchesQuery(haystack: string, tokens: readonly string[]): boolean {
  const lower = haystack.toLowerCase();
  return tokens.every((tok) => lower.includes(tok));
}

export function searchLocalRecords(
  rawQuery: string,
  options: { courses?: readonly Course[]; limit?: number } = {},
): LocalSearchHit[] {
  const trimmed = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (trimmed === '') return [];
  const tokens = trimmed.toLowerCase().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return [];
  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 8;
  const hits: LocalSearchHit[] = [];

  const cachedCourses: CachedCourseLite[] = options.courses && options.courses.length > 0
    ? options.courses.map((c) => ({
      id: c.id,
      name: c.name,
      teacher: c.teacher,
      location: c.location,
      weekday: c.weekday,
      startSection: c.startSection,
      endSection: c.endSection,
      weekText: c.weekText,
    }))
    : loadTimetableSearchCache();
  const courseNames = courseNameMapOf(cachedCourses);

  for (const course of cachedCourses) {
    const text = `${course.name} ${course.teacher} ${course.location} ${course.weekText}`;
    if (!matchesQuery(text, tokens)) continue;
    const wd = WEEKDAY_SHORT[course.weekday - 1] ?? '';
    const subParts = [`周${wd} 第 ${course.startSection}–${course.endSection} 节`];
    if (course.location) subParts.push(course.location);
    if (course.teacher) subParts.push(course.teacher);
    hits.push({
      id: `course:${course.id}`,
      kind: 'course',
      kindLabel: '课程',
      title: course.name,
      sub: subParts.join(' · '),
      route: `/pages/timetable/edit/index?scope=saved&id=${encodeURIComponent(course.id)}`,
    });
    if (hits.length >= limit) return hits;
  }

  const allNotes = loadAllCourseNotes();
  for (const courseId of Object.keys(allNotes)) {
    const courseName = courseNames[courseId] ?? '课程作业';
    for (const todo of allNotes[courseId].todos) {
      const text = `${todo.title} ${courseName} ${todo.dueDate}`;
      if (!matchesQuery(text, tokens)) continue;
      hits.push({
        id: `todo:${courseId}:${todo.id}`,
        kind: 'course-todo',
        kindLabel: todo.done ? '已完成' : '作业',
        title: todo.title,
        sub: `${courseName}${todo.dueDate ? ` · 截止 ${todo.dueDate}` : ''}`,
        route: '/pages/study/tasks/index',
      });
      if (hits.length >= limit) return hits;
    }
  }

  for (const exam of loadExamCards()) {
    const text = `${exam.subject} ${exam.room} ${exam.seat} ${exam.date} ${exam.timeSlot}`;
    if (!matchesQuery(text, tokens)) continue;
    hits.push({
      id: `exam:${exam.id}`,
      kind: 'exam',
      kindLabel: '考场',
      title: exam.subject,
      sub: `${exam.date}${exam.timeSlot ? ` ${exam.timeSlot}` : ''} · ${exam.room}`,
      route: '/pages/goals/index',
    });
    if (hits.length >= limit) return hits;
  }

  for (const goal of loadGoals()) {
    const text = `${goal.name} ${goal.date}`;
    if (!matchesQuery(text, tokens)) continue;
    hits.push({
      id: `goal:${goal.id}`,
      kind: 'goal',
      kindLabel: '目标日',
      title: goal.name,
      sub: `目标日期 ${goal.date}`,
      route: '/pages/goals/index',
    });
    if (hits.length >= limit) return hits;
  }

  for (const note of loadClassNotes()) {
    const text = `${note.title} ${note.content} ${note.courseName}`;
    if (!matchesQuery(text, tokens)) continue;
    hits.push({
      id: `note:${note.id}`,
      kind: 'class-note',
      kindLabel: '笔记',
      title: note.title,
      sub: `${note.courseName} · ${note.content.slice(0, 28)}`,
      route: `/pages/study/notes/index?courseId=${encodeURIComponent(note.courseId)}`,
    });
    if (hits.length >= limit) return hits;
  }

  for (const habit of loadHabits()) {
    if (!matchesQuery(habit.title, tokens)) continue;
    hits.push({
      id: `habit:${habit.id}`,
      kind: 'habit',
      kindLabel: '习惯',
      title: habit.title,
      sub: `起始 ${habit.startDate} · 已打卡 ${Object.keys(habit.logs).length} 次`,
      route: '/pages/study/dashboard/index?tab=habits',
    });
    if (hits.length >= limit) return hits;
  }

  for (const item of loadDefenseHistory()) {
    const text = `${item.title} ${item.summary}`;
    if (!matchesQuery(text, tokens)) continue;
    hits.push({
      id: `defense:${item.id}`,
      kind: 'defense',
      kindLabel: '答辩',
      title: item.title,
      sub: item.summary || item.createdAtText,
      route: '/pages/defense/index',
    });
    if (hits.length >= limit) return hits;
  }

  for (const dir of CAMPUS_DIRECTORY) {
    const text = `${dir.name} ${dir.address} ${dir.phone} ${dir.campusLabel} ${dir.note}`;
    if (!matchesQuery(text, tokens)) continue;
    hits.push({
      id: `dir:${dir.id}`,
      kind: 'directory',
      kindLabel: '黄页',
      title: dir.name,
      sub: `${dir.campusLabel}${dir.phone ? ` · ${dir.phone}` : ''}`,
      route: '/pages/campus/index',
    });
    if (hits.length >= limit) return hits;
  }

  return hits;
}
