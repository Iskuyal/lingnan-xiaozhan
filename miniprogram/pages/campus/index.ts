import { school } from '../../services/school';
import { listNews, formatSyncTime, messageOf, RECENT_LIMIT, SOURCE_LABEL } from '../../services/news/index';
import { NewsListItem, NewsSourceMeta } from '../../services/news/types';
import { listPosts } from '../../services/lost-found/index';
import { campusShare } from '../../services/share';
import {
  CAMPUS_OPTIONS,
  CampusDirectoryItem,
  CampusId,
  campusShortLabel,
  filterDirectoryByCampus,
  loadCampusPref,
  loadLiteMode,
  saveCampusPref,
  saveLiteMode,
} from '../../data/campus-directory';
import {
  BackupPayload,
  BackupPreview,
  BackupRestoreMode,
  applyLocalBackup,
  exportEncryptedBackup,
  exportLocalBackup,
  getLocalBackupStats,
  isEncryptedBackup,
  parseAndValidateBackup,
} from '../../services/backup';
import { recycleBinCount } from '../../services/recycle-bin';

type NewsStatus = 'loading' | 'ready' | 'empty' | 'error';

interface TapEvent {
  currentTarget: {
    dataset: {
      id?: string;
      route?: string;
      campus?: string;
      phone?: string;
      name?: string;
      text?: string;
      label?: string;
      mode?: string;
    };
  };
}

interface InputEvent {
  detail: { value: string };
}

interface ModalResult {
  confirm?: boolean;
}

const EMPTY_STATS: BackupPreview = {
  goals: 0,
  hasStudyPlan: false,
  focusSessions: 0,
  defenseHistory: 0,
  examCards: 0,
  courseNotes: 0,
  classNotes: 0,
  habits: 0,
  quadrants: 0,
  prefsCount: 0,
  totalItems: 0,
};

Page({
  data: {
    school,
    newsStatus: 'loading' as NewsStatus,
    news: [] as NewsListItem[],
    sourceLabel: SOURCE_LABEL,
    syncedAtText: '',
    newsError: '',
    lostFoundVisible: false,
    campusOptions: CAMPUS_OPTIONS,
    campus: 'guangzhou' as CampusId,
    campusShort: '广州',
    directory: [] as CampusDirectoryItem[],
    expandedDirId: '',
    liteMode: false,
    recycleCount: 0,
    backupOpen: false,
    backupSummary: '',
    canRetryRollback: false,
    backupStats: EMPTY_STATS,
    backupInput: '',
    backupPassphrase: '',
    backupEncryptedInput: false,
    backupMode: 'merge' as BackupRestoreMode,
    backupPreview: null as BackupPreview | null,
    backupIgnoredText: '',
    backupError: '',
  },
  parsedBackup: null as BackupPayload | null,
  previewFingerprint: '',
  retryRollback: null as (() => boolean) | null,
  onLoad() {
    this.syncPrefs();
    this.checkLostFoundEntry();
    return this.loadNews();
  },
  onShow() {
    this.syncPrefs();
    // 受控名单可能在测试期间变动;每次回到校园页重查一次(轻量,只读一页列表)。
    this.checkLostFoundEntry();
  },
  syncPrefs() {
    const campus = loadCampusPref();
    this.setData({
      campus,
      campusShort: campusShortLabel(campus),
      directory: filterDirectoryByCampus(campus),
      liteMode: loadLiteMode(),
      recycleCount: recycleBinCount(),
    });
  },
  onPickCampus(event: TapEvent) {
    const raw = event.currentTarget.dataset.campus;
    if (raw !== 'guangzhou' && raw !== 'qingyuan') return;
    if (raw === this.data.campus) return;
    saveCampusPref(raw);
    this.setData({
      campus: raw,
      campusShort: campusShortLabel(raw),
      directory: filterDirectoryByCampus(raw),
      expandedDirId: '',
    });
  },
  onToggleDirItem(event: TapEvent) {
    const id = event.currentTarget.dataset.id ?? '';
    if (id === '') return;
    this.setData({ expandedDirId: this.data.expandedDirId === id ? '' : id });
  },
  onCallPhone(event: TapEvent) {
    const phone = (event.currentTarget.dataset.phone ?? '').trim();
    const name = (event.currentTarget.dataset.name ?? '公开联系电话').trim();
    if (phone === '') return;
    const dial = () => {
      if (typeof wx.makePhoneCall !== 'function') {
        wx.showToast({ title: `请手动拨打 ${phone}`, icon: 'none' });
        return;
      }
      wx.makePhoneCall({
        phoneNumber: phone,
        fail: () => wx.showToast({ title: '未能拉起拨号，可先复制号码', icon: 'none' }),
      });
    };
    if (typeof wx.showModal === 'function') {
      wx.showModal({
        title: '确认拨打公开电话？',
        content: `${name}\n${phone}\n号码来源以卡片标注的学校官网为准。`,
        confirmText: '拨打',
        success: (res: ModalResult) => {
          if (res.confirm === true) dial();
        },
      });
      return;
    }
    dial();
  },
  onCopyText(event: TapEvent) {
    const text = (event.currentTarget.dataset.text ?? '').trim();
    const label = (event.currentTarget.dataset.label ?? '内容').trim();
    if (text === '') return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: `${label}已复制`, icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  onToggleLiteMode() {
    const next = !this.data.liteMode;
    saveLiteMode(next);
    this.setData({ liteMode: next });
    wx.showToast({ title: next ? '已开启省电流畅模式' : '已关闭省电流畅模式', icon: 'none' });
  },
  onOpenBackup() {
    this.parsedBackup = null;
    let backupStats = EMPTY_STATS;
    let backupError = '';
    try { backupStats = getLocalBackupStats(); }
    catch { backupError = '读取本机数据失败，请稍后重试'; }
    this.setData({
      backupOpen: true,
      backupStats,
      backupInput: '',
      backupPassphrase: '',
      backupEncryptedInput: false,
      backupMode: 'merge',
      backupPreview: null,
      backupIgnoredText: '',
      backupError,
    });
  },
  onCloseBackup() {
    if (this.retryRollback) {
      this.setData({ backupError: '部分记录尚未还原，请先重试还原' });
      return;
    }
    this.parsedBackup = null;
    this.setData({ backupOpen: false, backupPassphrase: '', backupEncryptedInput: false, backupError: '', backupPreview: null, backupIgnoredText: '' });
  },
  stopBackupTap() {},
  onBackupPassphraseInput(event: InputEvent) {
    const value = typeof event.detail?.value === 'string' ? event.detail.value.slice(0, 40) : '';
    this.parsedBackup = null;
    this.setData({ backupPassphrase: value, backupPreview: null, backupError: '' });
  },
  onExportBackup() {
    let raw: string;
    const pwd = this.data.backupPassphrase.trim();
    try {
      raw = pwd !== '' ? exportEncryptedBackup(pwd) : exportLocalBackup();
    } catch (error) {
      this.setData({ backupError: error instanceof Error ? error.message : '备份失败，未复制' });
      return;
    }
    this.setData({ backupError: '' });
    wx.setClipboardData({
      data: raw,
      success: () => wx.showToast({ title: pwd !== '' ? '加密备份已复制到剪贴板' : '备份文本已复制到剪贴板', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  onBackupInput(event: InputEvent) {
    const value = typeof event.detail?.value === 'string' ? event.detail.value : '';
    this.parsedBackup = null;
    this.setData({
      backupInput: value,
      backupEncryptedInput: isEncryptedBackup(value),
      backupPreview: null,
      backupIgnoredText: '',
      backupError: '',
    });
  },
  onPickBackupMode(event: TapEvent) {
    const mode = event.currentTarget.dataset.mode;
    if (mode !== 'merge' && mode !== 'overwrite') return;
    if (mode === this.data.backupMode) return;
    this.parsedBackup = null;
    this.setData({ backupMode: mode, backupPreview: null, backupError: '', backupSummary: '' });
  },
  onPreviewBackup() {
    const result = parseAndValidateBackup(this.data.backupInput, this.data.backupPassphrase);
    if (!result.ok) {
      this.parsedBackup = null;
      this.setData({ backupPreview: null, backupIgnoredText: '', backupError: result.error });
      return;
    }
    if (this.retryRollback) return;
    const plan = applyLocalBackup(result.payload, this.data.backupMode, { previewOnly: true });
    if (!plan.ok) {
      this.parsedBackup = null;
      this.setData({ backupPreview: null, backupError: plan.error });
      return;
    }
    this.previewFingerprint = plan.fingerprint;
    this.parsedBackup = result.payload;
    const backupSummary = `本机 ${plan.before} 条 · 备份 ${result.preview.totalItems} 条 · 恢复后 ${plan.preview.totalItems} 条`
      + (plan.conflicts ? `。重合 ${plan.conflicts} 条，保留较新记录，同一计划合并打卡` : '');
    const ignored = result.ignoredKeys.length > 0
      ? `已自动忽略未知字段：${result.ignoredKeys.join('、')}`
      : '';
    this.setData({ backupSummary, backupPreview: result.preview, backupIgnoredText: ignored, backupError: '' });
  },
  onRetryRollback() {
    if (!this.retryRollback) return;
    if (!this.retryRollback()) {
      this.setData({ backupError: '仍有记录未还原，请检查存储空间后重试' });
      return;
    }
    this.retryRollback = null;
    this.setData({ canRetryRollback: false, backupError: '' });
    this.syncPrefs();
    wx.showToast({ title: '原数据已还原并核对', icon: 'none' });
  },
  onApplyBackup() {
    const payload = this.parsedBackup;
    if (payload === null) {
      this.setData({ backupError: '请先点击「校验预览」确认备份内容' });
      return;
    }
    const mode = this.data.backupMode;
    const run = () => {
      if (this.parsedBackup !== payload || this.data.backupMode !== mode) return;
      const applied = applyLocalBackup(payload, mode, { expectedFingerprint: this.previewFingerprint });
      if (!applied.ok) {
        this.parsedBackup = null;
        this.retryRollback = applied.retryRollback ?? null;
        this.setData({ backupPreview: null, backupError: applied.error, canRetryRollback: !!this.retryRollback });
        return;
      }
      this.parsedBackup = null;
      this.syncPrefs();
      this.setData({
        backupStats: applied.preview,
        backupInput: '',
        backupPreview: null,
        backupIgnoredText: '',
        backupError: '',
        backupOpen: false,
      });
      wx.showToast({ title: mode === 'overwrite' ? '已覆盖恢复本机数据' : '已合并恢复本机数据', icon: 'success' });
    };
    if (mode === 'overwrite' && typeof wx.showModal === 'function') {
      wx.showModal({
        title: '确认覆盖当前本机数据？',
        content: '备份中未包含的白名单本机记录会被清空；不会影响云端课表。写入失败时会尝试还原并核对。',
        confirmText: '确认覆盖',
        success: (res: ModalResult) => {
          if (res.confirm === true) run();
        },
      });
      return;
    }
    run();
  },
  /** 用一次最小读取问服务端「这个账号能不能用失物招领」。 */
  checkLostFoundEntry() {
    return listPosts({ page: 0, pageSize: 1 })
      .then((result) => this.setData({ lostFoundVisible: result.ok }))
      .catch(() => this.setData({ lostFoundVisible: false }));
  },
  loadNews() {
    this.setData({ newsStatus: 'loading', newsError: '' });
    return listNews(RECENT_LIMIT)
      .then((feed: { items: NewsListItem[]; meta: NewsSourceMeta }) => {
        this.setData({
          news: feed.items,
          sourceLabel: feed.meta.label,
          syncedAtText: formatSyncTime(feed.meta.syncedAt),
          newsStatus: feed.items.length === 0 ? 'empty' : 'ready',
        });
      })
      .catch((error: unknown) => {
        this.setData({ newsStatus: 'error', newsError: messageOf(error) });
      });
  },
  retryNews() {
    return this.loadNews();
  },
  openRoute(event: TapEvent) {
    const route = event.currentTarget.dataset.route;
    if (typeof route !== 'string' || route === '') return;
    wx.navigateTo({ url: route });
  },
  openNews() {
    wx.navigateTo({ url: '/pages/news/index' });
  },
  openArticle(event: TapEvent) {
    const id = event.currentTarget.dataset.id;
    if (id === undefined || id === '') return;
    wx.navigateTo({ url: '/pages/news/detail/index?id=' + encodeURIComponent(id) });
  },
  copySource() {
    wx.setClipboardData({
      data: school.sourceUrl,
      success: () => wx.showToast({ title: '官网链接已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  onShareAppMessage() {
    return campusShare();
  },
});
