const { test } = require('node:test');
const assert = require('node:assert/strict');
const focus = require('../dist/services/goals/focus.js');
const now = Date.parse('2026-12-18T12:00:00+08:00');
const date = '2026-12-18';

function timerPage(t, count) {
  const before = Array.from({ length: count }, (_, i) => ({
    id: 'prior-' + i, date, minutes: 10, topic: '旧记录', blockId: '', finishedAt: now + count - i,
  }));
  const store = new Map([[focus.FOCUS_STORAGE_KEY, JSON.stringify(before)]]);
  const previous = { wx: global.wx, Page: global.Page };
  t.after(() => Object.assign(global, previous));
  t.mock.method(Date, 'now', () => now);
  const errors = [];
  global.wx = {
    getStorageSync: key => store.get(key) ?? '',
    setStorageSync: (key, value) => store.set(key, value),
    showModal: ({ content }) => errors.push(content),
    showToast: ({ title }) => { if (!title.startsWith('已撤销')) errors.push(title); },
  };
  let page;
  global.Page = options => { page = options; };
  const modulePath = require.resolve('../dist/pages/study/focus/index.js');
  delete require.cache[modulePath];
  require(modulePath);
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ today: date, topic: '本次专注' });
  page.data.remainingSeconds -= 15 * 60;
  return { page, before, errors };
}

for (const count of [1, focus.MAX_HISTORY_RECORDS]) {
  test('专注页：时钟回拨且已有 ' + count + ' 条时保存本次记录，撤销后恢复原列表', t => {
    const { page, before, errors } = timerPage(t, count);
    page.onCompleteAndCheckIn();
    const saved = focus.loadFocusHistory();
    assert.equal(page.data.finished, true);
    assert.equal(saved.length, Math.min(count + 1, focus.MAX_HISTORY_RECORDS));
    assert.equal(saved.at(-1).finishedAt, now, '本次记录应按实际完成时间排序且保留');
    assert.equal(saved.at(-1).minutes, 15);
    assert.equal(saved.at(-1).id, page.data.focusToast.recordId);
    assert.equal(page.data.todayMinutes, (saved.length - 1) * 10 + 15);
    page.onUndoFocusToast();
    assert.deepEqual(focus.loadFocusHistory(), before);
    assert.equal(page.data.todayMinutes, count * 10);
    assert.equal(page.data.focusToast, null);
    assert.deepEqual(errors, []);
  });
}

test('专注页：同毫秒且随机数相同时两次记录可分别撤销，旧数组接口保留', t => {
  const { page, errors } = timerPage(t, 0);
  t.mock.method(Math, 'random', () => 0.5);
  const before = focus.recordFocusSession({ date, minutes: 20, finishedAt: now });
  assert.ok(Array.isArray(before));
  page.onCompleteAndCheckIn();
  assert.notEqual(page.data.focusToast.recordId, before[0].id);
  page.onUndoFocusToast();
  assert.deepEqual(focus.loadFocusHistory(), before);
  assert.deepEqual(errors, []);
});

test('专注页：若完成时间无法保存，不报成功、不改原记录', t => {
  const { page, before, errors } = timerPage(t, 1);
  t.mock.method(Date, 'now', () => 0);
  page.onCompleteAndCheckIn();
  assert.equal(page.data.finished, false);
  assert.equal(page.data.focusToast, null);
  assert.equal(errors.length, 1);
  assert.deepEqual(focus.loadFocusHistory(), before);
});

function checkedTimer(t) {
  const ctx = timerPage(t, 0);
  const key = 'study-plan/v1';
  const blockId = 'focus-block';
  const initial = {
    goalId: 'g1', goalName: '英语', today: date, goalDate: '2026-12-30', createdAt: now - 100,
    blocks: [{ id: blockId, weekday: 1, startSection: 1, endSection: 2, minutes: 45, topic: '听力', week: 1 }],
  };
  wx.setStorageSync(key, JSON.stringify(initial));
  ctx.page.onLoad({ today: date, blockId });
  ctx.page.onCompleteAndCheckIn();
  assert.equal(ctx.page.data.focusToast.checkedPlanNow, true);
  const readPlan = () => JSON.parse(wx.getStorageSync(key));
  assert.equal(readPlan().checkIns[blockId], now);
  const notices = [];
  wx.showToast = ({ title }) => notices.push(title);
  return { ...ctx, key, blockId, readPlan, notices };
}

for (const mode of ['读计划异常', '计划损坏', '写计划异常', '写专注异常']) {
  test('绑定专注撤销：' + mode + '时不报成功、不丢记录，两处恢复后可重试', t => {
    const { page, key, blockId, readPlan, notices } = checkedTimer(t);
    const saved = focus.loadFocusHistory();
    const plan = readPlan();
    const read = wx.getStorageSync;
    const write = wx.setStorageSync;
    wx.getStorageSync = name => {
      if (mode === '读计划异常' && name === key) throw new Error('busy');
      if (mode === '计划损坏' && name === key) return '{';
      return read(name);
    };
    wx.setStorageSync = (name, value) => {
      if ((mode === '写计划异常' && name === key) ||
        (mode === '写专注异常' && name === focus.FOCUS_STORAGE_KEY)) throw new Error('busy');
      write(name, value);
    };
    page.onUndoFocusToast();
    wx.getStorageSync = read;
    wx.setStorageSync = write;
    assert.deepEqual(focus.loadFocusHistory(), saved);
    assert.deepEqual(readPlan(), plan);
    assert.equal(page.data.focusToast?.recordId, saved[0].id);
    assert.equal(notices.length, 1);
    assert.doesNotMatch(notices[0], /已撤销/);
    page.onUndoFocusToast();
    assert.equal(page.data.focusToast, null);
    assert.deepEqual(focus.loadFocusHistory(), []);
    assert.equal(readPlan().checkIns?.[blockId], undefined);
    assert.match(notices.at(-1), /已撤销/);
  });
}

for (const kind of ['原计划重新打卡', '同段编号的新计划']) {
  test('绑定专注撤销：保留' + kind + '的完成状态', t => {
    const { page, key, blockId, readPlan } = checkedTimer(t);
    const updated = readPlan();
    if (kind === '原计划重新打卡') updated.checkIns[blockId] = now + 100;
    else updated.createdAt = now + 100;
    wx.setStorageSync(key, JSON.stringify(updated));
    page.onUndoFocusToast();
    assert.deepEqual(readPlan(), updated);
    assert.deepEqual(focus.loadFocusHistory(), []);
    assert.equal(page.data.focusToast, null);
  });
}

test('绑定专注撤销：第二次写入及回滚都失败时明确告知，重试不反向打卡', t => {
  const { page, key, blockId, readPlan, notices } = checkedTimer(t);
  const write = wx.setStorageSync;
  let planWrites = 0;
  wx.setStorageSync = (name, value) => {
    if (name === focus.FOCUS_STORAGE_KEY || (name === key && ++planWrites > 1)) throw new Error('busy');
    write(name, value);
  };
  page.onUndoFocusToast();
  assert.match(notices.at(-1), /未能还原.*重试/);
  assert.equal(focus.loadFocusHistory().length, 1);
  assert.equal(readPlan().checkIns?.[blockId], undefined);
  assert.ok(page.data.focusToast);
  wx.setStorageSync = write;
  page.onUndoFocusToast();
  assert.equal(readPlan().checkIns?.[blockId], undefined);
  assert.deepEqual(focus.loadFocusHistory(), []);
  assert.equal(page.data.focusToast, null);
});

test('绑定专注完成：原学习段已被替换时不虚报已打卡', t => {
  const { page } = timerPage(t, 0);
  wx.setStorageSync('study-plan/v1', JSON.stringify({
    goalName: '英语', today: date, goalDate: '2026-12-30', createdAt: now - 100, blocks: [],
  }));
  page.data.boundBlockId = 'removed';
  page.onCompleteAndCheckIn();
  assert.equal(page.data.focusToast.checkedPlanNow, false);
  assert.doesNotMatch(page.data.focusToast.title, /打卡/);
  assert.equal(focus.loadFocusHistory().length, 1);
});
