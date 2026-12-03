/**
 * 课表工具箱（第二批设计图 02）：
 * 1. 共同空档约自习：用 30 位位掩码短口令比对最多 5 人的共同空闲时段，不含课名与教室；
 * 2. 学分与绩点试算：读取已导入课表的学分在本机内存中做参考 5.0 制试算，不落盘不上传。
 */
import { listCourses } from '../../../services/timetable/index';
import { loadSettings } from '../../../services/timetable/settings';
import { weekIndexOf, weekSpanWithSemester } from '../../../services/timetable/semester';
import { Course } from '../../../services/timetable/types';
import { shanghaiToday } from '../../../services/dates/index';
import {
  CommonFreeGrid,
  GpaCourseItem,
  GpaSummary,
  MAX_COMMON_PEERS,
  TOOL_WEEKDAYS,
  buildStudyInviteText,
  calculateGpaSummary,
  computeCommonFreeGrid,
  decodeSlotCode,
  dedupeCoursesForGpa,
  encodeBusyMask,
  encodeSlotCode,
} from '../../../services/timetable/tools';
import { timetableToolsShare } from '../../../services/share';

type ToolTab = 'slots' | 'gpa';

interface PeerEntry {
  id: string;
  label: string;
  week: number;
  mask: number;
  code: string;
}

interface Query {
  tab?: string;
  code?: string;
}

let peerSeq = 0;

Page({
  data: {
    activeTab: 'slots' as ToolTab,
    loading: true,
    loadNote: '',
    hasTimetable: false,
    week: 1,
    totalWeeks: 20,
    weekdays: [...TOOL_WEEKDAYS],
    myCode: 'LN-W01-00000000',
    myMask: 0,
    peerInput: '',
    peerError: '',
    peers: [] as PeerEntry[],
    participantCount: 1,
    grid: computeCommonFreeGrid([0]) as CommonFreeGrid,
    gpaItems: [] as GpaCourseItem[],
    gpaSummary: calculateGpaSummary([]) as GpaSummary,
    customName: '',
    customCredits: '',
    customError: '',
  },
  courses: [] as Course[],

  onLoad(query?: Query) {
    const initialTab: ToolTab = query !== undefined && query.tab === 'gpa' ? 'gpa' : 'slots';
    const initialCode = query !== undefined && typeof query.code === 'string' ? query.code.trim() : '';
    this.setData({ activeTab: initialTab, peerInput: initialCode });
    return this.bootstrap(initialCode);
  },

  async bootstrap(initialCode: string) {
    this.setData({ loading: true, loadNote: '' });
    try {
      const [courseRes, settings] = await Promise.all([
        listCourses().catch(() => ({ courses: [] as Course[], semester: '', updatedAt: '', count: 0 })),
        loadSettings(),
      ]);
      this.courses = courseRes.courses;
      const totalWeeks = weekSpanWithSemester(this.courses, settings);
      const currentWeek = weekIndexOf(settings, shanghaiToday()) ?? 1;
      const gpaItems = dedupeCoursesForGpa(this.courses);
      this.setData({
        loading: false,
        hasTimetable: this.courses.length > 0,
        totalWeeks,
        week: currentWeek,
        gpaItems,
        gpaSummary: calculateGpaSummary(gpaItems),
      });
      this.refreshSlotState(currentWeek);
      if (initialCode !== '') this.addPeerFromText(initialCode);
    } catch {
      this.setData({
        loading: false,
        loadNote: '当前未读到云端课表，仍可直接粘贴队友口令或手动添加试算课程。',
      });
      this.refreshSlotState(this.data.week);
    }
  },

  refreshSlotState(week: number) {
    const myMask = encodeBusyMask(this.courses, week);
    const myCode = encodeSlotCode(this.courses, week);
    const masks = [myMask, ...this.data.peers.map((peer) => peer.mask)];
    this.setData({
      week,
      myMask,
      myCode,
      participantCount: masks.length,
      grid: computeCommonFreeGrid(masks),
    });
  },

  onTabTap(event: { currentTarget: { dataset: { tab?: string } } }) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'slots' && tab !== 'gpa') return;
    this.setData({ activeTab: tab });
  },

  onPrevWeek() {
    if (this.data.week <= 1) return;
    this.refreshSlotState(this.data.week - 1);
  },

  onNextWeek() {
    if (this.data.week >= this.data.totalWeeks) return;
    this.refreshSlotState(this.data.week + 1);
  },

  onCopyMyCode() {
    wx.setClipboardData({
      data: this.data.myCode,
      success: () => wx.showToast({ title: '空档口令已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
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
    const nextPeers: PeerEntry[] = [
      ...this.data.peers,
      {
        id: `peer-${peerSeq}`,
        label: `队友 ${this.data.peers.length + 1}`,
        week: decoded.week,
        mask: decoded.mask,
        code: decoded.code,
      },
    ];
    const weekNote = decoded.week !== this.data.week
      ? `已加入（注意：该口令为第 ${decoded.week} 周，你当前查看第 ${this.data.week} 周）`
      : '';
    this.setData({ peers: nextPeers, peerInput: '', peerError: weekNote });
    this.refreshSlotState(this.data.week);
  },

  onRemovePeer(event: { currentTarget: { dataset: { id?: string } } }) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    const nextPeers = this.data.peers
      .filter((peer) => peer.id !== id)
      .map((peer, index) => ({ ...peer, label: `队友 ${index + 1}` }));
    this.setData({ peers: nextPeers, peerError: '' });
    this.refreshSlotState(this.data.week);
  },

  onCopyInvite() {
    const text = buildStudyInviteText(this.data.week, this.data.participantCount, this.data.grid);
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '约自习建议已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },

  onScoreInput(event: { currentTarget: { dataset: { id?: string } }; detail: { value: string } }) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    const nextItems = this.data.gpaItems.map((item) => (
      item.id === id ? { ...item, scoreText: event.detail.value } : item
    ));
    this.setData({
      gpaItems: nextItems,
      gpaSummary: calculateGpaSummary(nextItems),
    });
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
    this.setData({
      gpaItems: nextItems,
      gpaSummary: calculateGpaSummary(nextItems),
      customName: '',
      customCredits: '',
      customError: '',
    });
  },

  onClearScores() {
    const nextItems = this.data.gpaItems.map((item) => ({ ...item, scoreText: '' }));
    this.setData({
      gpaItems: nextItems,
      gpaSummary: calculateGpaSummary(nextItems),
    });
  },

  openImport() {
    wx.navigateTo({ url: '/pages/timetable/import/index' });
  },

  onShareAppMessage() {
    return timetableToolsShare(this.data.myCode, this.data.week);
  },
});
