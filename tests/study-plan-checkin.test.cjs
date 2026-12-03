/**
 * 学习计划本机打卡（ADR-0005 2026-12-03 增补 + 设计稿 study-plan-checkin-2026-12）：
 *
 * 先红后绿锁定六条契约：
 * 1. 纯函数 toggleBlockCheckIn 与 planCheckInSummary：勾选/取消幂等可逆、未知 blockId 忽略、不改原对象；
 * 2. 本机存储向下兼容旧计划（无 checkIns 字段）并按 ADR-0005 脏数据契约拒绝非法 checkIns；
 * 3. 已保存页点击打卡只写本机 study-plan/v1、0 云端调用、0 AI 调用，重开后原样恢复进度；
 * 4. 全部完成后给出 100% 完成态，误点可再点取消；
 * 5. 重新保存新计划或撤回计划后，旧打卡记录随之清空；过期历史快照不可修改打卡状态；
 * 6. 本机存储写入失败时提示可读错误且不伪造界面已完成状态。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const planService = require('../dist/services/goals/plan.js');

const TODAY = '2026-12-03';
const GOAL_DATE = '2026-12-13';
const SEMESTER_START = '2026-09-28';
const PLAN_KEY = 'study-plan/v1';

function settings() {
  return {
    semesterName: '',
    startDate: SEMESTER_START,
    totalWeeks: 20,
    sectionTimes: Array.from({ length: 12 }, () => ({ start: '', end: '' })),
  };
}

function makePlan(overrides = {}) {
  return planService.buildPlan({
    goalName: '英语四级',
    goalId: 'g1',
    goalDate: GOAL_DATE,
    today: TODAY,
    courses: [],
    settings: settings(),
    constraints: { ...planService.emptyConstraints(), maxMinutesPerBlock: 45, blocksPerWeek: 3, focus: '听力' },
    constraintText: '听力最弱，每次 45 分钟，每周 3 段。',
    now: Date.parse('2026-12-03T02:00:00Z'),
    ...overrides,
  });
}

function instantiate(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch) => {
    for (const [key, value] of Object.entries(patch)) {
      const plain = value === undefined ? undefined : JSON.parse(JSON.stringify({ value })).value;
      if (key.includes('.')) {
        const parts = key.split('.');
        let target = page.data;
        for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
        target[parts[parts.length - 1]] = plain;
        continue;
      }
      page.data[key] = plain;
    }
  };
  return page;
}

function wxStub(options = {}) {
  const store = new Map();
  const calls = { toast: [], modal: [], title: [], cloud: [] };
  const wx = {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, value) => {
      if (options.failWrite === true) throw new Error('storage full');
      store.set(key, value);
    },
    removeStorageSync: (key) => store.delete(key),
    showToast: (payload) => calls.toast.push(payload.title),
    showModal: (payload) => calls.modal.push({ title: payload.title, content: payload.content }),
    setNavigationBarTitle: (payload) => calls.title.push(payload.title),
    navigateTo: () => {},
    navigateBack: () => {},
    reLaunch: () => {},
    nextTick: (cb) => cb(),
    pageScrollTo: () => {},
    cloud: {
      callFunction: async (payload) => {
        calls.cloud.push(payload);
        throw new Error('本机打卡不应触发云调用');
      },
    },
  };
  return { store, calls, wx };
}

function loadPage(stub) {
  globalThis.wx = stub.wx;
  const filename = path.resolve('dist/pages/goals/plan/index.js');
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
  }, { filename });
  return page;
}

function seedGoal(stub, overrides = {}) {
  stub.wx.setStorageSync('goal-days/v1', JSON.stringify([{
    id: 'g1', name: '英语四级', date: GOAL_DATE, countToday: false, createdAt: 1, updatedAt: 1, ...overrides,
  }]));
}

test('服务层：toggleBlockCheckIn 与 planCheckInSummary 支持勾选、取消与统计', () => {
  assert.equal(typeof planService.toggleBlockCheckIn, 'function');
  assert.equal(typeof planService.planCheckInSummary, 'function');
  assert.equal(typeof planService.formatCheckInTime, 'function');

  const base = makePlan();
  assert.equal(base.blocks.length, 3);
  assert.deepEqual(planService.planCheckInSummary(base), {
    doneCount: 0,
    totalCount: 3,
    doneMinutes: 0,
    totalMinutes: 135,
    percent: 0,
    remainingCount: 3,
    allDone: false,
  });

  const ts1 = Date.parse('2026-12-03T07:10:00Z'); // 北京时间 12-03 15:10
  assert.equal(planService.formatCheckInTime(ts1), '12-03 15:10');

  const step1 = planService.toggleBlockCheckIn(base, base.blocks[0].id, ts1);
  assert.equal(base.checkIns, undefined, '不原地修改原计划');
  assert.equal(step1.checkIns[base.blocks[0].id], ts1);
  assert.equal(planService.planCheckInSummary(step1).doneCount, 1);
  assert.equal(planService.planCheckInSummary(step1).doneMinutes, 45);
  assert.equal(planService.planCheckInSummary(step1).percent, 33);

  // 未知 blockId 忽略
  const ignored = planService.toggleBlockCheckIn(step1, 'non-existent-block', ts1);
  assert.deepEqual(ignored, step1);

  // 再次点击同一段取消打卡，全部清空后省略 checkIns
  const undone = planService.toggleBlockCheckIn(step1, base.blocks[0].id, ts1 + 1000);
  assert.equal(undone.checkIns, undefined);
  assert.equal(planService.planCheckInSummary(undone).doneCount, 0);
});

test('存储层：旧存档无 checkIns 正常恢复，非法 checkIns 按脏数据契约整份丢弃', () => {
  const base = makePlan();
  assert.ok(planService.normalizePlan(base) !== null, '无 checkIns 的旧存档兼容');

  const withValid = planService.toggleBlockCheckIn(base, base.blocks[0].id, Date.parse('2026-12-03T08:00:00Z'));
  const normalized = planService.normalizePlan(JSON.parse(JSON.stringify(withValid)));
  assert.ok(normalized !== null);
  assert.equal(normalized.checkIns[base.blocks[0].id], Date.parse('2026-12-03T08:00:00Z'));

  for (const bad of [
    { ...base, checkIns: [] },
    { ...base, checkIns: 'bad' },
    { ...base, checkIns: { [base.blocks[0].id]: 'not-a-number' } },
    { ...base, checkIns: { [base.blocks[0].id]: -1 } },
    { ...base, checkIns: { 'unknown-block-id': Date.parse('2026-12-03T08:00:00Z') } },
  ]) {
    assert.equal(planService.normalizePlan(bad), null, `非法 checkIns 应拒绝：${JSON.stringify(bad.checkIns)}`);
  }
});

test('页面层：已保存计划点击打卡写入本机、0 云调用，全部完成态与重开恢复一致', () => {
  const stub = wxStub();
  seedGoal(stub);
  const initial = makePlan();
  stub.wx.setStorageSync(PLAN_KEY, JSON.stringify(initial));
  const page = loadPage(stub);
  page.onLoad({ id: 'g1', today: TODAY });

  assert.equal(page.data.screen, 'saved');
  assert.equal(page.data.checkInDone, 0);
  assert.equal(page.data.checkInTotal, 3);
  assert.equal(page.data.checkInAllDone, false);
  assert.equal(page.data.planItems[0].checked, false);

  // 逐段打卡直到 3/3 全部完成
  for (const item of initial.blocks) {
    page.onToggleCheckIn({ currentTarget: { dataset: { id: item.id } } });
  }
  assert.equal(page.data.checkInDone, 3);
  assert.equal(page.data.checkInPercent, 100);
  assert.equal(page.data.checkInAllDone, true);
  assert.equal(page.data.statCells[0].value, '3/3');
  assert.equal(page.data.statCells[1].value, '135');
  assert.ok(page.data.planItems.every((item) => item.checked === true && item.checkedText.includes('已记录')));
  assert.equal(stub.calls.cloud.length, 0, '打卡不得发起任何云调用');

  // 重开页面保持 3/3 已完成
  const reopened = loadPage(stub);
  reopened.onLoad({ id: 'g1', today: TODAY });
  assert.equal(reopened.data.screen, 'saved');
  assert.equal(reopened.data.checkInDone, 3);
  assert.equal(reopened.data.checkInAllDone, true);

  // 误点取消第 1 段
  reopened.onToggleCheckIn({ currentTarget: { dataset: { id: initial.blocks[0].id } } });
  assert.equal(reopened.data.checkInDone, 2);
  assert.equal(reopened.data.checkInAllDone, false);
  assert.equal(reopened.data.planItems[0].checked, false);
  delete globalThis.wx;
});

test('边界保护：过期历史快照不可修改打卡；重新保存新计划清空旧打卡；写失败不伪造完成态', () => {
  // 1) 过期历史快照禁止修改打卡
  const expiredStub = wxStub();
  const oldPlan = makePlan({ today: '2026-11-10', goalDate: '2026-11-15' });
  expiredStub.wx.setStorageSync(PLAN_KEY, JSON.stringify(oldPlan));
  expiredStub.wx.setStorageSync('goal-days/v1', '[]');
  const expiredPage = loadPage(expiredStub);
  expiredPage.onLoad({ today: TODAY });
  assert.equal(expiredPage.data.screen, 'expired');
  const snapshotBefore = expiredStub.store.get(PLAN_KEY);
  expiredPage.onToggleCheckIn({ currentTarget: { dataset: { id: oldPlan.blocks[0].id } } });
  assert.equal(expiredStub.store.get(PLAN_KEY), snapshotBefore, '历史快照不得改写打卡');

  // 2) 重新保存新计划清空旧打卡
  const regenStub = wxStub();
  seedGoal(regenStub);
  const checkedPlan = planService.toggleBlockCheckIn(makePlan(), makePlan().blocks[0].id, Date.parse('2026-12-03T07:00:00Z'));
  regenStub.wx.setStorageSync(PLAN_KEY, JSON.stringify(checkedPlan));
  const regenPage = loadPage(regenStub);
  regenPage.onLoad({ id: 'g1', today: TODAY });
  assert.equal(regenPage.data.checkInDone, 1);
  regenPage.onRegenerate();
  regenPage.courses = [];
  regenPage.settings = settings();
  regenPage.coursesKnown = true;
  regenPage.showPlan('听力最弱，每次 45 分钟，每周 3 段。');
  regenPage.onSave();
  assert.equal(regenPage.data.screen, 'saved');
  assert.equal(regenPage.data.checkInDone, 0, '重新保存的新计划清空旧打卡');

  // 3) 写本机失败时弹窗提示，不把页面伪造成已完成
  const failStub = wxStub();
  seedGoal(failStub);
  const plan = makePlan();
  failStub.wx.setStorageSync(PLAN_KEY, JSON.stringify(plan));
  const failPage = loadPage(failStub);
  failPage.onLoad({ id: 'g1', today: TODAY });
  failStub.wx.setStorageSync = () => { throw new Error('disk full'); };
  failPage.onToggleCheckIn({ currentTarget: { dataset: { id: plan.blocks[0].id } } });
  assert.equal(failPage.data.checkInDone, 0);
  assert.equal(failPage.data.planItems[0].checked, false);
  assert.ok(failStub.calls.modal.length > 0, '存储写失败必须提示用户');
  delete globalThis.wx;
});
