import { shanghaiToday } from '../../services/dates/index';
import { listCourses } from '../../services/timetable/index';
import { buildDemoTimetable, isDemoTimetableActive } from '../../services/timetable/demo';
import { Course } from '../../services/timetable/types';
import { TimetableSettings, emptySettings, loadSettings } from '../../services/timetable/settings';
import { weekIndexOf, weekSpanWithSemester } from '../../services/timetable/semester';
import { loadPlan } from '../../services/goals/plan';
import { focusStatsOf, loadFocusHistory } from '../../services/goals/focus';
import {
  AchievementPosterData,
  Canvas2DLike,
  DayPosterData,
  POSTER_THEMES,
  PosterMode,
  PosterTheme,
  PosterThemeKey,
  TimetablePosterData,
  buildAchievementPosterData,
  buildDayPosterData,
  buildTimetablePosterData,
  drawPosterToCanvas,
  themeOf,
} from '../../services/poster/index';
import { weekdayOf } from '../../services/timetable/semester';
import { posterShare } from '../../services/share';

interface Query {
  mode?: string;
  theme?: string;
  today?: string;
  week?: string;
  weekday?: string;
}

interface TapEvent {
  currentTarget: { dataset: { mode?: string; key?: string } };
}

const CANVAS_WIDTH = 750;
const CANVAS_HEIGHT = 1120;

Page({
  data: {
    mode: 'timetable' as PosterMode,
    themeKey: 'red' as PosterThemeKey,
    theme: themeOf('red') as PosterTheme,
    themes: POSTER_THEMES,
    loading: true,
    saving: false,
    loadError: '',
    demoMode: false,
    week: 1,
    totalWeeks: 20,
    weekday: 1,
    hideJapanese: false,
    timetableData: buildTimetablePosterData({
      courses: [], settings: emptySettings(), plan: null, today: '2026-12-03',
    }) as TimetablePosterData,
    dayData: buildDayPosterData({
      courses: [], settings: emptySettings(), week: 1, weekday: 1, today: '2026-12-03',
    }) as DayPosterData,
    achievementData: buildAchievementPosterData({
      plan: null, focusWeekMinutes: 0, today: '2026-12-03',
    }) as AchievementPosterData,
  },
  fixedToday: '',
  requestedWeek: 0,
  requestedWeekday: 0,
  courses: [] as Course[],
  settings: emptySettings() as TimetableSettings,

  onLoad(query: Query = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const mode: PosterMode = query.mode === 'achievement'
      ? 'achievement'
      : query.mode === 'day'
        ? 'day'
        : 'timetable';
    const themeKey: PosterThemeKey = query.theme === 'gold' || query.theme === 'navy' ? query.theme : 'red';
    const reqWeek = Number(query.week);
    const reqWeekday = Number(query.weekday);
    this.requestedWeek = Number.isInteger(reqWeek) && reqWeek >= 1 && reqWeek <= 30 ? reqWeek : 0;
    this.requestedWeekday = Number.isInteger(reqWeekday) && reqWeekday >= 1 && reqWeekday <= 7 ? reqWeekday : 0;
    const todayWd = weekdayOf(this.todayText()) ?? 1;
    this.setData({
      mode,
      themeKey,
      theme: themeOf(themeKey),
      week: this.requestedWeek || 1,
      weekday: this.requestedWeekday || todayWd,
    });
    return this.refreshData();
  },

  onShow() {
    this.rebuildModels();
  },

  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },

  rebuildModels() {
    const today = this.todayText();
    const plan = loadPlan();
    const focus = focusStatsOf(loadFocusHistory(), today);
    const timetableData = buildTimetablePosterData({
      courses: this.courses,
      settings: this.settings,
      plan,
      today,
      week: this.data.week,
    });
    const dayData = buildDayPosterData({
      courses: this.courses,
      settings: this.settings,
      week: this.data.week,
      weekday: this.data.weekday,
      today,
      hideJapanese: this.data.hideJapanese,
    });
    const achievementData = buildAchievementPosterData({
      plan,
      focusWeekMinutes: focus.weekMinutes,
      today,
    });
    this.setData({ timetableData, dayData, achievementData });
  },

  refreshData() {
    this.setData({ loading: true, loadError: '' });
    this.rebuildModels();
    return loadSettings()
      .then((settings) => listCourses().then((feed) => ({ settings, courses: feed.courses })))
      .then(({ settings, courses }) => {
        const realCourses = Array.isArray(courses) ? courses : [];
        if (realCourses.length === 0 && isDemoTimetableActive()) {
          const demo = buildDemoTimetable();
          this.settings = demo.settings;
          this.courses = demo.courses;
          const totalWeeks = weekSpanWithSemester(this.courses, this.settings);
          const detected = this.requestedWeek > 0
            ? Math.min(this.requestedWeek, totalWeeks)
            : (weekIndexOf(this.settings, this.todayText()) ?? 1);
          this.setData({ loading: false, loadError: '', demoMode: true, totalWeeks, week: detected });
          this.rebuildModels();
          return;
        }
        this.settings = settings;
        this.courses = realCourses;
        const totalWeeks = weekSpanWithSemester(this.courses, this.settings);
        const detected = this.requestedWeek > 0
          ? Math.min(this.requestedWeek, totalWeeks)
          : (weekIndexOf(this.settings, this.todayText()) ?? 1);
        this.setData({ loading: false, loadError: '', demoMode: false, totalWeeks, week: detected });
        this.rebuildModels();
      })
      .catch(() => {
        if (isDemoTimetableActive()) {
          const demo = buildDemoTimetable();
          this.settings = demo.settings;
          this.courses = demo.courses;
          const totalWeeks = weekSpanWithSemester(this.courses, this.settings);
          const detected = this.requestedWeek > 0
            ? Math.min(this.requestedWeek, totalWeeks)
            : (weekIndexOf(this.settings, this.todayText()) ?? 1);
          this.setData({ loading: false, loadError: '', demoMode: true, totalWeeks, week: detected });
          this.rebuildModels();
          return;
        }
        this.setData({ loading: false, demoMode: false, loadError: '课表暂未读到，当前仅显示本机计划与专注数据。' });
      });
  },

  onPrevWeek() {
    if (this.data.week <= 1) return;
    this.setData({ week: this.data.week - 1 });
    this.rebuildModels();
  },

  onNextWeek() {
    if (this.data.week >= this.data.totalWeeks) return;
    this.setData({ week: this.data.week + 1 });
    this.rebuildModels();
  },

  onSwitchMode(event: TapEvent) {
    const raw = event.currentTarget.dataset.mode;
    const mode: PosterMode = raw === 'achievement' ? 'achievement' : raw === 'day' ? 'day' : 'timetable';
    this.setData({ mode });
  },

  onPrevDay() {
    if (this.data.weekday > 1) {
      this.setData({ weekday: this.data.weekday - 1 });
      this.rebuildModels();
      return;
    }
    if (this.data.week > 1) {
      this.setData({ week: this.data.week - 1, weekday: 7 });
      this.rebuildModels();
    }
  },

  onNextDay() {
    if (this.data.weekday < 7) {
      this.setData({ weekday: this.data.weekday + 1 });
      this.rebuildModels();
      return;
    }
    if (this.data.week < this.data.totalWeeks) {
      this.setData({ week: this.data.week + 1, weekday: 1 });
      this.rebuildModels();
    }
  },

  onToggleHideJapanese() {
    this.setData({ hideJapanese: !this.data.hideJapanese });
    this.rebuildModels();
  },

  onPickTheme(event: TapEvent) {
    const raw = event.currentTarget.dataset.key;
    const themeKey: PosterThemeKey = raw === 'gold' || raw === 'navy' ? raw : 'red';
    this.setData({ themeKey, theme: themeOf(themeKey) });
  },

  onCycleTheme() {
    const keys: PosterThemeKey[] = ['red', 'gold', 'navy'];
    const idx = keys.indexOf(this.data.themeKey);
    const next = keys[(idx + 1) % keys.length];
    this.setData({ themeKey: next, theme: themeOf(next) });
  },

  /** 在隐藏 Canvas 2D 上绘制高清 750×1120 海报并保存到手机相册。 */
  onSavePoster() {
    if (this.data.saving) return;
    this.setData({ saving: true });
    const query = typeof wx !== 'undefined' && typeof wx.createSelectorQuery === 'function'
      ? wx.createSelectorQuery().in(this)
      : null;
    if (query === null) {
      this.setData({ saving: false });
      wx.showToast({ title: '当前环境不支持导出海报', icon: 'none' });
      return;
    }
    query.select('#poster-canvas').fields({ node: true, size: true }).exec((res: unknown) => {
      const first = Array.isArray(res) ? (res[0] as { node?: { width: number; height: number; getContext(type: string): Canvas2DLike | null } } | null) : null;
      const canvas = first?.node;
      if (!canvas || typeof canvas.getContext !== 'function') {
        this.setData({ saving: false });
        wx.showToast({ title: '画布初始化失败，请稍后重试', icon: 'none' });
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        this.setData({ saving: false });
        wx.showToast({ title: '画布上下文不可用', icon: 'none' });
        return;
      }
      canvas.width = CANVAS_WIDTH;
      canvas.height = CANVAS_HEIGHT;
      drawPosterToCanvas(
        ctx,
        CANVAS_WIDTH,
        CANVAS_HEIGHT,
        this.data.mode,
        this.data.themeKey,
        this.data.timetableData,
        this.data.achievementData,
        this.data.dayData,
      );
      wx.canvasToTempFilePath({
        canvas: canvas as unknown as WechatMiniprogram.Canvas,
        width: CANVAS_WIDTH,
        height: CANVAS_HEIGHT,
        destWidth: CANVAS_WIDTH,
        destHeight: CANVAS_HEIGHT,
        fileType: 'png',
        success: (out) => {
          this.saveToAlbum(out.tempFilePath);
        },
        fail: () => {
          this.setData({ saving: false });
          wx.showToast({ title: '海报导出失败，请重试', icon: 'none' });
        },
      });
    });
  },

  saveToAlbum(filePath: string) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        this.setData({ saving: false });
        wx.showToast({ title: '已保存到手机相册', icon: 'success' });
      },
      fail: (err) => {
        this.setData({ saving: false });
        const msg = err && typeof err.errMsg === 'string' ? err.errMsg : '';
        if (/auth|deny|authorize/i.test(msg)) {
          wx.showModal({
            title: '需要相册权限',
            content: '保存海报需要允许写入相册，可在设置中开启后再保存。',
            confirmText: '去设置',
            success: (choice) => {
              if (choice.confirm && typeof wx.openSetting === 'function') {
                wx.openSetting({});
              }
            },
          });
          return;
        }
        wx.showToast({ title: '保存未完成，可稍后重试', icon: 'none' });
      },
    });
  },

  openPlan() {
    wx.navigateTo({ url: '/pages/goals/plan/index' });
  },

  onShareAppMessage() {
    return posterShare();
  },

  onShareTimeline() {
    return { title: posterShare().title, query: '' };
  },
});
