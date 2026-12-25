/**
 * 本机回收站与可读学习记录导出中心（设计图 plancraft-national-2026-12 / 04 屏）。
 *
 * 边界：
 * - 回收站保留 30 天软删除条目（目标日/考场卡/课程作业/答辩复盘/课堂笔记/习惯打卡），支持单条恢复、批量恢复与彻底清理；
 * - 可读导出纯前端生成 Markdown 或纯文本学习复盘，支持微信文件分享与剪贴板兜底，0 云调用。
 */
import {
  RECYCLE_KIND_LABELS,
  RecycleEntry,
  RecycleKind,
  clearRecycleBin,
  loadRecycleBin,
  permanentlyDeleteRecycleItem,
  remainingDaysOf,
  restoreMultipleRecycleItems,
  restoreRecycleItem,
} from '../../../services/recycle-bin';
import {
  ExportBuildResult,
  ExportFormat,
  ExportRange,
  ExportSections,
  buildReadableExport,
} from '../../../services/export';
import { shanghaiToday } from '../../../services/dates/index';
import { loadLiteMode } from '../../../data/campus-directory';
import { dataHubShare } from '../../../services/share';

type HubTab = 'recycle' | 'export';

interface RecycleRowView {
  id: string;
  kind: RecycleKind;
  kindLabel: string;
  title: string;
  subtitle: string;
  remainDays: number;
  selected: boolean;
}

interface Query {
  tab?: string;
  today?: string;
}

interface TapEvent {
  currentTarget: {
    dataset: {
      tab?: string;
      id?: string;
      kind?: string;
      range?: string;
      format?: string;
      section?: string;
    };
  };
}

Page({
  data: {
    liteMode: false,
    activeTab: 'recycle' as HubTab,
    filterKind: 'all' as RecycleKind | 'all',
    items: [] as RecycleRowView[],
    totalBinCount: 0,
    selectedCount: 0,
    range: '7d' as ExportRange,
    format: 'markdown' as ExportFormat,
    sections: {
      efficiency: true,
      tasks: true,
      habits: true,
      notes: true,
      defense: true,
    } as ExportSections,
    exportResult: {
      fileName: '',
      content: '',
      lineCount: 0,
      charCount: 0,
      includedCount: 0,
    } as ExportBuildResult,
    exportPreviewText: '',
  },
  fixedToday: '',
  selectedIds: new Set<string>(),

  onLoad(query: Query = {}) {
    this.fixedToday = typeof query.today === 'string' ? query.today : '';
    const tab: HubTab = query.tab === 'export' ? 'export' : 'recycle';
    this.setData({ activeTab: tab });
    this.reload();
  },

  onShow() {
    this.reload();
  },

  todayText(): string {
    return this.fixedToday !== '' ? this.fixedToday : shanghaiToday();
  },

  reload() {
    const now = Date.now();
    const all: RecycleEntry[] = loadRecycleBin(now);
    const filtered = this.data.filterKind === 'all'
      ? all
      : all.filter((item) => item.kind === this.data.filterKind);
    const validIds = new Set(all.map((item) => item.id));
    for (const id of [...this.selectedIds]) {
      if (!validIds.has(id)) this.selectedIds.delete(id);
    }
    const items: RecycleRowView[] = filtered.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      kindLabel: RECYCLE_KIND_LABELS[entry.kind],
      title: entry.title,
      subtitle: entry.subtitle,
      remainDays: remainingDaysOf(entry, now),
      selected: this.selectedIds.has(entry.id),
    }));
    const exportResult = buildReadableExport({
      range: this.data.range,
      format: this.data.format,
      sections: this.data.sections,
      today: this.todayText(),
    });
    this.setData({
      liteMode: loadLiteMode(),
      items,
      totalBinCount: all.length,
      selectedCount: this.selectedIds.size,
      exportResult,
      exportPreviewText: exportResult.content.slice(0, 600),
    });
  },

  onSwitchTab(event: TapEvent) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'recycle' && tab !== 'export') return;
    this.setData({ activeTab: tab });
  },

  onFilterKind(event: TapEvent) {
    const kind = event.currentTarget.dataset.kind;
    if (!kind) return;
    this.setData({ filterKind: kind as RecycleKind | 'all' });
    this.reload();
  },

  onToggleSelect(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    if (this.selectedIds.has(id)) this.selectedIds.delete(id);
    else this.selectedIds.add(id);
    this.reload();
  },

  onRestoreOne(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    const res = restoreRecycleItem(id);
    this.selectedIds.delete(id);
    this.reload();
    wx.showToast({ title: res.message, icon: res.ok ? 'success' : 'none' });
  },

  onDeletePermanent(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    wx.showModal({
      title: '彻底删除该记录？',
      content: '彻底删除后无法再从回收站恢复。',
      confirmText: '彻底删除',
      success: (res: { confirm?: boolean }) => {
        if (res.confirm !== true) return;
        permanentlyDeleteRecycleItem(id);
        this.selectedIds.delete(id);
        this.reload();
        wx.showToast({ title: '已彻底删除', icon: 'none' });
      },
    });
  },

  onRestoreSelectedOrAll() {
    const targetIds = this.selectedIds.size > 0
      ? [...this.selectedIds]
      : this.data.items.map((item) => item.id);
    if (targetIds.length === 0) return;
    const outcome = restoreMultipleRecycleItems(targetIds);
    this.selectedIds.clear();
    this.reload();
    wx.showToast({
      title: outcome.failed === 0 ? `已恢复 ${outcome.restored} 条记录` : `恢复 ${outcome.restored} 条，${outcome.failed} 条失败`,
      icon: 'none',
    });
  },

  onClearBin() {
    if (this.data.totalBinCount === 0) return;
    wx.showModal({
      title: '清空本机回收站？',
      content: `将彻底清理全部 ${this.data.totalBinCount} 条软删除记录，无法恢复。`,
      confirmText: '清空',
      success: (res: { confirm?: boolean }) => {
        if (res.confirm !== true) return;
        clearRecycleBin();
        this.selectedIds.clear();
        this.reload();
        wx.showToast({ title: '回收站已清空', icon: 'none' });
      },
    });
  },

  onPickRange(event: TapEvent) {
    const range = event.currentTarget.dataset.range;
    if (range !== '7d' && range !== '30d' && range !== 'all') return;
    this.setData({ range });
    this.reload();
  },

  onPickFormat(event: TapEvent) {
    const format = event.currentTarget.dataset.format;
    if (format !== 'markdown' && format !== 'text') return;
    this.setData({ format });
    this.reload();
  },

  onToggleSection(event: TapEvent) {
    const sec = event.currentTarget.dataset.section;
    if (sec !== 'efficiency' && sec !== 'tasks' && sec !== 'habits' && sec !== 'notes' && sec !== 'defense') return;
    this.setData({
      sections: { ...this.data.sections, [sec]: !this.data.sections[sec] },
    });
    this.reload();
  },

  onShareExportFile() {
    const result = this.data.exportResult;
    if (result.content === '') return;
    const wxAny = wx as unknown as {
      env?: { USER_DATA_PATH?: string };
      getFileSystemManager?: () => { writeFileSync: (path: string, data: string, encoding: string) => void };
      shareFileMessage?: (opts: { filePath: string; fileName?: string; success?: () => void; fail?: () => void }) => void;
    };
    const userPath = wxAny.env?.USER_DATA_PATH;
    if (typeof userPath === 'string' && typeof wxAny.getFileSystemManager === 'function' && typeof wxAny.shareFileMessage === 'function') {
      try {
        const filePath = `${userPath}/${result.fileName}`;
        wxAny.getFileSystemManager().writeFileSync(filePath, result.content, 'utf8');
        wxAny.shareFileMessage({
          filePath,
          fileName: result.fileName,
          success: () => wx.showToast({ title: '已调起文件转发', icon: 'none' }),
          fail: () => wx.showToast({ title: '未完成转发，可复制文本', icon: 'none' }),
        });
        return;
      } catch {
        // 回退至剪贴板复制
      }
    }
    this.onCopyExportText();
  },

  onCopyExportText() {
    const result = this.data.exportResult;
    if (result.content === '') return;
    wx.setClipboardData({
      data: result.content,
      success: () => wx.showToast({ title: '可读学习报告已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },

  onShareAppMessage() {
    return dataHubShare();
  },
});
