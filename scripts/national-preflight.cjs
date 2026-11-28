/**
 * 国赛阶段2首评预检：题集、预算、课表快照与执行凭证的静态/严格两道门。
 *
 * 跑法：
 *   npm run check:national:static   # 只校验文件，CI/本机可跑
 *   npm run check:national          # 另要求 CLI/云凭证与已登记用量快照；缺一即失败
 *
 * 这是一道“开始调用真实模型之前”的闸门，不是评测本身；它不发起任何云调用。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const EVIDENCE_DIR = path.join(ROOT, 'docs/evidence/national-2026-12');
const FILES = {
  departmentQuestions: 'department-questions.json',
  advancementQuestions: 'advancement-questions.json',
  timetableQuestions: 'timetable-assistant-questions.json',
  departmentBudget: 'department-budget.json',
  advancementBudget: 'advancement-budget.json',
  timetableBudget: 'timetable-budget.json',
  timetableFixture: 'timetable-fixture-20261128.json',
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取或解析 ${file}: ${error.message}`);
  }
}

function normalize(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

function sameValue(actual, expected) {
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && actual.length === expected.length
      && actual.every((item, index) => normalize(item) === normalize(expected[index]));
  }
  if (expected === null) return actual === null || actual === undefined || actual === '';
  return normalize(actual) === normalize(expected);
}

function loadNationalEvidence(root = ROOT) {
  const dir = path.join(root, 'docs/evidence/national-2026-12');
  const data = {};
  for (const [key, name] of Object.entries(FILES)) data[key] = readJson(path.join(dir, name));
  const departmentSource = readJson(path.resolve(dir, data.departmentQuestions.sourceSnapshotFile));
  const advancementSource = readJson(path.resolve(dir, data.advancementQuestions.sourceSnapshotFile));
  return { ...data, departmentSource, advancementSource, dir };
}

function validateQuestionIds(questions, label, errors) {
  const seen = new Set();
  for (const question of questions) {
    if (!question.id) errors.push(`${label}: 存在缺少 id 的题目`);
    else if (seen.has(question.id)) errors.push(`${label}: 题目 id 重复 ${question.id}`);
    else seen.add(question.id);
    const text = question.q ?? question.question;
    if (!text) errors.push(`${label}/${question.id ?? '?'}: 缺少题干（q 或 question）`);
    if (!question.expected && !question.expectedAnswer && !question.expectedBehavior) errors.push(`${label}/${question.id ?? '?'}: 缺少预期`);
  }
}

function validateDepartmentRefs(questions, source, errors) {
  const departments = new Map((source.departments ?? []).map((item) => [item.id, item]));
  for (const question of questions) {
    const department = departments.get(question.expectedDepartmentId);
    if (!department) {
      errors.push(`department/${question.id}: expectedDepartmentId 不存在 ${question.expectedDepartmentId}`);
      continue;
    }
    if (!Array.isArray(question.sourceRefs) || question.sourceRefs.length === 0) {
      errors.push(`department/${question.id}: 缺少 sourceRefs`);
      continue;
    }
    for (const ref of question.sourceRefs) {
      const target = departments.get(ref.departmentId);
      if (!target) {
        errors.push(`department/${question.id}: sourceRefs 指向不存在的组织 ${ref.departmentId}`);
        continue;
      }
      if (!(ref.field in target)) {
        errors.push(`department/${question.id}: 组织 ${ref.departmentId} 无字段 ${ref.field}`);
        continue;
      }
      if (ref.field === 'activities') {
        const activities = Array.isArray(target.activities) ? target.activities : [];
        const wanted = ref.value ?? {};
        const hit = activities.find((item) => item.sourceUrl === wanted.sourceUrl);
        if (!hit) {
          errors.push(`department/${question.id}: 活动不存在 ${wanted.sourceUrl ?? wanted.title ?? '?'}`);
          continue;
        }
        if (normalize(hit.title) !== normalize(wanted.title)) {
          errors.push(`department/${question.id}: 活动标题与快照不一致 ${wanted.sourceUrl}`);
        }
        if (normalize(hit.publishedAt) !== normalize(wanted.publishedAt)) {
          errors.push(`department/${question.id}: 活动日期与快照不一致 ${wanted.sourceUrl}`);
        }
      } else if (!sameValue(target[ref.field], ref.value)) {
        errors.push(`department/${question.id}: ${ref.departmentId}.${ref.field} 与题集引用值不一致`);
      }
    }
  }
}

function collectPassageIds(source) {
  const ids = new Set();
  for (const document of source.documents ?? []) {
    for (const passage of document.passages ?? []) if (passage.id) ids.add(passage.id);
  }
  return ids;
}

function validateAdvancementRefs(questions, source, errors) {
  const ids = collectPassageIds(source);
  for (const question of questions) {
    for (const passage of question.expectedPassages ?? []) {
      if (!ids.has(passage)) errors.push(`advancement/${question.id}: 引用的段落不存在 ${passage}`);
    }
  }
}

function validateBudgets(data, errors, strict, root = ROOT) {
  const checks = [
    ['department', data.departmentQuestions.questions.length, data.departmentBudget],
    ['advancement', data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('fact_')).length, data.advancementBudget],
    ['timetable', data.timetableQuestions.questions.length, data.timetableBudget],
  ];
  for (const [label, count, budget] of checks) {
    if (budget.maxCloudCalls !== count) {
      errors.push(`budget/${label}: maxCloudCalls=${budget.maxCloudCalls}，题数=${count}`);
    }
    if (!(budget.maxEstimatedCostYuan > 0)) errors.push(`budget/${label}: maxEstimatedCostYuan 必须为正数`);
    if (strict && /待执行前登记/u.test(String(budget.usageSnapshot ?? ''))) {
      errors.push(`budget/${label}: 执行前必须登记 usageSnapshot，当前仍为占位文本`);
    } else if (strict) {
      // 快照路径写了不等于登记过：必须真的存在、能解析、且 `result.ok === true`。
      // 这一条是 2026-11-28 补的——只查占位文本会放过「写了路径但没跑 usage」的情况。
      const file = path.resolve(root, String(budget.usageSnapshot));
      if (!fs.existsSync(file)) {
        errors.push(`budget/${label}: usageSnapshot 指向的文件不存在 ${budget.usageSnapshot}`);
      } else {
        let snapshot = null;
        try {
          snapshot = readJson(file);
        } catch (error) {
          errors.push(`budget/${label}: usageSnapshot 无法解析 ${error.message}`);
        }
        if (snapshot && snapshot.result?.ok !== true) {
          errors.push(`budget/${label}: usageSnapshot 尚无真实用量（result.ok 不为 true，status=${snapshot.status ?? '未标注'}）`);
        }
      }
    }
  }
  if (data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('gate_')).length !== 4) {
    errors.push('advancement: 守门题必须为 4 道');
  }
}

function validateFixture(data, errors) {
  const fixture = data.timetableFixture;
  const courses = fixture.courses ?? [];
  const questions = new Map(data.timetableQuestions.questions.map((q) => [q.id, q]));
  if (courses.length !== 13) errors.push(`fixture: 课程数=${courses.length}，应为 13`);
  const ids = new Set();
  for (const course of courses) {
    if (ids.has(course.id)) errors.push(`fixture: 课程 id 重复 ${course.id}`);
    ids.add(course.id);
    if (!course.weeksRecognized || !Array.isArray(course.weeks) || course.weeks.length === 0) {
      errors.push(`fixture/${course.id}: 周次未展开`);
    }
    if (!Array.isArray(course.sectionRanges) || course.sectionRanges.length === 0) {
      errors.push(`fixture/${course.id}: 缺少 sectionRanges`);
    }
  }
  const has = (name, weekday, start, end, week) => courses.some((course) => course.name === name
    && course.weekday === weekday && course.startSection === start && course.endSection === end
    && course.weeks.includes(week));
  if (!has('大学英语', 2, 5, 6, 8)) errors.push('fixture: 缺第8周周二5-6 大学英语（t01/t06）');
  if (!has('Java程序设计', 3, 3, 4, 11)) errors.push('fixture: 缺第11周周三3-4 Java程序设计（t08）');
  if (!has('形势与政策', 3, 11, 12, 1)) errors.push('fixture: 缺周三11-12 形势与政策（t07）');
  if (!has('数据库原理', 4, 5, 6, 2)) errors.push('fixture: 缺第2周起周四5-6 数据库原理（t09）');
  const monday = courses.filter((course) => course.weekday === 1 && course.startSection === 1 && course.endSection === 2 && course.weeks.includes(8));
  if (monday.length !== 2) errors.push(`fixture: 第8周周一1-2 应为 2 门并列，实际 ${monday.length}`);
  if (courses.some((course) => course.weekday === 5 && course.startSection === 9 && course.endSection === 10)) {
    errors.push('fixture: 周五9-10 必须为空（t02/t05）');
  }
  if (courses.filter((course) => course.name.includes('英语')).length < 2) errors.push('fixture: 至少需要 2 门英语课（t03）');
  for (const id of data.timetableQuestions.fixtureCoverage ?? []) {
    if (!questions.has(id)) errors.push(`timetable: fixtureCoverage 指向不存在的题 ${id}`);
  }
  const expectText = (id, text) => {
    const question = questions.get(id);
    if (!question || !normalize(question.question).includes(text)) errors.push(`timetable/${id}: 题干应包含「${text}」`);
  };
  expectText('t02', '星期五第9-10节');
  expectText('t05', '星期五第9-10节');
  expectText('t07', '星期三第11-12节');
}

function checkCredentials(env = process.env) {
  if (String(env.WECHAT_DEVTOOLS_CLI_TOKEN ?? '').trim()) return { ok: true, source: 'WECHAT_DEVTOOLS_CLI_TOKEN' };
  const keys = ['TCB_ENV_ID', 'TCB_SECRET_ID', 'TCB_SECRET_KEY'];
  if (keys.every((key) => String(env[key] ?? '').trim())) return { ok: true, source: 'TCB_*' };
  return { ok: false, missing: ['WECHAT_DEVTOOLS_CLI_TOKEN', ...keys] };
}

function validateStatic(data) {
  const errors = [];
  validateQuestionIds(data.departmentQuestions.questions, 'department', errors);
  validateQuestionIds(data.advancementQuestions.questions, 'advancement', errors);
  validateQuestionIds(data.timetableQuestions.questions, 'timetable', errors);
  validateDepartmentRefs(data.departmentQuestions.questions, data.departmentSource, errors);
  validateAdvancementRefs(data.advancementQuestions.questions, data.advancementSource, errors);
  validateBudgets(data, errors, false);
  validateFixture(data, errors);
  return errors;
}

function runPreflight({ root = ROOT, env = process.env, staticOnly = false } = {}) {
  const data = loadNationalEvidence(root);
  const errors = validateStatic(data);
  const warnings = [];
  if (!staticOnly) {
    validateBudgets(data, errors, true, root);
    const credentials = checkCredentials(env);
    if (!credentials.ok) errors.push(`凭证缺失：需要 WECHAT_DEVTOOLS_CLI_TOKEN 或 TCB_ENV_ID+TCB_SECRET_ID+TCB_SECRET_KEY`);
  }
  if (!String(data.timetableFixture.fixtureId).includes(String(data.timetableQuestions.fixtureVersion))) {
    warnings.push('timetable: fixtureVersion 未出现在 fixtureId 中，请确认是否同一版快照');
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      department: data.departmentQuestions.questions.length,
      advancementFacts: data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('fact_')).length,
      advancementGates: data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('gate_')).length,
      timetable: data.timetableQuestions.questions.length,
      fixtureCourses: data.timetableFixture.courses.length,
      staticOnly,
    },
  };
}

if (require.main === module) {
  const staticOnly = process.argv.includes('--static');
  try {
    const report = runPreflight({ staticOnly });
    console.log(JSON.stringify(report.summary, null, 2));
    for (const warning of report.warnings) console.warn(`警告: ${warning}`);
    for (const error of report.errors) console.error(`错误: ${error}`);
    if (!report.ok) {
      console.error(staticOnly ? '静态预检未通过。' : '严格预检未通过：先补凭证并登记用量快照。');
      process.exitCode = 1;
    } else {
      console.log(staticOnly ? '静态预检通过。' : '严格预检通过，可进入真实首评。');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  FILES,
  loadNationalEvidence,
  validateStatic,
  validateFixture,
  checkCredentials,
  runPreflight,
};
