/**
 * 课表背景图（纯本机存储，绝不上传云端）。
 *
 * 规则（设计稿 timetable-v2-fusion-2026-12 / 01 & 04 屏）：
 * - 图片保存在 `wx.env.USER_DATA_PATH`，仅把路径与浓度（0..100，默认 30）存本机 storage；
 * - 更换背景或移除背景时自动清理旧文件，避免用户目录残留垃圾文件；
 * - 仅铺在课表网格纸层，课程块与文字保持 100% 不透明。
 */

export const TIMETABLE_BG_STORAGE_KEY = 'ln_timetable_bg_v1';
export const DEFAULT_BG_OPACITY = 30;

export interface TimetableBackground {
  path: string;
  /** 0..100 整数，默认 30。 */
  opacity: number;
}

export function clampBackgroundOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BG_OPACITY;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function emptyTimetableBackground(): TimetableBackground {
  return { path: '', opacity: DEFAULT_BG_OPACITY };
}

function hasStorage(): boolean {
  return typeof wx !== 'undefined'
    && wx !== null
    && typeof wx.getStorageSync === 'function'
    && typeof wx.setStorageSync === 'function';
}

function safeUnlink(filePath: string): void {
  if (!filePath || typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') return;
  try {
    const fs = wx.getFileSystemManager();
    if (fs && typeof fs.unlinkSync === 'function') fs.unlinkSync(filePath);
  } catch {
    // 旧文件可能已被系统清理，忽略删除异常
  }
}

export function loadTimetableBackground(): TimetableBackground {
  if (!hasStorage()) return emptyTimetableBackground();
  try {
    const raw = wx.getStorageSync(TIMETABLE_BG_STORAGE_KEY) as unknown;
    if (raw === null || raw === undefined || typeof raw !== 'object') return emptyTimetableBackground();
    const record = raw as { path?: unknown; opacity?: unknown };
    const path = typeof record.path === 'string' ? record.path.trim() : '';
    return { path, opacity: clampBackgroundOpacity(record.opacity) };
  } catch {
    return emptyTimetableBackground();
  }
}

export function saveTimetableBackground(next: TimetableBackground): TimetableBackground {
  const clean: TimetableBackground = {
    path: typeof next.path === 'string' ? next.path.trim() : '',
    opacity: clampBackgroundOpacity(next.opacity),
  };
  if (hasStorage()) {
    wx.setStorageSync(TIMETABLE_BG_STORAGE_KEY, clean);
  }
  return clean;
}

export function setTimetableBackgroundOpacity(opacity: number): TimetableBackground {
  const current = loadTimetableBackground();
  try {
    return saveTimetableBackground({ ...current, opacity: clampBackgroundOpacity(opacity) });
  } catch {
    return { ...current, opacity: clampBackgroundOpacity(opacity) };
  }
}

/** 用新选图片替换本机背景图，仅在写入存储成功后删除旧文件；写失败时回滚新文件并抛错。 */
export function replaceTimetableBackground(tempFilePath: string): TimetableBackground {
  const source = typeof tempFilePath === 'string' ? tempFilePath.trim() : '';
  if (source === '') throw new Error('未获取到有效图片路径');
  const previous = loadTimetableBackground();
  let targetPath = source;
  let copiedNewFile = false;

  if (typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function') {
    const fs = wx.getFileSystemManager();
    const extMatch = /\.(png|jpg|jpeg|webp)$/iu.exec(source);
    const ext = extMatch ? extMatch[0].toLowerCase() : '.jpg';
    const userDir = (wx as unknown as { env?: { USER_DATA_PATH?: string } }).env?.USER_DATA_PATH ?? '';
    if (userDir !== '' && fs && typeof fs.copyFileSync === 'function') {
      const dest = `${userDir}/ln-timetable-bg-${Date.now()}${ext}`;
      fs.copyFileSync(source, dest);
      targetPath = dest;
      copiedNewFile = true;
    } else if (fs && typeof fs.saveFileSync === 'function') {
      targetPath = fs.saveFileSync(source);
      copiedNewFile = true;
    }
  }

  let saved: TimetableBackground;
  try {
    saved = saveTimetableBackground({ path: targetPath, opacity: previous.opacity });
  } catch (error) {
    if (copiedNewFile && targetPath !== previous.path) safeUnlink(targetPath);
    throw error;
  }
  if (previous.path !== '' && previous.path !== targetPath) {
    safeUnlink(previous.path);
  }
  return saved;
}

/** 移除课表背景图并清理本机图片文件。 */
export function clearTimetableBackground(): TimetableBackground {
  const previous = loadTimetableBackground();
  if (previous.path !== '') safeUnlink(previous.path);
  if (hasStorage() && typeof wx.removeStorageSync === 'function') {
    try {
      wx.removeStorageSync(TIMETABLE_BG_STORAGE_KEY);
    } catch {
      // 忽略清理异常
    }
  }
  return emptyTimetableBackground();
}
