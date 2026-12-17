const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function loadModule(rel) {
  const full = path.resolve(rel);
  delete require.cache[full];
  return require(full);
}

function makeStorageStub() {
  const store = new Map();
  const wx = {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, val) => { store.set(key, val); },
    removeStorageSync: (key) => { store.delete(key); },
  };
  return { store, wx };
}

function sampleCourse(overrides = {}) {
  return {
    id: 'c_jsp',
    name: '使用JSP开发Web应用系统',
    credits: '4.0',
    teacher: '林老师',
    weekday: 3,
    startSection: 3,
    endSection: 4,
    sectionRanges: [{ start: 3, end: 4 }],
    weeks: [1, 2, 14],
    weeksRecognized: true,
    weekText: '1-2,14周',
    location: '博雅楼-B602,清远',
    campus: '清远校区',
    siteNumber: '38',
    note: '带U盘;实验四',
    warnings: [],
    source: 'excel',
    semester: '2026-2027学年第一学期',
    rawText: '',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. 多人空档聚合（2–8 人、备注清洗、热力计数、全员无空档次优推荐）
// ---------------------------------------------------------------------------

test('多人空档聚合：支持上限 8 人、输出每格空闲人数与最多人空闲次优推荐', () => {
  const tools = loadModule('dist/services/timetable/tools.js');
  assert.equal(tools.MAX_COMMON_PEERS, 8);

  // 构造 6 位同学：全员 30 格没有任何一格 6/6 空，但周一 1-2 (bit 0) 与周三 3-4 (bit 13) 有 5/6 空
  const ALL_30 = 0x3fffffff;
  const bit = (wd, slot) => (wd - 1) * 6 + (slot - 1);
  const masks = [
    ALL_30 ^ (1 << bit(1, 1)) ^ (1 << bit(3, 2)), // 空 周一1-2, 周三3-4
    ALL_30 ^ (1 << bit(1, 1)) ^ (1 << bit(3, 2)),
    ALL_30 ^ (1 << bit(1, 1)) ^ (1 << bit(3, 2)),
    ALL_30 ^ (1 << bit(1, 1)) ^ (1 << bit(3, 2)),
    ALL_30 ^ (1 << bit(1, 1)) ^ (1 << bit(3, 2)),
    ALL_30 ^ (1 << bit(5, 3)), // 第 6 人这两个时间都忙，只空周五5-6
  ];

  const grid = tools.computeCommonFreeGrid(masks);
  assert.equal(grid.freeCount, 0);
  assert.equal(grid.totalParticipants, 6);
  assert.equal(grid.bestPartialCount, 5);

  const mon12 = grid.rows[0].cells[0];
  assert.equal(mon12.free, false);
  assert.equal(mon12.freeCount, 5);
  assert.equal(mon12.totalCount, 6);
  assert.equal(mon12.bestPartial, true);

  const fri56 = grid.rows[2].cells[4];
  assert.equal(fri56.freeCount, 1);
  assert.equal(fri56.bestPartial, false);

  assert.ok(grid.bestPartialSuggestions.some((s) => s.includes('周一') && s.includes('1–2节')));
  assert.ok(grid.bestPartialSuggestions.some((s) => s.includes('周三') && s.includes('3–4节')));

  const invite = tools.buildStudyInviteText(14, 6, grid);
  assert.match(invite, /5\/6/);
  assert.match(invite, /周一/);

  // 备注清洗：截断至 8 字、空白回退默认队友 N
  assert.equal(tools.normalizePeerAlias('  组长小陈  ', 1), '组长小陈');
  assert.equal(tools.normalizePeerAlias('   ', 3), '队友 3');
  assert.equal(tools.normalizePeerAlias('非常长的一个小组同学备注名', 2), '非常长的一个小组');
});

// ---------------------------------------------------------------------------
// 2. 目标均绩反推（可达 / 不可达 / 极易达 / 非法输入）
// ---------------------------------------------------------------------------

test('目标均绩反推：精准计算剩余所需绩点与分数，正确区分不可达与非法输入', () => {
  const tools = loadModule('dist/services/timetable/tools.js');

  // 已修 10 学分 3.45 均绩，目标 3.80，剩余 12.5 学分：
  // 总学分 22.5 * 3.80 = 85.5；已得 34.5；需 51.0 / 12.5 = 4.08（约 90.8 分）
  const ok = tools.calculateTargetGpaPlan({
    countedCredits: 10,
    weightedGpa: 3.45,
    targetGpaText: '3.80',
    remainingCreditsText: '12.5',
  });
  assert.equal(ok.kind, 'achievable');
  assert.equal(ok.requiredGpa, 4.08);
  assert.equal(ok.requiredScore, 90.8);
  assert.match(ok.summary, /4\.08/);
  assert.match(ok.summary, /90\.8/);

  // 不可达：目标 4.50，剩余全 5.0 最高也只有 (34.5 + 62.5) / 22.5 = 4.31
  const unreachable = tools.calculateTargetGpaPlan({
    countedCredits: 10,
    weightedGpa: 3.45,
    targetGpaText: '4.50',
    remainingCreditsText: '12.5',
  });
  assert.equal(unreachable.kind, 'unreachable');
  assert.equal(unreachable.maxAchievableGpa, 4.31);
  assert.match(unreachable.summary, /4\.31/);

  // 极易达：已修 10 学分 4.50，目标 2.00，剩余 5 学分：所需 (30 - 45)/5 <= 0
  const easy = tools.calculateTargetGpaPlan({
    countedCredits: 10,
    weightedGpa: 4.5,
    targetGpaText: '2.00',
    remainingCreditsText: '5',
  });
  assert.equal(easy.kind, 'already_safe');

  // 尚未填入任何已有成绩时也能按剩余学分直接反推
  const fresh = tools.calculateTargetGpaPlan({
    countedCredits: 0,
    weightedGpa: null,
    targetGpaText: '3.60',
    remainingCreditsText: '18',
  });
  assert.equal(fresh.kind, 'achievable');
  assert.equal(fresh.requiredGpa, 3.6);
  assert.equal(fresh.requiredScore, 86);

  // 非法输入拦截
  assert.equal(tools.calculateTargetGpaPlan({ countedCredits: 10, weightedGpa: 3.5, targetGpaText: '5.5', remainingCreditsText: '10' }).kind, 'invalid');
  assert.equal(tools.calculateTargetGpaPlan({ countedCredits: 10, weightedGpa: 3.5, targetGpaText: '0', remainingCreditsText: '10' }).kind, 'invalid');
  assert.equal(tools.calculateTargetGpaPlan({ countedCredits: 10, weightedGpa: 3.5, targetGpaText: '3.8', remainingCreditsText: '0' }).kind, 'invalid');
  assert.equal(tools.calculateTargetGpaPlan({ countedCredits: 10, weightedGpa: 3.5, targetGpaText: '', remainingCreditsText: '10' }).kind, 'idle');
});

// ---------------------------------------------------------------------------
// 3. 课表 .ics 日历导出（RFC 5545、转义、未填开学日拦截、未填作息全天兜底）
// ---------------------------------------------------------------------------

test('课表 .ics 导出：无开学日拦截；有作息导精确时刻；无作息导全天且不编造时刻', () => {
  const ics = loadModule('dist/services/timetable/ics.js');
  const settingsModule = loadModule('dist/services/timetable/settings.js');

  const noStart = settingsModule.emptySettings();
  const blocked = ics.buildTimetableIcs({
    courses: [sampleCourse()],
    settings: noStart,
    scope: 'week',
    week: 1,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'missing_start_date');

  // 有开学日（2026-09-07 为周一）且已填第 3-4 节作息
  const timedSettings = settingsModule.emptySettings();
  timedSettings.startDate = '2026-09-07';
  timedSettings.totalWeeks = 18;
  timedSettings.sectionTimes[2] = { start: '10:10', end: '10:55' };
  timedSettings.sectionTimes[3] = { start: '11:00', end: '11:45' };

  const resTimed = ics.buildTimetableIcs({
    courses: [sampleCourse({ weeks: [1, 2] })],
    settings: timedSettings,
    scope: 'semester',
    week: 1,
  });
  assert.equal(resTimed.ok, true);
  assert.equal(resTimed.eventCount, 2);
  assert.equal(resTimed.timedEventCount, 2);
  assert.equal(resTimed.allDayEventCount, 0);
  // 第 1 周周三 = 2026-09-09，第 2 周周三 = 2026-09-16
  assert.match(resTimed.content, /^BEGIN:VCALENDAR\r\n/);
  assert.match(resTimed.content, /END:VCALENDAR\r\n$/);
  assert.match(resTimed.content, /DTSTART;TZID=Asia\/Shanghai:20260909T101000/);
  assert.match(resTimed.content, /DTEND;TZID=Asia\/Shanghai:20260909T114500/);
  assert.match(resTimed.content, /DTSTART;TZID=Asia\/Shanghai:20260916T101000/);
  // RFC 5545 逗号与分号必须转义
  assert.match(resTimed.content, /LOCATION:博雅楼-B602\\,清远/);
  assert.match(resTimed.content, /带U盘\\;实验四/);

  // 仅导出单周（第 2 周）
  const resWeekOnly = ics.buildTimetableIcs({
    courses: [sampleCourse({ weeks: [1, 2] })],
    settings: timedSettings,
    scope: 'week',
    week: 2,
  });
  assert.equal(resWeekOnly.ok, true);
  assert.equal(resWeekOnly.eventCount, 1);
  assert.match(resWeekOnly.content, /20260916T101000/);

  // 有开学日但未填作息：必须导出全天事件 VALUE=DATE，绝不编造时刻
  const untimedSettings = settingsModule.emptySettings();
  untimedSettings.startDate = '2026-09-07';
  const resAllDay = ics.buildTimetableIcs({
    courses: [sampleCourse({ weeks: [1] }), sampleCourse({ id: 'bad', weeks: [] })],
    settings: untimedSettings,
    scope: 'semester',
    week: 1,
  });
  assert.equal(resAllDay.ok, true);
  assert.equal(resAllDay.eventCount, 1);
  assert.equal(resAllDay.allDayEventCount, 1);
  assert.equal(resAllDay.skippedCourses, 1);
  assert.match(resAllDay.content, /DTSTART;VALUE=DATE:20260909/);
  assert.match(resAllDay.content, /DTEND;VALUE=DATE:20260910/);
  assert.doesNotMatch(resAllDay.content, /T080000|T081500|T101000/);
});

// ---------------------------------------------------------------------------
// 4. 课程本机随手记（作业 DDL + 考勤计数）
// ---------------------------------------------------------------------------

test('课程本机随手记：考勤计数 0 下限与清零、作业待办增删勾选排序及课程隔离', () => {
  const stub = makeStorageStub();
  globalThis.wx = stub.wx;
  const notes = loadModule('dist/services/timetable/notes.js');

  // 初始为空
  const empty = notes.loadCourseNote('c1');
  assert.equal(empty.absenceCount, 0);
  assert.deepEqual(empty.todos, []);

  // 考勤下限为 0，不能减为负数
  assert.equal(notes.adjustCourseAbsence('c1', -1).absenceCount, 0);
  assert.equal(notes.adjustCourseAbsence('c1', 1).absenceCount, 1);
  assert.equal(notes.adjustCourseAbsence('c1', 1).absenceCount, 2);
  assert.equal(notes.resetCourseAbsence('c1').absenceCount, 0);

  // 空标题待办被拒
  assert.equal(notes.addCourseTodo('c1', '   ', '').ok, false);
  // 非法日期被拒
  assert.equal(notes.addCourseTodo('c1', '交实验报告', '2026/99/99').ok, false);

  // 正常添加两条待办
  const a1 = notes.addCourseTodo('c1', '交实验四报告', '2026-12-20');
  const a2 = notes.addCourseTodo('c1', '带实训 U 盘', '');
  assert.equal(a1.ok, true);
  assert.equal(a2.ok, true);
  assert.equal(a2.note.todos.length, 2);

  // 勾选第一条完成后，未完成应排在已完成前面
  const toggled = notes.toggleCourseTodo('c1', a1.todo.id);
  assert.equal(toggled.todos[0].done, false);
  assert.equal(toggled.todos[1].done, true);

  // 删除待办
  const removed = notes.removeCourseTodo('c1', a2.todo.id);
  assert.equal(removed.todos.length, 1);

  // 另一门课严格隔离
  assert.equal(notes.loadCourseNote('c2').todos.length, 0);
  assert.equal(notes.loadCourseNote('c2').absenceCount, 0);

  // 损坏缓存降级为空不崩
  stub.store.set(notes.COURSE_NOTES_STORAGE_KEY, '{bad json');
  assert.equal(notes.loadCourseNote('c1').absenceCount, 0);
});

// ---------------------------------------------------------------------------
// 5. 首页此刻课表精准倒计时（仅已填作息时输出）
// ---------------------------------------------------------------------------

test('首页此刻课表倒计时：精确到分钟与小时；未填作息绝不输出假倒计时', () => {
  const nowMod = loadModule('dist/services/timetable/now.js');
  const settingsModule = loadModule('dist/services/timetable/settings.js');

  assert.equal(nowMod.formatCountdownBadge('next', 14), '14 分钟后上课');
  assert.equal(nowMod.formatCountdownBadge('next', 60), '1 小时后上课');
  assert.equal(nowMod.formatCountdownBadge('next', 95), '1 小时 35 分后上课');
  assert.equal(nowMod.formatCountdownBadge('next', 0), '即将上课');
  assert.equal(nowMod.formatCountdownBadge('current', 28), '距下课 28 分钟');
  assert.equal(nowMod.formatCountdownBadge('current', 75), '距下课 1 小时 15 分');
  assert.equal(nowMod.formatCountdownBadge('current', 0), '即将下课');

  const filled = settingsModule.emptySettings();
  filled.sectionTimes[2] = { start: '10:10', end: '10:55' };
  filled.sectionTimes[3] = { start: '11:00', end: '11:45' };

  // 09:56 -> 距第 3-4 节（10:10）上课还有 14 分钟
  assert.equal(nowMod.sectionCountdownBadge('next', 3, 4, filled, 9 * 60 + 56), '14 分钟后上课');
  // 11:17 -> 正在上第 3-4 节（11:45 下课），距下课 28 分钟
  assert.equal(nowMod.sectionCountdownBadge('current', 3, 4, filled, 11 * 60 + 17), '距下课 28 分钟');

  // 未填作息或对应节次缺时刻 -> 严格返回空字符串
  const blank = settingsModule.emptySettings();
  assert.equal(nowMod.sectionCountdownBadge('next', 3, 4, blank, 9 * 60 + 56), '');
  assert.equal(nowMod.sectionCountdownBadge('current', 3, 4, blank, 11 * 60 + 17), '');
});

// ---------------------------------------------------------------------------
// 6. 页面级交互闭环（工具箱三页签 / 课表详情本机随手记 / 首页精准倒计时）
// ---------------------------------------------------------------------------

const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function instantiatePage(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch, cb) => {
    for (const [key, value] of Object.entries(patch)) {
      if (!key.includes('.')) {
        page.data[key] = value;
        continue;
      }
      const parts = key.split('.');
      let target = page.data;
      for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
      target[parts[parts.length - 1]] = value;
    }
    if (typeof cb === 'function') cb();
  };
  return page;
}

function makePageWxStub(cloudHandler) {
  const store = new Map();
  const calls = { toast: [], clipboard: [], sharedFiles: [], modal: [], navigate: [] };
  const writtenFiles = new Map();
  const wx = {
    env: { USER_DATA_PATH: '/mock-user-data' },
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: (k) => { store.delete(k); },
    getFileSystemManager: () => ({
      writeFileSync: (filePath, data) => { writtenFiles.set(filePath, data); },
    }),
    shareFileMessage: (opts) => {
      calls.sharedFiles.push(opts);
      opts.success?.();
    },
    setClipboardData: (opts) => {
      calls.clipboard.push(opts.data);
      opts.success?.();
    },
    showToast: (opts) => calls.toast.push(opts.title),
    showModal: (opts) => { calls.modal.push(opts); opts.success?.({ confirm: true }); },
    navigateTo: (opts) => calls.navigate.push(opts.url),
    navigateBack: () => calls.navigate.push('back'),
    reLaunch: (opts) => calls.navigate.push(opts.url),
    switchTab: (opts) => { calls.navigate.push(opts.url); opts.success?.(); },
    setNavigationBarTitle: () => {},
    pageScrollTo: () => {},
    cloud: {
      callFunction: ({ name, data }) => Promise.resolve({ result: cloudHandler(name, data) }),
    },
  };
  return { store, calls, writtenFiles, wx };
}

function loadDistPage(route, stub) {
  globalThis.wx = stub.wx;
  const filename = path.resolve(`dist/pages/${route}/index.js`);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiatePage(options); },
    wx: stub.wx,
    getCurrentPages: () => [{}, {}],
    require: createRequire(filename),
    exports: {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  }, { filename });
  return page;
}

test('工具箱页面：自定义备注多人比对、目标均绩反推与 .ics 文件分享/复制闭环', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  const settings = settingsModule.emptySettings();
  settings.startDate = '2026-09-07';
  settings.totalWeeks = 18;
  settings.sectionTimes[2] = { start: '10:10', end: '10:55' };
  settings.sectionTimes[3] = { start: '11:00', end: '11:45' };

  const stub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') {
      return { ok: true, courses: [sampleCourse({ id: 'c1', credits: '4.0', weeks: [1] }), sampleCourse({ id: 'c2', name: '操作系统', credits: '3.0', weekday: 4, weeks: [1] })], semester: '2026秋', updatedAt: '', count: 2 };
    }
    if (name === 'timetable' && data.action === 'getSettings') {
      return { ok: true, settings };
    }
    return { ok: true };
  });

  const page = loadDistPage('timetable/tools', stub);
  await page.onLoad({ tab: 'slots' });

  // 带自定义备注加入队友，且移除其他队友时不覆盖自定义备注
  page.onPeerAliasInput({ detail: { value: '组长小陈' } });
  page.onPeerInput({ detail: { value: 'LN-W01-00000001' } });
  page.onAddPeer();
  page.onPeerInput({ detail: { value: 'LN-W01-00000002' } });
  page.onAddPeer();
  assert.equal(page.data.peers.length, 2);
  assert.equal(page.data.peers[0].label, '组长小陈');
  assert.equal(page.data.peers[1].label, '队友 2');
  page.onRemovePeer({ currentTarget: { dataset: { id: page.data.peers[1].id } } });
  assert.equal(page.data.peers[0].label, '组长小陈');

  // 切换到算绩点，填 1 门成绩并输入目标均绩 3.80，验证自动读取剩余 3.0 学分反推
  page.onTabTap({ currentTarget: { dataset: { tab: 'gpa' } } });
  page.onScoreInput({ currentTarget: { dataset: { id: 'c1' } }, detail: { value: '85' } });
  page.onTargetGpaInput({ detail: { value: '3.80' } });
  assert.equal(page.data.remainingCreditsInput, '3');
  assert.equal(page.data.targetGpaPlan.kind, 'achievable');

  // 切换到导出日历：先切至整学期范围（因测试样本只在第 1 周有课），执行分享 .ics 文件与复制文本
  page.onTabTap({ currentTarget: { dataset: { tab: 'ics' } } });
  page.onIcsScopeTap({ currentTarget: { dataset: { scope: 'semester' } } });
  assert.equal(page.data.icsPreview.ok, true);
  assert.equal(page.data.icsPreview.eventCount, 2);
  page.onShareIcsFile();
  assert.equal(stub.calls.sharedFiles.length, 1);
  assert.ok(stub.writtenFiles.has('/mock-user-data/lingnan-timetable-semester.ics'));
  page.onCopyIcsText();
  assert.ok(stub.calls.clipboard.some((txt) => txt.includes('BEGIN:VCALENDAR')));
});

test('课表详情底抽屉：本机考勤步进与清零、作业待办增删勾选并按课程隔离', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  const stub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') {
      return {
        ok: true,
        courses: [sampleCourse({ id: 'c1', weeks: [1] }), sampleCourse({ id: 'c2', name: '大学英语', weekday: 2, weeks: [1] })],
        semester: '2026秋',
        updatedAt: '',
        count: 2,
      };
    }
    if (name === 'timetable' && data.action === 'getSettings') {
      return { ok: true, settings: settingsModule.emptySettings() };
    }
    return { ok: true };
  });

  const page = loadDistPage('timetable', stub);
  page.onLoad({ today: '2026-09-09', week: '1' });
  await page.load();

  page.showSheet('c1');
  assert.equal(page.data.sheetNote.absenceCount, 0);
  page.onNoteAbsencePlus();
  page.onNoteAbsencePlus();
  page.onNoteAbsenceMinus();
  assert.equal(page.data.sheetNote.absenceCount, 1);

  page.onNoteInput({ detail: { value: '交实验四报告' } });
  page.onNoteDueChange({ detail: { value: '2026-12-20' } });
  page.onNoteAddTodo();
  assert.equal(page.data.sheetNote.todos.length, 1);
  assert.equal(page.data.sheetNote.todos[0].dueDate, '2026-12-20');

  const todoId = page.data.sheetNote.todos[0].id;
  page.onNoteToggleTodo({ currentTarget: { dataset: { id: todoId } } });
  assert.equal(page.data.sheetNote.todos[0].done, true);

  page.onNoteAbsenceReset();
  assert.equal(page.data.sheetNote.absenceCount, 0);

  // 切到另一门课 c2，本机随手记严格隔离
  page.showSheet('c2');
  assert.equal(page.data.sheetNote.todos.length, 0);
  assert.equal(page.data.sheetNote.absenceCount, 0);
});

test('首页此刻课表卡：已填作息显示课前/课中倒计时；未填作息绝不显示倒计时', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  const filled = settingsModule.emptySettings();
  filled.startDate = '2026-09-07';
  filled.totalWeeks = 18;
  filled.sectionTimes[2] = { start: '10:10', end: '10:55' };
  filled.sectionTimes[3] = { start: '11:00', end: '11:45' };

  let currentSettings = filled;
  const stub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') {
      return { ok: true, courses: [sampleCourse({ id: 'c1', weekday: 3, weeks: [1] })], semester: '2026秋', updatedAt: '', count: 1 };
    }
    if (name === 'timetable' && data.action === 'getSettings') {
      return { ok: true, settings: currentSettings };
    }
    return { ok: true };
  });

  // 课前 09:56（596 分钟）-> 14 分钟后上课
  const pageBefore = loadDistPage('home', stub);
  await pageBefore.onLoad({ today: '2026-09-09', clock: String(9 * 60 + 56) });
  assert.equal(pageBefore.data.hero.mode, 'class');
  assert.equal(pageBefore.data.hero.isRunning, false);
  assert.equal(pageBefore.data.hero.countdownText, '14 分钟后上课');

  // 课中 11:17（677 分钟）-> 距下课 28 分钟
  const pageDuring = loadDistPage('home', stub);
  await pageDuring.onLoad({ today: '2026-09-09', clock: String(11 * 60 + 17) });
  assert.equal(pageDuring.data.hero.mode, 'class');
  assert.equal(pageDuring.data.hero.isRunning, true);
  assert.equal(pageDuring.data.hero.countdownText, '距下课 28 分钟');

  // 未填作息 -> unknown-times，countdownText 为空
  currentSettings = settingsModule.emptySettings();
  currentSettings.startDate = '2026-09-07';
  const pageUntimed = loadDistPage('home', stub);
  await pageUntimed.onLoad({ today: '2026-09-09', clock: String(9 * 60 + 56) });
  assert.equal(pageUntimed.data.hero.mode, 'unknown-times');
  assert.equal(pageUntimed.data.hero.countdownText, '');
});
