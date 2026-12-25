import { MAX_GOALS, normalizeGoal } from './goals/index';
import { mergeSavedPlans, normalizePlan } from './goals/plan';
import { MAX_HISTORY_RECORDS, normalizeFocusHistory } from './goals/focus';
import { MAX_DEFENSE_HISTORY, normalizeItem } from './defense/history';
import { MAX_EXAM_CARDS, normalizeExamCards } from '../pages/goals/exams';
import { MAX_COURSE_TODOS } from './timetable/notes';
import { CLASS_NOTES_STORAGE_KEY, MAX_CLASS_NOTES, normalizeClassNotes } from './study/notes';
import { HABITS_STORAGE_KEY, MAX_HABITS, normalizeHabits } from './study/habits';
import { QUADRANT_STORAGE_KEY, isQuadrantKey, normalizeQuadrantMap } from './study/quadrants';
import { AI_PRIVACY_STORAGE_KEY, normalizeAiPrivacyPrefs } from './ai-privacy';
import { decryptBackupText, encryptBackupText, isEncryptedBackupText } from './crypto';

/**
 * 本机数据一键备份与换机恢复（纯客户端，0 云端上传，不触碰云端课表）。
 *
 * 白名单键（全部核实自仓库源码，明确排除临时导航纸条、示例课表开关、检索缓存、回收站与一次性提示标记）：
 * - 业务数据 9 键：goal-days/v1、study-plan/v1、study-focus/v1、defense-history/v1、exam-cards/v1、
 *   ln_timetable_course_notes_v1、course-class-notes/v1、study-habits/v1、todo-quadrants/v1
 * - 本机偏好 3 键：campus-pref/v1、ui-lite-mode/v1、ai-privacy-prefs/v1
 *
 * 加密增强：支持可选口令加密封套（`ln-enc-v1`，PBKDF2-HMAC-SHA256 + CTR + HMAC-SHA256），
 * 同时保持明文 v1 JSON 100% 向后兼容；写入前对全部白名单键拍照，失败时原子回滚并回读核验。
 */
export const BACKUP_SCHEMA_VERSION = 1;

export const BACKUP_ALLOWED_KEYS = [
  'goal-days/v1',
  'study-plan/v1',
  'study-focus/v1',
  'defense-history/v1',
  'exam-cards/v1',
  'ln_timetable_course_notes_v1',
  CLASS_NOTES_STORAGE_KEY,
  HABITS_STORAGE_KEY,
  QUADRANT_STORAGE_KEY,
  'campus-pref/v1',
  'ui-lite-mode/v1',
  AI_PRIVACY_STORAGE_KEY,
] as const;

export type BackupKey = (typeof BACKUP_ALLOWED_KEYS)[number];
export type BackupRestoreMode = 'merge' | 'overwrite';

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  checksum: string;
  data: Partial<Record<BackupKey, string>>;
}

export interface BackupPreview {
  goals: number;
  hasStudyPlan: boolean;
  focusSessions: number;
  defenseHistory: number;
  examCards: number;
  courseNotes: number;
  classNotes: number;
  habits: number;
  quadrants: number;
  prefsCount: number;
  totalItems: number;
}

export type BackupParseResult =
  | { ok: true; payload: BackupPayload; preview: BackupPreview; ignoredKeys: string[]; encrypted?: boolean }
  | { ok: false; error: string; needsPassphrase?: boolean };

export type BackupApplyResult =
  | { ok: true; preview: BackupPreview; mode: BackupRestoreMode; conflicts: number; before: number; fingerprint: string }
  | { ok: false; error: string; retryRollback?: () => boolean };

const ALLOWED_SET = new Set<string>(BACKUP_ALLOWED_KEYS);
const ARRAY_LIMITS: Record<string, { label: string; timeField: string; max: number }> = {
  'goal-days/v1': { label: '目标日', timeField: 'updatedAt', max: MAX_GOALS },
  'study-focus/v1': { label: '专注记录', timeField: 'finishedAt', max: MAX_HISTORY_RECORDS },
  'defense-history/v1': { label: '答辩复盘', timeField: 'savedAt', max: MAX_DEFENSE_HISTORY },
  'exam-cards/v1': { label: '考场卡', timeField: 'updatedAt', max: MAX_EXAM_CARDS },
  [CLASS_NOTES_STORAGE_KEY]: { label: '课堂笔记', timeField: 'updatedAt', max: MAX_CLASS_NOTES },
  [HABITS_STORAGE_KEY]: { label: '习惯打卡', timeField: 'updatedAt', max: MAX_HABITS },
};

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function storageAvailable(): boolean {
  return typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function';
}

function storedString(raw: unknown): string | null {
  if (raw === '' || raw === null || raw === undefined) return null;
  return typeof raw === 'string' ? raw : JSON.stringify(raw);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

/** 轻量 32 位 FNV-1a 校验码（UTF-16 码元序列，覆盖规范化排序后的 data JSON）。 */
export function computeBackupChecksum(data: Record<string, unknown>): string {
  const text = canonicalJson(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function parseJsonArray(raw: string | undefined): Record<string, unknown>[] | null {
  if (raw === undefined) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const rows: Record<string, unknown>[] = [];
    for (const item of parsed) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        rows.push(item as Record<string, unknown>);
      } else return null;
    }
    return rows;
  } catch {
    return null;
  }
}

function parseJsonObject(raw: string | undefined): Record<string, unknown> | null | 'invalid' {
  if (raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return 'invalid';
    return parsed as Record<string, unknown>;
  } catch {
    return 'invalid';
  }
}

function previewOf(data: Partial<Record<BackupKey, string>>): BackupPreview {
  const goals = (parseJsonArray(data['goal-days/v1']) ?? []).length;
  const planObj = parseJsonObject(data['study-plan/v1']);
  const hasStudyPlan = planObj !== null && planObj !== 'invalid';
  const focusSessions = (parseJsonArray(data['study-focus/v1']) ?? []).length;
  const defenseHistory = (parseJsonArray(data['defense-history/v1']) ?? []).length;
  const examCards = (parseJsonArray(data['exam-cards/v1']) ?? []).length;
  const notesObj = parseJsonObject(data['ln_timetable_course_notes_v1']);
  const courseNotes = notesObj !== null && notesObj !== 'invalid'
    ? Object.keys(notesObj).filter((k) => k.trim() !== '').length
    : 0;
  const classNotes = (parseJsonArray(data[CLASS_NOTES_STORAGE_KEY]) ?? []).length;
  const habits = (parseJsonArray(data[HABITS_STORAGE_KEY]) ?? []).length;
  const quadObj = parseJsonObject(data[QUADRANT_STORAGE_KEY]);
  const quadrants = quadObj !== null && quadObj !== 'invalid' ? Object.keys(quadObj).length : 0;
  let prefsCount = 0;
  if (data['campus-pref/v1'] === 'guangzhou' || data['campus-pref/v1'] === 'qingyuan') prefsCount += 1;
  if (data['ui-lite-mode/v1'] === '1') prefsCount += 1;
  const privacyObj = parseJsonObject(data[AI_PRIVACY_STORAGE_KEY]);
  if (privacyObj !== null && privacyObj !== 'invalid' && normalizeAiPrivacyPrefs(privacyObj) !== null) prefsCount += 1;
  return {
    goals,
    hasStudyPlan,
    focusSessions,
    defenseHistory,
    examCards,
    courseNotes,
    classNotes,
    habits,
    quadrants,
    prefsCount,
    totalItems: goals
      + (hasStudyPlan ? 1 : 0)
      + focusSessions
      + defenseHistory
      + examCards
      + courseNotes
      + classNotes
      + habits
      + quadrants
      + prefsCount,
  };
}

function collectCurrentData(): Partial<Record<BackupKey, string>> {
  const data: Partial<Record<BackupKey, string>> = {};
  for (const key of BACKUP_ALLOWED_KEYS) {
    let value: string | null;
    try {
      value = storedString(wx.getStorageSync(key));
    } catch {
      throw new Error('读取本机数据失败，未生成备份，请稍后重试');
    }
    if (value !== null) data[key] = value;
  }
  return data;
}

/** 统计当前本机白名单键的条目数量，供备份抽屉实时展示。 */
export function getLocalBackupStats(): BackupPreview {
  return previewOf(collectCurrentData());
}

/** 导出当前本机白名单数据为带版本、时间戳与校验码的 JSON 字符串。 */
export function exportLocalBackup(nowMs: number = Date.now()): string {
  const data = collectCurrentData();
  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date(nowMs).toISOString(),
    checksum: computeBackupChecksum(data as Record<string, unknown>),
    data,
  };
  const text = JSON.stringify(payload);
  const checked = parseAndValidateBackup(text);
  if (!checked.ok) throw new Error(checked.error);
  return text;
}

/** 可选口令认证加密导出：先构造并校验标准 v1 JSON，再封装为 `ln-enc-v1` 密文。 */
export function exportEncryptedBackup(passphrase: string, nowMs: number = Date.now()): string {
  const plain = exportLocalBackup(nowMs);
  return encryptBackupText(plain, passphrase);
}

export function isEncryptedBackup(raw: string): boolean {
  return isEncryptedBackupText(raw);
}

/** 严格校验备份文本：自动识别口令加密包，校验格式、版本、校验码、字段白名单与单键数据结构。 */
export function parseAndValidateBackup(raw: string, passphrase = ''): BackupParseResult {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, error: '请先粘贴备份 JSON 文本' };
  }
  let plain = raw.trim();
  let encrypted = false;
  if (isEncryptedBackupText(plain)) {
    encrypted = true;
    if (passphrase.trim() === '') {
      return { ok: false, error: '检测到口令加密备份，请先输入解密口令再校验预览', needsPassphrase: true };
    }
    const dec = decryptBackupText(plain, passphrase);
    if (!dec.ok) return { ok: false, error: dec.error, needsPassphrase: true };
    plain = dec.plain;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(plain);
  } catch {
    return { ok: false, error: '备份文本不是合法的 JSON 格式，请检查是否复制完整' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份根节点必须是 JSON 对象' };
  }
  const root = parsed as Record<string, unknown>;
  if (root.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return { ok: false, error: `备份版本不兼容（当前仅支持版本 ${BACKUP_SCHEMA_VERSION}）` };
  }
  if (typeof root.exportedAt !== 'string' || root.exportedAt.trim() === '') {
    return { ok: false, error: '备份缺少导出时间 exportedAt' };
  }
  if (typeof root.checksum !== 'string' || root.checksum.trim() === '') {
    return { ok: false, error: '备份缺少完整性校验码 checksum' };
  }
  if (root.data === null || typeof root.data !== 'object' || Array.isArray(root.data)) {
    return { ok: false, error: '备份缺少合法的 data 对象' };
  }
  const rawData = root.data as Record<string, unknown>;
  const expectedChecksum = computeBackupChecksum(rawData);
  if (root.checksum !== expectedChecksum) {
    return { ok: false, error: '备份校验码不匹配，内容可能被修改或复制不完整' };
  }

  const cleanData: Partial<Record<BackupKey, string>> = {};
  const ignoredKeys: string[] = [];
  for (const key of Object.keys(rawData)) {
    if (!hasOwn(rawData, key)) continue;
    if (!ALLOWED_SET.has(key)) {
      ignoredKeys.push(key);
      continue;
    }
    const val = rawData[key];
    if (typeof val !== 'string') {
      return { ok: false, error: `字段 ${key} 的值格式不合法` };
    }
    const typedKey = key as BackupKey;
    if (hasOwn(ARRAY_LIMITS, typedKey)) {
      const rows = parseJsonArray(val);
      if (rows === null) {
        return { ok: false, error: `字段 ${typedKey} 不是合法的记录列表` };
      }
      const { label, max } = ARRAY_LIMITS[typedKey];
      if (rows.length > max) return { ok: false, error: `${label}共 ${rows.length} 条，超过上限 ${max} 条。未写入。` };
      const ids = new Set<string>();
      for (const row of rows) {
        const valid = typedKey === 'goal-days/v1' ? normalizeGoal(row) !== null
          : typedKey === 'study-focus/v1' ? normalizeFocusHistory([row]).length === 1
          : typedKey === 'exam-cards/v1' ? normalizeExamCards([row]).length === 1
          : typedKey === CLASS_NOTES_STORAGE_KEY ? normalizeClassNotes([row]).length === 1
          : typedKey === HABITS_STORAGE_KEY ? normalizeHabits([row]).length === 1
          : normalizeItem(row) !== null;
        if (!valid || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
          return { ok: false, error: `${label}记录无效或编号重复，已停止恢复` };
        }
        ids.add(row.id);
      }
      cleanData[typedKey] = val;
    } else if (typedKey === 'study-plan/v1') {
      if (normalizePlan(parseJsonObject(val)) === null) {
        return { ok: false, error: '学习计划数据格式损坏，无法恢复' };
      }
      cleanData[typedKey] = val;
    } else if (typedKey === 'ln_timetable_course_notes_v1') {
      if (parseJsonObject(val) === 'invalid') {
        return { ok: false, error: '课程随手记数据格式损坏，无法恢复' };
      }
      cleanData[typedKey] = val;
    } else if (typedKey === QUADRANT_STORAGE_KEY) {
      const parsedObj = parseJsonObject(val);
      if (parsedObj === null || parsedObj === 'invalid' || normalizeQuadrantMap(parsedObj) === null) {
        return { ok: false, error: '四象限分类数据格式损坏，无法恢复' };
      }
      cleanData[typedKey] = val;
    } else if (typedKey === AI_PRIVACY_STORAGE_KEY) {
      const parsedObj = parseJsonObject(val);
      if (parsedObj === null || parsedObj === 'invalid' || normalizeAiPrivacyPrefs(parsedObj) === null) {
        return { ok: false, error: 'AI 隐私偏好格式损坏，无法恢复' };
      }
      cleanData[typedKey] = val;
    } else if (typedKey === 'campus-pref/v1') {
      if (val !== 'guangzhou' && val !== 'qingyuan') {
        return { ok: false, error: '校区偏好值不合法，仅支持 guangzhou 或 qingyuan' };
      }
      cleanData[typedKey] = val;
    } else if (typedKey === 'ui-lite-mode/v1') {
      if (val !== '1') {
        return { ok: false, error: '省电流畅模式偏好值不合法' };
      }
      cleanData[typedKey] = val;
    }
  }

  const payload: BackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: root.exportedAt,
    checksum: computeBackupChecksum(cleanData as Record<string, unknown>),
    data: cleanData,
  };
  return { ok: true, payload, preview: previewOf(cleanData), ignoredKeys, encrypted };
}

function mergeArrayJson(
  existingRaw: string | null,
  incomingRaw: string,
  timeField: string,
  mergeHabitLogs = false,
): string {
  const existing = existingRaw === null ? [] : (parseJsonArray(existingRaw) ?? []);
  const incoming = parseJsonArray(incomingRaw) ?? [];
  const byId = new Map<string, Record<string, unknown>>();
  const anonymous: Record<string, unknown>[] = [];

  for (const item of existing) {
    const id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id : '';
    if (id === '') anonymous.push(item);
    else byId.set(id, item);
  }
  for (const item of incoming) {
    const id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id : '';
    if (id === '') {
      anonymous.push(item);
      continue;
    }
    const prev = byId.get(id);
    if (prev === undefined) {
      byId.set(id, item);
    } else {
      const prevTime = typeof prev[timeField] === 'number' ? (prev[timeField] as number) : 0;
      const nextTime = typeof item[timeField] === 'number' ? (item[timeField] as number) : 0;
      const base = nextTime >= prevTime ? { ...item } : { ...prev };
      if (mergeHabitLogs) {
        const prevLogs = (prev.logs && typeof prev.logs === 'object' && !Array.isArray(prev.logs)) ? (prev.logs as Record<string, unknown>) : {};
        const nextLogs = (item.logs && typeof item.logs === 'object' && !Array.isArray(item.logs)) ? (item.logs as Record<string, unknown>) : {};
        base.logs = { ...prevLogs, ...nextLogs };
      }
      byId.set(id, base);
    }
  }

  const merged = [...byId.values(), ...anonymous];
  if (timeField === 'finishedAt' || timeField === 'savedAt') {
    merged.sort((a, b) => {
      const ta = typeof a[timeField] === 'number' ? (a[timeField] as number) : 0;
      const tb = typeof b[timeField] === 'number' ? (b[timeField] as number) : 0;
      return tb - ta;
    });
  }
  return JSON.stringify(merged);
}

function safeAbsenceCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? Math.min(raw, 99) : 0;
}

function mergeCourseNotesJson(existingRaw: string | null, incomingRaw: string): string {
  const prevParsed = parseJsonObject(existingRaw ?? undefined);
  const nextParsed = parseJsonObject(incomingRaw);
  const prevMap = prevParsed !== null && prevParsed !== 'invalid' ? prevParsed : {};
  const nextMap = nextParsed !== null && nextParsed !== 'invalid' ? nextParsed : {};
  const ids = new Set<string>([...Object.keys(prevMap), ...Object.keys(nextMap)]);
  const merged: Record<string, { absenceCount: number; todos: Record<string, unknown>[] }> = {};
  for (const courseId of ids) {
    if (courseId.trim() === '' || courseId === '__proto__' || courseId === 'constructor' || courseId === 'prototype') continue;
    const prevRec = hasOwn(prevMap, courseId) && prevMap[courseId] !== null && typeof prevMap[courseId] === 'object'
      ? (prevMap[courseId] as { absenceCount?: unknown; todos?: unknown })
      : null;
    const nextRec = hasOwn(nextMap, courseId) && nextMap[courseId] !== null && typeof nextMap[courseId] === 'object'
      ? (nextMap[courseId] as { absenceCount?: unknown; todos?: unknown })
      : null;
    const absenceCount = Math.max(safeAbsenceCount(prevRec?.absenceCount), safeAbsenceCount(nextRec?.absenceCount));
    const byId = new Map<string, Record<string, unknown>>();
    const ingest = (rawTodos: unknown, preferOnTie: boolean) => {
      if (!Array.isArray(rawTodos)) return;
      for (const item of rawTodos) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.id !== 'string' || rec.id.trim() === '' || typeof rec.title !== 'string' || rec.title.trim() === '') continue;
        const old = byId.get(rec.id);
        if (old === undefined) {
          byId.set(rec.id, rec);
          continue;
        }
        const oldDone = old.done === true;
        const newDone = rec.done === true;
        if (newDone && !oldDone) {
          byId.set(rec.id, rec);
        } else if (!newDone && oldDone) {
          continue;
        } else {
          const oldAt = typeof old.createdAt === 'number' && Number.isFinite(old.createdAt) ? old.createdAt : 0;
          const newAt = typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0;
          if (newAt > oldAt || (newAt === oldAt && preferOnTie)) byId.set(rec.id, rec);
        }
      }
    };
    ingest(prevRec?.todos, false);
    ingest(nextRec?.todos, true);
    const todos = [...byId.values()];
    if (absenceCount > 0 || todos.length > 0) {
      merged[courseId] = { absenceCount, todos };
    }
  }
  return JSON.stringify(merged);
}

function mergeQuadrantsJson(existingRaw: string | null, incomingRaw: string): string {
  const prev = parseJsonObject(existingRaw ?? undefined);
  const next = parseJsonObject(incomingRaw);
  const out: Record<string, string> = {};
  if (prev !== null && prev !== 'invalid') {
    for (const k of Object.keys(prev)) {
      if (isQuadrantKey(prev[k])) out[k] = prev[k] as string;
    }
  }
  if (next !== null && next !== 'invalid') {
    for (const k of Object.keys(next)) {
      if (isQuadrantKey(next[k])) out[k] = next[k] as string;
    }
  }
  return JSON.stringify(out);
}

function removeKey(key: BackupKey): void {
  if (typeof wx.removeStorageSync === 'function') {
    wx.removeStorageSync(key);
  } else {
    wx.setStorageSync(key, '');
  }
}

/** 将已校验的备份写入本机（合并或覆盖）；任一键写入失败时自动回滚至导入前快照。 */
export function applyLocalBackup(
  payload: BackupPayload, mode: BackupRestoreMode,
  options: { previewOnly?: boolean; expectedFingerprint?: string } = {},
): BackupApplyResult {
  if (!storageAvailable()) {
    return { ok: false, error: '当前运行环境不支持本机存储写入' };
  }
  if (mode !== 'merge' && mode !== 'overwrite') {
    return { ok: false, error: '不支持的恢复模式' };
  }
  const recheck = parseAndValidateBackup(JSON.stringify(payload));
  if (!recheck.ok) {
    return { ok: false, error: recheck.error };
  }

  const snapshot = new Map<BackupKey, { exists: boolean; raw: unknown }>();
  for (const key of BACKUP_ALLOWED_KEYS) {
    try {
      const raw: unknown = wx.getStorageSync(key);
      snapshot.set(key, { exists: raw !== '' && raw !== null && raw !== undefined, raw });
    } catch {
      return { ok: false, error: '读取导入前本机快照失败，已取消恢复' };
    }
  }

  const current: BackupPayload['data'] = {};
  try {
    for (const [key, entry] of snapshot) {
      if (entry.exists) current[key] = storedString(entry.raw) ?? undefined;
    }
  } catch {
    return { ok: false, error: '本机数据无法读取，已停止恢复' };
  }
  const fingerprint = computeBackupChecksum(current);
  if (options.expectedFingerprint && options.expectedFingerprint !== fingerprint) {
    return { ok: false, error: '本机数据已变化，请重新校验预览' };
  }
  let conflicts = 0;
  const incoming = recheck.payload.data;
  const plan = new Map<BackupKey, string | null>();
  for (const key of BACKUP_ALLOWED_KEYS) {
    const hasIncoming = hasOwn(incoming, key) && incoming[key] !== undefined;
    if (mode === 'overwrite') {
      plan.set(key, hasIncoming ? (incoming[key] as string) : null);
      continue;
    }
    if (!hasIncoming) continue;
    const incomingVal = incoming[key] as string;
    const existingVal = current[key] ?? null;
    if (hasOwn(ARRAY_LIMITS, key)) {
      const cfg = ARRAY_LIMITS[key];
      const previous = parseJsonArray(current[key]);
      if (!previous) return { ok: false, error: '本机记录损坏，已停止合并' };
      const ids = new Set(previous.map(row => row.id).filter(Boolean));
      conflicts += (parseJsonArray(incomingVal) ?? []).filter(row => ids.has(row.id)).length;
      plan.set(key, mergeArrayJson(existingVal, incomingVal, cfg.timeField, key === HABITS_STORAGE_KEY));
    } else if (key === 'study-plan/v1') {
      const previous = normalizePlan(parseJsonObject(existingVal ?? undefined));
      const next = normalizePlan(parseJsonObject(incomingVal));
      if (!next || (existingVal !== null && !previous)) return { ok: false, error: '学习计划损坏，已停止合并' };
      if (previous) conflicts++;
      plan.set(key, previous ? JSON.stringify(mergeSavedPlans(previous, next)) : incomingVal);
    } else if (key === 'ln_timetable_course_notes_v1') {
      if (parseJsonObject(current[key]) === 'invalid') return { ok: false, error: '本机随手记损坏，已停止合并' };
      plan.set(key, mergeCourseNotesJson(existingVal, incomingVal));
    } else if (key === QUADRANT_STORAGE_KEY) {
      if (parseJsonObject(current[key]) === 'invalid') return { ok: false, error: '本机四象限映射损坏，已停止合并' };
      plan.set(key, mergeQuadrantsJson(existingVal, incomingVal));
    } else {
      plan.set(key, incomingVal);
    }
  }

  const after = { ...current };
  for (const [key, value] of plan) {
    if (value === null) { delete after[key]; continue; }
    after[key] = value;
    if (hasOwn(ARRAY_LIMITS, key)) {
      const count = (parseJsonArray(value) ?? []).length;
      const { max, label } = ARRAY_LIMITS[key];
      if (count > max) return { ok: false, error: `${label}恢复后共 ${count} 条，超过上限 ${max} 条。未写入，请先整理记录。` };
    } else if (key === 'ln_timetable_course_notes_v1') {
      for (const note of Object.values(JSON.parse(value)) as { todos?: unknown[] }[]) {
        if (Array.isArray(note?.todos) && note.todos.length > MAX_COURSE_TODOS) {
          return { ok: false, error: `单门课程待办共 ${note.todos.length} 条，超过上限 ${MAX_COURSE_TODOS} 条。未写入。` };
        }
      }
    }
  }
  const result = { ok: true as const, mode, preview: previewOf(after), conflicts, before: previewOf(current).totalItems, fingerprint };
  if (options.previewOnly) return result;

  const touched = new Set<BackupKey>();
  const retryRollback = (): boolean => {
    for (const key of touched) {
      const prev = snapshot.get(key)!;
      try {
        if (prev.exists) wx.setStorageSync(key, prev.raw);
        else removeKey(key);
      } catch { /* 即使写入抛错也回读，区分未修改与还原失败。 */ }
      try {
        if (storedString(wx.getStorageSync(key)) === storedString(prev.raw)) touched.delete(key);
      } catch { /* 未核实的键留给下次重试。 */ }
    }
    return touched.size === 0;
  };
  try {
    for (const [key, nextVal] of plan) {
      if (nextVal === null && !snapshot.get(key)?.exists) continue;
      touched.add(key);
      if (nextVal === null) removeKey(key);
      else wx.setStorageSync(key, nextVal);
      if (storedString(wx.getStorageSync(key)) !== nextVal) throw new Error('写入后核对失败');
    }
  } catch {
    if (retryRollback()) return { ok: false, error: '恢复失败，已回滚并核对原有数据' };
    return { ok: false, error: '未能完整还原本机数据，请留在此页重试还原', retryRollback };
  }
  return result;
}
