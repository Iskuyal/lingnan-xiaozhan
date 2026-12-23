/**
 * 课表导出 RFC 5545 标准 `.ics`（iCalendar）文件（纯前端，0 云端调用）。
 *
 * 诚实守界原则：
 * - 未设置开学日（第 1 周周一）时无法映射公历日期，阻断导出并提示先设开学日；
 * - 未填写作息时刻（或某节次起止时刻缺失）时，绝不编造校方上课时刻，改为导出全天无时刻日程
 *   （`VALUE=DATE`）并诚实返回 `allDayEventCount`，提示用户填完作息后可解锁精确分钟提醒。
 */
import { Course } from './types';
import { TimetableSettings, minutesOfClock, sectionTimeAt } from './settings';
import { addDays, isValidStartDate, weekdayOf } from './semester';
import { sectionTextOf } from './now';

export type IcsScope = 'week' | 'semester';

export interface BuildIcsInput {
  courses: Course[];
  settings: TimetableSettings;
  scope: IcsScope;
  week: number;
}

export interface BuildIcsOk {
  ok: true;
  content: string;
  fileName: string;
  eventCount: number;
  timedEventCount: number;
  allDayEventCount: number;
  skippedCourses: number;
}

export interface BuildIcsFail {
  ok: false;
  reason: 'missing_start_date' | 'no_courses' | 'no_events';
  message: string;
}

export type BuildIcsResult = BuildIcsOk | BuildIcsFail;

/** RFC 5545 文本转义：反斜杠、分号、逗号与换行。 */
export function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/gu, '\\\\')
    .replace(/\r\n|\r|\n/gu, '\\n')
    .replace(/;/gu, '\\;')
    .replace(/,/gu, '\\,');
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/-/gu, '');
}

function compactClock(clock: string): string {
  const [hour, minute] = clock.split(':');
  return `${hour.padStart(2, '0')}${minute.padStart(2, '0')}00`;
}

function formatUtcStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    'T',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
    'Z',
  ].join('');
}

function resolveClockRange(
  settings: TimetableSettings,
  startSection: number,
  endSection: number,
): { start: string; end: string } | null {
  const from = sectionTimeAt(settings, startSection);
  const to = sectionTimeAt(settings, endSection);
  if (from === null || to === null) return null;
  const fromMin = minutesOfClock(from.start);
  const toMin = minutesOfClock(to.end);
  if (fromMin === null || toMin === null || toMin <= fromMin) return null;
  return { start: from.start, end: to.end };
}

function sanitizeUidPart(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/gu, '');
  return cleaned === '' ? 'course' : cleaned.slice(0, 32);
}

/** RFC 5545 Section 3.1 折行：按 UTF-8 字节长度切分，不截断多字节码点或代理对。 */
function foldIcsLine(line: string, maxOctets = 75): string {
  let out = '';
  let currentOctets = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0;
    const octets = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (currentOctets > 0 && currentOctets + octets > maxOctets) {
      out += '\r\n ';
      currentOctets = 1;
    }
    out += ch;
    currentOctets += octets;
  }
  return out;
}

/** 按指定范围（单周或整学期）生成 `.ics` 日历文本与统计摘要。 */
export function buildTimetableIcs(input: BuildIcsInput): BuildIcsResult {
  const { courses, settings, scope } = input;
  const safeWeek = Number.isInteger(input.week) && input.week >= 1 ? input.week : 1;

  if (!isValidStartDate(settings.startDate)) {
    return {
      ok: false,
      reason: 'missing_start_date',
      message: '尚未设置开学日（第 1 周星期一），无法确定公历日期；请先到「课表设置」填写开学日。',
    };
  }
  if (courses.length === 0) {
    return {
      ok: false,
      reason: 'no_courses',
      message: '当前还没有可导出的课程，请先导入或手工添加课表。',
    };
  }

  const stamp = formatUtcStamp(new Date());
  const startWd = weekdayOf(settings.startDate) ?? 1;
  const week1Monday = addDays(settings.startDate, -(startWd - 1));
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LingnanXiaozhan//TimetableExport 1.0//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(settings.semesterName.trim() || '岭南小栈课表')}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Shanghai',
    'X-LIC-LOCATION:Asia/Shanghai',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  let eventCount = 0;
  let timedEventCount = 0;
  let allDayEventCount = 0;
  let skippedCourses = 0;

  for (let courseIndex = 0; courseIndex < courses.length; courseIndex += 1) {
    const course = courses[courseIndex];
    if (
      course.weeksRecognized === false
      || course.weekday < 1
      || course.weekday > 7
      || !Array.isArray(course.weeks)
      || course.weeks.length === 0
    ) {
      skippedCourses += 1;
      continue;
    }

    const targetWeeks = Array.from(new Set(course.weeks))
      .filter((w) => Number.isInteger(w) && w >= 1 && (scope === 'semester' || w === safeWeek))
      .sort((a, b) => a - b);
    if (targetWeeks.length === 0) continue;

    const ranges = Array.isArray(course.sectionRanges) && course.sectionRanges.length > 0
      ? course.sectionRanges
      : [{ start: course.startSection, end: course.endSection }];

    const locationText = course.location.trim();
    const courseName = course.name.trim() || '未命名课程';
    const uidPrefix = sanitizeUidPart(course.id || `c${courseIndex}`);

    for (const week of targetWeeks) {
      const offsetDays = (week - 1) * 7 + (course.weekday - 1);
      const isoDate = addDays(week1Monday, offsetDays);
      if (isoDate === '') continue;

      for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex += 1) {
        const range = ranges[rangeIndex];
        const secLabel = sectionTextOf(range.start, range.end);
        const clockRange = resolveClockRange(settings, range.start, range.end);
        const descParts = [
          `第 ${week} 周 · ${secLabel}`,
          course.teacher.trim() !== '' ? `教师：${course.teacher.trim()}` : '',
          course.campus.trim() !== '' ? `校区：${course.campus.trim()}` : '',
          course.note.trim() !== '' ? `备注：${course.note.trim()}` : '',
        ].filter((part) => part !== '');

        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${uidPrefix}-i${courseIndex}-d${course.weekday}-w${week}-r${rangeIndex}@lingnan-xiaozhan`);
        lines.push(`DTSTAMP:${stamp}`);

        if (clockRange !== null) {
          timedEventCount += 1;
          lines.push(`DTSTART;TZID=Asia/Shanghai:${compactDate(isoDate)}T${compactClock(clockRange.start)}`);
          lines.push(`DTEND;TZID=Asia/Shanghai:${compactDate(isoDate)}T${compactClock(clockRange.end)}`);
          lines.push(`SUMMARY:${escapeIcsText(courseName)}`);
        } else {
          allDayEventCount += 1;
          const nextIsoDate = addDays(isoDate, 1);
          lines.push(`DTSTART;VALUE=DATE:${compactDate(isoDate)}`);
          lines.push(`DTEND;VALUE=DATE:${compactDate(nextIsoDate)}`);
          lines.push(`SUMMARY:${escapeIcsText(secLabel !== '' ? `${courseName}（${secLabel}）` : courseName)}`);
        }

        if (locationText !== '') {
          lines.push(`LOCATION:${escapeIcsText(locationText)}`);
        }
        if (descParts.length > 0) {
          lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
        }
        lines.push('END:VEVENT');
        eventCount += 1;
      }
    }
  }

  if (eventCount === 0) {
    return {
      ok: false,
      reason: 'no_events',
      message: scope === 'week'
        ? `第 ${safeWeek} 周暂无可导出的课程，可切换其他周次或选择导出整学期。`
        : '所有课程均缺少有效教学周或星期信息，暂无可导出日程。',
    };
  }

  lines.push('END:VCALENDAR');
  const fileName = scope === 'week'
    ? `lingnan-timetable-week-${String(safeWeek).padStart(2, '0')}.ics`
    : 'lingnan-timetable-semester.ics';

  return {
    ok: true,
    content: `${lines.map((line) => foldIcsLine(line)).join('\r\n')}\r\n`,
    fileName,
    eventCount,
    timedEventCount,
    allDayEventCount,
    skippedCourses,
  };
}
