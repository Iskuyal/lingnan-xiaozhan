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
  const prevWx = globalThis.wx;
  const stub = makeStorageStub();
  globalThis.wx = stub.wx;
  try {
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
  } finally {
    if (prevWx === undefined) delete globalThis.wx;
    else globalThis.wx = prevWx;
  }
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

function withGlobalWx(wxStub, fn) {
  const prevWx = globalThis.wx;
  const hadWx = Object.prototype.hasOwnProperty.call(globalThis, 'wx');
  const restore = () => {
    if (hadWx) globalThis.wx = prevWx;
    else delete globalThis.wx;
  };
  if (wxStub === undefined) delete globalThis.wx;
  else globalThis.wx = wxStub;
  try {
    const res = fn();
    if (res && typeof res.then === 'function') return res.finally(restore);
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

function loadDistPage(route, stub, extraGlobals = {}) {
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
    ...extraGlobals,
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

  await withGlobalWx(stub.wx, async () => {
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

  await withGlobalWx(stub.wx, async () => {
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

  await withGlobalWx(stub.wx, async () => {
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
});

// ---------------------------------------------------------------------------
// 7. 集成审查 TDD 回归（先红后绿）
// ---------------------------------------------------------------------------

test('多人空档聚合：3 人以上最大次优空闲不足 2 人时不标 bestPartial', () => {
  const tools = loadModule('dist/services/timetable/tools.js');
  const ALL_30 = 0x3fffffff;

  const allBusy = tools.computeCommonFreeGrid([ALL_30, ALL_30, ALL_30]);
  assert.equal(allBusy.bestPartialCount, 0);
  assert.deepEqual(allBusy.bestPartialSuggestions, []);
  assert.equal(allBusy.rows.flatMap((r) => r.cells).filter((c) => c.bestPartial).length, 0);

  const oneFree = tools.computeCommonFreeGrid([ALL_30 ^ 1, ALL_30, ALL_30]);
  assert.equal(oneFree.bestPartialCount, 0);
  assert.deepEqual(oneFree.bestPartialSuggestions, []);
  assert.equal(oneFree.rows.flatMap((r) => r.cells).filter((c) => c.bestPartial).length, 0);

  const twoFree = tools.computeCommonFreeGrid([ALL_30 ^ 1, ALL_30 ^ 1, ALL_30]);
  assert.equal(twoFree.bestPartialCount, 2);
  assert.equal(twoFree.rows[0].cells[0].bestPartial, true);
  assert.equal(twoFree.rows.flatMap((r) => r.cells).filter((c) => c.bestPartial).length, 1);
  assert.equal(twoFree.bestPartialSuggestions.length, 1);
});

test('目标均绩反推：向上取整并优先使用 rawGpaSum，避免 0.01 向下舍入偏差', () => {
  const tools = loadModule('dist/services/timetable/tools.js');

  const ceilPlan = tools.calculateTargetGpaPlan({
    countedCredits: 2,
    weightedGpa: 3.0,
    targetGpaText: '3.50',
    remainingCreditsText: '3',
  });
  assert.equal(ceilPlan.kind, 'achievable');
  assert.equal(ceilPlan.requiredGpa, 3.84);
  assert.ok((2 * 3.0 + ceilPlan.requiredGpa * 3) / 5 >= 3.5);

  const summary = tools.calculateGpaSummary([
    { name: '课程A', credits: 1, scoreText: '85' },
    { name: '课程B', credits: 2, scoreText: '83' },
  ]);
  assert.equal(summary.weightedGpa, 3.37);
  assert.ok(typeof summary.rawGpaSum === 'number' && Math.abs(summary.rawGpaSum - 10.1) < 1e-9);
  const exactPlan = tools.calculateTargetGpaPlan({
    countedCredits: summary.countedCredits,
    weightedGpa: summary.weightedGpa,
    rawGpaSum: summary.rawGpaSum,
    targetGpaText: '3.50',
    remainingCreditsText: '3',
  });
  assert.equal(exactPlan.kind, 'achievable');
  assert.equal(exactPlan.requiredGpa, 3.64);
  assert.ok((summary.rawGpaSum + exactPlan.requiredGpa * 3) / 6 >= 3.5);
});

test('课表 .ics 导出：含 VTIMEZONE、UTF-8 75 字节安全折行、UID 防碰撞、跳过未识别周次与非周一开学日对齐', () => {
  const ics = loadModule('dist/services/timetable/ics.js');
  const settingsModule = loadModule('dist/services/timetable/settings.js');

  const settings = settingsModule.emptySettings();
  settings.startDate = '2026-09-01'; // 周二（非周一）
  settings.totalWeeks = 18;
  settings.sectionTimes[0] = { start: '08:20', end: '09:05' };
  settings.sectionTimes[1] = { start: '09:15', end: '10:00' };

  const longTitle = '面向对象程序设计及企业级全栈微服务架构综合实训课程演示标题超长中文测试文本';
  const res = ics.buildTimetableIcs({
    courses: [
      sampleCourse({ id: 'same_prefix_1234567890123456789012_A', name: longTitle, weekday: 1, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [1] }),
      sampleCourse({ id: 'same_prefix_1234567890123456789012_B', name: '课程B', weekday: 3, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [1] }),
      sampleCourse({ id: '高数', name: '高数', weekday: 1, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [1] }),
      sampleCourse({ id: '英语', name: '英语', weekday: 1, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [1] }),
      sampleCourse({ id: 'unrec', name: '未识别周次', weekday: 2, weeks: [1, 2], weeksRecognized: false }),
    ],
    settings,
    scope: 'week',
    week: 1,
  });
  assert.equal(res.ok, true);
  assert.equal(res.eventCount, 4);
  assert.equal(res.skippedCourses, 1);

  assert.match(res.content, /BEGIN:VTIMEZONE\r\n[\s\S]*TZID:Asia\/Shanghai\r\n[\s\S]*END:VTIMEZONE\r\n/);

  const rawLines = res.content.split('\r\n');
  for (const line of rawLines) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `ICS 行超出 75 字节：${line}`);
    assert.equal(line.includes('\uFFFD'), false, '折行不得截断多字节 UTF-8 字符');
  }
  const unfolded = res.content.replace(/\r\n /g, '');
  assert.ok(unfolded.includes(`SUMMARY:${longTitle}`), '展开折行后应完整保留长中文标题');

  const uids = unfolded.split('\r\n').filter((l) => l.startsWith('UID:'));
  assert.equal(uids.length, 4);
  assert.equal(new Set(uids).size, 4, `UID 发生碰撞：${uids.join(', ')}`);

  // 2026-09-01 是周二 -> 第 1 周周一为 2026-08-31，周三为 2026-09-02
  assert.match(unfolded, /DTSTART;TZID=Asia\/Shanghai:20260831T082000/);
  assert.match(unfolded, /DTSTART;TZID=Asia\/Shanghai:20260902T082000/);
});

test('课程本机随手记：复用 compareText 与 isValidDate、支持 removeCourseNote 且缺失 wx 时安全降级', () => {
  const src = fs.readFileSync(path.resolve('miniprogram/services/timetable/notes.ts'), 'utf8');
  assert.equal(src.includes('localeCompare'), false, 'notes.ts 不得使用 localeCompare，应改用 compareText');
  assert.match(src, /compareText/);
  assert.match(src, /isValidDate/);

  const stub = makeStorageStub();
  withGlobalWx(stub.wx, () => {
    const notes = loadModule('dist/services/timetable/notes.js');
    notes.removeCourseNote('non-existent');
    assert.equal(stub.store.has(notes.COURSE_NOTES_STORAGE_KEY), false, '删除不存在的课程随手记不应写入空对象');

    notes.adjustCourseAbsence('c1', 2);
    notes.adjustCourseAbsence('c2', 1);
    notes.removeCourseNote('c1');
    assert.equal(notes.loadCourseNote('c1').absenceCount, 0);
    assert.equal(notes.loadCourseNote('c2').absenceCount, 1);
  });

  withGlobalWx(undefined, () => {
    const notes = loadModule('dist/services/timetable/notes.js');
    assert.equal(notes.loadCourseNote('c1').absenceCount, 0);
    assert.equal(notes.adjustCourseAbsence('c1', 1).absenceCount, 1);
    notes.removeCourseNote('c1');
  });
});

test('课表详情底抽屉：demoMode 不落盘、删课清理随手记、清零弹窗切课不串写、无障碍标签与待办计数', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  const demoStub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') return { ok: true, courses: [], semester: '', updatedAt: '', count: 0 };
    if (name === 'timetable' && data.action === 'getSettings') return { ok: true, settings: settingsModule.emptySettings() };
    return { ok: true };
  });
  demoStub.store.set('timetable-demo-mode/v1', '1');

  await withGlobalWx(demoStub.wx, async () => {
    const demoPage = loadDistPage('timetable', demoStub);
    demoPage.onLoad({ today: '2026-09-09', week: '1' });
    await demoPage.load();
    assert.equal(demoPage.data.demoMode, true);
    demoPage.showSheet(demoPage.data.courses[0].id);
    demoPage.onNoteAbsencePlus();
    demoPage.onNoteInput({ detail: { value: '演示待办' } });
    demoPage.onNoteAddTodo();
    assert.equal(demoStub.store.has('ln_timetable_course_notes_v1'), false, '演示模式下随手记不得写入本机存储');
    assert.notEqual(demoPage.data.noteError, '');
  });

  let pendingModal = null;
  let courses = [sampleCourse({ id: 'c1', weeks: [1] }), sampleCourse({ id: 'c2', name: '大学英语', weekday: 2, weeks: [1] })];
  const realStub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') return { ok: true, courses, semester: '2026秋', updatedAt: '', count: courses.length };
    if (name === 'timetable' && data.action === 'getSettings') return { ok: true, settings: settingsModule.emptySettings() };
    if (name === 'timetable' && data.action === 'deleteCourse') {
      courses = courses.filter((c) => c.id !== data.id);
      return { ok: true, count: courses.length };
    }
    return { ok: true };
  });
  realStub.wx.showModal = (opts) => { pendingModal = opts; };

  await withGlobalWx(realStub.wx, async () => {
    const page = loadDistPage('timetable', realStub);
    page.onLoad({ today: '2026-09-09', week: '1' });
    await page.load();

    page.showSheet('c1');
    page.onNoteAbsencePlus();
    page.onNoteInput({ detail: { value: '作业一' } });
    page.onNoteAddTodo();
    page.onNoteInput({ detail: { value: '作业二' } });
    page.onNoteAddTodo();
    assert.equal(page.data.notePendingCount, 2);
    assert.equal(page.data.noteDoneCount, 0);
    page.onNoteToggleTodo({ currentTarget: { dataset: { id: page.data.sheetNote.todos[0].id } } });
    assert.equal(page.data.notePendingCount, 1);
    assert.equal(page.data.noteDoneCount, 1);

    page.showSheet('c2');
    page.onNoteAbsencePlus();
    page.onNoteAbsencePlus();

    // 在 c1 弹出清零确认框后切到 c2 再确认：不得串写 c2 或误清 c1
    page.showSheet('c1');
    page.onNoteAbsenceReset();
    assert.ok(pendingModal !== null);
    page.showSheet('c2');
    pendingModal.success({ confirm: true });
    assert.equal(page.data.sheetNote.absenceCount, 2);
    const savedBeforeDel = JSON.parse(realStub.store.get('ln_timetable_course_notes_v1'));
    assert.equal(savedBeforeDel.c1.absenceCount, 1);

    // 删除 c1 应同步清理 c1 随手记，保留 c2
    page.showSheet('c1');
    page.removeSheetCourse();
    await page.confirmDeleteDialog();
    const savedAfterDel = JSON.parse(realStub.store.get('ln_timetable_course_notes_v1'));
    assert.equal(Object.prototype.hasOwnProperty.call(savedAfterDel, 'c1'), false);
    assert.equal(savedAfterDel.c2.absenceCount, 2);
  });

  const wxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/index.wxml'), 'utf8');
  assert.match(wxml, /id="note-absence-minus"[^>]*aria-label="/);
  assert.match(wxml, /id="note-absence-plus"[^>]*aria-label="/);
  assert.match(wxml, /class="tt2-note-check[^"]*"[^>]*aria-label="/);
  assert.match(wxml, /class="tt2-note-del[^"]*"[^>]*aria-label="/);
  assert.match(wxml, /未完成\s*\{\{notePendingCount\}\}/);
  assert.match(wxml, /已完成\s*\{\{noteDoneCount\}\}/);
});

test('工具箱页面：onShow 刷新设置且保留队友、部分作息提示、无反引号文案与样式守卫', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  let settings = settingsModule.emptySettings();
  const stub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') {
      return {
        ok: true,
        courses: [sampleCourse({ id: 'c1', credits: '4.0', weeks: [1] })],
        semester: '2026秋',
        updatedAt: '',
        count: 1,
      };
    }
    if (name === 'timetable' && data.action === 'getSettings') return { ok: true, settings };
    return { ok: true };
  });

  await withGlobalWx(stub.wx, async () => {
    const page = loadDistPage('timetable/tools', stub);
    await page.onLoad({ tab: 'ics' });
    assert.equal(page.data.icsPreview.ok, false);

    page.onPeerAliasInput({ detail: { value: '一二三四五六七八九十' } });
    assert.equal(page.data.peerAlias.length, 8);
    page.onPeerInput({ detail: { value: 'LN-W01-00000001' } });
    page.onAddPeer();
    page.onScoreInput({ currentTarget: { dataset: { id: 'c1' } }, detail: { value: '88' } });

    const updated = settingsModule.emptySettings();
    updated.startDate = '2026-09-07';
    updated.totalWeeks = 18;
    updated.sectionTimes[2] = { start: '10:10', end: '10:55' };
    updated.sectionTimes[3] = { start: '11:00', end: '11:45' };
    settings = updated;

    assert.equal(typeof page.onShow, 'function');
    await page.onShow();
    assert.equal(page.data.icsPreview.ok, true);
    assert.equal(page.data.peers.length, 1);
    assert.equal(page.data.gpaItems.find((i) => i.id === 'c1').scoreText, '88');
  });

  const wxml = fs.readFileSync(path.resolve('miniprogram/pages/timetable/tools/index.wxml'), 'utf8');
  assert.match(wxml, /icsPreview\.allDayEventCount\s*>\s*0/);
  assert.equal(wxml.includes('`.ics`'), false, '工具箱 WXML 不得向用户渲染字面反引号 `.ics`');
  assert.match(wxml, /id="tt-ics-share"[^>]*hover-class="\{\{!icsPreview\.ok \? 'none' : 'pressed'\}\}"/);

  const wxss = fs.readFileSync(path.resolve('miniprogram/pages/timetable/tools/index.wxss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(wxss, /\.tt-seg\s*\{[^}]*height:\s*40px;/);
  for (const m of wxss.matchAll(/font-size\s*:\s*([0-9.]+)px/gi)) {
    assert.ok(Number(m[1]) >= 12, `tools/index.wxss 字号低于 12px：${m[0]}`);
  }
  const allowedWeights = new Set(['400', '600', '700']);
  for (const m of wxss.matchAll(/font-weight\s*:\s*([^;}\n]+)/gi)) {
    assert.ok(allowedWeights.has(m[1].trim()), `tools/index.wxss 字重不在 400/600/700：${m[0]}`);
  }
  assert.equal(/--ai(?:-soft)?\b/.test(wxss), false, 'tools/index.wxss 非 AI 元素不得借用 --ai / --ai-soft');
});

test('首页此刻课表卡：分钟倒计时定时器按生命周期启停，fixedClock 模式不启动', async () => {
  const settingsModule = loadModule('dist/services/timetable/settings.js');
  const stub = makePageWxStub((name, data) => {
    if (name === 'timetable' && data.action === 'list') return { ok: true, courses: [], semester: '', updatedAt: '', count: 0 };
    if (name === 'timetable' && data.action === 'getSettings') return { ok: true, settings: settingsModule.emptySettings() };
    return { ok: true };
  });

  await withGlobalWx(stub.wx, async () => {
    const timers = [];
    const cleared = [];
    const globals = {
      setInterval: (fn, ms) => {
        const id = timers.length + 10;
        timers.push({ id, fn, ms });
        return id;
      },
      clearInterval: (id) => { cleared.push(id); },
    };

    const fixedPage = loadDistPage('home', stub, globals);
    await fixedPage.onLoad({ today: '2026-09-09', clock: '596' });
    await fixedPage.onShow();
    assert.equal(timers.length, 0, 'fixedClock 注入模式不得启动分钟定时器');

    const livePage = loadDistPage('home', stub, globals);
    await livePage.onLoad({ today: '2026-09-09' });
    await livePage.onShow();
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 60000);

    livePage.onHide();
    assert.deepEqual(cleared, [timers[0].id]);

    await livePage.onShow();
    assert.equal(timers.length, 2);
    livePage.onUnload();
    assert.deepEqual(cleared, [timers[0].id, timers[1].id]);
  });
});
test('约空档：跨周队友保留但不参与本周统计，切周和移除后重算',async()=>{
  const stub=makePageWxStub(()=>({ok:true}));
  await withGlobalWx(stub.wx,async()=>{
    const p=loadDistPage('timetable/tools',stub);
    p.courses=[];
    p.setData({loading:false});
    p.refreshSlotState(1);
    p.addPeerFromText('LN-W02-00000001');
    p.addPeerFromText('LN-W01-00000002');
    assert.equal(p.data.peers.length,2);
    assert.equal(p.data.participantCount,2);
    assert.equal(p.data.grid.freeCount,29);
    p.onCopyInvite();
    assert.match(stub.calls.clipboard[0],/第 1 周 2 人共同空档/);
    p.onNextWeek();
    assert.equal(p.data.participantCount,2);
    assert.equal(p.data.grid.freeCount,29);
    p.onRemovePeer({currentTarget:{dataset:{id:p.data.peers[0].id}}});
    assert.equal(p.data.participantCount,1);
    assert.equal(p.data.grid.freeCount,30);
    p.onPrevWeek();
    assert.equal(p.data.participantCount,2);
  });
});
test('首页：仅同名同节次折叠，展开后保留原课程，刷新不丢展开状态',async()=>{
  const settings=loadModule('dist/services/timetable/settings.js').emptySettings();
  settings.startDate='2026-09-07';
  const courses=['a','b','c'].map(id=>sampleCourse({id,teacher:id+'老师',name:id==='c'?'英语':'高数',weekday:3,weeks:[1]}));
  const stub=makePageWxStub((name,data)=>data.action==='list'?{ok:true,courses,count:3,semester:'秋',updatedAt:''}:{ok:true,settings});
  await withGlobalWx(stub.wx,async()=>{
    const page=loadDistPage('home',stub);
    await page.onLoad({today:'2026-09-09',clock:'596'});
    assert.equal(page.data.brief.rows.length,3);
    assert.equal(page.data.timeline.length,2);
    assert.equal(page.data.setup.hasStart,true);
    assert.equal(page.data.setup.hasCourses,true);
    const group=page.data.timeline.find(r=>r.count===2);
    page.toggleGroup({currentTarget:{dataset:{id:group.key}}});
    page.refreshHeroClock();
    assert.equal(page.data.timeline.find(r=>r.count===2).expanded,true);
  });
});
test('工具箱：首次和刷新读失败均不能分享空表或旧口令，重试可恢复',async()=>{
  let fail=true;
  const stub=makePageWxStub((name,data)=>{
    if(data.action==='list'&&fail)throw Error('offline');
    return {ok:true,courses:[sampleCourse()],settings:loadModule('dist/services/timetable/settings.js').emptySettings()};
  });
  await withGlobalWx(stub.wx,async()=>{
    const p=loadDistPage('timetable/tools',stub);
    await p.onLoad({});
    for(let i=0;i<2;i++){
      assert.ok(p.data.loadNote);
      p.onCopyMyCode();p.onCopyInvite();
      assert.equal(stub.calls.clipboard.length,0);
      assert.doesNotMatch(p.onShareAppMessage().path,/code=/);
      fail=false;
      await p.onShow();
      assert.equal(p.data.loadNote,'');
      assert.match(p.onShareAppMessage().path,/code=/);
      fail=true;
      await p.onShow();
    }
  });
});
test('首页：仅填无关节次的作息时仍引导补齐，不能宣称已上完',async()=>{
  const settings=loadModule('dist/services/timetable/settings.js').emptySettings();
  settings.startDate='2026-09-07';
  settings.sectionTimes[0]={start:'08:00',end:'08:45'};
  const stub=makePageWxStub(()=>({ok:true,courses:[sampleCourse({weekday:3,weeks:[1]})],settings}));
  await withGlobalWx(stub.wx,async()=>{
    const p=loadDistPage('home',stub);
    await p.onLoad({today:'2026-09-09',clock:'596'});
    assert.equal(p.data.hero.mode,'unknown-times');
    assert.equal(p.data.setup.hasTimes,false);
  });
});
test('工具箱：课程可读但作息读取异常时不把第 1 周当作当前周',async()=>{
  let failed=true;
  const stub=makePageWxStub((name,data)=>{
    if(data.action==='getSettings'&&failed) return {ok:false,error:'读取失败'};
    return {ok:true,courses:[sampleCourse()],settings:loadModule('dist/services/timetable/settings.js').emptySettings()};
  });
  await withGlobalWx(stub.wx,async()=>{
    const p=loadDistPage('timetable/tools',stub);
    await p.onLoad({});
    assert.ok(p.data.loadNote);
    assert.doesNotMatch(p.onShareAppMessage().path,/code=/);
    failed=false;
    await p.onShow();
    assert.match(p.onShareAppMessage().path,/code=/);
    failed=true;
    await p.onShow();
    p.onCopyInvite();
    assert.ok(p.data.loadNote);
    assert.equal(stub.calls.clipboard.length,0);
  });
});
