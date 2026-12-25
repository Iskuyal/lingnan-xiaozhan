/**
 * 学习效率看板、月度活动热力图与纯本机规则复盘引擎（0 云调用默认闭环）。
 *
 * 数据聚合来源（全部纯本机真实记录）：
 * - 专注计时：`study-focus/v1`
 * - 学习计划打卡：`study-plan/v1`
 * - 自定义习惯打卡：`study-habits/v1`
 * - 跨课程作业待办：`ln_timetable_course_notes_v1`
 */
import { FocusSessionRecord, loadFocusHistory } from '../goals/focus';
import { StudyPlan, loadPlan } from '../goals/plan';
import { HabitItem, loadHabits } from './habits';
import { CourseNoteRecord, loadAllCourseNotes } from '../timetable/notes';
import { compareText, parseDate, shanghaiToday } from '../dates/index';
import { addDays, weekdayOf } from '../timetable/semester';

export type ReportPeriod = 'day' | 'week' | 'month';

export interface DailyActivityStat {
  date: string;
  focusMinutes: number;
  focusSessions: number;
  planCheckIns: number;
  habitCheckIns: number;
  score: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapCell {
  empty: boolean;
  date: string;
  dayText: string;
  level: 0 | 1 | 2 | 3 | 4;
  focusMinutes: number;
  checkIns: number;
  isToday: boolean;
}

export interface EfficiencySnapshot {
  period: ReportPeriod;
  periodLabel: string;
  rangeStart: string;
  rangeEnd: string;
  focusMinutes: number;
  focusSessions: number;
  prevFocusMinutes: number;
  focusDeltaText: string;
  focusDeltaUp: boolean;
  checkInCount: number;
  prevCheckInCount: number;
  checkInDeltaText: string;
  checkInDeltaUp: boolean;
  todoDoneCount: number;
  todoTotalCount: number;
  todoRateText: string;
  currentStreakDays: number;
  longestStreakDays: number;
  bestDay: DailyActivityStat | null;
  activeDaysCount: number;
  localSummary: string;
  monthLabel: string;
  heatmapCells: HeatmapCell[];
  dailyMap: Record<string, DailyActivityStat>;
}

export interface EfficiencySourceData {
  focusHistory: FocusSessionRecord[];
  plan: StudyPlan | null;
  habits: HabitItem[];
  courseNotes: Record<string, CourseNoteRecord>;
}

function shanghaiDateOfTimestamp(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12 + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function levelOf(score: number): 0 | 1 | 2 | 3 | 4 {
  if (score <= 0) return 0;
  if (score < 30) return 1;
  if (score < 60) return 2;
  if (score < 110) return 3;
  return 4;
}

function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h <= 0) return `${m} 分钟`;
  if (m === 0) return `${h} 小时`;
  return `${h} 小时 ${m} 分钟`;
}

function deltaInfo(curr: number, prev: number): { text: string; up: boolean } {
  if (prev <= 0 && curr <= 0) return { text: '与上期持平', up: true };
  if (prev <= 0) return { text: '较上期新增', up: true };
  const pct = Math.round(((curr - prev) / prev) * 100);
  if (pct > 0) return { text: `环比 +${pct}%`, up: true };
  if (pct < 0) return { text: `环比 ${pct}%`, up: false };
  return { text: '环比持平', up: true };
}

function collectDailyMap(source: EfficiencySourceData): Record<string, DailyActivityStat> {
  const map: Record<string, DailyActivityStat> = {};
  const ensure = (date: string): DailyActivityStat => {
    if (!map[date]) {
      map[date] = {
        date,
        focusMinutes: 0,
        focusSessions: 0,
        planCheckIns: 0,
        habitCheckIns: 0,
        score: 0,
        level: 0,
      };
    }
    return map[date];
  };

  for (const row of source.focusHistory) {
    const stat = ensure(row.date);
    stat.focusMinutes += row.minutes;
    stat.focusSessions += 1;
  }

  if (source.plan && source.plan.checkIns) {
    for (const blockId of Object.keys(source.plan.checkIns)) {
      const ts = source.plan.checkIns[blockId];
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        ensure(shanghaiDateOfTimestamp(ts)).planCheckIns += 1;
      }
    }
  }

  for (const habit of source.habits) {
    for (const date of Object.keys(habit.logs)) {
      ensure(date).habitCheckIns += 1;
    }
  }

  for (const date of Object.keys(map)) {
    const stat = map[date];
    stat.score = stat.focusMinutes + (stat.planCheckIns + stat.habitCheckIns) * 20;
    stat.level = levelOf(stat.score);
  }
  return map;
}

function computeStreaks(dailyMap: Record<string, DailyActivityStat>, today: string): { current: number; longest: number } {
  const activeDates = Object.keys(dailyMap)
    .filter((d) => dailyMap[d].score > 0 && compareText(d, today) <= 0)
    .sort(compareText);
  if (activeDates.length === 0) return { current: 0, longest: 0 };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < activeDates.length; i += 1) {
    if (addDays(activeDates[i - 1], 1) === activeDates[i]) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  let cursor = dailyMap[today]?.score > 0 ? today : addDays(today, -1);
  let current = 0;
  while (dailyMap[cursor]?.score > 0) {
    current += 1;
    cursor = addDays(cursor, -1);
    if (current > 3660) break;
  }
  return { current, longest };
}

function periodRange(
  period: ReportPeriod,
  today: string,
  offset: number,
): { start: string; end: string; prevStart: string; prevEnd: string; label: string; heatYear: number; heatMonth: number } {
  const parsed = parseDate(today) ?? { year: 2026, month: 12, day: 24 };
  if (period === 'day') {
    const target = addDays(today, offset);
    const prev = addDays(target, -1);
    const tp = parseDate(target) ?? parsed;
    return {
      start: target,
      end: target,
      prevStart: prev,
      prevEnd: prev,
      label: target,
      heatYear: tp.year,
      heatMonth: tp.month,
    };
  }
  if (period === 'week') {
    const wd = weekdayOf(today) ?? 1;
    const baseMonday = addDays(today, 1 - wd);
    const start = addDays(baseMonday, offset * 7);
    const end = addDays(start, 6);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(start, -1);
    const sp = parseDate(end) ?? parsed;
    return {
      start,
      end,
      prevStart,
      prevEnd,
      label: `${start} 至 ${end.slice(5)}`,
      heatYear: sp.year,
      heatMonth: sp.month,
    };
  }
  const curr = shiftMonth(parsed.year, parsed.month, offset);
  const prev = shiftMonth(curr.year, curr.month, -1);
  const start = isoDate(curr.year, curr.month, 1);
  const end = isoDate(curr.year, curr.month, daysInMonth(curr.year, curr.month));
  const prevStart = isoDate(prev.year, prev.month, 1);
  const prevEnd = isoDate(prev.year, prev.month, daysInMonth(prev.year, prev.month));
  return {
    start,
    end,
    prevStart,
    prevEnd,
    label: `${curr.year} 年 ${curr.month} 月`,
    heatYear: curr.year,
    heatMonth: curr.month,
  };
}

function buildHeatmap(
  year: number,
  month: number,
  dailyMap: Record<string, DailyActivityStat>,
  today: string,
): HeatmapCell[] {
  const firstDay = isoDate(year, month, 1);
  const leadingBlanks = Math.max(0, (weekdayOf(firstDay) ?? 1) - 1);
  const cells: HeatmapCell[] = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ empty: true, date: '', dayText: '', level: 0, focusMinutes: 0, checkIns: 0, isToday: false });
  }
  const totalDays = daysInMonth(year, month);
  for (let day = 1; day <= totalDays; day += 1) {
    const date = isoDate(year, month, day);
    const stat = dailyMap[date];
    cells.push({
      empty: false,
      date,
      dayText: String(day),
      level: stat ? stat.level : 0,
      focusMinutes: stat ? stat.focusMinutes : 0,
      checkIns: stat ? stat.planCheckIns + stat.habitCheckIns : 0,
      isToday: date === today,
    });
  }
  return cells;
}

/** 本地确定性规则复盘报告引擎：0 网络、0 费用，AI 失败或关闭时永不空白。 */
export function buildLocalEfficiencySummary(input: {
  period: ReportPeriod;
  periodLabel: string;
  focusMinutes: number;
  checkInCount: number;
  todoDoneCount: number;
  todoTotalCount: number;
  currentStreakDays: number;
  prevFocusMinutes: number;
  bestDay: DailyActivityStat | null;
}): string {
  const scopeName = input.period === 'day' ? '本日' : input.period === 'week' ? '本周' : '本月';
  const remainingTodos = Math.max(0, input.todoTotalCount - input.todoDoneCount);
  if (input.focusMinutes === 0 && input.checkInCount === 0 && input.todoDoneCount === 0) {
    return `${scopeName}（${input.periodLabel}）暂无专注与打卡记录。可以从一次 25 分钟专注或点亮一项习惯开始，本机将自动累计你的节奏曲线。`;
  }
  const parts: string[] = [];
  parts.push(
    `${scopeName}累计专注 ${formatDuration(input.focusMinutes)}，完成 ${input.checkInCount} 次计划与习惯打卡`
    + (input.todoTotalCount > 0 ? `，课程作业已完成 ${input.todoDoneCount}/${input.todoTotalCount} 项。` : '。'),
  );
  if (input.prevFocusMinutes > 0) {
    const pct = Math.round(((input.focusMinutes - input.prevFocusMinutes) / input.prevFocusMinutes) * 100);
    if (pct >= 10) parts.push(`专注投入较上期提升 ${pct}%，状态保持得很好。`);
    else if (pct <= -10) parts.push(`专注投入较上期回落 ${Math.abs(pct)}%，可先用短时段找回节奏。`);
    else parts.push('投入节奏与上期基本持平，推进平稳。');
  }
  if (input.bestDay && input.period !== 'day') {
    parts.push(`投入高峰落在 ${input.bestDay.date.slice(5)}（专注 ${input.bestDay.focusMinutes} 分钟）。`);
  }
  if (input.currentStreakDays >= 3) {
    parts.push(`已连续保持 ${input.currentStreakDays} 天学习记录。`);
  }
  if (remainingTodos > 0) {
    parts.push(`当前还有 ${remainingTodos} 项未完成课程作业，建议优先处理四象限高优先级条目。`);
  }
  return parts.join('');
}

export function buildEfficiencySnapshot(options: {
  period?: ReportPeriod;
  offset?: number;
  today?: string;
  source?: EfficiencySourceData;
} = {}): EfficiencySnapshot {
  const period: ReportPeriod = options.period ?? 'week';
  const offset = typeof options.offset === 'number' && Number.isInteger(options.offset) ? options.offset : 0;
  const today = options.today ?? shanghaiToday();
  const source: EfficiencySourceData = options.source ?? {
    focusHistory: loadFocusHistory(),
    plan: loadPlan(),
    habits: loadHabits(),
    courseNotes: loadAllCourseNotes(),
  };

  const dailyMap = collectDailyMap(source);
  const range = periodRange(period, today, offset);

  let focusMinutes = 0;
  let focusSessions = 0;
  let checkInCount = 0;
  let activeDaysCount = 0;
  let bestDay: DailyActivityStat | null = null;

  let prevFocusMinutes = 0;
  let prevCheckInCount = 0;

  for (const date of Object.keys(dailyMap)) {
    const stat = dailyMap[date];
    if (compareText(date, range.start) >= 0 && compareText(date, range.end) <= 0) {
      focusMinutes += stat.focusMinutes;
      focusSessions += stat.focusSessions;
      checkInCount += stat.planCheckIns + stat.habitCheckIns;
      if (stat.score > 0) {
        activeDaysCount += 1;
        if (bestDay === null || stat.score > bestDay.score) bestDay = stat;
      }
    } else if (compareText(date, range.prevStart) >= 0 && compareText(date, range.prevEnd) <= 0) {
      prevFocusMinutes += stat.focusMinutes;
      prevCheckInCount += stat.planCheckIns + stat.habitCheckIns;
    }
  }

  let todoDoneCount = 0;
  let todoTotalCount = 0;
  for (const courseId of Object.keys(source.courseNotes)) {
    for (const todo of source.courseNotes[courseId].todos) {
      todoTotalCount += 1;
      if (todo.done) todoDoneCount += 1;
    }
  }

  const streaks = computeStreaks(dailyMap, today);
  const focusDelta = deltaInfo(focusMinutes, prevFocusMinutes);
  const checkInDelta = deltaInfo(checkInCount, prevCheckInCount);
  const todoRateText = todoTotalCount > 0 ? `完成率 ${Math.round((todoDoneCount / todoTotalCount) * 100)}%` : '暂无课程作业';

  const localSummary = buildLocalEfficiencySummary({
    period,
    periodLabel: range.label,
    focusMinutes,
    checkInCount,
    todoDoneCount,
    todoTotalCount,
    currentStreakDays: streaks.current,
    prevFocusMinutes,
    bestDay,
  });

  return {
    period,
    periodLabel: range.label,
    rangeStart: range.start,
    rangeEnd: range.end,
    focusMinutes,
    focusSessions,
    prevFocusMinutes,
    focusDeltaText: focusDelta.text,
    focusDeltaUp: focusDelta.up,
    checkInCount,
    prevCheckInCount,
    checkInDeltaText: checkInDelta.text,
    checkInDeltaUp: checkInDelta.up,
    todoDoneCount,
    todoTotalCount,
    todoRateText,
    currentStreakDays: streaks.current,
    longestStreakDays: streaks.longest,
    bestDay,
    activeDaysCount,
    localSummary,
    monthLabel: `${range.heatYear} 年 ${range.heatMonth} 月学习热力图`,
    heatmapCells: buildHeatmap(range.heatYear, range.heatMonth, dailyMap, today),
    dailyMap,
  };
}

/** 可选 AI 深化复盘的最小化提示词：只发聚合数字，不发任何笔记原文、作业名称或课表。 */
export function buildEfficiencyAiPrompt(snapshot: EfficiencySnapshot, includeStats: boolean): { system: string; user: string } {
  const system = '你是岭南小栈的学习节奏复盘助手。仅根据提供的客观统计给出 120 字以内的可执行建议，不编造未提供的数据或课程名称。';
  if (!includeStats) {
    return {
      system,
      user: '请给高职在校学生提供一条通用的每周专注与作业拆解节奏建议，100 字以内。',
    };
  }
  const user = [
    `统计周期：${snapshot.periodLabel}`,
    `累计专注：${snapshot.focusMinutes} 分钟（共 ${snapshot.focusSessions} 次，${snapshot.focusDeltaText}）`,
    `计划与习惯打卡：${snapshot.checkInCount} 次（${snapshot.checkInDeltaText}）`,
    `课程作业进度：已完成 ${snapshot.todoDoneCount}/${snapshot.todoTotalCount} 项`,
    `连续学习：当前 ${snapshot.currentStreakDays} 天，最长 ${snapshot.longestStreakDays} 天`,
    '请结合以上数据给出 2 条简明、克制、可落地的下阶段调整建议。',
  ].join('\n');
  return { system, user };
}
