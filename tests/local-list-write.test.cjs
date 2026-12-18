const { test } = require('node:test');
const assert = require('node:assert/strict');
const exam = require('../dist/pages/goals/exams.js');
const focus = require('../dist/services/goals/focus.js');
const defense = require('../dist/services/defense/history.js');

const date = '2026-12-18';
const examForm = { subject: '英语', date, room: 'A101', timeSlot: '', seat: '' };
const cases = [
  ['考场卡', () => exam.addExamCard(examForm), exam.loadExamCards, exam.removeExamCard],
  ['专注记录', () => focus.recordFocusSession({ date, minutes: 25 }), focus.loadFocusHistory, focus.removeFocusSession],
  ['复盘本', () => defense.saveDefenseHistoryItem({ kind: 'ai', title: '测试', summary: '', contentText: '正文' }),
    defense.loadDefenseHistory, defense.removeDefenseHistoryItem],
];

function storage(t) {
  const state = { raw: '', busy: false, writes: 0, feedback: [] };
  const previous = global.wx;
  global.wx = {
    getStorageSync() {
      if (state.busy) throw new Error('busy');
      return state.raw;
    },
    setStorageSync(key, value) { state.raw = value; state.writes++; },
    showToast({ title }) { state.feedback.push(title); },
    showModal({ title, success }) { state.feedback.push(title); success?.({ confirm: true }); },
    setKeepScreenOn() {},
  };
  t.after(() => { global.wx = previous; });
  return state;
}

for (const [name, save, load, remove] of cases) {
  for (const issue of ['读取异常', '坏 JSON', '非数组', '夹杂坏项', '缺编号', '重复编号']) {
    test(name + '遇到' + issue + '时允许展示降级，但禁止覆盖或误删', (t) => {
      const state = storage(t);
      save();
      const [item] = load();
      state.busy = issue === '读取异常';
      if (issue === '坏 JSON') state.raw = '[';
      if (issue === '非数组') state.raw = '{}';
      if (issue === '夹杂坏项') state.raw = JSON.stringify([item, null]);
      if (issue === '缺编号') state.raw = [item, { ...item, id: '' }];
      if (issue === '重复编号') state.raw = [item, item];
      const original = state.raw;
      assert.doesNotThrow(load);
      if (issue === '夹杂坏项') assert.equal(load().length, 1);
      assert.throws(save, /读取|损坏/);
      assert.throws(() => remove(item.id), /读取|损坏/);
      assert.equal(state.writes, 1);
      assert.equal(state.raw, original);
    });
  }
}

test('专注分钟数无效时不能假报保存成功', (t) => {
  const state = storage(t);
  assert.throws(() => focus.recordFocusSession({ date, minutes: NaN }), /无法保存/);
  assert.equal(state.writes, 0);
});

function page(route) {
  let instance;
  const previous = global.Page;
  global.Page = (options) => { instance = options; };
  try { require('../dist/pages/' + route + '/index.js'); }
  finally { global.Page = previous; }
  instance.setData = (patch) => Object.assign(instance.data, patch);
  return instance;
}

test('读取异常时删除和撤销不显示成功，原卡片与重试入口保留', (t) => {
  const state = storage(t);
  const event = { currentTarget: { dataset: { id: 'saved' } } };
  const goals = page('goals');
  const review = page('defense');
  const timer = page('study/focus');
  state.busy = true;
  goals.data.examView = { upcoming: [{ id: 'saved', ...examForm }], ended: [] };
  goals.onDeleteExam(event);
  assert.equal(goals.data.examView.upcoming.length, 1);
  review.data.historyList = [{ id: 'saved', title: '测试' }];
  review.onDeleteHistoryItem(event);
  assert.equal(review.data.historyList.length, 1);
  timer.data.focusToast = { recordId: 'saved', checkedPlanNow: false };
  timer.onUndoFocusToast();
  assert.equal(timer.data.focusToast?.recordId, 'saved');
  assert.equal(state.feedback.filter((title) => /读取/.test(title)).length, 3);
  assert.equal(state.feedback.some((title) => /^已删除|^已撤销/.test(title)), false);
  assert.equal(state.writes, 0);
});
