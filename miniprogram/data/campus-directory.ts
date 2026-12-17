/**
 * 广清双校区偏好、省电流畅模式偏好与公开可核实校园生活黄页（纯客户端）。
 *
 * 绝对红线：所有电话、地址与链接均来自 2026-12-17 直接核查广东岭南职业技术学院官网
 * （HTTP 200 原始页面），强制携带 campus / sourceUrl / verifiedAt；
 * 官网未刊载的开放时间或值班电话一律标为「待核实 / 以学校最新通知为准」，绝不编造。
 */
export type CampusId = 'guangzhou' | 'qingyuan';
export type DirectoryCampus = CampusId | 'all';
export type DirectoryStatus = 'verified' | 'partial';

export interface CampusDirectoryItem {
  id: string;
  name: string;
  category: string;
  campus: DirectoryCampus;
  campusLabel: string;
  /** 可拨打的公开固定电话；官网未公布时为空串。 */
  phone: string;
  /** 公开邮箱；官网未公布时为空串。 */
  email: string;
  /** 公开地址或位置说明；官网未公布时标注待核实。 */
  address: string;
  /** 开放或办公时间；官网未公布时写明「以学校最新通知为准」或「待核实」。 */
  hours: string;
  note: string;
  status: DirectoryStatus;
  statusLabel: string;
  sourceLabel: string;
  sourceUrl: string;
  verifiedAt: string;
}

export const CAMPUS_PREF_STORAGE_KEY = 'campus-pref/v1';
export const LITE_MODE_STORAGE_KEY = 'ui-lite-mode/v1';
export const DIRECTORY_VERIFIED_AT = '2026-12-17';

export const CAMPUS_OPTIONS: ReadonlyArray<{ id: CampusId; label: string; shortLabel: string }> = [
  { id: 'guangzhou', label: '广州校区', shortLabel: '广州' },
  { id: 'qingyuan', label: '清远校区', shortLabel: '清远' },
];

const HOME_URL = 'https://lnc.edu.cn/';
const CONTACT_URL = 'https://lnc.edu.cn/xyjj/lxwm';

export const CAMPUS_DIRECTORY: ReadonlyArray<CampusDirectoryItem> = [
  {
    id: 'gz-office',
    name: '广州校区办公室',
    category: '校区办公',
    campus: 'guangzhou',
    campusLabel: '广州校区',
    phone: '020-22305733',
    email: '',
    address: '广州天河东圃大观中路492号（邮编 510663）',
    hours: '办公时间以学校最新通知为准',
    note: '广州校区对外办公联系电话与通讯地址。',
    status: 'verified',
    statusLabel: '已核实',
    sourceLabel: '学校官网 · 联系我们',
    sourceUrl: CONTACT_URL,
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'gz-admissions',
    name: '招生咨询热线（广州）',
    category: '招生咨询',
    campus: 'guangzhou',
    campusLabel: '广州校区',
    phone: '020-22305555',
    email: '',
    address: '广州天河东圃大观中路492号',
    hours: '接听时间以学校最新通知为准',
    note: '官网「联系我们」与首页页脚公布的广州区号招生热线。',
    status: 'verified',
    statusLabel: '已核实',
    sourceLabel: '学校官网 · 联系我们',
    sourceUrl: CONTACT_URL,
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'qy-office',
    name: '清远校区办公室',
    category: '校区办公',
    campus: 'qingyuan',
    campusLabel: '清远校区',
    phone: '0763-3918528',
    email: '',
    address: '清远市清城区东城街道大学东路8号（邮编 511510）',
    hours: '办公时间以学校最新通知为准',
    note: '清远校区对外办公联系电话与通讯地址。',
    status: 'verified',
    statusLabel: '已核实',
    sourceLabel: '学校官网 · 联系我们',
    sourceUrl: CONTACT_URL,
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'qy-admissions',
    name: '招生咨询热线（清远）',
    category: '招生咨询',
    campus: 'qingyuan',
    campusLabel: '清远校区',
    phone: '0763-3918555',
    email: '',
    address: '清远市清城区东城街道大学东路8号',
    hours: '接听时间以学校最新通知为准',
    note: '官网首页与联系我们页脚公布的清远区号招生热线。',
    status: 'verified',
    statusLabel: '已核实',
    sourceLabel: '学校官网首页页脚',
    sourceUrl: HOME_URL,
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-library',
    name: '岭南图书馆官网',
    category: '学习资源',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '',
    email: '',
    address: '具体楼层与窗口以图书馆官网公告为准',
    hours: '开馆时间待核实，以学校最新通知为准',
    note: '可通过官网链接访问馆藏与电子资源；本页不编造开馆时刻。',
    status: 'partial',
    statusLabel: '仅官网入口',
    sourceLabel: '岭南图书馆官网',
    sourceUrl: 'https://lib.lnc.edu.cn/',
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-jwc',
    name: '教务处官网',
    category: '教学教务',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '',
    email: '',
    address: '办公窗口待核实，以教务处通知为准',
    hours: '办公时间待核实，以学校最新通知为准',
    note: '查看教学通知、考务安排与教务入口；首页未公开固定电话。',
    status: 'partial',
    statusLabel: '仅官网入口',
    sourceLabel: '学校官网 · 教务处',
    sourceUrl: 'https://lnc.edu.cn/jwc',
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-xsc',
    name: '学生工作部官网',
    category: '学生事务',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '',
    email: '',
    address: '办公窗口待核实，以学生工作部通知为准',
    hours: '办公时间待核实，以学校最新通知为准',
    note: '奖助、评优与学生事务公告入口；首页未公开固定电话。',
    status: 'partial',
    statusLabel: '仅官网入口',
    sourceLabel: '学校官网 · 学生工作部',
    sourceUrl: 'https://lnc.edu.cn/xsc',
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-bw',
    name: '保卫工作部官网',
    category: '校园安全',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '',
    email: '',
    address: '值班室位置待核实，以学校最新通知为准',
    hours: '值班时间待核实，以学校最新通知为准',
    note: '栏目首页未公开 24 小时值班短号；紧急情况请直接拨打 110 或联系辅导员。',
    status: 'partial',
    statusLabel: '仅官网入口',
    sourceLabel: '学校官网 · 保卫工作部',
    sourceUrl: 'https://lnc.edu.cn/bw',
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-portal',
    name: '统一信息门户',
    category: '校内系统',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '',
    email: '',
    address: '线上网页入口（需本人在浏览器打开）',
    hours: '系统维护时段以学校最新通知为准',
    note: '学校统一门户登录页；小程序不代登任何校内账号。',
    status: 'partial',
    statusLabel: '仅官网入口',
    sourceLabel: '学校统一门户',
    sourceUrl: 'https://portals.lnc.edu.cn/',
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
  {
    id: 'all-discipline',
    name: '纪委办公电话与投诉邮箱',
    category: '监督反馈',
    campus: 'all',
    campusLabel: '两校区通用',
    phone: '0763-3918909',
    email: 'lnjw@lnedugroup.com',
    address: '两校区通用监督渠道',
    hours: '办公时间以学校最新通知为准',
    note: '官网首页页脚公布的公开投诉与监督联系方式。',
    status: 'verified',
    statusLabel: '已核实',
    sourceLabel: '学校官网首页页脚',
    sourceUrl: HOME_URL,
    verifiedAt: DIRECTORY_VERIFIED_AT,
  },
];

export function filterDirectoryByCampus(campus: CampusId): CampusDirectoryItem[] {
  return CAMPUS_DIRECTORY.filter((item) => item.campus === campus || item.campus === 'all');
}

export function campusShortLabel(campus: CampusId): string {
  return campus === 'qingyuan' ? '清远' : '广州';
}

export function loadCampusPref(): CampusId {
  if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') return 'guangzhou';
  try {
    const raw = wx.getStorageSync(CAMPUS_PREF_STORAGE_KEY);
    return raw === 'qingyuan' ? 'qingyuan' : 'guangzhou';
  } catch {
    return 'guangzhou';
  }
}

export function saveCampusPref(campus: CampusId): boolean {
  if (campus !== 'guangzhou' && campus !== 'qingyuan') return false;
  if (typeof wx === 'undefined' || typeof wx.setStorageSync !== 'function') return false;
  try {
    wx.setStorageSync(CAMPUS_PREF_STORAGE_KEY, campus);
    return true;
  } catch {
    return false;
  }
}

export function loadLiteMode(): boolean {
  if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') return false;
  try {
    return wx.getStorageSync(LITE_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveLiteMode(enabled: boolean): boolean {
  if (typeof wx === 'undefined') return false;
  try {
    if (enabled) {
      if (typeof wx.setStorageSync !== 'function') return false;
      wx.setStorageSync(LITE_MODE_STORAGE_KEY, '1');
    } else if (typeof wx.removeStorageSync === 'function') {
      wx.removeStorageSync(LITE_MODE_STORAGE_KEY);
    } else if (typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(LITE_MODE_STORAGE_KEY, '');
    }
    return true;
  } catch {
    return false;
  }
}
