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
