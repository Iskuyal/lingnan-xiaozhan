const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadModule(rel) {
  const full = path.resolve(rel);
  delete require.cache[full];
  return require(full);
}

function instantiate(options) {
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

function makeWxStub() {
  const store = new Map();
  const calls = { navigate: [], toast: [], modal: [], clipboard: [], storageWrite: 0 };
  const wx = {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, val) => { calls.storageWrite += 1; store.set(key, val); },
    removeStorageSync: (key) => store.delete(key),
    navigateTo: (o) => calls.navigate.push(o.url),
    navigateBack: () => calls.navigate.push('back'),
    reLaunch: (o) => calls.navigate.push(o.url),
    switchTab: (o) => { calls.navigate.push(o.url); o.success?.(); },
    showToast: (o) => calls.toast.push(o.title),
    showModal: (o) => { calls.modal.push(o); o.success?.({ confirm: true }); },
    setClipboardData: (o) => { calls.clipboard.push(o.data); o.success?.(); },
    setNavigationBarTitle: () => {},
    pageScrollTo: () => {},
  };
  return { store, calls, wx };
}

function loadPage(route, stub, stack = [{}, {}]) {
  globalThis.wx = stub.wx;
  const filename = path.resolve(`dist/pages/${route}/index.js`);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiate(options); },
    wx: stub.wx,
    getCurrentPages: () => stack,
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

function sampleCourse(overrides = {}) {
  return {
    id: 'c1',
    name: '移动应用开发实训',
    credits: '4.0',
    teacher: '张老师',
    weekday: 1,
    startSection: 1,
    endSection: 2,
    sectionRanges: [{ start: 1, end: 2 }],
    weeks: [1, 2, 14],
    weeksRecognized: true,
    weekText: '1-2,14周',
    location: '博雅楼-B604',
    campus: '广州校区',
    siteNumber: '',
    note: '',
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
// 1. 课表工具箱：共同空档 30 位位掩码 + 隐私边界 + 绩点试算
// ---------------------------------------------------------------------------

test('课表共同空档：30 位位掩码编解码准确、零隐私字段、非法口令被拒绝', () => {
  const tools = loadModule('dist/services/timetable/tools.js');
  const courses = [
    sampleCourse({ id: 'a', name: '秘密课程名', teacher: '王保密', location: '隐秘教室999', weekday: 1, sectionRanges: [{ start: 1, end: 2 }], weeks: [14] }),
    sampleCourse({ id: 'b', name: '数据库系统原理', weekday: 3, sectionRanges: [{ start: 5, end: 8 }], weeks: [14] }),
    // 不在第 14 周的课不得被编进第 14 周掩码
    sampleCourse({ id: 'c', name: '其他周课程', weekday: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [3] }),
  ];

  const code = tools.encodeSlotCode(courses, 14);
  assert.match(code, /^LN-W14-[0-9A-F]{8}$/);
  assert.equal(code.includes('秘密课程'), false);
  assert.equal(code.includes('王保密'), false);
  assert.equal(code.includes('隐秘教室'), false);

  const decoded = tools.decodeSlotCode(`同学发来：${code} 快来约自习`);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.week, 14);
  assert.equal(decoded.code, code);

  // 周一 1-2 (bit 0) 忙碌，周三 5-6 (bit 14) 与 7-8 (bit 15) 忙碌，周二 1-2 (bit 6) 空闲
  const grid = tools.computeCommonFreeGrid([decoded.mask]);
  assert.equal(grid.rows[0].cells[0].free, false, '周一 1-2 应为有课');
  assert.equal(grid.rows[0].cells[1].free, true, '周二 1-2 应为空闲');
  assert.equal(grid.rows[2].cells[2].free, false, '周三 5-6 应为有课');
  assert.equal(grid.rows[3].cells[2].free, false, '周三 7-8 应为有课');
  assert.equal(grid.freeCount, 27);

  // 两人交集：队友周二 1-2 有课，则共同空档减少 1 个
  const peerMask = tools.encodeBusyMask([
    sampleCourse({ id: 'p1', weekday: 2, sectionRanges: [{ start: 1, end: 2 }], weeks: [14] }),
  ], 14);
  const combined = tools.computeCommonFreeGrid([decoded.mask, peerMask]);
  assert.equal(combined.rows[0].cells[1].free, false, '队友有课后周二 1-2 不再共闲');
  assert.equal(combined.freeCount, 26);

  // 无效口令被拒绝（格式错误 / 周次越界 / 顶两位非零）
  assert.equal(tools.decodeSlotCode('').ok, false);
  assert.equal(tools.decodeSlotCode('LN-W00-00000001').ok, false);
  assert.equal(tools.decodeSlotCode('LN-W31-00000001').ok, false);
  assert.equal(tools.decodeSlotCode('LN-W14-C0000000').ok, false);
});

test('课表学分绩点试算：同名课程按一门去重、5.0 制换算与加权准确、非法分数拦截', () => {
  const tools = loadModule('dist/services/timetable/tools.js');
  const courses = [
    sampleCourse({ id: '1', name: '移动应用开发实训', credits: '4.0', weekday: 1 }),
    // 同名课程一周两次课：学分只应计一次，不能翻倍
    sampleCourse({ id: '2', name: '移动应用开发实训', credits: '4.0', weekday: 3 }),
    sampleCourse({ id: '3', name: '数据库系统原理', credits: '3.5', weekday: 2 }),
    sampleCourse({ id: '4', name: '大学英语（三）', credits: '4.0', weekday: 4 }),
    sampleCourse({ id: '5', name: '无学分班会', credits: '', weekday: 5 }),
  ];

  const deduped = tools.dedupeCoursesForGpa(courses);
  assert.equal(deduped.length, 3);
  assert.deepEqual(deduped.map((c) => c.credits), [4, 3.5, 4]);

  assert.equal(tools.scoreToGpa5(92), 4.2);
  assert.equal(tools.scoreToGpa5(88), 3.8);
  assert.equal(tools.scoreToGpa5(85), 3.5);
  assert.equal(tools.scoreToGpa5(60), 1.0);
  assert.equal(tools.scoreToGpa5(59), 0);
  assert.equal(tools.scoreToGpa5(-1), null);
  assert.equal(tools.scoreToGpa5(101), null);

  const summary = tools.calculateGpaSummary([
    { name: '移动应用开发实训', credits: 4, scoreText: '92' },
    { name: '数据库系统原理', credits: 3.5, scoreText: '88' },
    { name: '大学英语（三）', credits: 4, scoreText: '85' },
    { name: '非法测试课', credits: 2, scoreText: '120' },
  ]);
  assert.equal(summary.filledCount, 3);
  assert.equal(summary.countedCredits, 11.5);
  assert.equal(summary.rows[3].invalid, true);
  // (4*4.2 + 3.5*3.8 + 4*3.5) / 11.5 = (16.8 + 13.3 + 14.0) / 11.5 = 44.1 / 11.5 = 3.8347 -> 3.83
  assert.equal(summary.weightedGpa, 3.83);
});

// ---------------------------------------------------------------------------
// 2. 体测可视化短板条与提分差距（纯函数，严格不落盘）
// ---------------------------------------------------------------------------

test('体测可视化：算出 7 项进度条、下一档精确差值与最拖分短板，缺项不伪造总分差距', () => {
  const fitness = loadModule('dist/services/fitness/index.js');
  const visual = loadModule('dist/services/fitness/visual.js');

  const fullInput = {
    sex: 'male',
    band: 'freshman',
    height: 175,
    weight: 63,       // BMI 20.6 -> 100
    vitalCapacity: 4300, // 80 分，下一档 85 需 4550 (+250 毫升)
    sprint50: 7.5,       // 76 分，下一档 78 需 7.3 (-0.2 秒)
    sitAndReach: 17.7,   // 80 分
    standingLongJump: 248, // 80 分
    strength: 10,        // 引体 60 分 (权重 10%，失分 4.0)
    distanceRunSeconds: 267, // 1000米 4'27" -> 62 分 (权重 20%，失分 7.6 -> 最拖分短板!)
  };
  const result = fitness.estimate(fullInput);
  const analysis = visual.analyzeFitnessVisual(fullInput, result);

  assert.equal(analysis.bars.length, 7);
  assert.equal(analysis.weakestItem.key, 'distanceRun', '权重 20% 的 62 分长跑应是最拖分短板');
  const vitalBar = analysis.bars.find((b) => b.key === 'vitalCapacity');
  assert.match(vitalBar.nextGapText, /85 分档/);
  assert.match(vitalBar.nextGapText, /250 毫升/);
  assert.notEqual(analysis.nextGradeHint, '');

  // 缺项时绝不输出「距良好差 X 分」这种依赖总分的提示
  const partialInput = { sex: 'male', band: 'freshman', vitalCapacity: 4300 };
  const partialResult = fitness.estimate(partialInput);
  const partialAnalysis = visual.analyzeFitnessVisual(partialInput, partialResult);
  assert.equal(partialAnalysis.nextGradeHint, '');
  assert.equal(partialAnalysis.bars.find((b) => b.key === 'vitalCapacity').score, 80);
  assert.equal(partialAnalysis.bars.find((b) => b.key === 'distanceRun').score, null);
});

// ---------------------------------------------------------------------------
// 3. 答辩本机复盘本与自建提纲三维度演练
// ---------------------------------------------------------------------------

test('答辩本机复盘本与自建提纲：校验拦截短输入、生成三轮追问、主动保存读写与删除', () => {
  const stub = makeWxStub();
  globalThis.wx = stub.wx;
  const history = loadModule('dist/services/defense/history.js');

  assert.notEqual(history.validateCustomOutline({ projectName: '', coreFeature: '', keyTradeoff: '', knownLimit: '' }), '');

  const outline = {
    projectName: '高职实训课表与备考工具',
    coreFeature: '导入个人课表后按目标日生成每日复习安排',
    keyTradeoff: '采用规则排程替代模型直接排日历',
    knownLimit: '单图视觉识别受 60 秒上限固定 12 门课',
  };
  assert.equal(history.validateCustomOutline(outline), '');
  const cards = history.buildCustomDrill(outline);
  assert.equal(cards.length, 3);
  assert.ok(cards[1].question.includes(outline.keyTradeoff));
  assert.ok(cards[2].question.includes(outline.knownLimit));

  const script = history.formatCustomScript(outline, cards, ['面向高职同学', '规则稳定可解释', '提前提醒单图上限']);
  assert.ok(script.includes(outline.projectName));
  assert.ok(script.includes('面向高职同学'));

  // 主动保存、读取、删除
  const saved = history.saveDefenseHistoryItem({
    kind: 'custom',
    title: outline.projectName,
    summary: '自建 3 维自测演练',
    contentText: script,
  }, Date.UTC(2026, 11, 3, 2, 25));
  assert.ok(saved.id.startsWith('df-'));

  const list1 = history.loadDefenseHistory();
  assert.equal(list1.length, 1);
  assert.equal(list1[0].title, outline.projectName);

  const list2 = history.removeDefenseHistoryItem(saved.id);
  assert.equal(list2.length, 0);
  assert.equal(history.loadDefenseHistory().length, 0);
});

// ---------------------------------------------------------------------------
// 4. 页面编排闭环：校历一键加目标日 / 体测跳转不存成绩 / 目标日编辑页带名预填
// ---------------------------------------------------------------------------

test('校历页一键设为目标日：只对已公布未过期事项生效，二次点击直达排计划', () => {
  const stub = makeWxStub();
  const page = loadPage('calendar', stub);
  page.onLoad({ today: '2026-12-03' });

  const rows = page.data.groups.flatMap((g) => g.rows);
  const cet4 = rows.find((r) => r.id === 'cet-2026h2-cet4');
  assert.equal(cet4.canAddGoal, true);
  assert.equal(cet4.inGoals, false);

  const pending = rows.find((r) => r.id === 'ncre-next');
  assert.equal(pending.canAddGoal, false);

  // 点击待公布事项不写入任何目标日
  page.onAddGoal({ currentTarget: { dataset: { id: 'ncre-next' } } });
  assert.equal(stub.calls.storageWrite, 0);

  // 点击已公布四级笔试 → 写入本机目标日并更新状态
  page.onAddGoal({ currentTarget: { dataset: { id: 'cet-2026h2-cet4' } } });
  assert.equal(stub.calls.storageWrite, 1);
  const after = page.data.groups.flatMap((g) => g.rows).find((r) => r.id === 'cet-2026h2-cet4');
  assert.equal(after.inGoals, true);
  assert.notEqual(after.goalId, '');

  // 再次点击 → 不重复写入，直接跳转 AI 排计划
  page.onAddGoal({ currentTarget: { dataset: { id: 'cet-2026h2-cet4' } } });
  assert.equal(stub.calls.storageWrite, 1);
  assert.ok(stub.calls.navigate.some((url) => url.startsWith('/pages/goals/plan/index?id=')));
});

test('体测页新建体测冲刺目标日：仅传名称跳转，零本机存储写入；目标日编辑页接住名称预填', () => {
  const stub = makeWxStub();
  const fitPage = loadPage('fitness', stub);
  fitPage.onLoad();
  fitPage.onInput({ currentTarget: { dataset: { value: 'vitalCapacity' } }, detail: { value: '4300' } });
  fitPage.calculate();
  fitPage.openSprintGoal();

  assert.equal(stub.calls.storageWrite, 0, '体测页严禁写任何本机存储');
  assert.equal(stub.calls.navigate.length, 1);
  assert.match(stub.calls.navigate[0], /^\/pages\/goals\/edit\/index\?name=/);
  assert.equal(stub.calls.navigate[0].includes('4300'), false, '跳转参数不得携带体测成绩');

  const editPage = loadPage('goals/edit', stub);
  editPage.onLoad({ today: '2026-12-03', name: '体测冲刺' });
  assert.equal(editPage.data.form.name, '体测冲刺');
  assert.equal(editPage.data.form.date, '2026-12-03');
});

test('课表工具箱页：队友口令比对、移除与本机绩点试算闭环，且零本机存储写入', () => {
  const stub = makeWxStub();
  const tools = loadModule('dist/services/timetable/tools.js');
  const page = loadPage('timetable/tools', stub);
  page.courses = [
    sampleCourse({ id: 'a', name: '移动应用开发实训', credits: '4.0', weekday: 1, sectionRanges: [{ start: 1, end: 2 }], weeks: [14] }),
    sampleCourse({ id: 'b', name: '数据库系统原理', credits: '3.5', weekday: 2, sectionRanges: [{ start: 3, end: 4 }], weeks: [14] }),
  ];
  page.setData({
    week: 14,
    loading: false,
    gpaItems: tools.dedupeCoursesForGpa(page.courses),
    gpaSummary: tools.calculateGpaSummary(tools.dedupeCoursesForGpa(page.courses)),
  });
  page.refreshSlotState(14);
  assert.equal(page.data.grid.freeCount, 28);

  const peerCode = tools.encodeSlotCode([
    sampleCourse({ id: 'p', weekday: 3, sectionRanges: [{ start: 5, end: 6 }], weeks: [14] }),
  ], 14);
  page.onPeerInput({ detail: { value: peerCode } });
  page.onAddPeer();
  assert.equal(page.data.peers.length, 1);
  assert.equal(page.data.participantCount, 2);
  assert.equal(page.data.grid.freeCount, 27);

  // 重复口令拦截
  page.onPeerInput({ detail: { value: peerCode } });
  page.onAddPeer();
  assert.equal(page.data.peers.length, 1);
  assert.match(page.data.peerError, /已经加入/);

  // 移除队友后恢复
  page.onRemovePeer({ currentTarget: { dataset: { id: page.data.peers[0].id } } });
  assert.equal(page.data.peers.length, 0);
  assert.equal(page.data.grid.freeCount, 28);

  // 本机试算成绩
  page.onScoreInput({ currentTarget: { dataset: { id: 'a' } }, detail: { value: '90' } });
  page.onScoreInput({ currentTarget: { dataset: { id: 'b' } }, detail: { value: '80' } });
  assert.equal(page.data.gpaSummary.filledCount, 2);
  assert.equal(page.data.gpaSummary.weightedGpa, 3.53);
  assert.equal(stub.calls.storageWrite, 0, '课表工具箱成绩试算不得写入本机存储');

  // 分享载荷仅带安全位掩码口令
  const share = page.onShareAppMessage();
  assert.match(share.path, /^\/pages\/timetable\/tools\/index\?code=LN-W14-[0-9A-F]{8}$/);
  assert.equal(share.path.includes('移动应用'), false);
});

test('答辩页：自建提纲生成与主动保存复盘本独立运作，不影响复制不自动保存红线', () => {
  const stub = makeWxStub();
  const page = loadPage('defense', stub);
  page.onLoad();
  assert.equal(page.data.activeTab, 'ai');
  assert.equal(stub.calls.storageWrite, 0);

  // 切到自建提纲并生成三轮追问
  page.onSwitchTab({ currentTarget: { dataset: { tab: 'custom' } } });
  page.onCustomInput({ currentTarget: { dataset: { field: 'projectName' } }, detail: { value: '智慧仓储巡检终端' } });
  page.onCustomInput({ currentTarget: { dataset: { field: 'coreFeature' } }, detail: { value: '扫码盘点并自动预警缺货货位' } });
  page.onCustomInput({ currentTarget: { dataset: { field: 'keyTradeoff' } }, detail: { value: '先做离线队列同步替代长连接推流' } });
  page.onCustomInput({ currentTarget: { dataset: { field: 'knownLimit' } }, detail: { value: '弱网冲突目前按最后写入覆盖未做逐字段合并' } });
  page.onGenerateCustomDrill();
  assert.equal(page.data.customCards.length, 3);
  assert.equal(stub.calls.storageWrite, 0, '仅生成演练卡不自动落盘');

  // 主动点击保存 → 写入本机复盘本
  page.onCustomNoteInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '针对实训仓库人工手抄盘点易错问题' } });
  page.onSaveCustomHistory();
  assert.equal(stub.calls.storageWrite, 1);
  assert.equal(page.data.historyList.length, 1);
  assert.equal(page.data.historyList[0].kind, 'custom');

  // 删除记录
  page.onDeleteHistoryItem({ currentTarget: { dataset: { id: page.data.historyList[0].id } } });
  assert.equal(page.data.historyList.length, 0);

  // 校园页第四格直连课表工具箱
  const campusWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/index.wxml'), 'utf8');
  assert.ok(campusWxml.includes('id="timetable-tools-entry"'));
  assert.ok(campusWxml.includes('data-route="/pages/timetable/tools/index"'));
});

test('约空档拒绝截断长编码或从多条邀请中擅自选取一条', () => {
  const { decodeSlotCode } = loadModule('dist/services/timetable/tools.js');
  const code = 'LN-W14-00000001';
  for (const raw of [code + 'F', code + 'Z', code + '，LN-W14-00000002', 'LN-W14-xxx ' + code]) {
    assert.equal(decodeSlotCode(raw).ok, false, raw);
  }
  assert.equal(decodeSlotCode('同学发来' + code.toLowerCase() + '一起自习').code, code);
});
