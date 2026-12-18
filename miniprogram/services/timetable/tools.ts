/**
 * 课表工具箱纯逻辑：隐私安全的 30 位共同空档位掩码口令 + 纯本机参考绩点试算。
 *
 * 隐私边界：
 * - 空档口令只编码周一至周五 6 个大节的有课/空闲布尔位（共 30 位，0x00000000–0x3FFFFFFF），
 *   绝不携带课程名、教师、教室或任何身份字段；
 * - 学分与绩点试算纯内存计算，不写本机存储、不上传云端，不代表学校教务正式绩点口径。
 */
import { Course } from './types';
import { coursesForWeek } from './view';

export const TOOL_WEEKDAYS = ['周一', '周二', '周三', '周四', '周五'] as const;
export const TOOL_SLOT_LABELS = ['1–2', '3–4', '5–6', '7–8', '9–10', '11–12'] as const;
export const MAX_COMMON_PEERS = 8;
export const MAX_PEER_ALIAS_LENGTH = 8;
export const MAX_SLOT_WEEK = 30;

const VALID_30BIT_MASK = 0x3fffffff;
const CODE_PATTERN = /LN-W(\d{1,2})-([0-9A-F]{8})(?![0-9A-Z])/i;

export interface DecodedSlotCodeOk {
  ok: true;
  week: number;
  mask: number;
  code: string;
}

export interface DecodedSlotCodeFail {
  ok: false;
  error: string;
}

export type DecodedSlotCode = DecodedSlotCodeOk | DecodedSlotCodeFail;

export interface FreeSlotCell {
  weekday: number;
  slot: number;
  free: boolean;
  /** 该时段空闲人数（含自己）。 */
  freeCount: number;
  /** 参与比对总人数（含自己）。 */
  totalCount: number;
  /** 非全员空闲但属于当前“最多人空闲”候选时段。 */
  bestPartial: boolean;
}

export interface FreeSlotRow {
  slot: number;
  label: string;
  cells: FreeSlotCell[];
}

export interface CommonFreeGrid {
  rows: FreeSlotRow[];
  freeCount: number;
  freeDaytimeCount: number;
  suggestions: string[];
  totalParticipants: number;
  /** 仅统计非全员空闲格子中的最大空闲人数（至少 2 人及以上或单人场景为 0）。 */
  bestPartialCount: number;
  bestPartialSuggestions: string[];
}

export type TargetGpaKind = 'idle' | 'invalid' | 'achievable' | 'already_safe' | 'unreachable';

export interface TargetGpaPlanInput {
  countedCredits: number;
  weightedGpa: number | null;
  /** 可选未舍入的学分绩点总和，优先于 countedCredits * weightedGpa 以消除二次舍入偏差。 */
  rawGpaSum?: number;
  targetGpaText: string;
  remainingCreditsText: string;
}

export interface TargetGpaPlan {
  kind: TargetGpaKind;
  targetGpa: number | null;
  remainingCredits: number | null;
  requiredGpa: number | null;
  requiredScore: number | null;
  maxAchievableGpa: number | null;
  summary: string;
}

export interface GpaCourseItem {
  id: string;
  name: string;
  credits: number;
  scoreText: string;
}

export interface GpaRowResult extends GpaCourseItem {
  score: number | null;
  gpa: number | null;
  invalid: boolean;
  gpaText: string;
}

export interface GpaSummary {
  filledCount: number;
  totalCount: number;
  countedCredits: number;
  totalCredits: number;
  /** 未舍入的学分绩点总和，供目标均绩反推消除舍入偏差。 */
  rawGpaSum: number;
  weightedGpa: number | null;
  weightedAverage: number | null;
  weightedGpaText: string;
  weightedAverageText: string;
  rows: GpaRowResult[];
}

function clampWeek(week: number): number {
  if (!Number.isInteger(week) || week < 1) return 1;
  return Math.min(week, MAX_SLOT_WEEK);
}

/** 构造某教学周的 30 位忙碌位掩码：bit = (weekday - 1) * 6 + (slot - 1)，1 表示有课。 */
export function encodeBusyMask(courses: Course[], week: number): number {
  const safeWeek = clampWeek(week);
  const inWeek = coursesForWeek(courses, safeWeek);
  let mask = 0;
  for (const course of inWeek) {
    if (course.weekday < 1 || course.weekday > 5) continue;
    for (const range of course.sectionRanges) {
      const start = Math.max(1, Math.min(12, range.start));
      const end = Math.max(start, Math.min(12, range.end));
      const firstSlot = Math.ceil(start / 2);
      const lastSlot = Math.ceil(end / 2);
      for (let slot = firstSlot; slot <= lastSlot; slot += 1) {
        const bit = (course.weekday - 1) * 6 + (slot - 1);
        mask = (mask | (1 << bit)) >>> 0;
      }
    }
  }
  return (mask & VALID_30BIT_MASK) >>> 0;
}

/** 生成不含课名、教师与教室的隐私安全空档口令（如 LN-W14-0B4E2180）。 */
export function encodeSlotCode(courses: Course[], week: number): string {
  const safeWeek = clampWeek(week);
  const mask = encodeBusyMask(courses, safeWeek);
  return `LN-W${String(safeWeek).padStart(2, '0')}-${mask.toString(16).toUpperCase().padStart(8, '0')}`;
}

/** 解析队友粘贴的口令；容忍聊天前后附带文字，严格校验周次与 30 位掩码范围。 */
export function decodeSlotCode(raw: string): DecodedSlotCode {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, error: '请先粘贴同学的空档口令（格式如 LN-W14-0B4E2180）' };
  }
  if ((raw.match(/LN-W/gi) ?? []).length > 1) {
    return { ok: false, error: '每次只能加入一条口令，请分别粘贴' };
  }
  const match = CODE_PATTERN.exec(raw);
  if (match === null) {
    return { ok: false, error: '未识别到有效口令，请确认包含 LN-W周次-8位十六进制编码' };
  }
  const week = Number(match[1]);
  if (!Number.isInteger(week) || week < 1 || week > MAX_SLOT_WEEK) {
    return { ok: false, error: `口令周次需在 1–${MAX_SLOT_WEEK} 周之间` };
  }
  const mask = Number.parseInt(match[2], 16) >>> 0;
  if ((mask & (~VALID_30BIT_MASK >>> 0)) !== 0) {
    return { ok: false, error: '口令校验位异常，请让同学重新复制空档口令' };
  }
  const canonical = `LN-W${String(week).padStart(2, '0')}-${mask.toString(16).toUpperCase().padStart(8, '0')}`;
  return { ok: true, week, mask, code: canonical };
}

/** 清洗队友备注名：去首尾空白并截断至 8 字，空串回退为「队友 N」。 */
export function normalizePeerAlias(raw: string, fallbackIndex: number): string {
  const safeIndex = Number.isInteger(fallbackIndex) && fallbackIndex >= 1 ? fallbackIndex : 1;
  if (typeof raw !== 'string') return `队友 ${safeIndex}`;
  const trimmed = raw.trim().replace(/\s+/gu, ' ');
  if (trimmed === '') return `队友 ${safeIndex}`;
  return Array.from(trimmed).slice(0, MAX_PEER_ALIAS_LENGTH).join('');
}

/** 汇总多位同学的忙碌掩码，输出 6×5 共同空闲与人数热力网格、全员/次优时段建议。 */
export function computeCommonFreeGrid(masks: number[]): CommonFreeGrid {
  const normalizedMasks = masks.map((mask) => ((mask >>> 0) & VALID_30BIT_MASK) >>> 0);
  const totalParticipants = normalizedMasks.length;

  const rawRows: FreeSlotRow[] = [];
  let freeCount = 0;
  let freeDaytimeCount = 0;
  let bestPartialCount = 0;

  for (let slot = 1; slot <= 6; slot += 1) {
    const cells: FreeSlotCell[] = [];
    for (let weekday = 1; weekday <= 5; weekday += 1) {
      const bit = (weekday - 1) * 6 + (slot - 1);
      let cellFreeCount = 0;
      for (const mask of normalizedMasks) {
        if (((mask >>> bit) & 1) === 0) cellFreeCount += 1;
      }
      const free = totalParticipants === 0 ? true : cellFreeCount === totalParticipants;
      if (free) {
        freeCount += 1;
        if (slot <= 4) freeDaytimeCount += 1;
      } else if (totalParticipants > 1 && cellFreeCount > bestPartialCount) {
        bestPartialCount = cellFreeCount;
      }
      cells.push({
        weekday,
        slot,
        free,
        freeCount: cellFreeCount,
        totalCount: totalParticipants,
        bestPartial: false,
      });
    }
    rawRows.push({ slot, label: TOOL_SLOT_LABELS[slot - 1], cells });
  }

  // 仅当多人比对且存在至少 2 人空闲时标出最多人空闲的次优格
  const markPartialThreshold = totalParticipants >= 3 && bestPartialCount >= 2 ? bestPartialCount : 0;
  const rows: FreeSlotRow[] = rawRows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => ({
      ...cell,
      bestPartial: !cell.free && markPartialThreshold > 0 && cell.freeCount === markPartialThreshold,
    })),
  }));

  // 按星期顺序整理可读建议，方便直接发微信群约自习。
  const suggestions: string[] = [];
  const bestPartialSuggestions: string[] = [];
  for (let weekday = 1; weekday <= 5; weekday += 1) {
    const freeSlots: string[] = [];
    const partialSlots: string[] = [];
    for (let slot = 1; slot <= 6; slot += 1) {
      const cell = rows[slot - 1].cells[weekday - 1];
      if (cell.free) freeSlots.push(`${TOOL_SLOT_LABELS[slot - 1]}节`);
      else if (cell.bestPartial) partialSlots.push(`${TOOL_SLOT_LABELS[slot - 1]}节`);
    }
    if (freeSlots.length > 0) {
      suggestions.push(`${TOOL_WEEKDAYS[weekday - 1]} ${freeSlots.join('、')}`);
    }
    if (partialSlots.length > 0) {
      bestPartialSuggestions.push(`${TOOL_WEEKDAYS[weekday - 1]} ${partialSlots.join('、')}`);
    }
  }

  return {
    rows,
    freeCount,
    freeDaytimeCount,
    suggestions,
    totalParticipants,
    bestPartialCount: markPartialThreshold,
    bestPartialSuggestions,
  };
}

/** 生成可一键复制到微信群的约自习/小组排期建议（全员撞课时附最多人空闲候选）。 */
export function buildStudyInviteText(week: number, participantCount: number, grid: CommonFreeGrid): string {
  const safeWeek = clampWeek(week);
  if (grid.freeCount === 0) {
    if (grid.bestPartialCount > 0 && grid.bestPartialSuggestions.length > 0) {
      return [
        `岭南小栈 · 第 ${safeWeek} 周 ${participantCount} 人暂无全员共同空档`,
        `最多人空闲候选（${grid.bestPartialCount}/${participantCount} 人有空）：`,
        ...grid.bestPartialSuggestions.map((line) => `· ${line}`),
        '仅按课表空档位掩码比对，不含课程名与教室信息。',
      ].join('\n');
    }
    return `第 ${safeWeek} 周 ${participantCount} 人暂无周一至周五共同空档，建议改约周末或拆分小组。`;
  }
  return [
    `岭南小栈 · 第 ${safeWeek} 周 ${participantCount} 人共同空档（共 ${grid.freeCount} 个大节）`,
    ...grid.suggestions.map((line) => `· ${line}`),
    '仅按课表空档位掩码比对，不含课程名与教室信息。',
  ].join('\n');
}

/** 统计某教学周周六/周日的去重课程数，在 30 位周一至周五口令之外诚实提示周末课。 */
export function countWeekendCourses(courses: Course[], week: number): number {
  const safeWeek = clampWeek(week);
  const inWeek = coursesForWeek(courses, safeWeek);
  const names = new Set<string>();
  for (const course of inWeek) {
    if (course.weekday === 6 || course.weekday === 7) {
      names.add(course.name.trim() || course.id);
    }
  }
  return names.size;
}

/** 提取首个共同空档文案，供一键跳转到专注计时页作为主题预填。 */
export function firstFreeSlotTopic(grid: CommonFreeGrid, participantCount: number): string {
  for (let weekday = 1; weekday <= 5; weekday += 1) {
    for (const row of grid.rows) {
      const cell = row.cells[weekday - 1];
      if (cell !== undefined && cell.free) {
        const prefix = participantCount > 1 ? `${participantCount}人` : '';
        return `${TOOL_WEEKDAYS[weekday - 1]} ${row.label} 节${prefix}共同空档约自习`;
      }
    }
  }
  return '共同空档约自习';
}

/** 解析课表里的学分字符串（如 "4.0"、"3.5学分"），无效或 <= 0 返回 null。 */
export function parseCredits(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const match = /(\d+(?:\.\d+)?)/.exec(raw.trim());
  if (match === null) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0 || value > 30) return null;
  return Math.round(value * 100) / 100;
}

/**
 * 从已导入课表里提取用于绩点试算的去重课程列表。
 * 同一门课一周排多次时只计一次学分，避免重复累加。
 */
export function dedupeCoursesForGpa(courses: Course[]): GpaCourseItem[] {
  const seen = new Set<string>();
  const items: GpaCourseItem[] = [];
  for (const course of courses) {
    const name = typeof course.name === 'string' ? course.name.trim() : '';
    if (name === '') continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    const credits = parseCredits(course.credits);
    if (credits === null) continue;
    seen.add(key);
    items.push({ id: course.id || `gpa-${items.length + 1}`, name, credits, scoreText: '' });
  }
  return items;
}

/** 常见 5.0 制参考换算：60 分起 1.0，每高 10 分 +1.0；不及格 0；非法返回 null。 */
export function scoreToGpa5(score: number): number | null {
  if (!Number.isFinite(score) || score < 0 || score > 100) return null;
  if (score < 60) return 0;
  return Math.round(((score - 50) / 10) * 100) / 100;
}

/** 本机纯内存加权绩点与加权平均分试算。 */
export function calculateGpaSummary(
  items: Array<{ id?: string; name: string; credits: number; scoreText: string }>,
): GpaSummary {
  let filledCount = 0;
  let countedCredits = 0;
  let totalCredits = 0;
  let gpaSum = 0;
  let scoreSum = 0;

  const rows: GpaRowResult[] = items.map((item, index) => {
    const credits = Number.isFinite(item.credits) && item.credits > 0 ? Math.round(item.credits * 100) / 100 : 0;
    totalCredits += credits;
    const trimmed = typeof item.scoreText === 'string' ? item.scoreText.trim() : '';
    if (trimmed === '') {
      return {
        id: item.id || `row-${index + 1}`,
        name: item.name,
        credits,
        scoreText: '',
        score: null,
        gpa: null,
        invalid: false,
        gpaText: '待填成绩',
      };
    }
    const parsed = Number(trimmed);
    const gpa = scoreToGpa5(parsed);
    if (gpa === null || credits <= 0) {
      return {
        id: item.id || `row-${index + 1}`,
        name: item.name,
        credits,
        scoreText: item.scoreText,
        score: null,
        gpa: null,
        invalid: true,
        gpaText: '请填 0–100 分',
      };
    }
    filledCount += 1;
    countedCredits += credits;
    gpaSum += gpa * credits;
    scoreSum += parsed * credits;
    return {
      id: item.id || `row-${index + 1}`,
      name: item.name,
      credits,
      scoreText: item.scoreText,
      score: parsed,
      gpa,
      invalid: false,
      gpaText: `绩点 ${gpa.toFixed(1)}`,
    };
  });

  const roundedCounted = Math.round(countedCredits * 100) / 100;
  const roundedTotal = Math.round(totalCredits * 100) / 100;
  const weightedGpa = countedCredits > 0 ? Math.round((gpaSum / countedCredits) * 100) / 100 : null;
  const weightedAverage = countedCredits > 0 ? Math.round((scoreSum / countedCredits) * 10) / 10 : null;

  return {
    filledCount,
    totalCount: items.length,
    countedCredits: roundedCounted,
    totalCredits: roundedTotal,
    rawGpaSum: gpaSum,
    weightedGpa,
    weightedAverage,
    weightedGpaText: weightedGpa === null ? '—' : weightedGpa.toFixed(2),
    weightedAverageText: weightedAverage === null ? '' : `平均 ${weightedAverage.toFixed(1)} 分`,
    rows,
  };
}

/** 5.0 制参考绩点折合百分制参考分：gpa = (score - 50) / 10 => score = gpa * 10 + 50。 */
function gpa5ToRefScore(gpa: number): number {
  if (gpa <= 0) return 60;
  const raw = Math.max(60, Math.min(100, gpa * 10 + 50));
  return Math.ceil((raw - 1e-9) * 10) / 10;
}

/**
 * 目标均绩反推（纯内存参考）：根据已修学分与当前均绩，反推剩余未出分学分平均需要达到的绩点。
 */
export function calculateTargetGpaPlan(input: TargetGpaPlanInput): TargetGpaPlan {
  const targetRaw = typeof input.targetGpaText === 'string' ? input.targetGpaText.trim() : '';
  const remainRaw = typeof input.remainingCreditsText === 'string' ? input.remainingCreditsText.trim() : '';
  if (targetRaw === '' && remainRaw === '') {
    return {
      kind: 'idle',
      targetGpa: null,
      remainingCredits: null,
      requiredGpa: null,
      requiredScore: null,
      maxAchievableGpa: null,
      summary: '填入目标均绩与剩余未出分学分，实时估算剩余课程平均所需绩点。',
    };
  }
  if (targetRaw === '') {
    return {
      kind: 'idle',
      targetGpa: null,
      remainingCredits: null,
      requiredGpa: null,
      requiredScore: null,
      maxAchievableGpa: null,
      summary: '请填写目标加权均绩（如 3.80）。',
    };
  }
  const targetGpa = Number(targetRaw);
  if (!Number.isFinite(targetGpa) || targetGpa <= 0 || targetGpa > 5) {
    return {
      kind: 'invalid',
      targetGpa: null,
      remainingCredits: null,
      requiredGpa: null,
      requiredScore: null,
      maxAchievableGpa: null,
      summary: '目标均绩需在 0.01 – 5.00 之间。',
    };
  }
  const remainingCredits = Number(remainRaw);
  if (remainRaw === '' || !Number.isFinite(remainingCredits) || remainingCredits <= 0 || remainingCredits > 300) {
    return {
      kind: 'invalid',
      targetGpa,
      remainingCredits: null,
      requiredGpa: null,
      requiredScore: null,
      maxAchievableGpa: null,
      summary: '请填写大于 0 的剩余未出分学分（最多 300）。',
    };
  }

  const countedCredits = Number.isFinite(input.countedCredits) && input.countedCredits > 0 ? input.countedCredits : 0;
  const hasRawSum = typeof input.rawGpaSum === 'number' && Number.isFinite(input.rawGpaSum) && input.rawGpaSum >= 0;
  const currentPoints = countedCredits > 0
    ? (hasRawSum
      ? (input.rawGpaSum as number)
      : (input.weightedGpa !== null && Number.isFinite(input.weightedGpa) ? countedCredits * input.weightedGpa : 0))
    : 0;
  const totalCredits = countedCredits + remainingCredits;
  const maxAchievableGpa = Math.floor((((currentPoints + remainingCredits * 5) / totalCredits) + 1e-9) * 100) / 100;
  const exactRequired = (targetGpa * totalCredits - currentPoints) / remainingCredits;

  if (exactRequired > 5 + 1e-9) {
    const requiredGpa = Math.ceil((exactRequired - 1e-9) * 100) / 100;
    return {
      kind: 'unreachable',
      targetGpa,
      remainingCredits,
      requiredGpa,
      requiredScore: null,
      maxAchievableGpa,
      summary: `即使剩余 ${remainingCredits} 学分全满绩 5.00，最高可达均绩为 ${maxAchievableGpa.toFixed(2)}，暂达不到 ${targetGpa.toFixed(2)}。`,
    };
  }
  if (exactRequired <= 1.0) {
    const requiredGpa = Math.max(0, Math.ceil((exactRequired - 1e-9) * 100) / 100);
    return {
      kind: 'already_safe',
      targetGpa,
      remainingCredits,
      requiredGpa,
      requiredScore: 60,
      maxAchievableGpa,
      summary: `当前基础较稳，剩余 ${remainingCredits} 学分全部及格（60 分 / 1.00 绩点以上）即可稳达 ${targetGpa.toFixed(2)} 目标均绩。`,
    };
  }
  const requiredGpa = Math.min(5, Math.ceil((exactRequired - 1e-9) * 100) / 100);
  const requiredScore = gpa5ToRefScore(requiredGpa);
  return {
    kind: 'achievable',
    targetGpa,
    remainingCredits,
    requiredGpa,
    requiredScore,
    maxAchievableGpa,
    summary: `剩余 ${remainingCredits} 学分平均需达到 ${requiredGpa.toFixed(2)} 绩点（约 ${requiredScore.toFixed(1)} 分）即可达成 ${targetGpa.toFixed(2)} 目标均绩。`,
  };
}
