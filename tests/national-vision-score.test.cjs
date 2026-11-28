/**
 * 课表截图识别的字段级判分器（scripts/lib/national-vision-score.cjs）口径锁定。
 *
 * 这些用例的作用是**把判据钉死**：字段准确率 ≥90% 是国赛硬线，跑真实调用之后不许改口径。
 * 所以这里既验证「判对」，也验证「判错」——尤其多识别不计入分母、识别不到不给部分分。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  FIELD_ORDER,
  normalizeText,
  normalizeWeekday,
  normalizeSection,
  normalizeLocation,
  parseWeeks,
  fieldMatches,
  scoreImage,
  scoreBatch,
} = require('../scripts/lib/national-vision-score.cjs');

const TRUTH_COURSE = {
  name: '高等数学',
  teacher: '木子老师',
  weekday: 1,
  startSection: 1,
  endSection: 2,
  weekText: '[1-16]周',
  location: '示例楼-A101-多媒体课室',
};

function imageWith(actualCourses, truthCourses = [TRUTH_COURSE]) {
  return { image: 'sample', truth: { courses: truthCourses }, actual: { courses: actualCourses } };
}

test('国赛vision判分:字段固定为七个且顺序冻结', () => {
  assert.deepEqual(FIELD_ORDER, ['name', 'teacher', 'weekday', 'startSection', 'endSection', 'weekText', 'location']);
});

test('国赛vision判分:完全一致即全对、准确率 1', () => {
  const report = scoreImage(imageWith([{ ...TRUTH_COURSE }]));
  assert.equal(report.accuracy, 1);
  assert.equal(report.correctCells, 7);
  assert.equal(report.totalCells, 7);
  assert.equal(report.fabricated, false);
});

test('国赛vision判分:星期接受中文与数字两种写法', () => {
  assert.equal(normalizeWeekday('星期一'), 1);
  assert.equal(normalizeWeekday('周一'), 1);
  assert.equal(normalizeWeekday('礼拜天'), 7);
  assert.equal(normalizeWeekday('3'), 3);
  assert.equal(normalizeWeekday('星期八'), 0);
  assert.equal(fieldMatches('weekday', 1, '星期一'), true);
  assert.equal(fieldMatches('weekday', 1, 2), false);
});

test('国赛vision判分:节次越界按未识别记错，不给部分分', () => {
  assert.equal(normalizeSection(0), 0);
  assert.equal(normalizeSection(13), 0);
  assert.equal(normalizeSection('5'), 5);
  assert.equal(fieldMatches('startSection', 5, 0), false);
  assert.equal(fieldMatches('startSection', 5, 13), false);
});

test('国赛vision判分:周次按集合比较，区间与枚举视为相同', () => {
  assert.deepEqual(parseWeeks('[4-5,8-16]周'), [4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(parseWeeks('第1-3周'), [1, 2, 3]);
  assert.deepEqual(parseWeeks('1,3,5周'), [1, 3, 5]);
  assert.equal(parseWeeks('每周'), null);
  assert.equal(fieldMatches('weekText', '[1-3]周', '1-3周'), true);
  assert.equal(fieldMatches('weekText', '[1-3]周', '1,2,3周'), true);
  assert.equal(fieldMatches('weekText', '[1-3]周', '[1-2]周'), false);
});

test('国赛vision判分:周次写法解析不出时退回字符串比较（保守方向）', () => {
  assert.equal(parseWeeks('单周'), null);
  assert.equal(fieldMatches('weekText', '单周', '单周'), true);
  assert.equal(fieldMatches('weekText', '单周', '双周'), false);
});

test('国赛vision判分:地点只比楼宇与房号，忽略房型与校区后缀', () => {
  assert.equal(normalizeLocation('示例楼-A101-多媒体课室 示例校区 87'), '示例楼A101');
  assert.equal(normalizeLocation('示例楼-A101'), '示例楼A101');
  assert.equal(fieldMatches('location', '示例楼-A101-多媒体课室', '示例楼-A101'), true);
  assert.equal(fieldMatches('location', '示例楼-A101', '示例楼-A102'), false);
});

test('国赛vision判分:归一化折叠空白与全角，去掉首尾标点', () => {
  assert.equal(normalizeText('  高等  数学 。'), '高等 数学');
  // NFKC 把全角括号折成半角，两侧都过同一函数，所以不影响比较。
  assert.equal(normalizeText('（一）'), '(一)');
  assert.equal(fieldMatches('name', '公共外语（英语）一', '公共外语(英语)一'), true);
  assert.equal(fieldMatches('name', '高等数学', '高等数学 '), true);
});

test('国赛vision判分:真值有而识别没有的课程，七个字段全记错', () => {
  const report = scoreImage(imageWith([]));
  assert.equal(report.matchedCourses, 0);
  assert.deepEqual(report.missingCourses, ['高等数学']);
  assert.equal(report.correctCells, 0);
  assert.equal(report.totalCells, 7);
  assert.equal(report.accuracy, 0);
});

test('国赛vision判分:多识别的课程不进分母，但标记 fabricated', () => {
  const report = scoreImage(imageWith([
    { ...TRUTH_COURSE },
    { name: '编造的课', teacher: '编造', weekday: 5, startSection: 9, endSection: 10, weekText: '[1]周', location: '不存在楼-A101' },
  ]));
  assert.equal(report.totalCells, 7);
  assert.equal(report.accuracy, 1);
  assert.equal(report.fabricated, true);
  assert.deepEqual(report.extraCourses, ['编造的课']);
});

test('国赛vision判分:部分字段错只扣该字段', () => {
  const report = scoreImage(imageWith([{ ...TRUTH_COURSE, teacher: '' }]));
  assert.equal(report.perField.teacher.correct, 0);
  assert.equal(report.perField.name.correct, 1);
  assert.equal(report.correctCells, 6);
  assert.equal(report.accuracy, 6 / 7);
});

test('国赛vision判分:同名多条按星期与起始节就近配对', () => {
  const truth = [
    { ...TRUTH_COURSE, weekday: 1, startSection: 1 },
    { ...TRUTH_COURSE, weekday: 3, startSection: 5 },
  ];
  const actual = [
    { ...TRUTH_COURSE, weekday: 3, startSection: 5 },
    { ...TRUTH_COURSE, weekday: 1, startSection: 1 },
  ];
  const report = scoreImage({ truth: { courses: truth }, actual: { courses: actual } });
  assert.equal(report.matchedCourses, 2);
  assert.equal(report.accuracy, 1);
});

test('国赛vision判分:批量汇总按单元格合并、硬线 0.9 判定', () => {
  const good = imageWith([{ ...TRUTH_COURSE }]);
  const bad = imageWith([{ ...TRUTH_COURSE, teacher: '', location: '' }]);
  const report = scoreBatch([good, bad]);
  assert.equal(report.totalCells, 14);
  assert.equal(report.correctCells, 12);
  assert.equal(report.accuracy, 12 / 14);
  assert.equal(report.meetsThreshold, false);
  assert.equal(report.perField.teacher.accuracy, 0.5);
});

test('国赛vision判分:空真值不达标，不把没跑成算成通过', () => {
  const report = scoreBatch([]);
  assert.equal(report.totalCells, 0);
  assert.equal(report.meetsThreshold, false);
});
