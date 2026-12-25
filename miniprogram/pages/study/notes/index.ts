/**
 * 轻量课堂笔记与一键转作业待办（设计图 plancraft-national-2026-12 / 03 屏）。
 *
 * 边界：
 * - 纯本机存储 `course-class-notes/v1`，0 云调用；
 * - 支持按课程与分类筛选、全文检索、置顶、编辑、一键拆分行转课程作业待办，删除进 30 天回收站。
 */
import {
  ClassNote,
  GENERAL_COURSE_ID,
  GENERAL_COURSE_NAME,
  NOTE_CATEGORIES,
  NoteCategory,
  addClassNote,
  convertNoteLineToCourseTodo,
  extractTodoCandidatesFromNote,
  filterClassNotes,
  loadClassNotes,
  noteCategoryLabel,
  removeClassNote,
  togglePinClassNote,
  updateClassNote,
} from '../../../services/study/notes';
import { loadTimetableSearchCache } from '../../../services/search';
import { pushToRecycleBin } from '../../../services/recycle-bin';
import { loadLiteMode } from '../../../data/campus-directory';
import { notesShare } from '../../../services/share';

interface CourseChoice {
  id: string;
  name: string;
}

interface NoteView extends ClassNote {
  categoryLabel: string;
  updatedText: string;
}

interface Query {
  courseId?: string;
  courseName?: string;
}

interface TapEvent {
  currentTarget: {
    dataset: {
      id?: string;
      cat?: string;
      line?: string;
    };
  };
}

interface InputEvent {
  detail: { value: string };
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

Page({
  data: {
    liteMode: false,
    filterCourseId: '',
    filterCourseName: '',
    filterCategory: 'all' as NoteCategory | 'all',
    searchQuery: '',
    categories: NOTE_CATEGORIES,
    notes: [] as NoteView[],
    totalCount: 0,
    courseChoices: [{ id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME }] as CourseChoice[],
    formOpen: false,
    editingId: '',
    selectedCourseIdx: 0,
    formTitle: '',
    formContent: '',
    formCategory: 'lecture' as NoteCategory,
    formError: '',
    convertOpen: false,
    convertNoteId: '',
    convertNoteTitle: '',
    convertCourseName: '',
    convertLines: [] as string[],
    convertDueDate: '',
  },

  onLoad(query: Query = {}) {
    const courseId = typeof query.courseId === 'string' ? decodeURIComponent(query.courseId).trim() : '';
    const courseName = typeof query.courseName === 'string' ? decodeURIComponent(query.courseName).trim() : '';
    this.setData({ filterCourseId: courseId, filterCourseName: courseName });
    this.reload();
  },

  onShow() {
    this.reload();
  },

  reload() {
    const cached = loadTimetableSearchCache();
    const seen = new Set<string>([GENERAL_COURSE_ID]);
    const courseChoices: CourseChoice[] = [{ id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME }];
    if (this.data.filterCourseId !== '' && !seen.has(this.data.filterCourseId)) {
      seen.add(this.data.filterCourseId);
      courseChoices.push({ id: this.data.filterCourseId, name: this.data.filterCourseName || '当前课程' });
    }
    for (const c of cached) {
      if (c.id && !seen.has(c.id)) {
        seen.add(c.id);
        courseChoices.push({ id: c.id, name: c.name });
      }
    }
    const all = loadClassNotes();
    const filtered = filterClassNotes(all, {
      courseId: this.data.filterCourseId,
      category: this.data.filterCategory,
      query: this.data.searchQuery,
    });
    const notes: NoteView[] = filtered.map((item) => ({
      ...item,
      categoryLabel: noteCategoryLabel(item.category),
      updatedText: formatTime(item.updatedAt),
    }));
    this.setData({
      liteMode: loadLiteMode(),
      courseChoices,
      notes,
      totalCount: all.length,
    });
  },

  onSearchInput(event: InputEvent) {
    this.setData({ searchQuery: event.detail.value });
    this.reload();
  },

  onClearCourseFilter() {
    this.setData({ filterCourseId: '', filterCourseName: '' });
    this.reload();
  },

  onPickFilterCategory(event: TapEvent) {
    const cat = event.currentTarget.dataset.cat;
    if (cat !== 'all' && cat !== 'lecture' && cat !== 'review' && cat !== 'question' && cat !== 'summary') return;
    this.setData({ filterCategory: cat });
    this.reload();
  },

  onOpenNewForm() {
    const idx = this.data.filterCourseId !== ''
      ? Math.max(0, this.data.courseChoices.findIndex((c) => c.id === this.data.filterCourseId))
      : 0;
    this.setData({
      formOpen: true,
      editingId: '',
      selectedCourseIdx: idx,
      formTitle: '',
      formContent: '',
      formCategory: 'lecture',
      formError: '',
    });
  },

  onEditNote(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    const note = this.data.notes.find((item) => item.id === id);
    if (!note) return;
    const idx = Math.max(0, this.data.courseChoices.findIndex((c) => c.id === note.courseId));
    this.setData({
      formOpen: true,
      editingId: note.id,
      selectedCourseIdx: idx,
      formTitle: note.title,
      formContent: note.content,
      formCategory: note.category,
      formError: '',
    });
  },

  onCloseForm() {
    this.setData({ formOpen: false, formError: '' });
  },

  stopTap() {},

  onCoursePick(event: InputEvent) {
    const idx = Number(event.detail.value);
    if (Number.isInteger(idx) && idx >= 0 && idx < this.data.courseChoices.length) {
      this.setData({ selectedCourseIdx: idx });
    }
  },

  onFormTitleInput(event: InputEvent) {
    this.setData({ formTitle: event.detail.value, formError: '' });
  },

  onFormContentInput(event: InputEvent) {
    this.setData({ formContent: event.detail.value, formError: '' });
  },

  onPickFormCategory(event: TapEvent) {
    const cat = event.currentTarget.dataset.cat;
    if (cat !== 'lecture' && cat !== 'review' && cat !== 'question' && cat !== 'summary') return;
    this.setData({ formCategory: cat });
  },

  onSaveNote() {
    const choice = this.data.courseChoices[this.data.selectedCourseIdx] ?? { id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME };
    const input = {
      courseId: choice.id,
      courseName: choice.name,
      title: this.data.formTitle,
      content: this.data.formContent,
      category: this.data.formCategory,
    };
    try {
      if (this.data.editingId !== '') updateClassNote(this.data.editingId, input);
      else addClassNote(input);
      this.setData({ formOpen: false, formError: '' });
      this.reload();
      wx.showToast({ title: this.data.editingId !== '' ? '笔记已更新' : '笔记已保存', icon: 'success' });
    } catch (error) {
      this.setData({ formError: error instanceof Error ? error.message : '保存失败' });
    }
  },

  onTogglePin(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    const updated = togglePinClassNote(id);
    if (updated !== null) {
      this.reload();
      wx.showToast({ title: updated.pinned ? '已置顶笔记' : '已取消置顶', icon: 'none' });
    }
  },

  onOpenConvert(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    const note = this.data.notes.find((item) => item.id === id);
    if (!note) return;
    const lines = extractTodoCandidatesFromNote(note);
    this.setData({
      convertOpen: true,
      convertNoteId: note.id,
      convertNoteTitle: note.title,
      convertCourseName: note.courseName,
      convertLines: lines,
      convertDueDate: '',
    });
  },

  onCloseConvert() {
    this.setData({ convertOpen: false });
  },

  onConvertDueChange(event: InputEvent) {
    this.setData({ convertDueDate: event.detail.value });
  },

  onConvertLineToTodo(event: TapEvent) {
    const line = event.currentTarget.dataset.line ?? '';
    const note = this.data.notes.find((item) => item.id === this.data.convertNoteId);
    if (!note) return;
    const res = convertNoteLineToCourseTodo(note, line, this.data.convertDueDate);
    if (!res.ok) {
      wx.showToast({ title: res.error, icon: 'none' });
      return;
    }
    this.setData({ convertOpen: false });
    wx.showToast({ title: '已转为课程作业待办', icon: 'success' });
  },

  onDeleteNote(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    const note = this.data.notes.find((item) => item.id === id);
    if (!note) return;
    wx.showModal({
      title: '移入本机回收站？',
      content: `笔记「${note.title}」将在回收站保留 30 天，可随时恢复。`,
      confirmText: '移入回收站',
      success: (res: { confirm?: boolean }) => {
        if (res.confirm !== true) return;
        const removed = removeClassNote(id);
        if (removed !== null) {
          pushToRecycleBin({
            kind: 'class-note',
            title: removed.title,
            subtitle: `${removed.courseName} · ${noteCategoryLabel(removed.category)}`,
            payload: removed,
          });
          this.reload();
          wx.showToast({ title: '已移入回收站', icon: 'none' });
        }
      },
    });
  },

  openTasks() {
    wx.navigateTo({ url: '/pages/study/tasks/index' });
  },

  onShareAppMessage() {
    return notesShare();
  },
});
