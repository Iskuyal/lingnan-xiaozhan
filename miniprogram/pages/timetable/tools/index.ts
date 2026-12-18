/**
 * 课表工具箱（设计稿 01 / 02）：
 * 1. 约空档：30 位不含课名与教室的隐私空档口令，支持最多 8 人小组热力聚合与备注；
 * 2. 算绩点：读取已导入课表学分本机 5.0 制试算 + 目标均绩反推，纯内存不上传；
 * 3. 导出日历：纯前端生成 RFC 5545 标准 `.ics` 文件，未填作息绝不编造校方时刻。
 */
import { listCourses } from '../../../services/timetable/index';
import { buildDemoTimetable, isDemoTimetableActive } from '../../../services/timetable/demo';
import { TimetableSettings, emptySettings, loadSettings, minutesOfClock } from '../../../services/timetable/settings';
import { isValidStartDate, weekIndexOf, weekSpanWithSemester } from '../../../services/timetable/semester';
import { Course } from '../../../services/timetable/types';
import { shanghaiToday } from '../../../services/dates/index';
import {
  CommonFreeGrid,
  GpaCourseItem,
  GpaSummary,
  MAX_COMMON_PEERS,
  TOOL_WEEKDAYS,
  TargetGpaPlan,
  buildStudyInviteText,
  calculateGpaSummary,
  calculateTargetGpaPlan,
  computeCommonFreeGrid,
  countWeekendCourses,
  decodeSlotCode,
  dedupeCoursesForGpa,
  encodeBusyMask,
  encodeSlotCode,
  firstFreeSlotTopic,
  normalizePeerAlias,
} from '../../../services/timetable/tools';
import { BuildIcsOk, BuildIcsResult, IcsScope, buildTimetableIcs } from '../../../services/timetable/ics';
import { timetableToolsShare } from '../../../services/share';
import { loadLiteMode } from '../../../data/campus-directory';

type ToolTab = 'slots' | 'gpa' | 'ics';

interface PeerEntry {
  id: string;
  label: string;
  customAlias: boolean;
  week: number;
  mask: number;
  code: string;
}

interface IcsPreviewView {
  ok: boolean;
  hasStartDate: boolean;
  startDateLabel: string;
  timedSectionCount: number;
  eventCount: number;
  timedEventCount: number;
  allDayEventCount: number;
  skippedCourses: number;
  message: string;
}

interface Query {
  tab?: string;
  code?: string;
}

let peerSeq = 0;

function countFilledSectionTimes(settings: TimetableSettings): number {
  return settings.sectionTimes.filter(
    (slot) => minutesOfClock(slot.start) !== null && minutesOfClock(slot.end) !== null,
  ).length;
}

function ungradedCreditsOf(summary: GpaSummary): string {
  const remaining = Math.max(0, Math.round((summary.totalCredits - summary.countedCredits) * 100) / 100);
  return remaining > 0 ? String(remaining) : '';
}

function toIcsPreview(settings: TimetableSettings, result: BuildIcsResult): IcsPreviewView {
  const hasStartDate = isValidStartDate(settings.startDate);
  const timedSectionCount = countFilledSectionTimes(settings);
  if (!result.ok) {
    return {
      ok: false,
      hasStartDate,
      startDateLabel: hasStartDate ? settings.startDate : '未设置',
      timedSectionCount,
      eventCount: 0,
      timedEventCount: 0,
      allDayEventCount: 0,
      skippedCourses: 0,
      message: result.message,
    };
  }
  return {
    ok: true,
    hasStartDate,
    startDateLabel: settings.startDate,
    timedSectionCount,
    eventCount: result.eventCount,
    timedEventCount: result.timedEventCount,
    allDayEventCount: result.allDayEventCount,
    skippedCourses: result.skippedCourses,
    message: '',
  };
}

Page({
  data: {
    liteMode: false,
    activeTab: 'slots' as ToolTab,
    loading: true,
    loadNote: '',
    demoMode: false,
    weekendNote: '',
    hasTimetable: false,
    maxPeers: MAX_COMMON_PEERS,
    week: 1,
    totalWeeks: 20,
    weekdays: [...TOOL_WEEKDAYS],
    myCode: 'LN-W01-00000000',
    myMask: 0,
    peerAlias: '',
    peerInput: '',
    peerError: '',
    peers: [] as PeerEntry[],
    participantCount: 1,
    pendingPeers: 0,
    grid: computeCommonFreeGrid([0]) as CommonFreeGrid,
    gpaItems: [] as GpaCourseItem[],
    gpaSummary: calculateGpaSummary([]) as GpaSummary,
    targetGpaInput: '',
    remainingCreditsInput: '',
    remainingCreditsCustom: false,
    targetGpaPlan: calculateTargetGpaPlan({
      countedCredits: 0,
      weightedGpa: null,
      targetGpaText: '',
      remainingCreditsText: '',
    }) as TargetGpaPlan,
    customName: '',
    customCredits: '',
    customError: '',
    icsScope: 'week' as IcsScope,
    icsPreview: toIcsPreview(emptySettings(), {
      ok: false,
      reason: 'missing_start_date',
      message: '正在读取课表与学期设置…',
    }) as IcsPreviewView,
  },
  courses: [] as Course[],
  activeSettings: emptySettings() as TimetableSettings,
  bootstrapped: false,

  onLoad(query?: Query) {
    this.bootstrapped = false;
    const initialTab: ToolTab = query !== undefined && query.tab === 'gpa'
      ? 'gpa'
      : query !== undefined && query.tab === 'ics'
        ? 'ics'
        : 'slots';
    const initialCode = query !== undefined && typeof query.code === 'string' ? query.code.trim() : '';
    this.setData({ liteMode: loadLiteMode(), activeTab: initialTab, peerInput: initialCode });
    return this.bootstrap(initialCode);
  },

  /** 从课表设置页或导入页返回时重读课表与作息，保留已加队友与已填试算成绩。 */
  onShow() {
    this.setData({ liteMode: loadLiteMode() });
    if (!this.bootstrapped) return Promise.resolve();
    return this.refreshSourceData();
  },

  async bootstrap(initialCode: string) {
    this.setData({ loading: true, loadNote: '' });
    try {
      const [courseRes, settings] = await Promise.all([
        listCourses(),
        loadSettings(),
      ]);
      const useDemo = courseRes.courses.length === 0 && isDemoTimetableActive();
      const demo = useDemo ? buildDemoTimetable() : null;
      if (!demo && settings.loadError) throw new Error(settings.loadError);
      const activeSettings = demo !== null ? demo.settings : settings;
      this.courses = demo !== null ? demo.courses : courseRes.courses;
      this.activeSettings = activeSettings;
      const totalWeeks = weekSpanWithSemester(this.courses, activeSettings);
      const currentWeek = weekIndexOf(activeSettings, shanghaiToday()) ?? 1;
      const gpaItems = dedupeCoursesForGpa(this.courses);
      const gpaSummary = calculateGpaSummary(gpaItems);
      const remainingCreditsInput = this.data.remainingCreditsCustom
        ? this.data.remainingCreditsInput
        : ungradedCreditsOf(gpaSummary);
      const targetGpaPlan = calculateTargetGpaPlan({
        countedCredits: gpaSummary.countedCredits,
        weightedGpa: gpaSummary.weightedGpa,
        rawGpaSum: gpaSummary.rawGpaSum,
        targetGpaText: this.data.targetGpaInput,
        remainingCreditsText: remainingCreditsInput,
      });
      this.setData({
        loading: false,
        demoMode: useDemo,
        hasTimetable: this.courses.length > 0,
        totalWeeks,
        week: currentWeek,
        gpaItems,
        gpaSummary,
        remainingCreditsInput,
        targetGpaPlan,
      });
      this.refreshSlotState(currentWeek);
      this.refreshIcsPreview(this.data.icsScope, currentWeek);
      if (initialCode !== '') this.addPeerFromText(initialCode);
    } catch {
      this.setData({
        loading: false,
        demoMode: false,
        loadNote: '课表读取失败，空档和导出已暂停。仍可手动试算绩点。',
        myCode: '',
      });
    } finally {
      this.bootstrapped = true;
    }
  },

  async refreshSourceData() {
    this.setData({ loading: true, loadNote: '' });
    try {
      const [courseRes, settings] = await Promise.all([
        listCourses(),
        loadSettings(),
      ]);
      const useDemo = courseRes.courses.length === 0 && isDemoTimetableActive();
      const demo = useDemo ? buildDemoTimetable() : null;
      if (!demo && settings.loadError) throw new Error(settings.loadError);
      this.courses = demo !== null ? demo.courses : courseRes.courses;
      this.activeSettings = demo !== null ? demo.settings : settings;
      const totalWeeks = weekSpanWithSemester(this.courses, this.activeSettings);
      const week = Math.min(Math.max(this.data.week, 1), totalWeeks);
      const scoreById = new Map<string, string>();
      const scoreByName = new Map<string, string>();
      const manualItems: GpaCourseItem[] = [];
      for (const item of this.data.gpaItems) {
        if (item.id.startsWith('manual-')) {
          manualItems.push(item);
        } else {
          scoreById.set(item.id, item.scoreText);
          scoreByName.set(item.name.trim().toLowerCase(), item.scoreText);
        }
      }
      const gpaItems: GpaCourseItem[] = [
        ...dedupeCoursesForGpa(this.courses).map((item) => ({
          ...item,
          scoreText: scoreById.get(item.id) ?? scoreByName.get(item.name.trim().toLowerCase()) ?? '',
        })),
        ...manualItems,
      ];
      const gpaSummary = calculateGpaSummary(gpaItems);
      const remainingCreditsInput = this.data.remainingCreditsCustom
        ? this.data.remainingCreditsInput
        : ungradedCreditsOf(gpaSummary);
      const targetGpaPlan = calculateTargetGpaPlan({
        countedCredits: gpaSummary.countedCredits,
        weightedGpa: gpaSummary.weightedGpa,
        rawGpaSum: gpaSummary.rawGpaSum,
        targetGpaText: this.data.targetGpaInput,
        remainingCreditsText: remainingCreditsInput,
      });
      this.setData({
        loading: false,
        demoMode: useDemo,
        hasTimetable: this.courses.length > 0,
        totalWeeks,
        gpaItems,
        gpaSummary,
        remainingCreditsInput,
        targetGpaPlan,
      });
      this.refreshSlotState(week);
      this.refreshIcsPreview(this.data.icsScope, week);
    } catch {
      this.setData({ loading: false, myCode: '', loadNote: '课表刷新失败，空档和导出已暂停。请重试。' });
    }
  },

  refreshSlotState(week: number) {
    const myMask = encodeBusyMask(this.courses, week);
    const myCode = encodeSlotCode(this.courses, week);
    const active = this.data.peers.filter((peer) => peer.week === week);
    const masks = [myMask, ...active.map((peer) => peer.mask)];
    const weekendCount = countWeekendCourses(this.courses, week);
    const weekendNote = weekendCount > 0
      ? `口令编码周一至周五 30 格；你第 ${week} 周另有 ${weekendCount} 门周末课未计入此口令。`
      : '';
    this.setData({
      week,
      myMask,
      myCode,
      weekendNote,
      participantCount: masks.length,
      pendingPeers: this.data.peers.length - active.length,
      grid: computeCommonFreeGrid(masks),
    });
  },

  refreshIcsPreview(scope: IcsScope, week: number) {
    const res = buildTimetableIcs({
      courses: this.courses,
      settings: this.activeSettings,
      scope,
      week,
    });
    this.setData({
      icsScope: scope,
      icsPreview: toIcsPreview(this.activeSettings, res),
    });
  },

  syncTargetGpaPlan(summary: GpaSummary, targetText: string, remainText: string, customRemain: boolean) {
    const effectiveRemain = customRemain ? remainText : ungradedCreditsOf(summary);
    const plan = calculateTargetGpaPlan({
      countedCredits: summary.countedCredits,
      weightedGpa: summary.weightedGpa,
      rawGpaSum: summary.rawGpaSum,
      targetGpaText: targetText,
      remainingCreditsText: effectiveRemain,
    });
    this.setData({
      targetGpaInput: targetText,
      remainingCreditsInput: effectiveRemain,
      remainingCreditsCustom: customRemain,
      targetGpaPlan: plan,
    });
  },

  onTabTap(event: { currentTarget: { dataset: { tab?: string } } }) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'slots' && tab !== 'gpa' && tab !== 'ics') return;
    this.setData({ activeTab: tab });
    if (tab === 'ics') this.refreshIcsPreview(this.data.icsScope, this.data.week);
  },

  onPrevWeek() {
    if (this.data.week <= 1) return;
    const nextWeek = this.data.week - 1;
    this.refreshSlotState(nextWeek);
    this.refreshIcsPreview(this.data.icsScope, nextWeek);
  },

  onNextWeek() {
    if (this.data.week >= this.data.totalWeeks) return;
    const nextWeek = this.data.week + 1;
    this.refreshSlotState(nextWeek);
    this.refreshIcsPreview(this.data.icsScope, nextWeek);
  },

  onCopyMyCode() {
    if (this.data.loadNote || this.data.loading) return;
    wx.setClipboardData({
      data: this.data.myCode,
      success: () => wx.showToast({ title: '空档口令已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },

  onPeerAliasInput(event: { detail: { value: string } }) {
    this.setData({ peerAlias: event.detail.value.slice(0, 8) });
  },

  onPeerInput(event: { detail: { value: string } }) {
    this.setData({ peerInput: event.detail.value, peerError: '' });
  },

  onAddPeer() {
    this.addPeerFromText(this.data.peerInput);
  },

  addPeerFromText(raw: string) {
    const decoded = decodeSlotCode(raw);
    if (!decoded.ok) {
      this.setData({ peerError: decoded.error });
      return;
    }
    if (this.data.peers.length + 1 >= MAX_COMMON_PEERS) {
      this.setData({ peerError: `最多同时比对 ${MAX_COMMON_PEERS} 人（含自己）` });
      return;
    }
    if (decoded.code === this.data.myCode && decoded.week === this.data.week) {
      this.setData({ peerError: '这是你自己的当前周口令，无需重复加入' });
      return;
    }
    if (this.data.peers.some((peer) => peer.code === decoded.code)) {
      this.setData({ peerError: '这条队友口令已经加入比对了' });
      return;
    }
    peerSeq += 1;
    const rawAlias = this.data.peerAlias.trim();
    const label = normalizePeerAlias(rawAlias, this.data.peers.length + 1);
    const nextPeers: PeerEntry[] = [
      ...this.data.peers,
      {
        id: `peer-${peerSeq}`,
        label,
        customAlias: rawAlias !== '',
        week: decoded.week,
        mask: decoded.mask,
        code: decoded.code,
      },
    ];
    this.setData({ peers: nextPeers, peerInput: '', peerAlias: '', peerError: '' });
    this.refreshSlotState(this.data.week);
  },

  onRemovePeer(event: { currentTarget: { dataset: { id?: string } } }) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    const nextPeers = this.data.peers
      .filter((peer) => peer.id !== id)
      .map((peer, index) => (peer.customAlias ? peer : { ...peer, label: `队友 ${index + 1}` }));
    this.setData({ peers: nextPeers, peerError: '' });
    this.refreshSlotState(this.data.week);
  },

  onCopyInvite() {
    if (this.data.loadNote || this.data.loading) return;
    const text = buildStudyInviteText(this.data.week, this.data.participantCount, this.data.grid);
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '约自习建议已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },

  openFocusWithSlot() {
    if (this.data.loadNote || this.data.loading) return;
    const topic = firstFreeSlotTopic(this.data.grid, this.data.participantCount);
    wx.navigateTo({ url: `/pages/study/focus/index?topic=${encodeURIComponent(topic)}` });
  },

  onScoreInput(event: { currentTarget: { dataset: { id?: string } }; detail: { value: string } }) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    const nextItems = this.data.gpaItems.map((item) => (
      item.id === id ? { ...item, scoreText: event.detail.value } : item
    ));
    const gpaSummary = calculateGpaSummary(nextItems);
    this.setData({ gpaItems: nextItems, gpaSummary });
    this.syncTargetGpaPlan(gpaSummary, this.data.targetGpaInput, this.data.remainingCreditsInput, this.data.remainingCreditsCustom);
  },

  onTargetGpaInput(event: { detail: { value: string } }) {
    this.syncTargetGpaPlan(this.data.gpaSummary, event.detail.value.slice(0, 5), this.data.remainingCreditsInput, this.data.remainingCreditsCustom);
  },

  onRemainingCreditsInput(event: { detail: { value: string } }) {
    const val = event.detail.value.slice(0, 6);
    this.syncTargetGpaPlan(this.data.gpaSummary, this.data.targetGpaInput, val, val.trim() !== '');
  },

  onCustomNameInput(event: { detail: { value: string } }) {
    this.setData({ customName: event.detail.value, customError: '' });
  },

  onCustomCreditsInput(event: { detail: { value: string } }) {
    this.setData({ customCredits: event.detail.value, customError: '' });
  },

  onAddCustomCourse() {
    const name = this.data.customName.trim();
    const credits = Number(this.data.customCredits.trim());
    if (name === '') {
      this.setData({ customError: '请填写课程名称' });
      return;
    }
    if (!Number.isFinite(credits) || credits <= 0 || credits > 30) {
      this.setData({ customError: '学分需在 0.5–30 之间' });
      return;
    }
    const nextItems: GpaCourseItem[] = [
      ...this.data.gpaItems,
      { id: `manual-${Date.now().toString(36)}-${this.data.gpaItems.length}`, name: name.slice(0, 24), credits: Math.round(credits * 100) / 100, scoreText: '' },
    ];
    const gpaSummary = calculateGpaSummary(nextItems);
    this.setData({
      gpaItems: nextItems,
      gpaSummary,
      customName: '',
      customCredits: '',
      customError: '',
    });
    this.syncTargetGpaPlan(gpaSummary, this.data.targetGpaInput, this.data.remainingCreditsInput, this.data.remainingCreditsCustom);
  },

  onClearScores() {
    const nextItems = this.data.gpaItems.map((item) => ({ ...item, scoreText: '' }));
    const gpaSummary = calculateGpaSummary(nextItems);
    this.setData({ gpaItems: nextItems, gpaSummary });
    this.syncTargetGpaPlan(gpaSummary, this.data.targetGpaInput, this.data.remainingCreditsInput, this.data.remainingCreditsCustom);
  },

  onIcsScopeTap(event: { currentTarget: { dataset: { scope?: string } } }) {
    const scope = event.currentTarget.dataset.scope;
    if (scope !== 'week' && scope !== 'semester') return;
    this.refreshIcsPreview(scope, this.data.week);
  },

  buildCurrentIcs(): BuildIcsOk | null {
    const result = buildTimetableIcs({
      courses: this.courses,
      settings: this.activeSettings,
      scope: this.data.icsScope,
      week: this.data.week,
    });
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: 'none' });
      return null;
    }
    return result;
  },

  onShareIcsFile() {
    if (this.data.loadNote || this.data.loading) return;
    const result = this.buildCurrentIcs();
    if (result === null) return;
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
          success: () => wx.showToast({ title: '已调起 .ics 文件分享', icon: 'none' }),
          fail: () => wx.showToast({ title: '未完成文件分享，可点下方复制文本', icon: 'none' }),
        });
        return;
      } catch {
        // 回落至剪贴板复制兜底
      }
    }
    this.onCopyIcsText();
  },

  onCopyIcsText() {
    if (this.data.loadNote || this.data.loading) return;
    const result = this.buildCurrentIcs();
    if (result === null) return;
    wx.setClipboardData({
      data: result.content,
      success: () => wx.showToast({ title: `已复制 ${result.eventCount} 条日历日程`, icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/timetable/settings/index' });
  },

  openImport() {
    wx.navigateTo({ url: '/pages/timetable/import/index' });
  },

  onShareAppMessage() {
    if (this.data.loadNote || this.data.loading) return timetableToolsShare();
    return timetableToolsShare(this.data.myCode, this.data.week);
  },
});
