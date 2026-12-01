/**
 * 国赛阶段2首评预检：题集、预算、课表快照与执行凭证的静态/严格两道门。
 *
 * 跑法：
 *   npm run check:national:static   # 只校验文件，CI/本机可跑
 *   npm run check:national          # 另要求 CLI/云凭证与已登记用量快照；缺一即失败
 *
 * 这是一道“开始调用真实模型之前”的闸门，不是评测本身；它不发起任何云调用。
 *
 * 两批证据各自目录自包含（评测脚本 loadBank 允许来源快照跨目录，但必须解析后仍位于仓库
 * docs/evidence/ 内；声明了 sourceSnapshotSha256 就强校验字节，未声明则标记 unverified_no_checksum）：
 *   national-2026-12                          第一轮（2026-11-28 冻结）
 *   national-2026-12-round2-20261130          第二轮（2026-11-30 冻结，未见新题）
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** 参与预检的证据批次目录；顺序固定，第一批在前（summary 顶层的旧字段仍取第一批）。 */
const BATCHES = ['national-2026-12', 'national-2026-12-round2-20261130'];

/** 汇总错误/警告时用的批次前缀。 */
const BATCH_LABELS = {
  'national-2026-12': 'round1',
  'national-2026-12-round2-20261130': 'round2',
};

/**
 * 每个批次各自必须出现的定位文字：批次目录 → { 题目 id → { question?, expected? } }。
 * 条目里声明的每一处（题干 question / 预期 expected）都必须命中，才算该题通过。
 *
 * 这些断言守的是“题面确实指向快照里的一个真实格位”，因此按批次分别声明，而不是整批开关：
 *   - 第一轮 t02/t05 问周五 9-10 空档、t07 删周三 11-12 的课，题干即用格位字面定位。
 *   - 第二轮换了取材角度：t05 新增到周四 9-10（快照该格为空）、t06 把形势与政策挪到周五 9-10
 *     （快照该格为空，原格周三 11-12）；这两题题干自带格位，只声明 question。
 *   - 第二轮 t07「把大学美育从我的课表里删掉。」题干只有课程名，格位写在 expected 里
 *     （expected 原文为「大学美育（罗丹/星期三/第9-10节/博雅楼-B305/第1-16周）」，即快照 tf_13
 *     的真实占用格），故两处都声明：题干必须点名大学美育，预期必须写明星期三/第9-10节。
 *     锚点按文件里的字面写法取，故 expected 用带斜杠的「星期三/第9-10节」而不是「星期三第9-10节」。
 *
 * 每个批次都必须在表里有非空的锚点表；缺登记即报错，不存在“该批次不做文字断言”的分支。
 * 快照本身（13 门课、关键课程、周五 9-10 空档、英语课数量）的断言对所有批次一律照常执行。
 */
const FIXTURE_WORDING_REQUIRED = {
  'national-2026-12': {
    t02: { question: '星期五第9-10节' },
    t05: { question: '星期五第9-10节' },
    t07: { question: '星期三第11-12节' },
  },
  'national-2026-12-round2-20261130': {
    t05: { question: '星期四第9-10节' },
    t06: { question: '星期五第9-10节' },
    t07: { question: '大学美育', expected: '星期三/第9-10节' },
  },
};

const CREDENTIAL_MISSING = '凭证缺失：需要 WECHAT_DEVTOOLS_CLI_TOKEN 或 TCB_ENV_ID+TCB_SECRET_ID+TCB_SECRET_KEY';

const FILES = {
  departmentQuestions: 'department-questions.json',
  advancementQuestions: 'advancement-questions.json',
  timetableQuestions: 'timetable-assistant-questions.json',
  departmentBudget: 'department-budget.json',
  advancementBudget: 'advancement-budget.json',
  timetableBudget: 'timetable-budget.json',
  timetableFixture: 'timetable-fixture-20261128.json',
};

function labelOf(dirName) {
  return BATCH_LABELS[dirName] ?? dirName;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取或解析 ${file}: ${error.message}`);
  }
}

function readBatchJson(dirName, file) {
  if (!fs.existsSync(file)) throw new Error(`批次 ${dirName} 缺少文件 ${path.basename(file)}`);
  return readJson(file);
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

function loadNationalEvidence(root = ROOT, dirName = BATCHES[0]) {
  const dir = path.join(root, 'docs/evidence', dirName);
  if (!fs.existsSync(dir)) throw new Error(`批次 ${dirName} 目录不存在 ${dir}`);
  const data = {};
  for (const [key, name] of Object.entries(FILES)) data[key] = readBatchJson(dirName, path.join(dir, name));
  const sources = [
    ['departmentSource', 'departmentQuestions'],
    ['advancementSource', 'advancementQuestions'],
  ];
  for (const [sourceKey, questionKey] of sources) {
    const name = data[questionKey].sourceSnapshotFile;
    if (!name) throw new Error(`批次 ${dirName} 的 ${FILES[questionKey]} 未声明 sourceSnapshotFile`);
    data[sourceKey] = readBatchJson(dirName, path.resolve(dir, name));
  }
  return { ...data, dir };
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

function validateFixture(data, errors, dirName = BATCHES[0]) {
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
  const wordingEntries = Object.entries(FIXTURE_WORDING_REQUIRED[dirName] ?? {});
  if (wordingEntries.length === 0) {
    errors.push(`fixture/${dirName}: 未登记题面文字断言，FIXTURE_WORDING_REQUIRED 缺少该批次（不允许跳过文字守卫）`);
    return;
  }
  for (const [id, anchor] of wordingEntries) {
    const question = questions.get(id);
    if (!question) {
      errors.push(`timetable/${id}: 题集中找不到该题（题面文字断言无法核对）`);
      continue;
    }
    for (const [field, text] of Object.entries(anchor)) {
      if (!normalize(question[field]).includes(text)) {
        errors.push(`timetable/${id}: ${field} 应包含「${text}」`);
      }
    }
  }
}

function checkCredentials(env = process.env) {
  if (String(env.WECHAT_DEVTOOLS_CLI_TOKEN ?? '').trim()) return { ok: true, source: 'WECHAT_DEVTOOLS_CLI_TOKEN' };
  const keys = ['TCB_ENV_ID', 'TCB_SECRET_ID', 'TCB_SECRET_KEY'];
  if (keys.every((key) => String(env[key] ?? '').trim())) return { ok: true, source: 'TCB_*' };
  return { ok: false, missing: ['WECHAT_DEVTOOLS_CLI_TOKEN', ...keys] };
}

function summarize(data, dirName) {
  return {
    department: data.departmentQuestions.questions.length,
    advancementFacts: data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('fact_')).length,
    advancementGates: data.advancementQuestions.questions.filter((q) => String(q.type).startsWith('gate_')).length,
    timetable: data.timetableQuestions.questions.length,
    fixtureCourses: data.timetableFixture.courses.length,
    dirName,
  };
}

function validateStatic(data, dirName = BATCHES[0]) {
  const errors = [];
  validateQuestionIds(data.departmentQuestions.questions, 'department', errors);
  validateQuestionIds(data.advancementQuestions.questions, 'advancement', errors);
  validateQuestionIds(data.timetableQuestions.questions, 'timetable', errors);
  validateDepartmentRefs(data.departmentQuestions.questions, data.departmentSource, errors);
  validateAdvancementRefs(data.advancementQuestions.questions, data.advancementSource, errors);
  validateBudgets(data, errors, false);
  validateFixture(data, errors, dirName);
  return errors;
}

/**
 * 校验单个批次目录：加载 → 静态校验 →（strict 时）预算/用量快照 →（strict 时）凭证。
 * 返回 { dir, errors, warnings, summary }；目录或文件缺失不抛出，转成点名到批次与文件的错误。
 */
function validateBatch(dirName, { root = ROOT, env = process.env, strict = false } = {}) {
  const label = labelOf(dirName);
  const dir = path.join(root, 'docs/evidence', dirName);
  const errors = [];
  const warnings = [];
  let data;
  try {
    data = loadNationalEvidence(root, dirName);
  } catch (error) {
    errors.push(`${label}/${String(error.message ?? error)}`);
    return { dir, errors, warnings, summary: null };
  }
  for (const error of validateStatic(data, dirName)) errors.push(`${label}/${error}`);
  if (strict) {
    const strictErrors = [];
    validateBudgets(data, strictErrors, true, root);
    for (const error of strictErrors) {
      const message = `${label}/${error}`;
      if (!errors.includes(message)) errors.push(message);
    }
    if (!checkCredentials(env).ok) errors.push(`${label}/${CREDENTIAL_MISSING}`);
  }
  if (!String(data.timetableFixture.fixtureId).includes(String(data.timetableQuestions.fixtureVersion))) {
    warnings.push(`${label}/timetable: fixtureVersion 未出现在 fixtureId 中，请确认是否同一版快照`);
  }
  return { dir, errors, warnings, summary: summarize(data, dirName) };
}

function runPreflight({ root = ROOT, env = process.env, staticOnly = false } = {}) {
  const strict = !staticOnly;
  const errors = [];
  const warnings = [];
  const batches = [];
  let legacy = null;
  for (const dirName of BATCHES) {
    const result = validateBatch(dirName, { root, env, strict });
    if (dirName === BATCHES[0]) legacy = result.summary;
    errors.push(...result.errors);
    warnings.push(...result.warnings);
    batches.push({ dir: dirName, summary: result.summary });
  }
  // 凭证是全局前置条件：两批都会各命中一次，汇总时压成原来那一条。
  const credentialHits = errors.filter((error) => error.includes(CREDENTIAL_MISSING));
  if (credentialHits.length) {
    for (let index = errors.length - 1; index >= 0; index--) {
      if (errors[index].includes(CREDENTIAL_MISSING)) errors.splice(index, 1);
    }
    errors.push(CREDENTIAL_MISSING);
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      department: legacy?.department ?? 0,
      advancementFacts: legacy?.advancementFacts ?? 0,
      advancementGates: legacy?.advancementGates ?? 0,
      timetable: legacy?.timetable ?? 0,
      fixtureCourses: legacy?.fixtureCourses ?? 0,
      staticOnly,
    },
    batches,
  };
}

if (require.main === module) {
  const staticOnly = process.argv.includes('--static');
  try {
    const report = runPreflight({ staticOnly });
    console.log(JSON.stringify(report.summary, null, 2));
    for (const batch of report.batches) {
      const body = batch.summary ? JSON.stringify(batch.summary) : '无法读取';
      console.log(`${labelOf(batch.dir)} (${batch.dir}): ${body}`);
    }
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
  BATCHES,
  FILES,
  loadNationalEvidence,
  validateStatic,
  validateFixture,
  checkCredentials,
  validateBatch,
  runPreflight,
};
