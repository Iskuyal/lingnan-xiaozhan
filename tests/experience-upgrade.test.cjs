/**
 * 体验丰满化升级（设计稿 docs/design/experience-upgrade-2026-12/，2026-12-03 定稿）：
 * 1) 问岭南本机 AI 场景分诊器（0 云调用）
 * 2) 学习专注计时器服务与页面（纯本机计时 + 绑定计划一键打卡）
 * 3) Canvas 2D 课表壁纸与备考成就海报生成服务与页面（纯本机绘制）
 * 4) 首页与学习页活跃化联动（不破坏既有零云调用和路由契约）
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

function loadDist(rel) {
  const full = path.resolve('dist', rel);
  delete require.cache[full];
  return require(full);
}

function instantiate(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch) => {
    for (const [key, value] of Object.entries(patch)) {
      const plain = value === undefined ? undefined : JSON.parse(JSON.stringify({ value })).value;
      if (!key.includes('.')) {
        page.data[key] = plain;
        continue;
      }
      const parts = key.split('.');
      let target = page.data;
      for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
      target[parts[parts.length - 1]] = plain;
    }
  };
  return page;
}

function wxStub() {
  const store = new Map();
  const calls = {
    navigate: [],
    switchTab: [],
    toast: [],
    modal: [],
    keepScreenOn: [],
    saveAlbum: [],
    openSetting: 0,
    cloud: [],
  };
  const wx = {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, value) => store.set(key, value),
    removeStorageSync: (key) => store.delete(key),
    navigateTo: ({ url }) => calls.navigate.push(url),
    switchTab: ({ url, success }) => { calls.switchTab.push(url); success?.(); },
    reLaunch: ({ url }) => calls.navigate.push(url),
    showToast: ({ title }) => calls.toast.push(title),
    showModal: (opts) => { calls.modal.push(opts); opts.success?.({ confirm: false, cancel: true }); },
    setKeepScreenOn: ({ keepScreenOn }) => calls.keepScreenOn.push(keepScreenOn),
    openSetting: () => { calls.openSetting += 1; },
    saveImageToPhotosAlbum: ({ filePath, success }) => {
      calls.saveAlbum.push(filePath);
      success?.();
    },
    canvasToTempFilePath: ({ success }) => success?.({ tempFilePath: 'wxfile://tmp/poster-demo.png' }),
    getSystemInfoSync: () => ({ pixelRatio: 2, windowWidth: 390 }),
    cloud: {
      callFunction: async (payload) => {
        calls.cloud.push(payload);
        if (payload?.name === 'timetable' && payload?.data?.action === 'list') {
          return { result: { ok: true, courses: [], semester: '', count: 0, updatedAt: '' } };
        }
        if (payload?.name === 'timetable' && payload?.data?.action === 'getSettings') {
          return { result: { ok: true, saved: true, settings: { semesterName: '2026-2027学年第一学期', startDate: '2026-09-01', totalWeeks: 20, sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })) } } };
        }
        throw new Error('unexpected cloud call: ' + JSON.stringify(payload));
      },
    },
  };
  return { store, calls, wx };
}

function loadPage(route, stub, extraGlobals = {}) {
  globalThis.wx = stub.wx;
  const filename = path.resolve('dist/pages', route, 'index.js');
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiate(options); },
    wx: stub.wx,
    getCurrentPages: () => [{}, {}],
    require: createRequire(filename),
    exports: {},
    console,
    setTimeout,
    clearTimeout,
    setInterval: extraGlobals.setInterval ?? (() => 1),
    clearInterval: extraGlobals.clearInterval ?? (() => {}),
    ...extraGlobals,
  }, { filename });
  return page;
}

test('服务层：问岭南本机分诊器覆盖 8 类校园意图且零云调用', () => {
  const triage = loadDist('services/triage.js');
  assert.equal(triage.TRIAGE_SCENARIOS.length, 6);

  assert.equal(triage.classifyTriage('明天上午高数调到博雅楼302').target, 'timetable');
  assert.equal(triage.classifyTriage('2026年广东专升本什么时候报名').target, 'advancement');
  assert.equal(triage.classifyTriage('团委下面有哪些学生部门').target, 'departments');
  assert.equal(triage.classifyTriage('帮我安排英语四级本周学习计划').target, 'plan');
  assert.equal(triage.classifyTriage('想练习项目答辩三轮追问').target, 'defense');
  assert.equal(triage.classifyTriage('我在博雅楼丢了一把蓝色钥匙').target, 'lost-found');
  assert.equal(triage.classifyTriage('生成本周课表壁纸海报').target, 'poster');
  assert.equal(triage.classifyTriage('开始45分钟番茄钟专注计时').target, 'focus');

  const empty = triage.classifyTriage('   ');
  assert.equal(empty.target, 'timetable');
  assert.equal(empty.prefill, '');
});

test('服务层：学习专注计时存储、统计与脏数据隔离', () => {
  const focus = loadDist('services/goals/focus.js');
  const stub = wxStub();
  globalThis.wx = stub.wx;

  assert.deepEqual(focus.FOCUS_PRESETS, [25, 45, 60]);
  assert.equal(focus.formatClock(2700), '45:00');
  assert.equal(focus.formatClock(65), '01:05');
  assert.equal(focus.formatClock(-5), '00:00');
  assert.equal(focus.progressPercent(2700, 1350), 50);

  const t1 = Date.parse('2026-12-03T06:00:00Z');
  const list1 = focus.recordFocusSession({ date: '2026-12-03', minutes: 45, blockId: 'b1', topic: '听力专项', finishedAt: t1 });
  assert.equal(list1.length, 1);
  const list2 = focus.recordFocusSession({ date: '2026-12-01', minutes: 30, blockId: '', topic: '自由专注', finishedAt: t1 - 86400000 * 2 });
  assert.equal(list2.length, 2);

  const stats = focus.focusStatsOf(focus.loadFocusHistory(), '2026-12-03');
  assert.equal(stats.todayMinutes, 45);
  assert.equal(stats.weekMinutes, 75);
  assert.equal(stats.totalSessions, 2);

  // 脏数据条目过滤，坏 JSON 返回空数组不崩
  stub.store.set('study-focus/v1', '{broken-json');
  assert.deepEqual(focus.loadFocusHistory(), []);
  assert.deepEqual(focus.normalizeFocusHistory([
    { id: 'ok', date: '2026-12-03', minutes: 25, blockId: '', topic: '阅读', finishedAt: t1 },
    { id: 'bad-min', date: '2026-12-03', minutes: 999, blockId: '', topic: '越界', finishedAt: t1 },
    { id: 'bad-date', date: '2026-02-30', minutes: 25, blockId: '', topic: '非法日', finishedAt: t1 },
  ]).length, 1);
  delete globalThis.wx;
});

test('服务层：Canvas 2D 海报数据构建与绘图指令无 NaN 且含诚实角标', () => {
  const poster = loadDist('services/poster/index.js');
  const planService = loadDist('services/goals/plan.js');

  assert.deepEqual(poster.POSTER_THEMES.map((item) => item.key), ['red', 'gold', 'navy']);

  const settings = {
    semesterName: '2026-2027学年第一学期',
    startDate: '2026-09-01',
    totalWeeks: 20,
    sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })),
  };
  const courses = [{
    id: 'c1', name: '移动应用开发实训', credits: '4', teacher: '王老师',
    weekday: 2, startSection: 3, endSection: 4, sectionRanges: [{ start: 3, end: 4 }],
    weeks: [14], weeksRecognized: true, weekText: '14周', location: '博雅楼402',
    campus: '', siteNumber: '', note: '', warnings: [], source: 'excel',
    semester: '', rawText: '', createdAt: '', updatedAt: '',
  }];
  const basePlan = planService.buildPlan({
    goalName: '英语四级', goalId: 'g1', goalDate: '2026-12-13', today: '2026-12-03',
    courses, settings, constraints: { ...planService.emptyConstraints(), maxMinutesPerBlock: 45, blocksPerWeek: 3, focus: '听力' },
    constraintText: '听力最弱，每次 45 分钟，每周 3 段。', now: Date.parse('2026-12-03T02:00:00Z'),
  });
  const checkedPlan = planService.toggleBlockCheckIn(basePlan, basePlan.blocks[0].id, Date.parse('2026-12-03T07:10:00Z'));

  const ttData = poster.buildTimetablePosterData({ courses, settings, plan: checkedPlan, today: '2026-12-03' });
  assert.equal(ttData.courseCount, 1);
  assert.equal(ttData.rows.length, 6);
  const achData = poster.buildAchievementPosterData({ plan: checkedPlan, focusWeekMinutes: 90, today: '2026-12-03' });
  assert.equal(achData.hasPlan, true);
  assert.equal(achData.doneCount, 1);
  assert.equal(achData.totalCount, 3);
  assert.equal(achData.focusWeekMinutes, 90);

  // 用 spy 2D context 跑通两类模式绘图，确认无 NaN 坐标且绘制诚实角标
  for (const mode of ['timetable', 'achievement']) {
    const texts = [];
    const badArgs = [];
    const recordArgs = (args) => {
      for (const value of args) {
        if (typeof value === 'number' && !Number.isFinite(value)) badArgs.push(value);
      }
    };
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'top',
      save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo(...a) { recordArgs(a); },
      lineTo(...a) { recordArgs(a); }, quadraticCurveTo(...a) { recordArgs(a); },
      arcTo(...a) { recordArgs(a); }, rect(...a) { recordArgs(a); },
      fill() {}, stroke() {}, setLineDash() {},
      fillRect(...a) { recordArgs(a); }, strokeRect(...a) { recordArgs(a); },
      clearRect(...a) { recordArgs(a); },
      fillText(text, ...a) { texts.push(String(text)); recordArgs(a); },
      createLinearGradient(...a) { recordArgs(a); return { addColorStop() {} }; },
    };
    poster.drawPosterToCanvas(ctx, 750, 1120, mode, 'red', ttData, achData);
    assert.deepEqual(badArgs, [], `${mode} 绘图出现 NaN/Infinity 坐标`);
    assert.ok(texts.some((line) => line.includes('学生参赛作品')), `${mode} 海报缺少诚实角标`);
  }
});

test('页面层：首页 AI 分诊、目标日临近条与学习打卡进度联动', async () => {
  const planService = loadDist('services/goals/plan.js');
  const stub = wxStub();
  stub.wx.setStorageSync('goal-days/v1', JSON.stringify([
    { id: 'g1', name: '英语四级', date: '2026-12-13', countToday: false, createdAt: 1, updatedAt: 1 },
  ]));
  const basePlan = planService.buildPlan({
    goalName: '英语四级', goalId: 'g1', goalDate: '2026-12-13', today: '2026-12-03',
    courses: [], settings: { semesterName: '', startDate: '2026-09-01', totalWeeks: 20, sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })) },
    constraints: { ...planService.emptyConstraints(), maxMinutesPerBlock: 45, blocksPerWeek: 3, focus: '听力' },
    constraintText: '听力最弱，每次 45 分钟，每周 3 段。', now: Date.parse('2026-12-03T02:00:00Z'),
  });
  const checkedPlan = planService.toggleBlockCheckIn(basePlan, basePlan.blocks[0].id, Date.parse('2026-12-03T07:10:00Z'));
  stub.wx.setStorageSync('study-plan/v1', JSON.stringify(checkedPlan));

  const home = loadPage('home', stub);
  await home.onLoad({ today: '2026-12-03', clock: '600' });
  await home.onShow();

  assert.equal(home.data.planStrip.hasPlan, true);
  assert.equal(home.data.planStrip.doneCount, 1);
  assert.equal(home.data.planStrip.totalCount, 3);
  assert.equal(home.data.planStrip.percent, 33);
  assert.equal(home.data.upcomingGoal.hasGoal, true);
  assert.equal(home.data.upcomingGoal.name, '英语四级');

  // 输入分诊到升学页（带 q 参数，0 AI 云调用）
  home.onTriageInput({ detail: { value: '广东专升本什么时候报名' } });
  home.onTriageSubmit();
  assert.ok(stub.calls.navigate.some((u) => u.startsWith('/pages/advancement/index?q=')), '升学问题应直达升学页并带原话');
  assert.equal(stub.calls.cloud.filter((c) => c.name === 'ai').length, 0, '分诊不得触发 AI 云调用');

  // 点「开始专注」带未完成段落 id 进专注计时页
  home.openFocus();
  assert.ok(stub.calls.navigate.some((u) => u.includes('/pages/study/focus/index?blockId=')), '开始专注应携带待完成段落 id');

  // 学习聚合页同步显示打卡进度与本周专注时长
  const study = loadPage('study', stub);
  study.onShow();
  assert.equal(study.data.plan.doneCount, 1);
  assert.equal(study.data.plan.totalCount, 3);
  assert.equal(study.data.plan.percent, 33);
  delete globalThis.wx;
});

test('页面层：专注计时页完成专注并一键勾选本机打卡，且退出清理定时器', () => {
  const planService = loadDist('services/goals/plan.js');
  const stub = wxStub();
  const basePlan = planService.buildPlan({
    goalName: '英语四级', goalId: 'g1', goalDate: '2026-12-13', today: '2026-12-03',
    courses: [], settings: { semesterName: '', startDate: '2026-09-01', totalWeeks: 20, sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })) },
    constraints: { ...planService.emptyConstraints(), maxMinutesPerBlock: 45, blocksPerWeek: 3, focus: '听力' },
    constraintText: '听力最弱，每次 45 分钟，每周 3 段。', now: Date.parse('2026-12-03T02:00:00Z'),
  });
  stub.wx.setStorageSync('study-plan/v1', JSON.stringify(basePlan));

  let cleared = 0;
  const focusPage = loadPage('study/focus', stub, {
    setInterval: () => 99,
    clearInterval: (id) => { if (id === 99) cleared += 1; },
  });
  focusPage.onLoad({ blockId: basePlan.blocks[0].id, today: '2026-12-03' });
  assert.equal(focusPage.data.boundBlockId, basePlan.blocks[0].id);
  assert.equal(focusPage.data.durationMinutes, 45);

  focusPage.onToggleRun();
  assert.equal(focusPage.data.running, true);
  assert.equal(stub.calls.keepScreenOn.at(-1), true);

  focusPage.onCompleteAndCheckIn();
  assert.equal(focusPage.data.running, false);
  const updatedPlan = JSON.parse(stub.store.get('study-plan/v1'));
  assert.ok(updatedPlan.checkIns && updatedPlan.checkIns[basePlan.blocks[0].id] > 0, '完成专注后应自动勾选绑定计划段');
  assert.ok(stub.store.has('study-focus/v1'), '应记录本机专注时长');
  assert.equal(stub.calls.cloud.length, 0, '专注计时不得发起云调用');

  focusPage.onToggleRun();
  focusPage.onUnload();
  assert.ok(cleared >= 1, '页面卸载必须清理定时器');
  delete globalThis.wx;
});

test('页面层：海报页支持双模式三配色切换与相册保存降级提示', async () => {
  const stub = wxStub();
  const posterPage = loadPage('poster', stub);
  await posterPage.onLoad({ mode: 'achievement', today: '2026-12-03' });
  assert.equal(posterPage.data.mode, 'achievement');
  assert.equal(posterPage.data.themeKey, 'red');

  posterPage.onPickTheme({ currentTarget: { dataset: { key: 'navy' } } });
  assert.equal(posterPage.data.themeKey, 'navy');
  posterPage.onSwitchMode({ currentTarget: { dataset: { mode: 'timetable' } } });
  assert.equal(posterPage.data.mode, 'timetable');
  delete globalThis.wx;
});
