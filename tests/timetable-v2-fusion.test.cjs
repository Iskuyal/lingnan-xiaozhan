const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function loadModule(rel) {
  const full = path.resolve(rel);
  delete require.cache[full];
  return require(full);
}

function sampleCourse(overrides = {}) {
  return {
    id: 'c_1',
    name: '高等数学',
    credits: '4.0',
    teacher: '林老师',
    weekday: 4,
    startSection: 1,
    endSection: 2,
    sectionRanges: [{ start: 1, end: 2 }],
    weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    weeksRecognized: true,
    weekText: '[1-16]周',
    location: '博雅楼-B302',
    campus: '清远校区',
    siteNumber: '302',
    note: '',
    warnings: [],
    source: 'excel',
    semester: '2026-2027学年第一学期',
    rawText: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function filledSettings() {
  const sectionTimes = [
    { start: '08:15', end: '09:00' },
    { start: '09:05', end: '09:50' },
    { start: '10:00', end: '10:45' },
    { start: '10:50', end: '11:35' },
    { start: '14:30', end: '15:15' },
    { start: '15:20', end: '16:05' },
    { start: '16:20', end: '17:05' },
    { start: '17:10', end: '17:55' },
    { start: '19:00', end: '19:45' },
    { start: '19:50', end: '20:35' },
    { start: '20:45', end: '21:30' },
    { start: '21:35', end: '22:20' },
  ];
  return {
    semesterName: '2026-2027学年第一学期',
    startDate: '2026-09-07',
    totalWeeks: 20,
    sectionTimes,
  };
}

test('Phase 1: presentDayView 支持课程色条、正在上课状态、午休空档与隐藏已下课', () => {
  const { presentDayView } = loadModule('dist/ui/timetable/present.js');
  const courses = [
    sampleCourse({ id: 'c1', name: '早八英语', startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }] }),
    sampleCourse({ id: 'c2', name: '形势与政策', startSection: 3, endSection: 4, sectionRanges: [{ start: 3, end: 4 }] }),
    sampleCourse({ id: 'c3', name: '数据库实训', startSection: 5, endSection: 6, sectionRanges: [{ start: 5, end: 6 }] }),
  ];

  // 10:15 正在上第 3-4 节，第 1-2 节已下课
  const day = presentDayView(courses, 14, 4, filledSettings(), {
    todayWeekday: 4,
    clockMinutes: 10 * 60 + 15,
    hideEnded: true,
  });

  assert.equal(day.totalCount, 3);
  assert.equal(day.canHideEnded, true);
  assert.equal(day.hiddenEndedCount, 1);
  assert.equal(day.allEndedHidden, false);
  assert.equal(day.rows.length, 2);
  assert.equal(day.rows[0].courseId, 'c2');
  assert.equal(day.rows[0].status, 'ongoing');
  assert.equal(day.rows[0].statusLabel, '正在上课');
  assert.ok(day.rows[0].solid.startsWith('#'), '每张日视图课卡应带真实课程色条');
  assert.equal(day.rows[1].courseId, 'c3');
  assert.equal(day.rows[1].status, 'upcoming');
  assert.ok(day.rows[1].gapBeforeLabel.includes('11:35'), '相邻两节间隔较大时应显示空档提示');

  // 18:00 全部已下课，开启 hideEnded 应提示 allEndedHidden
  const afterSchool = presentDayView(courses, 14, 4, filledSettings(), {
    todayWeekday: 4,
    clockMinutes: 18 * 60,
    hideEnded: true,
  });
  assert.equal(afterSchool.rows.length, 0);
  assert.equal(afterSchool.hiddenEndedCount, 3);
  assert.equal(afterSchool.allEndedHidden, true);
});

test('Phase 1: presentDayView 未填作息时不编造时刻且不启用隐藏已下课', () => {
  const { presentDayView } = loadModule('dist/ui/timetable/present.js');
  const { emptySettings } = loadModule('dist/services/timetable/settings.js');
  const courses = [sampleCourse({ id: 'c1', name: '高等数学' })];

  const day = presentDayView(courses, 14, 4, emptySettings(), {
    todayWeekday: 4,
    clockMinutes: 18 * 60,
    hideEnded: true,
  });

  assert.equal(day.canHideEnded, false);
  assert.equal(day.hiddenEndedCount, 0);
  assert.equal(day.rows.length, 1);
  assert.equal(day.rows[0].timeLabel, '');
  assert.equal(day.rows[0].status, 'unscheduled');
});

test('Phase 1: resolveSwipeDirection 准确区分左右滑动与垂直滚动', () => {
  const { resolveSwipeDirection } = loadModule('dist/ui/timetable/present.js');
  assert.equal(resolveSwipeDirection(200, 100, 120, 110), 'next');
  assert.equal(resolveSwipeDirection(100, 100, 180, 108), 'prev');
  assert.equal(resolveSwipeDirection(100, 100, 120, 105), null, '小于阈值不触发翻页');
  assert.equal(resolveSwipeDirection(100, 100, 160, 200), null, '纵向滑动优先，不误触翻页');
});

test('Phase 2: background.ts 浓度钳制、更换删旧图与清空清理', () => {
  const prevWx = globalThis.wx;
  const store = new Map();
  const copied = [];
  const unlinked = [];
  globalThis.wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: (k) => { store.delete(k); },
    getFileSystemManager: () => ({
      copyFileSync: (src, dest) => { copied.push({ src, dest }); },
      unlinkSync: (p) => { unlinked.push(p); },
    }),
  };
  try {
    const bg = loadModule('dist/services/timetable/background.js');
    assert.equal(bg.clampBackgroundOpacity(-5), 0);
    assert.equal(bg.clampBackgroundOpacity(120), 100);
    assert.equal(bg.clampBackgroundOpacity(Number.NaN), 30);

    const first = bg.replaceTimetableBackground('wxfile://tmp/a.jpg');
    assert.ok(first.path.startsWith('wxfile://usr/ln-timetable-bg-'));
    assert.equal(first.opacity, 30);
    assert.equal(copied.length, 1);

    const updated = bg.setTimetableBackgroundOpacity(55);
    assert.equal(updated.opacity, 55);

    const second = bg.replaceTimetableBackground('wxfile://tmp/b.png');
    assert.ok(second.path.endsWith('.png'));
    assert.equal(second.opacity, 55, '换图保留原浓度');
    assert.deepEqual(unlinked, [first.path], '换图应删除旧文件');

    const cleared = bg.clearTimetableBackground();
    assert.equal(cleared.path, '');
    assert.equal(unlinked.length, 2);
    assert.equal(unlinked[1], second.path);
  } finally {
    globalThis.wx = prevWx;
  }
});

test('Phase 2: buildDayPosterData 与 drawPosterToCanvas(day) 支持隐藏日语课且零 NaN 绘制', () => {
  const poster = loadModule('dist/services/poster/index.js');
  const courses = [
    sampleCourse({ id: 'c_jp', name: '公共外语（日语）二', startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }] }),
    sampleCourse({ id: 'c_db', name: '数据库实训', startSection: 5, endSection: 6, sectionRanges: [{ start: 5, end: 6 }] }),
  ];

  const fullDay = poster.buildDayPosterData({
    courses,
    settings: filledSettings(),
    week: 14,
    weekday: 4,
    today: '2026-12-24',
    hideJapanese: false,
  });
  assert.equal(fullDay.hasJapaneseCourse, true);
  assert.equal(fullDay.totalCount, 2);
  assert.equal(fullDay.courses[0].name, '公共外语（日语）二');

  const filtered = poster.buildDayPosterData({
    courses,
    settings: filledSettings(),
    week: 14,
    weekday: 4,
    today: '2026-12-24',
    hideJapanese: true,
  });
  assert.equal(filtered.hasJapaneseCourse, true);
  assert.equal(filtered.hideJapanese, true);
  assert.equal(filtered.totalCount, 1);
  assert.equal(filtered.courses[0].name, '数据库实训');
  assert.equal(courses.length, 2, '隐藏过滤只作用于导出模型，不改原课表数组');

  const texts = [];
  const spy = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    quadraticCurveTo(a, b, c, d) { assert.ok([a, b, c, d].every(Number.isFinite)); },
    fill() {},
    stroke() {},
    fillRect(x, y, w, h) { assert.ok([x, y, w, h].every(Number.isFinite)); },
    clearRect(x, y, w, h) { assert.ok([x, y, w, h].every(Number.isFinite)); },
    fillText(text, x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y));
      texts.push(String(text));
    },
    setLineDash() {},
    createLinearGradient() { return { addColorStop() {} }; },
  };
  const emptyTt = poster.buildTimetablePosterData({ courses: [], settings: filledSettings(), plan: null, today: '2026-12-24' });
  const emptyAch = poster.buildAchievementPosterData({ plan: null, focusWeekMinutes: 0, today: '2026-12-24' });
  poster.drawPosterToCanvas(spy, 750, 1120, 'day', 'red', emptyTt, emptyAch, filtered);
  assert.ok(texts.some((t) => t.includes('课程表')));
  assert.ok(texts.some((t) => t.includes('数据库实训')));
  assert.ok(!texts.some((t) => t.includes('日语')));
});

test('Phase 3A: 零依赖 .xlsx 导出直连云函数 parseWorkbook 无损回环', () => {
  const { buildTimetableWorkbookBytes } = loadModule('dist/services/timetable/workbook-export.js');
  const { parseWorkbook } = loadModule('dist/cloudfunctions/timetable/parse.js');

  const courses = [
    sampleCourse({
      id: 'c1',
      name: '高等数学',
      credits: '4',
      teacher: '林老师',
      weekday: 1,
      startSection: 1,
      endSection: 2,
      sectionRanges: [{ start: 1, end: 2 }],
      weeks: [1, 2, 3, 4, 5, 6, 8, 9, 10],
      weeksRecognized: true,
      weekText: '[1-6,8-10]周',
      location: '博雅楼-B302',
      campus: '清远校区',
      siteNumber: '38',
    }),
    sampleCourse({
      id: 'c2',
      name: '数据库实训',
      credits: '2',
      teacher: '张老师',
      weekday: 4,
      startSection: 5,
      endSection: 8,
      sectionRanges: [{ start: 5, end: 8 }],
      weeks: [2, 4, 6, 8],
      weeksRecognized: true,
      weekText: '[2,4,6,8]周',
      location: '实训楼-A305',
      campus: '清远校区',
      siteNumber: '12',
    }),
  ];

  const bytes = buildTimetableWorkbookBytes(courses, '2026-2027学年第一学期');
  assert.ok(bytes instanceof Uint8Array && bytes.length > 200);
  // ZIP 魔数 PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);

  const draft = parseWorkbook(Buffer.from(bytes), '2026-2027学年第一学期.xlsx');
  assert.equal(draft.meta.semester, '2026-2027学年第一学期');
  assert.equal(draft.courses.length, 2, '跨大节课程导出后应自动去重回环为 2 门课');

  const math = draft.courses.find((c) => c.name === '高等数学');
  assert.ok(math, '应解析出高等数学');
  assert.equal(math.weekday, 1);
  assert.deepEqual(math.sectionRanges, [{ start: 1, end: 2 }]);
  assert.deepEqual(math.weeks, [1, 2, 3, 4, 5, 6, 8, 9, 10]);
  assert.equal(math.location, '博雅楼-B302');

  const db = draft.courses.find((c) => c.name === '数据库实训');
  assert.ok(db, '应解析出数据库实训');
  assert.equal(db.weekday, 4);
  assert.deepEqual(db.sectionRanges, [{ start: 5, end: 8 }]);
  assert.deepEqual(db.weeks, [2, 4, 6, 8]);
});

test('Phase 3B: 多学期新增、切换、删除与向后兼容契约（客户端 + 云函数双侧）', () => {
  const client = loadModule('dist/services/timetable/settings.js');
  const cloud = loadModule('dist/cloudfunctions/timetable/settings.js');

  // 旧单学期记录：不凭空注入 semesters 字段，保持向后兼容
  const legacy = client.emptySettings();
  legacy.semesterName = '2026-2027学年第一学期';
  legacy.startDate = '2026-09-07';
  const normalizedLegacy = client.normalizeSettings(legacy);
  assert.equal(normalizedLegacy.semesters, undefined);
  assert.equal(normalizedLegacy.semesterName, '2026-2027学年第一学期');

  // resolveSemesterList 自动兼容旧单学期
  const resolved = client.resolveSemesterList(normalizedLegacy);
  assert.equal(resolved.semesters.length, 1);
  assert.equal(resolved.currentId, 'sem_default');

  // 新增第二学期并切换
  const withTwo = client.addSemesterToSettings(normalizedLegacy, {
    id: 'sem_2027_spring',
    name: '2026-2027学年第二学期',
    startDate: '2027-03-01',
    totalWeeks: 18,
  });
  assert.equal(withTwo.semesters.length, 2);
  assert.equal(withTwo.currentSemesterId, 'sem_2027_spring');
  assert.equal(withTwo.semesterName, '2026-2027学年第二学期');
  assert.equal(withTwo.totalWeeks, 18);

  // 云函数侧校验与读取保持一致
  const cloudNorm = cloud.normalizeSettingsFields(withTwo);
  assert.equal(cloudNorm.ok, true);
  assert.equal(cloudNorm.value.semesters.length, 2);
  assert.equal(cloudNorm.value.currentSemesterId, 'sem_2027_spring');
  const readBack = cloud.readStoredSettings(cloudNorm.value);
  assert.equal(readBack.semesterName, '2026-2027学年第二学期');

  // 切回默认学期
  const switched = client.switchSemesterInSettings(withTwo, 'sem_default');
  assert.equal(switched.currentSemesterId, 'sem_default');
  assert.equal(switched.semesterName, '2026-2027学年第一学期');

  // 删除第二学期；最后仅剩 1 个学期时拒绝继续删空
  const afterRemove = client.removeSemesterFromSettings(switched, 'sem_2027_spring');
  assert.equal(afterRemove.semesters.length, 1);
  const cannotEmpty = client.removeSemesterFromSettings(afterRemove, 'sem_default');
  assert.equal(cannotEmpty.semesters.length, 1, '至少保留 1 个学期');
});

test('审查回归 S0/S1: 多学期云端隔离、防跨学期清理误删、非默认学期调课拆分与级联删学期', async () => {
  const { harness } = require('./lib/timetable-harness.cjs');
  const h = harness();
  const owner = 'multi-sem-user';

  // 1. 默认学期导入 1 门课
  const save1 = await h.run(owner, {
    action: 'saveDraft',
    semester: '2026-2027学年第一学期',
    semesterId: 'sem_default',
    courses: [{
      name: '默认学期高数', credits: '4', teacher: '林老师', weekday: 1,
      startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }],
      weeks: [1, 2, 3], weeksRecognized: true, weekText: '1-3', location: 'B302', source: 'excel',
    }],
  });
  assert.equal(save1.ok, true, save1.error);

  // 2. 新建第二学期并保存设置（切到 sem_2027_spring）
  const saveSet = await h.run(owner, {
    action: 'saveSettings',
    settings: {
      semesterName: '2026-2027学年第二学期',
      startDate: '2027-03-01',
      totalWeeks: 18,
      sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })),
      semesters: [
        { id: 'sem_default', name: '2026-2027学年第一学期', startDate: '2026-09-07', totalWeeks: 20 },
        { id: 'sem_2027_spring', name: '2026-2027学年第二学期', startDate: '2027-03-01', totalWeeks: 18 },
      ],
      currentSemesterId: 'sem_2027_spring',
    },
  });
  assert.equal(saveSet.ok, true, saveSet.error);

  // 3. 第二学期手工新增 1 门课（此时第二学期无批次头），再导入 1 门课
  const manual2 = await h.run(owner, {
    action: 'createCourse',
    semester: '2026-2027学年第二学期',
    semesterId: 'sem_2027_spring',
    course: {
      name: '春季手工选修', credits: '2', teacher: '张老师', weekday: 2,
      startSection: 3, endSection: 4, sectionRanges: [{ start: 3, end: 4 }],
      weeks: [4, 5, 6], weeksRecognized: true, weekText: '4-6', location: 'A101', source: 'manual',
    },
  });
  assert.equal(manual2.ok, true, manual2.error);

  // 默认学期读取不应串出第二学期的手工课
  const defBefore = await h.run(owner, { action: 'list', semesterId: 'sem_default' });
  assert.equal(defBefore.ok, true);
  assert.deepEqual(Array.from(defBefore.courses, (c) => c.name), ['默认学期高数']);

  // 第二学期走 saveDraft 导入，再把所有课程 createdAt 拨回 5 分钟前模拟 60s 后跨学期 list
  const save2 = await h.run(owner, {
    action: 'saveDraft',
    semester: '2026-2027学年第二学期',
    semesterId: 'sem_2027_spring',
    courses: [{
      name: '春季导入数据库', credits: '3', teacher: '王老师', weekday: 3,
      startSection: 5, endSection: 6, sectionRanges: [{ start: 5, end: 6 }],
      weeks: [1, 2, 3], weeksRecognized: true, weekText: '1-3', location: 'A305', source: 'excel',
    }],
  });
  assert.equal(save2.ok, true, save2.error);
  const oldTime = new Date(Date.now() - 300_000).toISOString();
  for (const doc of h.docs) {
    if (typeof doc.createdAt === 'string') doc.createdAt = oldTime;
  }

  // 切回默认学期触发 cleanupAbandonedStages，绝不能删掉第二学期的导入课
  const listDef = await h.run(owner, { action: 'list', semesterId: 'sem_default' });
  assert.deepEqual(Array.from(listDef.courses, (c) => c.name), ['默认学期高数']);
  const listSpr = await h.run(owner, { action: 'list', semesterId: 'sem_2027_spring' });
  assert.deepEqual(Array.from(listSpr.courses, (c) => c.name), ['春季导入数据库']);

  // 4. 在非默认学期执行限定周次调课与撤销，不触碰默认学期
  const targetCourse = listSpr.courses[0];
  const scoped = await h.run(owner, {
    action: 'applyScopedChange',
    semesterId: 'sem_2027_spring',
    id: targetCourse.id,
    requestId: 'multi-sem-scoped-req-1',
    weeks: [2],
    course: { weekday: 5, sectionRanges: [{ start: 7, end: 8 }], location: 'C202' },
    expected: targetCourse,
  });
  assert.equal(scoped.ok, true, scoped.error);
  const afterScoped = await h.run(owner, { action: 'list', semesterId: 'sem_2027_spring' });
  assert.equal(afterScoped.courses.length, 2);
  const undone = await h.run(owner, { action: 'undoScopedChange', requestId: 'multi-sem-scoped-req-1' });
  assert.equal(undone.ok, true, undone.error);
  const afterUndo = await h.run(owner, { action: 'list', semesterId: 'sem_2027_spring' });
  assert.equal(afterUndo.courses.length, 1);

  // 5. 级联删除第二学期，默认学期课程完好无损
  const delSem = await h.run(owner, { action: 'deleteSemester', semesterId: 'sem_2027_spring' });
  assert.equal(delSem.ok, true);
  assert.equal((await h.run(owner, { action: 'list', semesterId: 'sem_2027_spring' })).courses.length, 0);
  assert.deepEqual(Array.from((await h.run(owner, { action: 'list', semesterId: 'sem_default' })).courses, (c) => c.name), ['默认学期高数']);
});

test('审查回归 S2: background.ts 写入存储失败时回滚新文件且不删除旧背景图', () => {
  const prevWx = globalThis.wx;
  const store = new Map([['ln_timetable_bg_v1', { path: 'wxfile://usr/old.jpg', opacity: 30 }]]);
  const unlinked = [];
  globalThis.wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: () => { throw new Error('storage full'); },
    removeStorageSync: (k) => { store.delete(k); },
    getFileSystemManager: () => ({
      copyFileSync: () => {},
      unlinkSync: (p) => { unlinked.push(p); },
    }),
  };
  try {
    const bg = loadModule('dist/services/timetable/background.js');
    assert.throws(() => bg.replaceTimetableBackground('wxfile://tmp/new.png'), /storage full/);
    assert.equal(unlinked.includes('wxfile://usr/old.jpg'), false, '写失败不得删旧图');
    assert.equal(unlinked.length, 1, '应回滚清理刚复制的新图');
    assert.ok(unlinked[0].endsWith('.png'));
  } finally {
    globalThis.wx = prevWx;
  }
});




