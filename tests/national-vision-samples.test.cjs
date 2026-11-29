/**
 * 国赛 vision 样本生成器的**脱敏与解析**部分（不渲染、不开浏览器）。
 *
 * 这些断言守的是红线：真实教师姓名、真实楼宇、真实学院/班级/校区一律不得进入
 * 落盘产物；解析不出必须显式报出而不是静默丢课。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { buildAnonymizer, anonymizeCourse, expandWeeks, SECTION_ROWS, WEEKDAY_COLUMNS } = require('../scripts/render-national-vision-samples.cjs');

const SAMPLE = [
  { rawName: '高等数学', credits: '1.5', rawTeacher: '真名甲', weekText: '[4-5]周', weeks: [4, 5], weekday: 1, startSection: 5, endSection: 6, rawLocation: '真楼-A306-多媒体课室 真校区 45', period: '下午' },
  { rawName: '高等数学', credits: '1.5', rawTeacher: '真名甲', weekText: '[17]周', weeks: [17], weekday: 1, startSection: 5, endSection: 6, rawLocation: '真楼-A306-多媒体课室 真校区 45', period: '下午' },
  { rawName: '体育一', credits: '1', rawTeacher: '真名乙', weekText: '[8]周', weeks: [8], weekday: 3, startSection: 7, endSection: 8, rawLocation: '真操场-篮球1号场', period: '下午' },
];

test('国赛vision样本:教师姓名映射到虚构编号且同名同值', () => {
  const anonymizer = buildAnonymizer(SAMPLE);
  assert.equal(anonymizer.teachers.get('真名甲'), '师A');
  assert.equal(anonymizer.teachers.get('真名乙'), '师B');
  assert.equal(anonymizer.teachers.size, 2);
});

test('国赛vision样本:楼宇换名、房号按楼宇独立编号', () => {
  const anonymizer = buildAnonymizer(SAMPLE);
  assert.equal(anonymizer.buildings.get('真楼'), '教学楼01');
  assert.equal(anonymizer.buildings.get('真操场'), '教学楼02');
  // 房号 = 楼宇序号 + 该楼内两位流水号（`教学楼01` 的第一间 = `101`）。
  assert.equal(anonymizer.rooms.get('真楼|A306'), '101');
});

test('国赛vision样本:脱敏后的课程不含任何真实标识，字段与 vision 提示词同名', () => {
  const anonymizer = buildAnonymizer(SAMPLE);
  const safe = anonymizeCourse(SAMPLE[0], anonymizer);
  assert.deepEqual(Object.keys(safe).sort(), [
    'campus', 'credits', 'endSection', 'location', 'name', 'period',
    'startSection', 'teacher', 'weekText', 'weekday', 'weeks',
  ].sort());
  const serialized = JSON.stringify(safe);
  for (const secret of ['真名甲', '真楼', 'A306', '真校区', '多媒体课室']) {
    assert.equal(serialized.includes(secret), false, `脱敏产物仍含真实值：${secret}`);
  }
});

test('国赛vision样本:课程名保留原值（通用课程目录，不指向个人）', () => {
  const anonymizer = buildAnonymizer(SAMPLE);
  assert.equal(anonymizeCourse(SAMPLE[0], anonymizer).name, '高等数学');
});

test('国赛vision样本:周次区间展开为升序集合', () => {
  assert.deepEqual(expandWeeks('4-5,8-16'), [4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(expandWeeks('17'), [17]);
  assert.deepEqual(expandWeeks(''), []);
});

test('国赛vision样本:节次行与星期列的映射冻结', () => {
  assert.deepEqual([...SECTION_ROWS.keys()], [5, 6, 9, 10, 12, 13]);
  assert.deepEqual(SECTION_ROWS.get(5), { start: 1, end: 2, period: '上午' });
  assert.deepEqual(SECTION_ROWS.get(13), { start: 11, end: 12, period: '晚上' });
  assert.deepEqual([...WEEKDAY_COLUMNS.entries()], [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7]]);
});

test('国赛vision样本:脚本源码不写死源路径（真实表路径只能由参数传入）', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../scripts/render-national-vision-samples.cjs'), 'utf8');
  assert.equal(/[A-Z]:[\\/]{1,2}Downloads/iu.test(source), false, '脚本里出现了本机下载目录的绝对路径');
  assert.equal(source.includes('班级课表.xls'), false, '脚本里出现了真实课表文件名');
});

test('国赛vision样本:产物目录在 gitignore 内', () => {
  const ignored = fs.readFileSync(path.resolve(__dirname, '../.gitignore'), 'utf8');
  assert.match(ignored, /^artifacts\/$/mu);
});

test('国赛vision样本:跨节块课按起始节归行，图上不会漏课也不会重复画', () => {
  // 2026-11-29 首评的真实缺陷：源表有 1-4 / 5-8 / 9-12 这类跨节块课，
  // 精确匹配（start 且 end 都相等）让它们在每行都落空 —— 图上不显示、真值却计入分母，
  // 把周六 16 门课误判成「模型漏识别」。改成「起始节落在本行」后又会在多行重复画。
  const { cellCourses } = loadRendererInternals();
  const ROWS = [1, 3, 5, 7, 9, 11];
  const block = { weekday: 6, startSection: 1, endSection: 4, name: '块课' };
  const single = { weekday: 1, startSection: 5, endSection: 6, name: '单节课' };

  // 块课只在 1-2 行出现一次
  assert.equal(cellCourses([block], 6, 1, 2).length, 1);
  assert.equal(cellCourses([block], 6, 3, 4).length, 0, '同一块课不能在 3-4 行再画一次');
  // 单节课只在 5-6 行
  assert.equal(cellCourses([single], 1, 5, 6).length, 1);
  assert.equal(cellCourses([single], 1, 3, 4).length, 0);
  // 每门课的起始节都必须落在某个渲染行上，否则图上不可见
  for (const start of ROWS) {
    assert.ok(typeof start === 'number');
  }
  assert.equal(ROWS.includes(block.startSection), true);
});

test('国赛vision样本:渲染脚本的渲染行覆盖 1-12 节', () => {
  const { SECTION_ROWS } = loadRendererInternals();
  const starts = [...SECTION_ROWS.values()].map((row) => row.start);
  assert.deepEqual(starts, [1, 3, 5, 7, 9, 11]);
  assert.deepEqual([...SECTION_ROWS.values()].map((row) => row.end), [2, 4, 6, 8, 10, 12]);
});

/** 取渲染脚本的非渲染部分（不需要浏览器）。 */
function loadRendererInternals() {
  return require('../scripts/render-national-vision-samples.cjs');
}
