/**
 * 跨课程作业总览与四象限视图（设计图 plancraft-national-2026-12 / 02 屏方案 A 定稿）。
 *
 * 边界：
 * - 纯本机聚合全部课程随手记待办、未过期目标日与考场卡，0 云调用；
 * - 顶部 2x2 四象限数字概览支持点击聚焦单个象限，下方全宽发丝线分组卡片彻底避免窄栏折行；
 * - 点击任务行弹出液态玻璃操作抽屉（四象限直选、开始专注、标记完成或移入 30 天回收站）。
 */
import { shanghaiToday } from '../../../services/dates/index';
import {
  QUADRANTS,
  QuadrantBucket,
  QuadrantKey,
  UnifiedTaskItem,
  buildUnifiedTasks,
  groupTasksByQuadrant,
  isQuadrantKey,
  nextQuadrantOf,
  setItemQuadrant,
} from '../../../services/study/quadrants';
import { addCourseTodo, loadCourseNote, removeCourseTodo, toggleCourseTodo } from '../../../services/timetable/notes';
import { GENERAL_COURSE_ID, GENERAL_COURSE_NAME } from '../../../services/study/notes';
import { loadTimetableSearchCache } from '../../../services/search';
import { pushToRecycleBin } from '../../../services/recycle-bin';
import { loadLiteMode } from '../../../data/campus-directory';
import { tasksShare } from '../../../services/share';

type TasksMode = 'list' | 'quadrant';
type ListFilter = 'pending' | 'soon' | 'done' | 'all';

interface CourseChoice {
  id: string;
  name: string;
}

interface Query {
  mode?: string;
  today?: string;
}

interface TapEvent {
  currentTarget: {
    dataset: {
      mode?: string;
      filter?: string;
      key?: string;
      courseId?: string;
      id?: string;
      quadrant?: string;
      title?: string;
    };
  };
}

interface InputEvent {
  detail: { value: string };
}

Page({
  data: {
    liteMode: false,
    mode: 'quadrant' as TasksMode,
    filter: 'pending' as ListFilter,
    activeQuadrant: '' as '' | QuadrantKey,
    activeQuadrantTitle: '',
    quadrantOptions: QUADRANTS,
    allItems: [] as UnifiedTaskItem[],
    visibleItems: [] as UnifiedTaskItem[],
    buckets: [] as QuadrantBucket[],
    displayBuckets: [] as QuadrantBucket[],
    pendingCount: 0,
    overdueCount: 0,
    courseChoices: [{ id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME }] as CourseChoice[],
    selectedCourseIdx: 0,
    actionTask: null as UnifiedTaskItem | null,
    formOpen: false,
    todoTitle: '',
    todoDueDate: '',
    formError: '',
  },
  fixedToday: '',

  onLoad(query: Query = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const mode: TasksMode = query.mode === 'list' ? 'list' : 'quadrant';
    this.setData({ mode });
    this.reload();
  },

  onShow() {
    this.reload();
  },

  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },

  computeDisplayBuckets(buckets: readonly QuadrantBucket[], active: '' | QuadrantKey): QuadrantBucket[] {
    if (active !== '') {
      return buckets.filter((bucket) => bucket.key === active);
    }
    return buckets.filter((bucket) => bucket.items.length > 0);
  },

  reload() {
    const today = this.todayText();
    const cached = loadTimetableSearchCache();
    const seen = new Set<string>([GENERAL_COURSE_ID]);
    const courseChoices: CourseChoice[] = [{ id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME }];
    for (const c of cached) {
      if (c.id && !seen.has(c.id)) {
        seen.add(c.id);
        courseChoices.push({ id: c.id, name: c.name });
      }
    }
    const allItems = buildUnifiedTasks(today);
    const visibleItems = this.filterList(allItems, this.data.filter);
    const buckets = groupTasksByQuadrant(allItems);
    const displayBuckets = this.computeDisplayBuckets(buckets, this.data.activeQuadrant);
    const pendingCount = allItems.filter((item) => !item.done).length;
    const overdueCount = allItems.filter((item) => item.overdue).length;
    const activeActionKey = this.data.actionTask?.key ?? '';
    const refreshedAction = activeActionKey !== ''
      ? (allItems.find((item) => item.key === activeActionKey) ?? null)
      : null;

    this.setData({
      liteMode: loadLiteMode(),
      allItems,
      visibleItems,
      buckets,
      displayBuckets,
      pendingCount,
      overdueCount,
      courseChoices,
      selectedCourseIdx: Math.min(this.data.selectedCourseIdx, courseChoices.length - 1),
      actionTask: refreshedAction,
    });
  },

  filterList(items: readonly UnifiedTaskItem[], filter: ListFilter): UnifiedTaskItem[] {
    if (filter === 'pending') return items.filter((item) => !item.done);
    if (filter === 'soon') return items.filter((item) => !item.done && item.dueSoon);
    if (filter === 'done') return items.filter((item) => item.done);
    return [...items];
  },

  onSwitchMode(event: TapEvent) {
    const mode = event.currentTarget.dataset.mode;
    if (mode !== 'list' && mode !== 'quadrant') return;
    this.setData({ mode });
  },

  onSwitchFilter(event: TapEvent) {
    const filter = event.currentTarget.dataset.filter;
    if (filter !== 'pending' && filter !== 'soon' && filter !== 'done' && filter !== 'all') return;
    this.setData({ filter, visibleItems: this.filterList(this.data.allItems, filter) });
  },

  onToggleQuadrantFilter(event: TapEvent) {
    const q = event.currentTarget.dataset.quadrant;
    if (!isQuadrantKey(q)) return;
    const next: '' | QuadrantKey = this.data.activeQuadrant === q ? '' : q;
    const meta = QUADRANTS.find((item) => item.key === next);
    this.setData({
      activeQuadrant: next,
      activeQuadrantTitle: meta?.title ?? '',
      displayBuckets: this.computeDisplayBuckets(this.data.buckets, next),
    });
  },

  onClearQuadrantFilter() {
    this.setData({
      activeQuadrant: '',
      activeQuadrantTitle: '',
      displayBuckets: this.computeDisplayBuckets(this.data.buckets, ''),
    });
  },

  onOpenTaskAction(event: TapEvent) {
    const key = event.currentTarget.dataset.key ?? '';
    if (key === '') return;
    const target = this.data.allItems.find((item) => item.key === key) ?? null;
    if (target === null) return;
    this.setData({ actionTask: target });
  },

  onCloseTaskAction() {
    this.setData({ actionTask: null });
  },

  onSelectTaskQuadrant(event: TapEvent) {
    const target = this.data.actionTask;
    const q = event.currentTarget.dataset.quadrant;
    if (target === null || !isQuadrantKey(q)) return;
    if (target.quadrant === q) {
      this.setData({ actionTask: null });
      return;
    }
    const meta = QUADRANTS.find((item) => item.key === q);
    try {
      setItemQuadrant(target.key, q);
      this.setData({ actionTask: null });
      this.reload();
      wx.showToast({ title: meta ? `已移至${meta.shortTitle}` : '已调整所属象限', icon: 'none' });
    } catch {
      wx.showToast({ title: '调整失败，请重试', icon: 'none' });
    }
  },

  onActionStartFocus() {
    const target = this.data.actionTask;
    if (target === null) return;
    this.setData({ actionTask: null });
    const url = target.title !== ''
      ? `/pages/study/focus/index?topic=${encodeURIComponent(target.title.slice(0, 40))}`
      : '/pages/study/focus/index';
    wx.navigateTo({ url });
  },

  onActionToggleDone() {
    const target = this.data.actionTask;
    if (target === null || target.source !== 'course-todo') return;
    try {
      toggleCourseTodo(target.courseId, target.id);
      this.setData({ actionTask: null });
      this.reload();
      wx.showToast({ title: target.done ? '已恢复待办' : '已标记完成', icon: 'none' });
    } catch {
      wx.showToast({ title: '更新作业状态失败', icon: 'none' });
    }
  },

  onActionDeleteTodo() {
    const target = this.data.actionTask;
    if (target === null || target.source !== 'course-todo') return;
    this.setData({ actionTask: null });
    this.confirmDeleteTodo(target.courseId, target.id, target.title);
  },

  onToggleTodoDone(event: TapEvent) {
    const courseId = event.currentTarget.dataset.courseId ?? '';
    const id = event.currentTarget.dataset.id ?? '';
    if (courseId === '' || id === '') return;
    try {
      toggleCourseTodo(courseId, id);
      this.reload();
    } catch {
      wx.showToast({ title: '更新作业状态失败', icon: 'none' });
    }
  },

  onCycleQuadrant(event: TapEvent) {
    const key = event.currentTarget.dataset.key ?? '';
    const current = event.currentTarget.dataset.quadrant as QuadrantKey | undefined;
    if (key === '' || !current) return;
    const next = nextQuadrantOf(current);
    try {
      setItemQuadrant(key, next);
      this.reload();
      wx.showToast({ title: '已调整所属象限', icon: 'none' });
    } catch {
      wx.showToast({ title: '调整失败，请重试', icon: 'none' });
    }
  },

  onStartFocusForItem(event: TapEvent) {
    const title = event.currentTarget.dataset.title ?? '';
    const url = title !== ''
      ? `/pages/study/focus/index?topic=${encodeURIComponent(title.slice(0, 40))}`
      : '/pages/study/focus/index';
    wx.navigateTo({ url });
  },

  confirmDeleteTodo(courseId: string, id: string, title: string) {
    wx.showModal({
      title: '移入本机回收站？',
      content: `作业「${title}」将在回收站保留 30 天，可随时恢复。`,
      confirmText: '移入回收站',
      success: (res: { confirm?: boolean }) => {
        if (res.confirm !== true) return;
        const before = loadCourseNote(courseId);
        const target = before.todos.find((item) => item.id === id) ?? null;
        try {
          removeCourseTodo(courseId, id);
          if (target !== null) {
            pushToRecycleBin({
              kind: 'course-todo',
              title: target.title,
              subtitle: target.dueDate ? `截止 ${target.dueDate}` : '课程随手记待办',
              courseId,
              payload: target,
            });
          }
          this.reload();
          wx.showToast({ title: '已移入回收站', icon: 'none' });
        } catch {
          wx.showToast({ title: '删除失败，请重试', icon: 'none' });
        }
      },
    });
  },

  onDeleteTodo(event: TapEvent) {
    const courseId = event.currentTarget.dataset.courseId ?? '';
    const id = event.currentTarget.dataset.id ?? '';
    const title = event.currentTarget.dataset.title ?? '课程作业';
    if (courseId === '' || id === '') return;
    this.confirmDeleteTodo(courseId, id, title);
  },

  onOpenForm() {
    this.setData({ formOpen: true, todoTitle: '', todoDueDate: '', formError: '' });
  },

  onCloseForm() {
    this.setData({ formOpen: false, formError: '' });
  },

  stopTap() {},

  onCoursePick(event: InputEvent) {
    const idx = Number(event.detail.value);
    if (Number.isInteger(idx) && idx >= 0 && idx < this.data.courseChoices.length) {
      this.setData({ selectedCourseIdx: idx, formError: '' });
    }
  },

  onTitleInput(event: InputEvent) {
    this.setData({ todoTitle: event.detail.value, formError: '' });
  },

  onDueDateChange(event: InputEvent) {
    this.setData({ todoDueDate: event.detail.value, formError: '' });
  },

  onClearDueDate() {
    this.setData({ todoDueDate: '', formError: '' });
  },

  onSaveTodo() {
    const choice = this.data.courseChoices[this.data.selectedCourseIdx] ?? { id: GENERAL_COURSE_ID, name: GENERAL_COURSE_NAME };
    const res = addCourseTodo(choice.id, this.data.todoTitle, this.data.todoDueDate);
    if (!res.ok) {
      this.setData({ formError: res.error });
      return;
    }
    this.setData({ formOpen: false, todoTitle: '', todoDueDate: '', formError: '' });
    this.reload();
    wx.showToast({ title: '已添加到课程待办', icon: 'success' });
  },

  openGoals() {
    this.setData({ actionTask: null });
    wx.navigateTo({ url: '/pages/goals/index' });
  },

  onShareAppMessage() {
    return tasksShare();
  },
});
