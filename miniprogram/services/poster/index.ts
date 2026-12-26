/**
 * Canvas 2D 原生课表壁纸与备考成就海报数据模型与绘图器（设计稿 experience-upgrade-2026-12 / 03 屏）。
 *
 * 边界：
 * - 纯本机 Canvas 2D 绘制，不上传课表、打卡记录或生成图片；
 * - 绘图与数据构建完全解耦为纯函数，Node 单元测试用 spy context 验证无 NaN 坐标与诚实角标。
 */
import { Course } from '../timetable/types';
import { TimetableSettings, sectionTimeAt } from '../timetable/settings';
import { addDays, weekDateFullLabels, weekDates, weekIndexOf, weekdayOf } from '../timetable/semester';
import { WEEKDAY_LABELS, WEEKDAY_SHORT, occursInWeek, sectionLabelOf } from '../timetable/view';
import { colorIndexFor, courseColor } from '../timetable/palette';
import { StudyPlan, formatCheckInTime, planCheckInSummary } from '../goals/plan';

export type PosterMode = 'timetable' | 'day' | 'achievement';
export type PosterThemeKey = 'red' | 'gold' | 'navy';

export interface PosterTheme {
  key: PosterThemeKey;
  label: string;
  swatch: string;
  headStart: string;
  headEnd: string;
  bodyBg: string;
  accent: string;
  accentSoft: string;
}

export const POSTER_THEMES: readonly PosterTheme[] = [
  {
    key: 'red',
    label: '岭南红',
    swatch: '#c41c23',
    headStart: '#c41c23',
    headEnd: '#8c1614',
    bodyBg: '#fdf7f5',
    accent: '#c41c23',
    accentSoft: '#fff0ef',
  },
  {
    key: 'gold',
    label: '暖纸金',
    swatch: '#a67f1c',
    headStart: '#b58a22',
    headEnd: '#7a5910',
    bodyBg: '#fbf8ef',
    accent: '#a67f1c',
    accentSoft: '#fbf4e2',
  },
  {
    key: 'navy',
    label: '深墨蓝',
    swatch: '#263c5a',
    headStart: '#263c5a',
    headEnd: '#17273c',
    bodyBg: '#f4f7fb',
    accent: '#263c5a',
    accentSoft: '#e7eef8',
  },
];

export interface PosterGridCell {
  kind: 'empty' | 'course' | 'plan';
  tone: 'c1' | 'c2' | 'c3' | 'c4' | 'plan' | 'empty';
  title: string;
  sub: string;
}

export interface PosterGridRow {
  label: string;
  cells: PosterGridCell[];
}

export interface TimetablePosterData {
  weekLabel: string;
  dateRange: string;
  courseCount: number;
  planCount: number;
  weekendCourseCount: number;
  weekendNote: string;
  headline: string;
  subline: string;
  rows: PosterGridRow[];
}

export interface DayPosterCourse {
  id: string;
  name: string;
  teacher: string;
  sectionLabel: string;
  timeLabel: string;
  location: string;
  solid: string;
  startSection: number;
}

export interface DayPosterData {
  week: number;
  weekLabel: string;
  weekday: number;
  weekdayLabel: string;
  dateLabel: string;
  totalCount: number;
  hasJapaneseCourse: boolean;
  hideJapanese: boolean;
  courses: DayPosterCourse[];
}

export interface AchievementPosterRow {
  id: string;
  label: string;
  checked: boolean;
  stamp: string;
}

export interface AchievementPosterData {
  hasPlan: boolean;
  goalName: string;
  dateLabel: string;
  doneCount: number;
  totalCount: number;
  percent: number;
  doneMinutes: number;
  totalMinutes: number;
  focusWeekMinutes: number;
  headline: string;
  subline: string;
  rows: AchievementPosterRow[];
}

export interface Canvas2DLike {
  fillStyle: string | object;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  fill(): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(offset: number, color: string): void };
}

const SECTION_PAIRS = ['1–2', '3–4', '5–6', '7–8', '9–10', '11–12'];
const COURSE_TONES: readonly ('c1' | 'c2' | 'c4')[] = ['c1', 'c2', 'c4'];

export function themeOf(key: PosterThemeKey): PosterTheme {
  return POSTER_THEMES.find((item) => item.key === key) ?? POSTER_THEMES[0];
}

function shortDate(iso: string): string {
  const parts = iso.split('-');
  return parts.length === 3 ? `${parts[1]}-${parts[2]}` : iso;
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function courseCovers(course: Course, start: number, end: number): boolean {
  const ranges = course.sectionRanges.length > 0
    ? course.sectionRanges
    : [{ start: course.startSection, end: course.endSection }];
  return ranges.some((range) => range.start <= end && start <= range.end);
}

/** 构造本周课表壁纸的纯展示数据（周一至周五 × 6 个大节）。 */
export function buildTimetablePosterData(input: {
  courses: Course[];
  settings: TimetableSettings;
  plan: StudyPlan | null;
  today: string;
  week?: number;
}): TimetablePosterData {
  const wd = weekdayOf(input.today);
  const monday = wd === null ? input.today : addDays(input.today, 1 - wd);
  const sunday = wd === null ? input.today : addDays(monday, 6);
  const detectedWeek = weekIndexOf(input.settings, input.today);
  const week = typeof input.week === 'number' && input.week >= 1 ? input.week : (detectedWeek ?? 1);
  const weekKnown = typeof input.week === 'number' ? true : detectedWeek !== null;
  const computedDates = weekKnown ? weekDates(input.settings, week) : null;
  const rangeStart = computedDates !== null ? computedDates.start : monday;
  const rangeEnd = computedDates !== null ? computedDates.end : sunday;
  const activeCourses = input.courses.filter((course) => (weekKnown ? occursInWeek(course, week) : true));
  const uniqueNames = new Set(activeCourses.map((course) => course.name));
  const weekendNames = new Set(
    activeCourses.filter((course) => course.weekday === 6 || course.weekday === 7).map((course) => course.name),
  );
  const weekendCourseCount = weekendNames.size;
  const weekendNote = weekendCourseCount > 0
    ? `壁纸网格展示周一至周五；本周另有 ${weekendCourseCount} 门周末课，可在课表页查看完整七天。`
    : '';
  const planBlocks = input.plan !== null ? input.plan.blocks : [];
  const checkIns = input.plan?.checkIns ?? {};

  const rows: PosterGridRow[] = SECTION_PAIRS.map((label, rowIndex) => {
    const start = rowIndex * 2 + 1;
    const end = start + 1;
    const cells: PosterGridCell[] = [];
    for (let weekday = 1; weekday <= 5; weekday += 1) {
      const hitCourse = activeCourses.find((course) => course.weekday === weekday && courseCovers(course, start, end));
      if (hitCourse !== undefined) {
        const tone = COURSE_TONES[colorIndexFor(hitCourse.name) % COURSE_TONES.length];
        cells.push({
          kind: 'course',
          tone,
          title: clip(hitCourse.name, 6),
          sub: clip(hitCourse.location || '教室待定', 7),
        });
        continue;
      }
      const hitPlan = planBlocks.find((block) => block.weekday === weekday && block.startSection === start);
      if (hitPlan !== undefined) {
        const done = typeof checkIns[hitPlan.id] === 'number' && checkIns[hitPlan.id] > 0;
        cells.push({
          kind: 'plan',
          tone: 'plan',
          title: clip(hitPlan.topic, 6),
          sub: done ? '已打卡✓' : `${hitPlan.minutes} 分钟`,
        });
        continue;
      }
      cells.push({ kind: 'empty', tone: 'empty', title: '', sub: '' });
    }
    return { label, cells };
  });

  const weekLabel = weekKnown ? `第 ${week} 周课表` : '本周课表';
  const courseCount = uniqueNames.size;
  const planCount = planBlocks.length;
  return {
    weekLabel,
    dateRange: `${rangeStart} — ${shortDate(rangeEnd)}`,
    courseCount,
    planCount,
    weekendCourseCount,
    weekendNote,
    headline: courseCount === 0 ? '还没有导入本周课程' : `本周共 ${courseCount} 门课`,
    subline: planCount > 0
      ? `数据来自本机已导入课表 · 含 ${planCount} 段备考安排`
      : '数据来自本机已导入课表 · 纯本机绘制',
    rows,
  };
}

/** 构造本周备考打卡成就海报的纯展示数据。 */
export function buildAchievementPosterData(input: {
  plan: StudyPlan | null;
  focusWeekMinutes: number;
  today: string;
}): AchievementPosterData {
  const focusWeekMinutes = Math.max(0, Math.round(input.focusWeekMinutes));
  if (input.plan === null) {
    return {
      hasPlan: false,
      goalName: '备考学习计划',
      dateLabel: input.today,
      doneCount: 0,
      totalCount: 0,
      percent: 0,
      doneMinutes: 0,
      totalMinutes: 0,
      focusWeekMinutes,
      headline: '还没有本机学习计划',
      subline: focusWeekMinutes > 0 ? `本周已累计专注 ${focusWeekMinutes} 分钟` : '先去排一份本周计划并打卡，即可生成战报',
      rows: [],
    };
  }
  const summary = planCheckInSummary(input.plan);
  const checkIns = input.plan.checkIns ?? {};
  const rows: AchievementPosterRow[] = input.plan.blocks.slice(0, 6).map((block) => {
    const ts = checkIns[block.id];
    const checked = typeof ts === 'number' && ts > 0;
    return {
      id: block.id,
      label: `周${WEEKDAY_SHORT[block.weekday - 1] ?? ''} 第 ${block.startSection}–${block.endSection} 节 · ${block.topic} ${block.minutes} 分`,
      checked,
      stamp: checked ? `✓ ${formatCheckInTime(ts)}` : '待完成',
    };
  });
  const totalFocus = Math.max(focusWeekMinutes, summary.doneMinutes);
  return {
    hasPlan: true,
    goalName: input.plan.goalName || '备考学习计划',
    dateLabel: input.today,
    doneCount: summary.doneCount,
    totalCount: summary.totalCount,
    percent: summary.percent,
    doneMinutes: summary.doneMinutes,
    totalMinutes: summary.totalMinutes,
    focusWeekMinutes,
    headline: summary.allDone ? `${input.plan.goalName} · 本周达成` : `${input.plan.goalName} · 备考进行中`,
    subline: `已完成 ${summary.doneCount} / ${summary.totalCount} 段 · 累计 ${totalFocus} 分钟`,
    rows,
  };
}

function roundRectPath(ctx: Canvas2DLike, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

const CELL_COLORS: Record<PosterGridCell['tone'], { bg: string; fg: string; dashed: boolean }> = {
  c1: { bg: '#fbeae9', fg: '#7a1a12', dashed: false },
  c2: { bg: '#e8f3f0', fg: '#14635b', dashed: false },
  c3: { bg: '#fbf4e2', fg: '#7c5c12', dashed: false },
  c4: { bg: '#eaf0fa', fg: '#2b4e7d', dashed: false },
  plan: { bg: '#fbf4e2', fg: '#7c5c12', dashed: false },
  empty: { bg: '#ffffff', fg: '#9c908a', dashed: true },
};

/** 构建「今日课表」竖版导出数据：含当天全部课程（不受隐藏已下课影响），支持隐藏公共外语（日语）。 */
export function buildDayPosterData(input: {
  courses: Course[];
  settings: TimetableSettings;
  week?: number;
  weekday?: number;
  today: string;
  hideJapanese?: boolean;
}): DayPosterData {
  const { courses, settings, today } = input;
  const week = typeof input.week === 'number' && Number.isInteger(input.week) && input.week >= 1
    ? input.week
    : (weekIndexOf(settings, today) ?? 1);
  const weekday = typeof input.weekday === 'number' && Number.isInteger(input.weekday) && input.weekday >= 1 && input.weekday <= 7
    ? input.weekday
    : (weekdayOf(today) ?? 1);
  const fullDates = weekDateFullLabels(settings, week);
  const fullDate = fullDates[weekday - 1] ?? '';
  let dateLabel = '';
  if (fullDate !== '') {
    const parts = fullDate.split('-');
    dateLabel = `${Number(parts[1])}月${Number(parts[2])}日`;
  }

  const dayCourses = courses
    .filter((course) => course.weekday === weekday && occursInWeek(course, week))
    .sort((a, b) => (a.sectionRanges[0]?.start ?? a.startSection ?? 99) - (b.sectionRanges[0]?.start ?? b.startSection ?? 99)
      || a.name.localeCompare(b.name, 'zh-Hans-CN'));

  const hasJapaneseCourse = dayCourses.some((course) => course.name.includes('日语'));
  const hideJapanese = hasJapaneseCourse && input.hideJapanese === true;
  const filtered = hideJapanese
    ? dayCourses.filter((course) => !course.name.includes('日语'))
    : dayCourses;

  const items: DayPosterCourse[] = [];
  for (const course of filtered) {
    const ranges = course.sectionRanges.length > 0
      ? course.sectionRanges
      : [{ start: course.startSection, end: course.endSection }];
    const solid = courseColor(course.name, course.color).solid;
    for (const range of ranges) {
      const from = range.start >= 1 ? sectionTimeAt(settings, range.start) : null;
      const to = range.end >= 1 ? sectionTimeAt(settings, range.end) : null;
      const timeLabel = from !== null && to !== null ? `${from.start}–${to.end}` : '';
      const secText = range.start >= 1 && range.end >= range.start
        ? (range.start === range.end ? `第 ${range.start} 节` : `第 ${range.start}-${range.end} 节`)
        : sectionLabelOf(course);
      items.push({
        id: `${course.id}:${range.start}`,
        name: course.name,
        teacher: course.teacher,
        sectionLabel: secText,
        timeLabel,
        location: course.location,
        solid,
        startSection: range.start,
      });
    }
  }
  items.sort((a, b) => a.startSection - b.startSection || a.name.localeCompare(b.name, 'zh-Hans-CN'));

  return {
    week,
    weekLabel: `第 ${week} 周`,
    weekday,
    weekdayLabel: WEEKDAY_LABELS[weekday - 1] ?? '星期一',
    dateLabel,
    totalCount: items.length,
    hasJapaneseCourse,
    hideJapanese,
    courses: items,
  };
}

/** 将海报内容绘制到标准 Canvas 2D 上下文（推荐尺寸 750×1120）。 */
export function drawPosterToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  mode: PosterMode,
  themeKey: PosterThemeKey,
  tt: TimetablePosterData,
  ach: AchievementPosterData,
  day?: DayPosterData,
): void {
  if (mode === 'day') {
    const data = day ?? buildDayPosterData({ courses: [], settings: { semesterName: '', startDate: '', totalWeeks: 20, sectionTimes: [] }, today: '' });
    ctx.clearRect(0, 0, width, height);
    // 固定浅色可读版式：不随深色模式变暗，纯课表无冗余底注
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const padX = 44;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#c41c23';
    ctx.font = '700 24px sans-serif';
    ctx.fillText('课程表', padX, 48);

    ctx.fillStyle = '#1d1d1f';
    ctx.font = '700 44px sans-serif';
    const titleText = data.dateLabel !== '' ? `${data.dateLabel} · ${data.weekdayLabel}` : data.weekdayLabel;
    ctx.fillText(titleText, padX, 88);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#6e6e73';
    ctx.font = '600 24px sans-serif';
    ctx.fillText(`${data.weekLabel} · ${data.totalCount} 门`, width - padX, 102);

    ctx.fillStyle = '#e8e8ed';
    ctx.fillRect(padX, 160, width - padX * 2, 2);

    let y = 188;
    const cardW = width - padX * 2;
    if (data.courses.length === 0) {
      ctx.save();
      roundRectPath(ctx, padX, y, cardW, 180, 20);
      ctx.fillStyle = '#f5f5f7';
      ctx.fill();
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#6e6e73';
      ctx.font = '600 28px sans-serif';
      ctx.fillText('当天没有安排课程', width / 2, y + 74);
      return;
    }

    const gap = 14;
    const maxCardH = 148;
    const available = height - y - 48;
    const cardH = Math.min(maxCardH, Math.max(82, Math.floor((available - gap * (data.courses.length - 1)) / data.courses.length)));
    let drawn = 0;
    for (let i = 0; i < data.courses.length; i += 1) {
      const item = data.courses[i];
      if (y + cardH > height - 40) break;
      drawn += 1;
      ctx.save();
      roundRectPath(ctx, padX, y, cardW, cardH, 20);
      ctx.fillStyle = '#f5f5f7';
      ctx.fill();
      ctx.restore();

      // 左侧课程色条
      ctx.save();
      roundRectPath(ctx, padX + 16, y + 16, 8, cardH - 32, 4);
      ctx.fillStyle = item.solid || '#c41c23';
      ctx.fill();
      ctx.restore();

      const tx = padX + 40;
      const maxTextW = cardW - 60;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#1d1d1f';
      ctx.font = '700 28px sans-serif';
      ctx.fillText(clip(item.name, 20), tx, y + 14, maxTextW);

      const metaParts = [item.teacher, item.sectionLabel, item.timeLabel].filter((part) => part !== '');
      ctx.fillStyle = '#6e6e73';
      ctx.font = '600 21px sans-serif';
      ctx.fillText(clip(metaParts.join(' · '), 34), tx, y + 52, maxTextW);

      if (item.location !== '' && cardH >= 112) {
        ctx.fillStyle = '#1d1d1f';
        ctx.font = '400 21px sans-serif';
        ctx.fillText(clip(item.location, 30), tx, y + 86, maxTextW);
      }
      y += cardH + gap;
    }
    if (drawn < data.courses.length) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#6e6e73';
      ctx.font = '600 20px sans-serif';
      ctx.fillText(`另有 ${data.courses.length - drawn} 段课程未在单页展开`, width / 2, height - 34);
    }
    return;
  }

  const theme = themeOf(themeKey);
  ctx.clearRect(0, 0, width, height);

  // 背景底板
  ctx.fillStyle = theme.bodyBg;
  ctx.fillRect(0, 0, width, height);

  // 顶部渐变头图
  const headH = 230;
  const grad = ctx.createLinearGradient(0, 0, width, headH);
  grad.addColorStop(0, theme.headStart);
  grad.addColorStop(1, theme.headEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, headH);

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '600 22px sans-serif';
  ctx.fillText(mode === 'timetable' ? `岭南小栈 · ${tt.weekLabel}` : '岭南小栈 · 本周学习战报', 40, 36);

  ctx.textAlign = 'right';
  ctx.fillText(mode === 'timetable' ? tt.dateRange : ach.dateLabel, width - 40, 36);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 42px sans-serif';
  ctx.fillText(clip(mode === 'timetable' ? tt.headline : ach.headline, 16), 40, 90);

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '500 24px sans-serif';
  ctx.fillText(clip(mode === 'timetable' ? tt.subline : ach.subline, 32), 40, 152);

  if (mode === 'achievement') {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f7d97e';
    ctx.font = '700 64px sans-serif';
    ctx.fillText(`${ach.percent}%`, width - 40, 88);
    ctx.textAlign = 'left';
  }

  const bodyTop = headH + 28;
  const footH = 84;
  const bodyBottom = height - footH - 20;

  if (mode === 'timetable') {
    const padX = 32;
    const sideW = 58;
    const gap = 8;
    const colW = Math.floor((width - padX * 2 - sideW - gap * 4) / 5);
    const days = ['周一', '周二', '周三', '周四', '周五'];
    ctx.font = '700 22px sans-serif';
    ctx.fillStyle = '#6b5d57';
    ctx.textAlign = 'center';
    for (let col = 0; col < 5; col += 1) {
      const cx = padX + sideW + col * (colW + gap) + colW / 2;
      ctx.fillText(days[col], cx, bodyTop);
    }

    const gridTop = bodyTop + 38;
    const rowCount = Math.max(1, tt.rows.length);
    const rowH = Math.floor((bodyBottom - gridTop - gap * (rowCount - 1)) / rowCount);
    for (let r = 0; r < tt.rows.length; r += 1) {
      const row = tt.rows[r];
      const ry = gridTop + r * (rowH + gap);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#746760';
      ctx.font = '600 18px sans-serif';
      ctx.fillText(row.label, padX + sideW / 2 - 4, ry + Math.max(8, rowH / 2 - 10));

      for (let c = 0; c < row.cells.length; c += 1) {
        const cell = row.cells[c];
        const cx = padX + sideW + c * (colW + gap);
        const palette = CELL_COLORS[cell.tone];
        ctx.save();
        roundRectPath(ctx, cx, ry, colW, rowH, 12);
        ctx.fillStyle = palette.bg;
        ctx.fill();
        if (palette.dashed) {
          ctx.setLineDash([6, 6]);
          ctx.strokeStyle = '#e5ddd7';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();

        if (cell.title !== '') {
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.fg;
          ctx.font = '700 20px sans-serif';
          ctx.fillText(cell.title, cx + 10, ry + 14, colW - 20);
          if (cell.sub !== '') {
            ctx.font = '500 17px sans-serif';
            ctx.fillText(cell.sub, cx + 10, ry + 44, colW - 20);
          }
        }
      }
    }
  } else {
    const padX = 40;
    const cardW = width - padX * 2;
    if (ach.rows.length === 0) {
      ctx.save();
      roundRectPath(ctx, padX, bodyTop + 30, cardW, 180, 18);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#6b5d57';
      ctx.font = '600 26px sans-serif';
      ctx.fillText('先在「学习」页保存本周计划并勾选完成', width / 2, bodyTop + 100);
    } else {
      const rowH = 92;
      const gap = 14;
      for (let i = 0; i < ach.rows.length; i += 1) {
        const row = ach.rows[i];
        const ry = bodyTop + i * (rowH + gap);
        if (ry + rowH > bodyBottom) break;
        ctx.save();
        roundRectPath(ctx, padX, ry, cardW, rowH, 16);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#ececef';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();

        ctx.textAlign = 'left';
        ctx.fillStyle = '#2b2422';
        ctx.font = '600 23px sans-serif';
        ctx.fillText(clip(row.label, 24), padX + 24, ry + 32);

        ctx.textAlign = 'right';
        ctx.fillStyle = row.checked ? '#147a70' : '#746760';
        ctx.font = '700 22px sans-serif';
        ctx.fillText(row.stamp, padX + cardW - 24, ry + 32);
      }
    }
  }

  // 底部诚实角标栏
  const footY = height - footH;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, footY, width, footH);
  ctx.fillStyle = '#ececef';
  ctx.fillRect(0, footY, width, 2);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#746760';
  ctx.font = '500 20px sans-serif';
  ctx.fillText(
    mode === 'timetable' ? '本机 Canvas 2D 绘制 · 不上传个人课表' : '仅统计本机真实打卡与专注时长',
    40,
    footY + 30,
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = theme.accent;
  ctx.font = '700 20px sans-serif';
  ctx.fillText('岭南小栈 · 学生参赛作品', width - 40, footY + 30);
}
