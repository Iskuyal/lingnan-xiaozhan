/**
 * 考试周考场速记卡（纯本机存储 `exam-cards/v1`，不改动冻结的 `goal-days/v1` 结构）。
 *
 * 边界：
 * - 所有考试科目、日期时段、考场教室与座位号均由学生本人手录，不代表学校官方发布；
 * - 排序规则：未结束（今天及未来）按日期升序、起始时间升序排列；已结束排在下方按日期降序；
 * - 坏条目逐条过滤，绝不因单条脏数据导致目标日页崩溃。
 */
import { diffDays, isValidDate, shanghaiToday } from '../../services/dates/index';

export const EXAM_CARDS_STORAGE_KEY = 'exam-cards/v1';
export const MAX_EXAM_CARDS = 50;

export interface ExamCard {
  id: string;
  subject: string;
  /** 'YYYY-MM-DD' */
  date: string;
  /** 例如 '09:00-11:00'，可留空 */
  timeSlot: string;
  room: string;
  seat: string;
  createdAt: number;
  updatedAt: number;
}

export interface ExamInput {
  subject: string;
  date: string;
  timeSlot: string;
  room: string;
  seat: string;
}

export interface ExamRow extends ExamCard {
  kind: 'today' | 'upcoming' | 'ended';
  days: number;
  badge: string;
}

export interface ExamView {
  nextExam: ExamRow | null;
  upcoming: ExamRow[];
  ended: ExamRow[];
  total: number;
}

let examSeq = 0;

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

function nextExamId(now: number): string {
  examSeq += 1;
  return `exam-${now.toString(36)}-${examSeq.toString(36)}`;
}

/** 提取时段起始分钟用于同日排序；未填或非标准格式排在当天末尾。 */
function startMinutesOf(timeSlot: string): number {
  const match = timeSlot.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (!match) return 24 * 60 + 1;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return 24 * 60 + 1;
  return h * 60 + m;
}

export function validateExamInput(input: ExamInput): string {
  const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  const room = typeof input.room === 'string' ? input.room.trim() : '';
  if (subject.length === 0) return '请填写考试科目名称';
  if (subject.length > 32) return '考试科目最多 32 个字';
  if (!isValidDate(date)) return '请选择有效的考试日期';
  if (room.length === 0) return '请填写考场教室';
  if (room.length > 32) return '考场教室最多 32 个字';
  return '';
}

export function normalizeExamCards(raw: unknown): ExamCard[] {
  if (!Array.isArray(raw)) return [];
  const rows: ExamCard[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const src = item as Record<string, unknown>;
    const subject = typeof src.subject === 'string' ? src.subject.trim().slice(0, 32) : '';
    const date = typeof src.date === 'string' ? src.date.trim() : '';
    const room = typeof src.room === 'string' ? src.room.trim().slice(0, 32) : '';
    if (subject === '' || !isValidDate(date) || room === '') continue;
    const timeSlot = typeof src.timeSlot === 'string' ? src.timeSlot.trim().slice(0, 24) : '';
    const seat = typeof src.seat === 'string' ? src.seat.trim().slice(0, 16) : '';
    const createdAt = typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) ? src.createdAt : 0;
    const updatedAt = typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : createdAt;
    const id = typeof src.id === 'string' && src.id.trim() !== '' ? src.id.trim().slice(0, 64) : `exam-${date}-${rows.length}`;
    rows.push({ id, subject, date, timeSlot, room, seat, createdAt, updatedAt });
  }
  return rows.slice(0, MAX_EXAM_CARDS);
}

export function loadExamCards(): ExamCard[] {
  if (!storageAvailable()) return [];
  let raw: unknown;
  try {
    raw = wx.getStorageSync(EXAM_CARDS_STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw === '' || raw === null || raw === undefined) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return normalizeExamCards(parsed);
}

function saveExamCards(cards: ExamCard[]): void {
  if (!storageAvailable()) throw new Error('当前环境无法保存考场速记卡');
  try {
    wx.setStorageSync(EXAM_CARDS_STORAGE_KEY, JSON.stringify(cards.slice(0, MAX_EXAM_CARDS)));
  } catch {
    throw new Error('保存失败：本机存储不可写');
  }
}

export function addExamCard(input: ExamInput, now: number = Date.now()): ExamCard {
  const err = validateExamInput(input);
  if (err !== '') throw new Error(err);
  const current = loadExamCards();
  if (current.length >= MAX_EXAM_CARDS) {
    throw new Error(`最多保存 ${MAX_EXAM_CARDS} 场考试，请先删除已结束场次`);
  }
  const card: ExamCard = {
    id: nextExamId(now),
    subject: input.subject.trim().slice(0, 32),
    date: input.date.trim(),
    timeSlot: typeof input.timeSlot === 'string' ? input.timeSlot.trim().slice(0, 24) : '',
    room: input.room.trim().slice(0, 32),
    seat: typeof input.seat === 'string' ? input.seat.trim().slice(0, 16) : '',
    createdAt: now,
    updatedAt: now,
  };
  saveExamCards([...current, card]);
  return card;
}

export function removeExamCard(id: string): boolean {
  const current = loadExamCards();
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return false;
  saveExamCards(next);
  return true;
}

export function buildExamView(cards: readonly ExamCard[], todayText: string = shanghaiToday()): ExamView {
  const upcoming: ExamRow[] = [];
  const ended: ExamRow[] = [];
  for (const card of cards) {
    const diff = diffDays(todayText, card.date);
    if (diff === null) continue;
    if (diff === 0) {
      upcoming.push({ ...card, kind: 'today', days: 0, badge: '今天开考' });
    } else if (diff > 0) {
      upcoming.push({ ...card, kind: 'upcoming', days: diff, badge: `${diff} 天后` });
    } else {
      ended.push({ ...card, kind: 'ended', days: -diff, badge: '已结束' });
    }
  }
  upcoming.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const ma = startMinutesOf(a.timeSlot);
    const mb = startMinutesOf(b.timeSlot);
    if (ma !== mb) return ma - mb;
    return a.createdAt - b.createdAt;
  });
  ended.sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    return startMinutesOf(b.timeSlot) - startMinutesOf(a.timeSlot);
  });
  return {
    nextExam: upcoming.length > 0 ? upcoming[0] : null,
    upcoming,
    ended,
    total: upcoming.length + ended.length,
  };
}
