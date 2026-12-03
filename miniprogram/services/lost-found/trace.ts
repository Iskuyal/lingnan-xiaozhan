/**
 * 失物招领 · 本机课表轨迹回溯（Track A4，设计 01 屏）。
 *
 * 发布页的寻物态里，学生常想不起「昨天到底去了哪栋楼」。这个模块读**本人手机上的课表**
 * （`listCourses()` + `readSettings()`），把它折成几枚「昨天 3–4 节 · 一教」的胶囊，
 * 点一下就把 `locationArea` 与 `timeSlot` 填进表单。
 *
 * ## 硬红线
 *
 * - **纯端侧**：这里不 import 任何云调用模块，课表一个字节都不上传。发布页拿到的
 *   只有两枚枚举值（`locationArea` / `timeSlot`）与一句展示文案。
 * - **只到片区**：地点只认 `LOCATION_AREAS` 白名单里的楼宇名，教师、课程名、
 *   教室门牌（`A305`）一律不进入产物——它们是「本机私有信息」，公开帖里不该出现。
 * - **建议而非决定**：回填只发生在用户点了某枚胶囊之后。
 *
 * ## 为什么用「昨天」而不是「最近」
 *
 * 丢东西通常发生在当天或前一天；再往前，学生的记忆与课表都对不上，胶囊会变成噪音。
 * 需要更早的范围时，用户仍可手填地点。
 */
import { LOCATION_AREAS } from './types';
import type { TimeSlot } from './types';
import { listCourses } from '../timetable/index';
import { loadSettings } from '../timetable/settings';
import type { Course } from '../timetable/types';
import type { LoadedSettings } from '../timetable/settings';

/** 一节胶囊：页面上可点的一枚「昨天 3–4 节 · 一教」。 */
export interface TraceSuggestion {
  /** 只填这一个地点字段（白名单内的楼宇/片区名）。 */
  locationArea: string;
  /** 只填这一个时段字段。 */
  timeSlot: TimeSlot;
  /** 给用户看的标签，形状固定为「昨天 3–4 节 · 一教」。 */
  label: string;
}

export interface TraceOutcome {
  suggestions: TraceSuggestion[];
  /** 读取失败的原因；空串表示读成功（哪怕没有可回填的课）。 */
  error: string;
}

/**
 * 轨迹回溯识别的楼宇片区。
 *
 * 为什么比发布表单的 `LOCATION_AREAS` 宽：表单胶囊是**筛选口径**（14 屏定稿锁定
 * 一教 / 图书馆 / 食堂 / 宿舍区），改它会同时改掉列表筛选的取值域；而课表里的教室
 * 写法更多（实训楼、二教、三教…）。这里只用于「把教室串折成片区」，
 * 结果写进 `locationArea`（自由文本，服务端只校验非空与长度）。
 */
const TRACE_AREAS: string[] = [
  ...LOCATION_AREAS,
  '博雅楼',
  '崇礼楼',
  '体育馆',
  '足球篮球场',
  '运动场',
  '创新应用中心',
  '创新实验室',
  '实训楼',
  '二教',
  '三教',
];

/**
 * 已知的**更长楼宇名**：它们包含短片区名（「第一教学楼」含「一教」），
 * 但不在片区表里。命中这些长名时判为「识别不出」，而不是把长名里的两字当片区——
 * 猜错会把一个门牌前缀写进公开地点。
 */
const LONGER_BUILDING_NAMES: string[] = [
  '第一教学楼', '第二教学楼', '第三教学楼', '第四教学楼',
  '第一实训楼', '第二实训楼', '第三实训楼',
  '教学楼', '实训楼群',
];

/** 上午 / 中午 / 下午 / 晚上四段的节次边界（与作息表的 12 节对齐）。 */
const SLOT_BY_SECTIONS: { from: number; to: number; slot: TimeSlot }[] = [
  { from: 1, to: 4, slot: 'morning' },
  { from: 5, to: 6, slot: 'noon' },
  { from: 7, to: 10, slot: 'afternoon' },
  { from: 11, to: 12, slot: 'evening' },
];

/** 节次区间 → 半天胶囊；取起始节所在的段（一节课很少跨两段）。 */
export function slotOfSections(startSection: number, endSection: number): TimeSlot {
  const start = Number.isInteger(startSection) && startSection >= 1 ? startSection : 0;
  const end = Number.isInteger(endSection) && endSection >= start ? endSection : start;
  if (start === 0) return 'all';
  const band = SLOT_BY_SECTIONS.find((item) => start >= item.from && start <= item.to);
  if (band !== undefined) return band.slot;
  // 起始节越界（>12）：按结束节再判一次，仍判不出就退「全天」。
  const tail = SLOT_BY_SECTIONS.find((item) => end >= item.from && end <= item.to);
  return tail === undefined ? 'all' : tail.slot;
}

/**
 * 从教室字符串里取楼宇片区。
 *
 * 判定顺序：**先排除更长的楼宇名**，再按已知片区名匹配。这样 `第一教学楼 A305`
 * 会被判成「识别不出」而不是 `一教`——把门牌前缀当片区写进公开地点，是「精确位置泄露」
 * 的另一条路（框架 T2）。宁可少一枚胶囊，也不猜一个更细的地点。
 */
export function areaOfLocation(location: string): string {
  const text = typeof location === 'string' ? location.trim() : '';
  if (text === '') return '';
  for (const longer of LONGER_BUILDING_NAMES) {
    if (text.includes(longer)) return '';
  }
  for (const area of TRACE_AREAS) {
    if (text.includes(area)) return area;
  }
  return '';
}

/** 'YYYY-MM-DD' → 星期几（1 = 周一 … 7 = 周日）；非法日期返回 0。 */
function weekdayOf(date: string): number {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (matched === null) return 0;
  const value = new Date(`${date}T00:00:00`);
  if (Number.isNaN(value.getTime())) return 0;
  const day = value.getDay();
  return day === 0 ? 7 : day;
}

/** 'YYYY-MM-DD' 往前推一天（跨月/跨年交给 Date）。 */
function previousDay(date: string): string {
  const value = new Date(`${date}T00:00:00`);
  if (Number.isNaN(value.getTime())) return '';
  value.setDate(value.getDate() - 1);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 这门课在该周是否要上。周次没识别出来的课按「每周」处理（与课表视图同口径）。 */
function runsInWeek(course: Course, week: number): boolean {
  if (!Array.isArray(course.weeks) || course.weeks.length === 0) return true;
  if (!Number.isInteger(week) || week < 1) return true;
  return course.weeks.includes(week);
}

/**
 * 昨天上过的课 → 可点胶囊。
 *
 * `currentWeek` 缺省时不按周次过滤（页面上「昨天」是确定的，周次只在测试里用来
 * 验证「非本周的课不算」）。同片区同时段只留一枚，避免一排一模一样的胶囊。
 */
export function traceSuggestions(
  courses: Course[],
  options: { today: string; currentWeek?: number },
): TraceSuggestion[] {
  const today = typeof options.today === 'string' ? options.today : '';
  const yesterday = previousDay(today);
  const weekday = weekdayOf(yesterday);
  if (weekday === 0) return [];
  const week = typeof options.currentWeek === 'number' ? options.currentWeek : 0;

  const seen: string[] = [];
  const suggestions: TraceSuggestion[] = [];
  for (const course of Array.isArray(courses) ? courses : []) {
    if (course === null || typeof course !== 'object') continue;
    if (course.weekday !== weekday) continue;
    if (week > 0 && !runsInWeek(course, week)) continue;
    const area = areaOfLocation(course.location);
    if (area === '') continue;
    const slot = slotOfSections(course.startSection, course.endSection);
    if (slot === 'all') continue;
    const key = `${area}#${slot}`;
    if (seen.includes(key)) continue;
    seen.push(key);
    const sections = course.startSection === course.endSection
      ? `${course.startSection} 节`
      : `${course.startSection}–${course.endSection} 节`;
    suggestions.push({ locationArea: area, timeSlot: slot, label: `昨天 ${sections} · ${area}` });
  }
  // 按节次先后排：页面从上到下就是昨天的时间顺序。
  suggestions.sort((a, b) => a.timeSlot.localeCompare(b.timeSlot) || a.locationArea.localeCompare(b.locationArea));
  return suggestions;
}

/** 轨道回溯的依赖注入点（默认就是端侧那两个读接口）。 */
export interface TraceServices {
  listCourses?: typeof listCourses;
  readSettings?: typeof loadSettings;
  today?: string;
}

/** 当前周次：由学期开始日与今天算出；算不出返回 0（不按周次过滤）。 */
export function currentWeekOf(settings: LoadedSettings | null, today: string): number {
  if (settings === null || typeof settings.startDate !== 'string' || settings.startDate === '') return 0;
  const start = new Date(`${settings.startDate}T00:00:00`);
  const now = new Date(`${today}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(now.getTime()) || now < start) return 0;
  const days = Math.floor((now.getTime() - start.getTime()) / 86400000);
  return Math.floor(days / 7) + 1;
}

/**
 * 读本机课表与设置，产出胶囊。
 *
 * **不抛错**：读不到就给空列表 + 原因，页面据此显示「暂时读不到课表」，
 * 手工填地点照常可用。课表为空不是错误（学生可能还没导入）。
 */
export async function loadTraceSuggestions(services: TraceServices = {}): Promise<TraceOutcome> {
  const readCourses = services.listCourses === undefined ? listCourses : services.listCourses;
  const readSettings = services.readSettings === undefined ? loadSettings : services.readSettings;
  const today = services.today === undefined ? todayString() : services.today;

  let courses: Course[] = [];
  let settings: LoadedSettings | null = null;
  try {
    const listed = await readCourses();
    courses = Array.isArray(listed.courses) ? listed.courses : [];
  } catch (error) {
    return { suggestions: [], error: messageOf(error) };
  }
  try {
    settings = await readSettings();
  } catch {
    // 设置读不到不影响「昨天」这个判断：周次上下文缺省为 0（不按周次过滤）。
    settings = null;
  }
  const currentWeek = currentWeekOf(settings, today);
  return { suggestions: traceSuggestions(courses, { today, currentWeek }), error: '' };
}

function todayString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message;
  return '暂时读不到本机课表，可以先手工填写地点与时段';
}
