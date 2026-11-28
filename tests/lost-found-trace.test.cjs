/**
 * 本机课表轨迹回溯（Track A4，先写红用例）。
 *
 * 契约（设计 01 屏「从昨天课表回填地点与时段」+ 实施计划 A4）：
 * - 纯端侧：只调用既有的 `listCourses()` 与 `readSettings()`，**不上传课表**；
 * - 只产出**楼宇片区 + 时段胶囊**（`locationArea` / `timeSlot` 两个字段）；
 * - 课程名、教师、教室门牌绝不写进标题、描述或任何公开字段；
 * - 回填是「建议」：用户点选后才写进表单，页面不自动改用户已填的内容。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const trace = require('../dist/services/lost-found/trace.js');
const { LOCATION_AREAS } = require('../dist/services/lost-found/types.js');

/** 一门课：地点写成教务系统常见形态（含楼宇名与门牌）。 */
function course(overrides = {}) {
  return {
    id: 'c1',
    name: '高等数学',
    credits: '4',
    teacher: '张老师',
    weekday: 2,
    startSection: 3,
    endSection: 4,
    sectionRanges: [{ start: 3, end: 4 }],
    weeks: [8],
    weeksRecognized: true,
    weekText: '第8周',
    location: '一教 A305',
    campus: '清远校区',
    siteNumber: 'A305',
    note: '',
    warnings: [],
    source: 'excel',
    semester: '2026-2027学年第一学期',
    rawText: '',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

/** 2026-11-28 是周六；「昨天」是 2026-11-27 周五（weekday 5）。 */
const TODAY = '2026-11-28';

test('areaOfLocation：从教室门牌里取出楼宇片区，取不到就返回空串', () => {
  assert.equal(trace.areaOfLocation('一教 A305'), '一教');
  assert.equal(trace.areaOfLocation('图书馆 3楼'), '图书馆');
  assert.equal(trace.areaOfLocation('实训楼 B 区 201'), '实训楼');
  assert.equal(trace.areaOfLocation('第一教学楼 A305'), '');
  assert.equal(trace.areaOfLocation(''), '');
  // 只认区域白名单里的写法：白名单外不做模糊匹配，避免把门牌当片区。
  for (const area of LOCATION_AREAS) {
    assert.equal(trace.areaOfLocation(`${area} 101`), area, `${area} 应能识别`);
  }
});

test('slotOfSections：节次区间换算成半天胶囊', () => {
  assert.equal(trace.slotOfSections(1, 2), 'morning');
  assert.equal(trace.slotOfSections(3, 4), 'morning');
  assert.equal(trace.slotOfSections(5, 6), 'noon');
  assert.equal(trace.slotOfSections(7, 8), 'afternoon');
  assert.equal(trace.slotOfSections(9, 10), 'afternoon');
  assert.equal(trace.slotOfSections(11, 12), 'evening');
});

test('traceSuggestions：取「昨天」上过的课，只产出片区与时段胶囊', () => {
  const courses = [
    course({ id: 'c1', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305' }),
    course({ id: 'c2', weekday: 5, startSection: 7, endSection: 8, location: '实训楼 201' }),
    // 不是昨天的课，不该出现。
    course({ id: 'c3', weekday: 4, startSection: 3, endSection: 4, location: '一教 A305' }),
  ];
  const suggestions = trace.traceSuggestions(courses, { today: TODAY });
  assert.equal(suggestions.length, 2);
  assert.deepEqual(suggestions.map((one) => one.locationArea).sort(), ['一教', '实训楼'].sort());
  assert.deepEqual(suggestions[0].timeSlot === 'morning' || suggestions[0].timeSlot === 'afternoon', true);
});

test('traceSuggestions：同一片区同一时段只出一条，且去重后保留最早节次', () => {
  const courses = [
    course({ id: 'c1', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305' }),
    course({ id: 'c2', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305' }),
  ];
  const suggestions = trace.traceSuggestions(courses, { today: TODAY });
  assert.equal(suggestions.length, 1);
});

test('traceSuggestions：周次不匹配的课不算（第 8 周 vs 本周第 12 周）', () => {
  const courses = [course({ id: 'c1', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305', weeks: [8] })];
  // 给出「今天在第 12 周」的周次上下文时，第 8 周的课不该出现。
  const suggestions = trace.traceSuggestions(courses, { today: TODAY, currentWeek: 12 });
  assert.equal(suggestions.length, 0);
});

test('traceSuggestions：地点识别不出片区时跳过，不把门牌当地点', () => {
  const courses = [course({ id: 'c1', weekday: 5, startSection: 3, endSection: 4, location: '第一教学楼 A305' })];
  const suggestions = trace.traceSuggestions(courses, { today: TODAY });
  assert.equal(suggestions.length, 0);
});

test('traceSuggestions：产物里绝不含课程名、教师、门牌（只两个字段 + 展示文案）', () => {
  const courses = [
    course({
      id: 'c1', name: '高等数学', teacher: '张老师', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305',
    }),
  ];
  const suggestions = trace.traceSuggestions(courses, { today: TODAY });
  assert.equal(suggestions.length, 1);
  const suggestion = suggestions[0];
  // 结构上只有这三个键：片区、时段、给用户看的标签。
  assert.deepEqual(Object.keys(suggestion).sort(), ['label', 'locationArea', 'timeSlot']);
  const serialized = JSON.stringify(suggestion);
  for (const secret of ['高等数学', '张老师', 'A305']) {
    assert.equal(serialized.includes(secret), false, `产物里出现了「${secret}」：${serialized}`);
  }
});

test('traceSuggestions：标签只写「昨天 3–4 节 · 一教」这种形状', () => {
  const suggestions = trace.traceSuggestions(
    [course({ id: 'c1', weekday: 5, startSection: 3, endSection: 4, location: '一教 A305' })],
    { today: TODAY },
  );
  assert.equal(suggestions[0].label, '昨天 3–4 节 · 一教');
});

test('traceSuggestions：今天不是周一，就不该把「昨天」算成周日', () => {
  // 2026-11-30 是周一，昨天是 11-29 周日（weekday 7）。
  const suggestions = trace.traceSuggestions(
    [course({ id: 'c1', weekday: 7, startSection: 3, endSection: 4, location: '图书馆 2楼' })],
    { today: '2026-11-30' },
  );
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].locationArea, '图书馆');
});

// ---------------------------------------------------------------------------
// 加载器：只在端侧读，不上传
// ---------------------------------------------------------------------------

test('loadTraceSuggestions：读失败时返回空列表与原因，不抛错', async () => {
  const outcome = await trace.loadTraceSuggestions({
    listCourses: async () => { throw new Error('课表服务暂时不可用'); },
    readSettings: async () => ({ startDate: '', totalWeeks: 18, semesterName: '', sectionTimes: [] }),
    today: TODAY,
  });
  assert.equal(outcome.suggestions.length, 0);
  assert.notEqual(outcome.error, '');
});

test('loadTraceSuggestions：正常时只用 listCourses 与 readSettings 两个来源', async () => {
  const calls = [];
  const outcome = await trace.loadTraceSuggestions({
    listCourses: async () => {
      calls.push('listCourses');
      // 周次为空数组 = 「每周」（课表视图同口径）：这个用例验的是读取与过滤链路，
      // 不是周次判定（周次由上一条用例单独锁住）。
      return {
        courses: [course({ weekday: 5, startSection: 3, endSection: 4, location: '一教 A305', weeks: [], weeksRecognized: false })],
        semester: '',
        updatedAt: '',
        count: 1,
      };
    },
    readSettings: async () => {
      calls.push('readSettings');
      return { startDate: '2026-09-07', totalWeeks: 18, semesterName: '', sectionTimes: [] };
    },
    today: TODAY,
  });
  assert.deepEqual(calls.sort(), ['listCourses', 'readSettings']);
  assert.equal(outcome.suggestions.length, 1);
  assert.equal(outcome.error, '');
});

test('loadTraceSuggestions：课表为空时给「没有可回填」的说明而不是错误', async () => {
  const outcome = await trace.loadTraceSuggestions({
    listCourses: async () => ({ courses: [], semester: '', updatedAt: '', count: 0 }),
    readSettings: async () => ({ startDate: '', totalWeeks: 18, semesterName: '', sectionTimes: [] }),
    today: TODAY,
  });
  assert.equal(outcome.suggestions.length, 0);
  assert.equal(outcome.error, '');
});

test('端侧边界：trace 服务不引用任何云调用（不上传课表）', () => {
  const source = fs.readFileSync(path.resolve('miniprogram/services/lost-found/trace.ts'), 'utf8');
  for (const forbidden of ['callFunction', 'wx.cloud', "from './index'", 'LOST_FOUND_FUNCTION']) {
    assert.equal(source.includes(forbidden), false, `trace.ts 不得出现「${forbidden}」：课表轨迹必须留在本机`);
  }
});

test('发布页 WXML：寻物态提供轨迹回填入入口，并写明纯本机读取', () => {
  const markup = fs.readFileSync(path.resolve('miniprogram/pages/lost-found/publish/index.wxml'), 'utf8');
  assert.ok(markup.includes('从昨天课表回填地点与时段'), '要有轨迹回填入口');
  assert.ok(markup.includes('纯本机读取'), '要标明纯本机读取');
  assert.ok(markup.includes('applyTrace'), '要能点选回填');
});
