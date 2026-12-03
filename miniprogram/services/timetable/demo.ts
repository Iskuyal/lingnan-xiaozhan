/**
 * 本机演示课表（零云写入、默认关闭、一键清除）。
 *
 * 定位：方便首次打开小程序且手头暂无教务 Excel 的同学或评委快速体验
 * 周课表、今日安排、共同空档约自习、学分试算与 Canvas 2D 课表壁纸。
 *
 * 纪律：
 * 1. 默认关闭，绝不静默塞入假课表；只有用户主动点击「先用本机演示课表体验」才开启；
 * 2. 全部数据与开关标记仅存在本机，绝不调用云函数、绝不写入云数据库；
 * 3. 一旦云端读到用户真实课表，调用方必须自动清除本机演示标记。
 */
import { Course } from './types';
import { TimetableSettings, emptySettings } from './settings';

export const DEMO_STORAGE_KEY = 'timetable-demo-mode/v1';
export const DEMO_SEMESTER = '2026-2027学年第一学期（本机演示）';

export interface DemoTimetableBundle {
  courses: Course[];
  settings: TimetableSettings;
  semester: string;
}

export function isDemoTimetableActive(): boolean {
  try {
    if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') return false;
    return wx.getStorageSync(DEMO_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function enableDemoTimetable(): void {
  if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
    wx.setStorageSync(DEMO_STORAGE_KEY, '1');
  }
}

export function clearDemoTimetable(): void {
  try {
    if (typeof wx !== 'undefined' && typeof wx.removeStorageSync === 'function') {
      wx.removeStorageSync(DEMO_STORAGE_KEY);
    }
  } catch {
    // 清除失败时不阻断页面流程
  }
}

function demoCourse(input: {
  id: string;
  name: string;
  credits: string;
  teacher: string;
  weekday: number;
  start: number;
  end: number;
  weeks: number[];
  weekText: string;
  location: string;
  campus: string;
}): Course {
  return {
    id: input.id,
    name: input.name,
    credits: input.credits,
    teacher: input.teacher,
    weekday: input.weekday,
    startSection: input.start,
    endSection: input.end,
    sectionRanges: [{ start: input.start, end: input.end }],
    weeks: input.weeks,
    weeksRecognized: true,
    weekText: input.weekText,
    location: input.location,
    campus: input.campus,
    siteNumber: '',
    note: '本机演示示范课（未写入云端）',
    warnings: [],
    source: 'manual',
    semester: DEMO_SEMESTER,
    rawText: '',
    createdAt: '',
    updatedAt: '',
  };
}

const ALL_WEEKS = Array.from({ length: 18 }, (_, i) => i + 1);
const ODD_WEEKS = ALL_WEEKS.filter((w) => w % 2 === 1);
const EVEN_WEEKS = ALL_WEEKS.filter((w) => w % 2 === 0);

/** 构造一套贴近高职实训场景的纯本机演示课表（含单双周、学分、周六选修与配套作息）。 */
export function buildDemoTimetable(): DemoTimetableBundle {
  const settings = emptySettings();
  settings.semesterName = DEMO_SEMESTER;
  settings.startDate = '2026-09-01';
  settings.totalWeeks = 20;
  const clocks: [string, string][] = [
    ['08:20', '09:05'],
    ['09:15', '10:00'],
    ['10:20', '11:05'],
    ['11:15', '12:00'],
    ['14:00', '14:45'],
    ['14:55', '15:40'],
    ['16:00', '16:45'],
    ['16:55', '17:40'],
    ['19:00', '19:45'],
    ['19:55', '20:40'],
    ['20:50', '21:35'],
    ['21:40', '22:20'],
  ];
  for (let i = 0; i < clocks.length; i += 1) {
    settings.sectionTimes[i] = { start: clocks[i][0], end: clocks[i][1] };
  }

  const courses: Course[] = [
    demoCourse({
      id: 'demo-1', name: '移动应用开发实训', credits: '4.0', teacher: '林老师',
      weekday: 1, start: 1, end: 2, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '博雅楼-B402', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-2', name: '大学英语（三）', credits: '3.0', teacher: '陈老师',
      weekday: 1, start: 5, end: 6, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '思贤楼-A205', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-3', name: '数据库系统应用', credits: '3.5', teacher: '张老师',
      weekday: 2, start: 3, end: 4, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '博雅楼-B604', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-4', name: 'Web 前端工程化', credits: '3.5', teacher: '周老师',
      weekday: 3, start: 1, end: 2, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '博雅楼-B501', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-5', name: '软件测试与质量保证', credits: '2.5', teacher: '黄老师',
      weekday: 3, start: 7, end: 8, weeks: EVEN_WEEKS, weekText: '2-18双周',
      location: '明德楼-308', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-6', name: '移动应用开发实训', credits: '4.0', teacher: '林老师',
      weekday: 4, start: 1, end: 4, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '博雅楼-B402', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-7', name: '创新创业实务', credits: '2.0', teacher: '吴老师',
      weekday: 4, start: 9, end: 10, weeks: ODD_WEEKS, weekText: '1-17单周',
      location: '崇礼楼-204', campus: '清远校区',
    }),
    demoCourse({
      id: 'demo-8', name: '职业生涯规划与答辩', credits: '2.0', teacher: '梁老师',
      weekday: 5, start: 3, end: 4, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '思贤楼-A301', campus: '广州校区',
    }),
    demoCourse({
      id: 'demo-9', name: 'AI 素养公共选修', credits: '1.5', teacher: '郑老师',
      weekday: 6, start: 3, end: 4, weeks: ALL_WEEKS, weekText: '1-18周',
      location: '博雅楼-A106', campus: '广州校区',
    }),
  ];

  return { courses, settings, semester: DEMO_SEMESTER };
}
