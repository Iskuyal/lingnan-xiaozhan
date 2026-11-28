/**
 * 课表截图识别的**字段级判分器**：纯函数，不连网、不读云、不含样本。
 *
 * 为什么要有独立模块：字段准确率 ≥90% 是国赛硬线，判分口径必须先固定下来再跑真实调用，
 * 否则「识别结果好不好」会随写报告的人变化。口径写在这里并由 `tests/national-vision-score.test.cjs` 锁定。
 *
 * ## 口径（判据以本文件为准）
 *
 * 1. **字段**：课程名 / 教师 / 星期 / 节次（起始与结束）/ 周次 / 地点，共 7 个。
 * 2. **分母**：真值里的课程条数 × 7。真值有、识别没有的课程，7 个字段全部记错（不跳过）。
 * 3. **多识别**：识别结果里没有配对的课程记为 `extraCourses`，单独计数并让报告带上
 *    `fabricated: true`。它**不进分母**——分母只由真值决定，否则「多编几门」会稀释准确率。
 *    这也是为什么报告必须同时看 `accuracy` 与 `extraCourses`。
 * 4. **配对**：先按规范化课程名配对；同名多条按 (星期, 起始节) 就近配对；剩下的按
 *    (星期, 起始节) 盲配；仍配不上的真值课按「全部字段错」处理。
 * 5. **各字段的宽容度**（宽严都要写清楚，避免事后调口径）：
 *    - 文本（课程名 / 教师）：NFKC + 折叠空白 + 去首尾标点后**必须相等**。
 *    - 星期：接受 1~7 或 星期一/周一/礼拜一 写法，比较数值。
 *    - 节次：比较整数；越界（0、负数、>12）按未识别记错。
 *    - 周次：解析成**周次集合**再比较（`[4-5,8-16]周` 与 `4,5,8,9,…,16` 视为相同）。
 *      任一侧解析不出集合时退回规范化字符串比较——此时不同写法会被判错，这是保守方向。
 *    - 地点：只比较**楼宇 + 房号**（取 `-` 分隔的前两段）；房型、校区等后缀不计入，
 *      因为它们在真实课表里写法不统一，且不是「地点」的判定要件。
 * 6. **识别不出不猜**：空串 / 0 / 缺失一律记错，不给部分分。
 */

const FIELD_ORDER = ['name', 'teacher', 'weekday', 'startSection', 'endSection', 'weekText', 'location'];

const WEEKDAY_TEXT = new Map([
  ['星期一', 1], ['周一', 1], ['礼拜一', 1],
  ['星期二', 2], ['周二', 2], ['礼拜二', 2],
  ['星期三', 3], ['周三', 3], ['礼拜三', 3],
  ['星期四', 4], ['周四', 4], ['礼拜四', 4],
  ['星期五', 5], ['周五', 5], ['礼拜五', 5],
  ['星期六', 6], ['周六', 6], ['礼拜六', 6],
  ['星期日', 7], ['星期天', 7], ['周日', 7], ['周天', 7], ['礼拜日', 7], ['礼拜天', 7],
]);

/** 全角转半角、折叠空白、去掉首尾标点。用于课程名与教师。 */
function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/gu, ' ')
    .trim()
    .replace(/^[\s,，.。;；:：、\-—_]+/u, '')
    .replace(/[\s,，.。;；:：、\-—_]+$/u, '');
}

/** 星期 → 1..7；认不出返回 0（记错）。 */
function normalizeWeekday(value) {
  const text = normalizeText(value);
  if (text === '') return 0;
  const parsed = WEEKDAY_TEXT.get(text);
  if (parsed !== undefined) return parsed;
  const numeric = Number(text);
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 7 ? numeric : 0;
}

/** 节次 → 1..12；越界按未识别（0）。 */
function normalizeSection(value) {
  const numeric = Number(normalizeText(value));
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 12 ? numeric : 0;
}

/**
 * 周次原文 → 周次集合（升序数组）；解析不出返回 null。
 * 支持 `[4-5,8-16]周`、`4-5,8-16周`、`第1-16周`、`1,3,5周`、纯数字。
 */
function parseWeeks(value) {
  const text = normalizeText(value).replace(/第/gu, '').replace(/周/gu, '').replace(/[\[\]（）()]/gu, '');
  if (text === '') return null;
  const weeks = new Set();
  for (const part of text.split(/[,，、;；\s]+/u)) {
    const piece = part.trim();
    if (piece === '') continue;
    const range = piece.match(/^(\d+)\s*[-~至]\s*(\d+)$/u);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from > to || to > 30) return null;
      for (let week = from; week <= to; week += 1) weeks.add(week);
      continue;
    }
    if (/^\d+$/u.test(piece)) {
      const week = Number(piece);
      if (week > 30) return null;
      weeks.add(week);
      continue;
    }
    return null;
  }
  return weeks.size === 0 ? null : [...weeks].sort((a, b) => a - b);
}

function sameWeeks(a, b) {
  const left = parseWeeks(a);
  const right = parseWeeks(b);
  if (left && right) return left.length === right.length && left.every((week, index) => week === right[index]);
  return normalizeText(a) === normalizeText(b);
}

/** 地点 → 楼宇+房号键：`示例楼-A101-多媒体课室` → `示例楼A101`。 */
function normalizeLocation(value) {
  const text = normalizeText(value);
  if (text === '') return '';
  const segments = text.split(/[-－—]/u).map((item) => item.trim()).filter((item) => item !== '');
  const key = segments.length >= 2 ? `${segments[0]}${segments[1]}` : segments[0] ?? '';
  return key.replace(/\s+/gu, '');
}

function fieldMatches(field, expected, actual) {
  switch (field) {
    case 'weekday':
      return normalizeWeekday(expected) !== 0 && normalizeWeekday(expected) === normalizeWeekday(actual);
    case 'startSection':
    case 'endSection':
      return normalizeSection(expected) !== 0 && normalizeSection(expected) === normalizeSection(actual);
    case 'weekText':
      return normalizeText(expected) !== '' && sameWeeks(expected, actual);
    case 'location':
      return normalizeLocation(expected) !== '' && normalizeLocation(expected) === normalizeLocation(actual);
    default:
      return normalizeText(expected) !== '' && normalizeText(expected) === normalizeText(actual);
  }
}

function pairKey(course) {
  return `${normalizeText(course?.name)}|${normalizeWeekday(course?.weekday)}|${normalizeSection(course?.startSection)}`;
}

/**
 * 真值课与识别课配对。三轮：同名同格 → 同名 → 同格。剩下的各成孤条。
 * 返回 `{ pairs: [{expected, actual}], missing: [expected], extra: [actual] }`。
 */
function matchCourses(expectedCourses, actualCourses) {
  const remaining = actualCourses.map((course, index) => ({ course, index, used: false }));
  const pairs = [];
  const missing = [];

  const take = (expected, predicate) => {
    const hit = remaining.find((slot) => !slot.used && predicate(slot.course));
    if (!hit) return false;
    hit.used = true;
    pairs.push({ expected, actual: hit.course });
    return true;
  };

  for (const expected of expectedCourses) {
    if (take(expected, (course) => pairKey(course) === pairKey(expected))) continue;
    if (take(expected, (course) => normalizeText(course?.name) === normalizeText(expected?.name))) continue;
    if (take(expected, (course) => normalizeWeekday(course?.weekday) === normalizeWeekday(expected?.weekday)
      && normalizeSection(course?.startSection) === normalizeSection(expected?.startSection))) continue;
    missing.push(expected);
  }
  const extra = remaining.filter((slot) => !slot.used).map((slot) => slot.course);
  return { pairs, missing, extra };
}

/**
 * 单张截图判分。
 * @param {{image?: string, truth: {courses: object[]}, actual: {courses: object[]} | object[]}} input
 * @returns 逐字段 expected/actual/ok、字段正确率、整体准确率、缺失与多识别条数。
 */
function scoreImage({ image = '', truth, actual }) {
  const expectedCourses = Array.isArray(truth?.courses) ? truth.courses : [];
  const actualCourses = Array.isArray(actual) ? actual : (Array.isArray(actual?.courses) ? actual.courses : []);
  const { pairs, missing, extra } = matchCourses(expectedCourses, actualCourses);

  const fieldStats = Object.fromEntries(FIELD_ORDER.map((field) => [field, { total: 0, correct: 0 }]));
  const rows = [];

  for (const { expected, actual: hit } of pairs) {
    const fields = {};
    for (const field of FIELD_ORDER) {
      const ok = fieldMatches(field, expected[field], hit[field]);
      fields[field] = { expected: expected[field], actual: hit[field], ok };
      fieldStats[field].total += 1;
      if (ok) fieldStats[field].correct += 1;
    }
    rows.push({ name: normalizeText(expected.name), matched: true, fields });
  }
  for (const expected of missing) {
    const fields = {};
    for (const field of FIELD_ORDER) {
      fields[field] = { expected: expected[field], actual: null, ok: false };
      fieldStats[field].total += 1;
    }
    rows.push({ name: normalizeText(expected.name), matched: false, fields });
  }

  const totalCells = rows.length * FIELD_ORDER.length;
  const correctCells = FIELD_ORDER.reduce((sum, field) => sum + fieldStats[field].correct, 0);
  const perField = Object.fromEntries(FIELD_ORDER.map((field) => {
    const { total, correct } = fieldStats[field];
    return [field, { total, correct, accuracy: total === 0 ? 0 : correct / total }];
  }));

  return {
    image,
    expectedCourses: expectedCourses.length,
    actualCourses: actualCourses.length,
    matchedCourses: pairs.length,
    missingCourses: missing.map((course) => normalizeText(course?.name)),
    extraCourses: extra.map((course) => normalizeText(course?.name)),
    fabricated: extra.length > 0,
    correctCells,
    totalCells,
    accuracy: totalCells === 0 ? 0 : correctCells / totalCells,
    perField,
    rows,
  };
}

/** 多张截图汇总：整体字段准确率、逐字段合并正确率、是否达到硬线。 */
function scoreBatch(images, { threshold = 0.9 } = {}) {
  const scored = images.map((item) => scoreImage(item));
  const mergedField = Object.fromEntries(FIELD_ORDER.map((field) => {
    const total = scored.reduce((sum, image) => sum + image.perField[field].total, 0);
    const correct = scored.reduce((sum, image) => sum + image.perField[field].correct, 0);
    return [field, { total, correct, accuracy: total === 0 ? 0 : correct / total }];
  }));
  const correctCells = scored.reduce((sum, image) => sum + image.correctCells, 0);
  const totalCells = scored.reduce((sum, image) => sum + image.totalCells, 0);
  const accuracy = totalCells === 0 ? 0 : correctCells / totalCells;
  return {
    threshold,
    images: scored,
    correctCells,
    totalCells,
    accuracy,
    perField: mergedField,
    fabricated: scored.some((image) => image.fabricated),
    meetsThreshold: totalCells > 0 && accuracy >= threshold,
  };
}

module.exports = {
  FIELD_ORDER,
  WEEKDAY_TEXT,
  normalizeText,
  normalizeWeekday,
  normalizeSection,
  normalizeLocation,
  parseWeeks,
  sameWeeks,
  fieldMatches,
  matchCourses,
  scoreImage,
  scoreBatch,
};
