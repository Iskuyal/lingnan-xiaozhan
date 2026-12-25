/**
 * 可读学习记录导出服务（Markdown / 纯文本，纯前端零云调用）。
 *
 * 支持按范围（近 7 天 / 近 30 天 / 全部）与内容模块导出：
 * 效率复盘、跨课程作业清单、习惯打卡汇总、课堂笔记与答辩复盘。
 */
import { addDays } from './timetable/semester';
import { compareText, shanghaiToday } from './dates/index';
import { buildEfficiencySnapshot } from './study/dashboard';
import { buildUnifiedTasks } from './study/quadrants';
import { habitCategoryLabel, habitStreakOf, loadHabits } from './study/habits';
import { loadClassNotes, noteCategoryLabel } from './study/notes';
import { loadDefenseHistory } from './defense/history';

export type ExportRange = '7d' | '30d' | 'all';
export type ExportFormat = 'markdown' | 'text';

export interface ExportSections {
  efficiency: boolean;
  tasks: boolean;
  habits: boolean;
  notes: boolean;
  defense: boolean;
}

export interface ExportBuildResult {
  fileName: string;
  content: string;
  lineCount: number;
  charCount: number;
  includedCount: number;
}

function shanghaiDateOfMs(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function withinRange(dateText: string, range: ExportRange, today: string): boolean {
  if (range === 'all' || dateText === '') return true;
  const floor = addDays(today, range === '7d' ? -6 : -29);
  return compareText(dateText, floor) >= 0;
}

export function buildReadableExport(options: {
  range: ExportRange;
  format: ExportFormat;
  sections: ExportSections;
  today?: string;
}): ExportBuildResult {
  const today = options.today ?? shanghaiToday();
  const md = options.format === 'markdown';
  const rangeLabel = options.range === '7d' ? '近 7 天' : options.range === '30d' ? '近 30 天' : '全部记录';
  const lines: string[] = [];
  let includedCount = 0;

  if (md) {
    lines.push(`# 岭南小栈学习复盘导出（${rangeLabel}）`, '', `> 导出日期：${today} · 纯本机生成，未上传服务器`, '');
  } else {
    lines.push(`岭南小栈学习复盘导出（${rangeLabel}）`, `导出日期：${today} · 纯本机生成，未上传服务器`, '');
  }

  if (options.sections.efficiency) {
    const snap = buildEfficiencySnapshot({ period: options.range === '30d' ? 'month' : 'week', today });
    lines.push(md ? '## 效率复盘' : '【效率复盘】');
    lines.push(`统计周期：${snap.periodLabel}`);
    lines.push(`累计专注：${snap.focusMinutes} 分钟（${snap.focusDeltaText}）`);
    lines.push(`计划与习惯打卡：${snap.checkInCount} 次（${snap.checkInDeltaText}）`);
    lines.push(`连续学习：当前 ${snap.currentStreakDays} 天，最长 ${snap.longestStreakDays} 天`);
    lines.push(`规则总结：${snap.localSummary}`, '');
    includedCount += 1;
  }

  if (options.sections.tasks) {
    const tasks = buildUnifiedTasks(today).filter((item) => (
      item.dueDate === '' || withinRange(item.dueDate, options.range, today)
    ));
    lines.push(md ? '## 作业、目标日与考场清单' : '【作业、目标日与考场清单】');
    if (tasks.length === 0) {
      lines.push('暂无符合范围的待办条目。', '');
    } else {
      for (const item of tasks) {
        const mark = item.done ? (md ? '[x]' : '[已完成]') : (md ? '[ ]' : '[待办]');
        lines.push(`${md ? '- ' : ''}${mark} ${item.title}（${item.sourceLabel} · ${item.quadrantLabel} · ${item.dueLabel}）`);
        includedCount += 1;
      }
      lines.push('');
    }
  }

  if (options.sections.habits) {
    const habits = loadHabits();
    lines.push(md ? '## 习惯打卡汇总' : '【习惯打卡汇总】');
    if (habits.length === 0) {
      lines.push('暂无自定义习惯记录。', '');
    } else {
      for (const habit of habits) {
        const streak = habitStreakOf(habit, today);
        const rangeDates = Object.keys(habit.logs).filter((d) => withinRange(d, options.range, today));
        lines.push(`${md ? '- ' : ''}${habit.title}（${habitCategoryLabel(habit.category)}）· 范围内打卡 ${rangeDates.length} 次 · 当前连续 ${streak} 天`);
        includedCount += 1;
      }
      lines.push('');
    }
  }

  if (options.sections.notes) {
    const notes = loadClassNotes().filter((note) => withinRange(shanghaiDateOfMs(note.updatedAt), options.range, today));
    lines.push(md ? '## 课堂笔记' : '【课堂笔记】');
    if (notes.length === 0) {
      lines.push('暂无符合范围的课堂笔记。', '');
    } else {
      for (const note of notes) {
        lines.push(md ? `### ${note.title}` : `· ${note.title}`);
        lines.push(`课程：${note.courseName} · 分类：${noteCategoryLabel(note.category)}${note.pinned ? ' · 已置顶' : ''}`);
        lines.push(note.content, '');
        includedCount += 1;
      }
    }
  }

  if (options.sections.defense) {
    const list = loadDefenseHistory().filter((item) => withinRange(shanghaiDateOfMs(item.savedAt), options.range, today));
    lines.push(md ? '## 答辩复盘记录' : '【答辩复盘记录】');
    if (list.length === 0) {
      lines.push('暂无符合范围的答辩复盘记录。', '');
    } else {
      for (const item of list) {
        lines.push(md ? `### ${item.title}（${item.createdAtText}）` : `· ${item.title}（${item.createdAtText}）`);
        lines.push(item.contentText, '');
        includedCount += 1;
      }
    }
  }

  const content = lines.join('\n').trim() + '\n';
  const ext = md ? 'md' : 'txt';
  return {
    fileName: `lingnan-study-export-${today}.${ext}`,
    content,
    lineCount: content.split('\n').length,
    charCount: content.length,
    includedCount,
  };
}
