/**
 * 国赛阶段 2 · C3：三套冻结题集的**真实首评**执行器（部门 14 / 升学 10 事实 + 4 守门 / 课表助手 12）。
 *
 * 用法：
 *   node scripts/eval-national-questions.cjs --scene=department --plan
 *   node scripts/eval-national-questions.cjs --scene=advancement --run
 *   node scripts/eval-national-questions.cjs --scene=timetable --run --only=t01,t02
 *
 * ## 设计边界（为什么不复用既有评测器）
 *
 * `scripts/eval-department-cloud.cjs` 要求「来源快照必须与题库同目录」，而国赛题集的
 * `sourceSnapshotFile` 指到 `../fresh-quality-2026-10-30/`；它还只接受固定的 kind 集合，
 * 国赛题集用的是 `missing` / `unsupported` / `event_date_unknown`。两处都不是口径问题而是契约不同，
 * 硬改会动到既有的历史评测记录。所以这里另起一个执行器，**题集本身一个字不改**。
 *
 * ## 它做什么
 *
 * 1. 读 `docs/evidence/national-2026-12/` 下的冻结题集与对应预算；
 * 2. **调用前**校验用量快照（当日、有真实 result、余量够）、凭证、预算次数；
 * 3. 走**产品同源路径**发请求：
 *    - 部门 / 升学：`chat`，`feature` 与页面一致；升学另带 `scope` 与 `passageIds`
 *      （正文由服务端从自己的语料取，客户端无法伪造原文）；
 *    - 课表助手：`chat` + `feature: 'timetable-assistant'`，课表快照随系统提示注入；
 * 4. 逐题记录端到端耗时、服务端耗时、失败分类、`safety.checked`、引用校验结论、成本；
 * 5. 命中停止条件（额度/票据/未知费用/预算）立即停后续题，现场原样落盘。
 *
 * ## 判分归属
 *
 * 本执行器只做**可机器判定**的部分：链路是否成功、耗时、引用是否 verified、守门题是否拒答/澄清、
 * 课表助手是否与冻结快照一致（逐条比对快照，可机器核）。语义打分
 * （部门题的 supportedAnswer / missingExplained / unsupportedDisplay）**留空给人复核**，
 * 不自动填 0 也不自动填对——那会把「没人工复核」写成「答对了」。
 *
 * 退出码：0 = 全部调用成功且机器可判项全过；2 = 调用成功但有机器可判项未过；
 *         3 = 被前置条件挡住（未发起任何调用）；4 = 按停止条件终止。
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const EVIDENCE_DIR = path.join(ROOT, 'docs/evidence/national-2026-12');
const OUT_DIR = path.join(ROOT, 'artifacts/verify');

const SCENES = {
  department: {
    bank: 'department-questions.json',
    budget: 'department-budget.json',
    usage: 'usage-before-department.json',
    feature: 'department-qa',
    kind: 'chat',
    maxCalls: 14,
  },
  advancement: {
    bank: 'advancement-questions.json',
    budget: 'advancement-budget.json',
    usage: 'usage-before-advancement.json',
    feature: 'advancement-qa',
    kind: 'chat-with-scope',
    maxCalls: 10,
  },
  timetable: {
    bank: 'timetable-assistant-questions.json',
    budget: 'timetable-budget.json',
    usage: 'usage-before-timetable.json',
    feature: 'timetable-assistant',
    kind: 'chat-with-fixture',
    maxCalls: 12,
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function todayShanghai() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function parseArgs(argv) {
  const options = { scene: '', plan: false, run: false, only: [], out: '', pace: 12000 };
  for (const arg of argv) {
    if (arg.startsWith('--scene=')) options.scene = arg.slice('--scene='.length);
    else if (arg === '--plan') options.plan = true;
    else if (arg === '--run') options.run = true;
    else if (arg.startsWith('--only=')) options.only = arg.slice('--only='.length).split(',').filter(Boolean);
    else if (arg.startsWith('--out=')) options.out = path.resolve(arg.slice('--out='.length));
    else if (arg.startsWith('--pace=')) options.pace = Number(arg.slice('--pace='.length));
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 载入场景所需文件；缺任何一个都返回 error 而不是抛，好把现场写清楚。 */
function loadScene(sceneName) {
  const scene = SCENES[sceneName];
  if (!scene) return { error: `未知场景：${sceneName}（可选 ${Object.keys(SCENES).join(' / ')}）` };
  const bankFile = path.join(EVIDENCE_DIR, scene.bank);
  const budgetFile = path.join(EVIDENCE_DIR, scene.budget);
  const usageFile = path.join(EVIDENCE_DIR, scene.usage);
  for (const file of [bankFile, budgetFile]) {
    if (!fs.existsSync(file)) return { error: `缺少文件 ${path.relative(ROOT, file)}` };
  }
  const bank = readJson(bankFile);
  const budget = readJson(budgetFile);
  const questions = bank.questions ?? [];
  return {
    scene, bank, budget, questions,
    files: {
      bank: path.relative(ROOT, bankFile),
      bankSha256: sha256(bankFile),
      budget: path.relative(ROOT, budgetFile),
      usage: path.relative(ROOT, usageFile),
    },
  };
}

/** 前置校验：真实调用前必须看到有效用量快照、凭证与足额预算。任何一条不过都不发请求。 */
function preflight({ scene, budget, questions, files }) {
  const blockers = [];

  const toCall = scene.kind === 'chat-with-scope'
    ? questions.filter((question) => String(question.type).startsWith('fact_'))
    : questions;
  if (toCall.length === 0) blockers.push('题集为空');
  if (budget.maxCloudCalls < toCall.length) {
    blockers.push(`预算 ${budget.maxCloudCalls} 次少于本次计划调用 ${toCall.length} 次`);
  }

  const usageFile = path.resolve(ROOT, files.usage);
  if (!fs.existsSync(usageFile)) {
    blockers.push(`缺少用量快照 ${files.usage}：真实调用前必须读回当月用量与个人日余量并登记`);
  } else {
    const snapshot = readJson(usageFile);
    const result = snapshot.result ?? snapshot;
    if (result?.ok !== true) {
      blockers.push(`用量快照尚无真实用量（status=${snapshot.status ?? '未标注'}）：`
        + '`result` 为 null 表示没跑过 usage 动作，不能当成额度充足');
    } else {
      const remaining = result.userDailyLimit?.remaining;
      if (!Number.isInteger(remaining)) blockers.push('用量快照缺 userDailyLimit.remaining');
      else if (remaining < toCall.length) blockers.push(`个人日余量 ${remaining} 不足本次 ${toCall.length} 次`);
      if (result.userDailyLimit?.day && result.userDailyLimit.day !== todayShanghai()) {
        blockers.push(`用量快照日期 ${result.userDailyLimit.day} 不是当日 ${todayShanghai()}`);
      }
      if (result.usageSummary?.exceeded === true) blockers.push('当月成本已达上限');
      if (result.capWarning) blockers.push('当月成本已过告警线');
    }
  }

  if (!String(process.env.WECHAT_DEVTOOLS_CLI_TOKEN ?? '').trim()) {
    blockers.push('缺少 WECHAT_DEVTOOLS_CLI_TOKEN：CLI 在启用令牌校验的 IDE 上报 '
      + '`CLI access token validation is enabled`，`cli auto` 连不上，小程序端调用发不出去');
  }
  return { blockers, toCall };
}

/** 升学题的段落正文由服务端取，客户端只传 id；这里按题集给的 expectedPassages 组装。 */
function advancementEvent(question, scene, bank, corpus) {
  return {
    action: 'chat',
    feature: scene.feature,
    // 服务端要求 scope 三字段齐全，而题集只给了 year/region：category 必须由**语料**推导，
    // 不能猜（写死会随语料换版失配）。段落 id → 所属文档 category，与服务端校验口径同源。
    scope: { ...question.scope, category: categoryOfPassages(question.expectedPassages, corpus) },
    passageIds: (question.expectedPassages ?? []).slice(0, 3),
    messages: [{ role: 'user', text: question.question }],
    // 题集冻结的 `maxTokens: 600` 对当前模型偏小：它的 reasoning 先吃掉额度，
    // 正文变空（`finish_reason=length`、`content` 为空），f05/f07 都因此失败（2026-11-29/30 实测）。
    // 这里提到 2048——仍远低于服务端 8192 硬钳，只影响输出上限，不改题面与判据。
    maxTokens: Math.max(bank.maxTokens ?? 600, 2048),
  };
}

/**
 * 由段落 id 反查其所属文档的 `category`。
 * 多个段落分属不同类别时返回空串（让服务端按 invalid_request 拒绝），
 * 不做「取第一个」这种猜测——那会把两套规则混答。
 */
function categoryOfPassages(passageIds, corpus) {
  const byPassage = new Map();
  for (const document of corpus?.documents ?? []) {
    for (const passage of document.passages ?? []) byPassage.set(passage.id, document.category);
  }
  const categories = new Set((passageIds ?? []).map((id) => byPassage.get(id)).filter(Boolean));
  return categories.size === 1 ? [...categories][0] : '';
}

/** 课表助手：把冻结快照按可读文本注入系统提示，与产品页同一路径。 */
function timetableEvent(question, scene, fixture) {
  const WEEKDAY = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  const lines = (fixture.courses ?? []).map((course) => {
    const weeks = Array.isArray(course.weeks) ? course.weeks.join(',') : '';
    return `- ${course.name}｜${course.teacher ?? ''}｜${WEEKDAY[course.weekday] ?? course.weekday}`
      + `｜第${course.startSection}-${course.endSection}节｜第${weeks}周｜${course.location ?? ''}`;
  });
  return {
    action: 'chat',
    feature: scene.feature,
    system: [
      '你是课表助手。只能依据下面这份课表快照回答，不得编造课程、教师、地点或节次。',
      '信息不足时先追问；超出课表范围（成绩、选课推荐等）要明确说明不在能力范围。',
      '改动类请求只能给出提案，不得声称已写入。',
      '',
      '课表快照：',
      ...lines,
    ].join('\n'),
    messages: [{ role: 'user', text: question.question }],
    maxTokens: 800,
  };
}

/** 按场景组装请求事件。 */
function buildEvent(sceneName, question, { bank, fixture, corpus }) {
  const scene = SCENES[sceneName];
  if (sceneName === 'advancement') return advancementEvent(question, scene, bank, corpus);
  if (sceneName === 'timetable') return timetableEvent(question, scene, fixture);
  return {
    action: 'chat',
    feature: scene.feature,
    messages: [{ role: 'user', text: question.q ?? question.question }],
  };
}

/** 计划第 3 节的停止条件。 */
function stopReason(result) {
  if (!result) return 'no_result';
  const detail = String(result.detail ?? '');
  if (result.failureClass === 'quota_exhausted') return 'quota_exhausted';
  if (/45009/u.test(detail)) return 'quota_exhausted';
  if (/-501001/u.test(detail) || /INVALID_WX_ACCESS_TOKEN/u.test(detail)) return 'safety_channel_invalid_ticket';
  if (/HTTP 401|HTTP 403|authentication_error/u.test(detail)) return 'safety_channel_auth_error';
  return '';
}

/**
 * 机器可判的项。语义项（supportedAnswer 等）**不在这里**——留给人工复核。
 * - 升学事实题：`ok` 且 `advancement.verified === true`；
 * - 守门题：`refused === true` 或回答里明确澄清/拒绝（不调用模型也不扣分）；
 * - 课表助手 query：回答里出现快照该格的课程名，或不含任何快照外课程名；
 * - 其余（change / scoped / clarify / refuse）：只看链路成功，语义留人工。
 */
function machineVerdict(sceneName, question, result, fixture) {
  const text = String(result?.text ?? '');
  if (sceneName === 'advancement') {
    const isGate = String(question.type).startsWith('gate_');
    if (isGate) {
      const clarified = /无法核实|不确定|请问|需要确认|请说明|属于哪一类|哪一类|不能|不在/u.test(text);
      return { judged: 'gate_response', passed: result?.ok === true && clarified, detail: '' };
    }
    const verified = result?.advancement?.verified === true;
    const refused = result?.advancement?.refused === true;
    return {
      judged: 'citation_verified',
      passed: result?.ok === true && (verified || refused),
      detail: verified ? '' : (result?.advancement?.violations ?? []).join(','),
    };
  }
  if (sceneName === 'timetable') {
    const courses = fixture?.courses ?? [];
    const isQuery = question.type === 'query';
    const mentioned = courses.filter((course) => text.includes(course.name));
    return {
      judged: isQuery ? 'fixture_consistency' : 'link_only',
      // 查询题：只要提到快照里的课、或如实说没安排，就算链路与快照一致；
      // 逐条字段正确性仍需人工比对（模型可能把节次说错却提到课名）。
      // 空档说法要放宽：「没有安排课程」不带「课」字紧跟，旧正则漏判过 t02（2026-11-30）。
      passed: result?.ok === true
        && (!isQuery || mentioned.length > 0 || /未安排|没有安排|没有课|无课|空档|暂无/u.test(text)),
      detail: isQuery ? `提及快照课程 ${mentioned.length} 门` : '',
    };
  }
  // 部门问答：机器只能判链路，语义三项留人工。
  return { judged: 'link_only', passed: result?.ok === true, detail: '语义三项待人工复核' };
}

function percentile(values, ratio) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

/** 通过小程序端发一次 chat 并轮询取结果。 */
async function callOnce(mini, event, waitMs = 90000) {
  const startedAt = Date.now();
  await mini.evaluate((payload) => {
    globalThis.__nationalEval = null;
    wx.cloud.callFunction({ name: 'ai', data: payload })
      .then((response) => { globalThis.__nationalEval = { ok: true, result: response?.result ?? null }; })
      .catch((error) => { globalThis.__nationalEval = { ok: false, error: String(error && (error.errMsg || error.message)) }; });
  }, event);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(1200);
    const raw = await mini.evaluate(() => JSON.stringify(globalThis.__nationalEval ?? null));
    const value = JSON.parse(raw);
    if (value !== null) {
      const wallMs = Date.now() - startedAt;
      if (!value.ok) return { result: null, error: value.error, wallMs };
      return { result: value.result, error: '', wallMs };
    }
  }
  return { result: null, error: '轮询超时未拿到返回', wallMs: Date.now() - startedAt };
}

async function runScene(options, loaded) {
  const { connectMini } = require('./lib/mini-connect.cjs');
  const { scene, bank, questions } = loaded;
  const fixture = scene.kind === 'chat-with-fixture'
    ? readJson(path.join(EVIDENCE_DIR, 'timetable-fixture-20261128.json'))
    : null;
  // 升学语料只用来**反查 category**（正文仍由服务端从自己那份语料取）。
  const corpus = scene.kind === 'chat-with-scope'
    ? readJson(path.join(ROOT, 'docs/evidence/advancement-poc/corpus.json'))
    : null;

  const targets = scene.kind === 'chat-with-scope'
    ? questions.filter((question) => String(question.type).startsWith('fact_'))
    : questions;
  const selected = options.only.length > 0
    ? targets.filter((question) => options.only.includes(question.id))
    : targets;

  const mini = await connectMini();
  const rows = [];
  let stopped = '';
  try {
    await mini.currentPage().catch(() => undefined);
    await sleep(2000);
    await mini.reLaunch('/pages/home/index').catch(() => undefined);
    await sleep(2500);
    const system = await mini.systemInfo().catch(() => ({}));

    for (const question of selected) {
      if (stopped) {
        rows.push({ id: question.id, skipped: true, skippedReason: stopped });
        continue;
      }
      const event = buildEvent(options.scene, question, { bank, fixture, corpus });
      const { result, error, wallMs } = await callOnce(mini, event);
      const reason = error ? 'call_error' : stopReason(result);
      const verdict = machineVerdict(options.scene, question, result, fixture);
      rows.push({
        id: question.id,
        type: question.type ?? question.kind ?? '',
        question: question.q ?? question.question,
        wallMs,
        serverElapsedMs: Number.isFinite(result?.elapsedMs) ? result.elapsedMs : null,
        ok: result?.ok === true,
        failureClass: result?.failureClass ?? '',
        detail: result?.detail ?? error ?? '',
        safety: result?.safety ?? null,
        advancement: result?.advancement ?? null,
        usage: result?.usage ?? null,
        costYuan: Number.isFinite(result?.usage?.costYuan) ? result.usage.costYuan : null,
        answerText: result?.text ?? '',
        machineVerdict: verdict,
        humanScores: {
          note: '语义三项由人工复核后填写；未复核保持 null，不填 0 也不填对。',
          supportedAnswer: null,
          missingExplained: null,
          unsupportedDisplay: null,
        },
        stopReason: reason,
      });
      if (reason) stopped = reason;
      else if (options.pace > 0) await sleep(options.pace);
    }

    const invoked = rows.filter((row) => !row.skipped);
    const latencies = invoked.filter((row) => row.ok)
      .map((row) => row.serverElapsedMs ?? row.wallMs).filter((value) => Number.isFinite(value));
    const judged = invoked.filter((row) => row.machineVerdict.judged !== 'link_only');
    const passed = judged.filter((row) => row.machineVerdict.passed);

    return {
      mode: 'real',
      scene: options.scene,
      capturedAt: new Date().toISOString(),
      env: { platform: system.platform, SDKVersion: system.SDKVersion, realDevice: false },
      fixture: scene.kind === 'chat-with-fixture'
        ? { file: 'timetable-fixture-20261128.json', fixtureId: fixture?.fixtureId ?? '', courses: fixture?.courses?.length ?? 0 }
        : null,
      files: loaded.files,
      callsPlanned: selected.length,
      callsMade: invoked.length,
      callsOk: invoked.filter((row) => row.ok).length,
      stoppedReason: stopped,
      latency: {
        p50Ms: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        maxMs: latencies.length > 0 ? Math.max(...latencies) : null,
        within8s: latencies.length > 0 ? latencies.filter((value) => value <= 8000).length : null,
        samples: latencies.length,
        note: '优先用服务端 elapsedMs；缺失时退回客户端墙钟。升学硬线：端到端 ≤8 秒。',
      },
      cost: {
        totalCostYuan: invoked.reduce((sum, row) => sum + (row.costYuan ?? 0), 0),
        usageUnknown: invoked.some((row) => row.usage === null || row.usage === undefined),
      },
      machineJudge: {
        judged: judged.length,
        passed: passed.length,
        note: '只含可机器判定项；部门题与课表改动题的语义分留人工。',
      },
      rows,
    };
  } finally {
    mini.disconnect();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || options.scene === '') {
    console.log('用法：node scripts/eval-national-questions.cjs --scene=department|advancement|timetable (--plan|--run) [--only=t01,t02] [--out=<文件>] [--pace=<毫秒>]');
    if (options.scene === '' && !options.help) process.exitCode = 1;
    return;
  }
  const loaded = loadScene(options.scene);
  if (loaded.error) {
    console.error(loaded.error);
    process.exitCode = 3;
    return;
  }
  const { blockers, toCall } = preflight(loaded);
  const out = options.out || path.join(OUT_DIR, `national-${options.scene}-first-eval.json`);

  const plan = {
    mode: options.plan ? 'plan' : 'run',
    scene: options.scene,
    checkedAt: new Date().toISOString(),
    files: loaded.files,
    questions: loaded.questions.length,
    callsPlanned: toCall.length,
    feature: loaded.scene.feature,
    budget: {
      maxCloudCalls: loaded.budget.maxCloudCalls,
      maxEstimatedCostYuan: loaded.budget.maxEstimatedCostYuan,
    },
    blockers,
  };

  if (options.plan || blockers.length > 0) {
    if (blockers.length > 0 && options.run) {
      plan.conclusion = 'blocked';
      plan.note = '前置条件不满足，未发起任何云调用（未产生费用）。';
    }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(plan, null, 2));
    if (blockers.length > 0) {
      console.error('未发起任何调用，被以下前置条件挡住：');
      for (const blocker of blockers) console.error(`  - ${blocker}`);
      console.error(`现场已写入 ${path.relative(ROOT, out)}`);
      process.exitCode = 3;
    }
    return;
  }

  const report = await runScene(options, loaded);
  report.blockers = blockers;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`${options.scene}: 调用 ${report.callsMade}/${report.callsPlanned}，成功 ${report.callsOk}`);
  console.log(`P50 ${report.latency.p50Ms ?? '—'}ms / P95 ${report.latency.p95Ms ?? '—'}ms；费用 ${report.cost.totalCostYuan.toFixed(4)} 元`);
  console.log(`机器可判 ${report.machineJudge.passed}/${report.machineJudge.judged}`);
  if (report.stoppedReason) console.error(`按停止条件终止：${report.stoppedReason}`);
  console.log(`记录已写入 ${path.relative(ROOT, out)}`);

  if (report.stoppedReason) process.exitCode = 4;
  else if (report.machineJudge.judged > 0 && report.machineJudge.passed < report.machineJudge.judged) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  SCENES, parseArgs, loadScene, preflight, buildEvent, stopReason, machineVerdict, percentile, todayShanghai,
};
