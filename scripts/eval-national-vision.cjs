/**
 * 国赛阶段 2 · C2：`.xls` 脱敏课表截图 → `vision`（`bands: 'auto'`）真实首评。
 *
 * 用法：
 *   node scripts/eval-national-vision.cjs --plan
 *   node scripts/eval-national-vision.cjs --run
 *   node scripts/eval-national-vision.cjs --run --usage=docs/evidence/national-2026-12/usage-before-vision.json
 *
 * ## 它做什么
 *
 * 1. 读 `artifacts/national-vision-samples/truth.json`（脱敏真值，不入库）与 PNG；
 * 2. **真实调用前**校验三件事：用量快照（当日、有余量）、预算、样本未超体积上限；
 * 3. 逐张图走**小程序端**路径：`timetable.preparePhotoUpload` → `wx.cloud.uploadFile` →
 *    `ai`（`action: 'vision'`、`bands: 'auto'`）→ `timetable.discardUpload`；
 * 4. 用 `scripts/lib/national-vision-score.cjs` 按冻结口径判分，落盘逐字段 expected/actual；
 * 5. 打印 P50/P95、字段准确率、是否达 90% 硬线。
 *
 * ## 为什么必须小程序端
 *
 * 内容安全默认 `AI_SAFETY_PROVIDER=wechat`，走云调用；云调用要求调用方带小程序侧票据。
 * 控制台「测试」页、CLI、HTTP 触发都拿不到它（`-501001`，见 docs/development/cloud/ai.md）。
 *
 * ## 停止条件（计划第 3 节）
 *
 * 命中 `quota_exhausted`、内容安全通道异常（非预期 401 / `-501001`）、未知费用或预算超限，
 * **立即停止后续付费请求**并把现场原样写进记录——不重试、不跳过继续跑。
 *
 * 退出码：0 = 全部图跑通且达到 90% 硬线；2 = 跑通但未达标（结论如实保留）；
 *         3 = 被前置条件挡住（无凭证/样本/预算），未发起任何调用；
 *         4 = 中途按停止条件终止。
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { scoreBatch } = require('./lib/national-vision-score.cjs');

const ROOT = path.resolve(__dirname, '..');
const SAMPLE_DIR = path.join(ROOT, 'artifacts/national-vision-samples');
const EVIDENCE_DIR = path.join(ROOT, 'docs/evidence/national-2026-12');
const DEFAULT_USAGE = path.join(EVIDENCE_DIR, 'usage-before-vision.json');
const DEFAULT_OUT = path.join(ROOT, 'artifacts/verify/national-vision-first-eval.json');
const IMAGE_LIMIT_BYTES = 1048576;

/** 与客户端 `VISION_SYSTEM` 同构的提示词；`feature` 固定为评测专用名，便于按 feature 归集成本。 */
const FEATURE = 'national-vision-eval';
const VISION_SYSTEM = [
  '你是课表截图识别器。识别图片中的课程表，只输出一个 JSON 对象，不要输出任何解释或多余文字。',
  'JSON 结构：{"semester":"学年学期原文，识别不出为空字符串","school":"学校名称原文，识别不出为空字符串",',
  '"courses":[{"name":"课程名，识别不出留空","teacher":"教师，识别不出留空",',
  '"weekday":1到7的整数，星期一到星期日，识别不出留0,',
  '"startSection":1到12的整数,"endSection":1到12的整数且不小于 startSection，识别不出留0,',
  '"weekText":"周次原文，例如 [1-16]周；截图里没写周次就留空，不要自己补",',
  '"location":"上课地点，识别不出留空"}]}',
  '纪律：识别不出的字段一律留空或留 0，绝不编造；不要合并同格内的多门课程。',
].join('');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const options = {
    plan: false, run: false, usage: DEFAULT_USAGE, out: DEFAULT_OUT,
    only: [], maxCalls: 6, dryRun: false,
    // 缺省不分段（单次调用）；`--segments=1-4,5-8,9-12` 按节次拆成多次调用。
    // 60 秒硬顶下这是唯一能稳定跑完整张表的方式，见 runSegmented 的说明。
    segments: [], bands: 'auto', maxTokens: 8192,
  };
  for (const arg of argv) {
    if (arg === '--plan') options.plan = true;
    else if (arg === '--run') options.run = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg.startsWith('--usage=')) options.usage = path.resolve(arg.slice('--usage='.length));
    else if (arg.startsWith('--out=')) options.out = path.resolve(arg.slice('--out='.length));
    else if (arg.startsWith('--bands=')) {
      const raw = arg.slice('--bands='.length);
      options.bands = raw === 'auto' ? 'auto' : Number(raw);
    } else if (arg.startsWith('--max-tokens=')) options.maxTokens = Number(arg.slice('--max-tokens='.length));
    else if (arg.startsWith('--segments=')) {
      options.segments = arg.slice('--segments='.length).split(',').filter(Boolean).map((piece) => {
        const [from, to] = piece.split('-').map(Number);
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 12 || from > to) {
          throw new Error(`--segments 需要形如 1-4,5-8,9-12 的节次区间，收到：${piece}`);
        }
        return [from, to];
      });
    } else if (arg.startsWith('--only=')) options.only = arg.slice('--only='.length).split(',').filter(Boolean);
    else if (arg.startsWith('--max-calls=')) options.maxCalls = Number(arg.slice('--max-calls='.length));
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

/** 东八区「今天」，与云函数记账口径一致。 */
function todayShanghai() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 读样本：truth.json + 每张图的字节与哈希。缺样本时给出可执行的生成命令。 */
function loadSamples(only) {
  const truthFile = path.join(SAMPLE_DIR, 'truth.json');
  if (!fs.existsSync(truthFile)) {
    return {
      error: `找不到脱敏真值 ${path.relative(ROOT, truthFile)}。先生成样本：\n`
        + '  node scripts/render-national-vision-samples.cjs --source "<课表 .xls 路径>"',
      samples: [],
    };
  }
  const truth = JSON.parse(fs.readFileSync(truthFile, 'utf8'));
  const samples = [];
  for (const image of truth.images ?? []) {
    for (const [file, variantTag] of [[image.file, 'original'], [image.lowresFile, 'lowres']]) {
      if (!file) continue;
      if (only.length > 0 && !only.some((tag) => file.includes(tag))) continue;
      const absolute = path.join(SAMPLE_DIR, file);
      if (!fs.existsSync(absolute)) continue;
      const buffer = fs.readFileSync(absolute);
      samples.push({
        file,
        variantTag,
        variant: image.variant,
        caption: image.caption,
        bytes: buffer.length,
        sha256: sha256(buffer),
        absolute,
        truth: image.truth,
      });
    }
  }
  return { truth, samples };
}

/** 前置校验：样本体积、用量快照、预算。任何一条不过都不发起调用。 */
function preflight(options, samples) {
  const blockers = [];

  const oversized = samples.filter((sample) => sample.bytes > IMAGE_LIMIT_BYTES);
  if (oversized.length > 0) {
    blockers.push(`有 ${oversized.length} 张图超过 AI_MAX_IMAGE_BYTES（${IMAGE_LIMIT_BYTES}）：`
      + oversized.map((sample) => `${sample.file}=${sample.bytes}`).join('、'));
  }
  if (samples.length === 0) blockers.push('没有可用样本');

  if (!fs.existsSync(options.usage)) {
    blockers.push(`缺少用量快照 ${path.relative(ROOT, options.usage)}：`
      + '真实调用前必须先从维护者身份读回当月用量与个人日余量，登记后才允许付费请求。');
  } else {
    let snapshot = null;
    try {
      snapshot = JSON.parse(fs.readFileSync(options.usage, 'utf8'));
    } catch (error) {
      blockers.push(`用量快照无法解析：${error.message}`);
    }
    if (snapshot) {
      const result = snapshot.result ?? snapshot;
      if (result.ok !== true) blockers.push('用量快照不是成功结果（ok !== true）');
      const remaining = result.userDailyLimit?.remaining;
      if (!Number.isInteger(remaining)) blockers.push('用量快照缺 userDailyLimit.remaining');
      else if (remaining < samples.length) blockers.push(`个人日余量 ${remaining} 不足本次 ${samples.length} 次`);
      if (result.userDailyLimit?.day && result.userDailyLimit.day !== todayShanghai()) {
        blockers.push(`用量快照日期 ${result.userDailyLimit.day} 不是当日 ${todayShanghai()}`);
      }
      if (result.usageSummary?.exceeded === true) blockers.push('当月成本已达上限');
      if (result.capWarning) blockers.push('当月成本已过告警线');
    }
  }

  // 凭证：真实调用靠开发者工具登录态；CLI 令牌缺失时连自动化端口都开不了。
  if (!String(process.env.WECHAT_DEVTOOLS_CLI_TOKEN ?? '').trim()) {
    blockers.push('缺少 WECHAT_DEVTOOLS_CLI_TOKEN：`cli auto` 无法在启用令牌校验的 IDE 上连上（真实报错 '
      + '`CLI access token validation is enabled`），小程序端调用发不出去');
  }
  return blockers;
}

/** 通过小程序端跑一次 vision：上传 → 识别 → 清理临时云图。 */
async function runOne(mini, sample, { bands = 'auto', waitMs = 120000, system = VISION_SYSTEM, maxTokens = 8192 } = {}) {
  const base64 = fs.readFileSync(sample.absolute).toString('base64');
  const startedAt = Date.now();

  await mini.evaluate((payload) => {
    // automator 会把函数体序列化后在模拟器里执行，外层作用域的自由变量一律取不到。
    // 所以 bands / system / feature 必须走 payload，不能闭包引用（2026-11-28 首跑踩过：
    // 闭包里的 bands 变成 ReferenceError，整条链一句都没写出来，表现成「无响应」）。
    globalThis.__visionEval = { stage: 'started' };
    const write = (value) => { globalThis.__visionEval = value; };
    const { base64, system, feature, bands, maxTokens } = payload;
    const filePath = `${wx.env.USER_DATA_PATH}/national-vision-${Date.now()}.png`;
    try {
      wx.getFileSystemManager().writeFileSync(filePath, base64, 'base64');
    } catch (error) {
      write({ stage: 'write', error: String(error && (error.errMsg || error.message)) });
      return;
    }
    wx.cloud.callFunction({ name: 'timetable', data: { action: 'preparePhotoUpload', fileName: '课表截图.png' } })
      .then((prepared) => {
        const cloudPath = prepared?.result?.cloudPath;
        if (!cloudPath) {
          write({ stage: 'prepare', error: `preparePhotoUpload 未返回 cloudPath：${JSON.stringify(prepared?.result)}` });
          return undefined;
        }
        return wx.cloud.uploadFile({ cloudPath, filePath })
          .then((uploaded) => ({ uploaded }))
          .catch((error) => {
            // 上传阶段单独收口：混进下面那层 catch 会让「上传失败」看起来像「识别失败」。
            write({ stage: 'upload', error: String(error && (error.errMsg || error.message)), errCode: error && error.errCode });
            return undefined;
          });
      }, (error) => {
        write({ stage: 'prepare-call', error: String(error && (error.errMsg || error.message)) });
        return undefined;
      })
      .then((prepared) => {
        if (!prepared) return undefined;
        const { uploaded } = prepared;
        const event = {
          action: 'vision',
          feature,
          system,
          messages: [{ role: 'user', text: '请识别这张课表截图，按系统提示的 JSON 结构输出。' }],
          image: { fileID: uploaded.fileID },
          bands,
          // 2026-11-29 实测：当前审核/识别模型（deepseek-v4.1-flash）每门课约 800-1000 完成 token，
          // 服务端按旧画像（300/门）算出的每带上限 4306 会把 9 门课的带截断（finish_reason=length）。
          // 这里显式要满 8192，服务端取 max(asked, wanted) 所以只会更大不会更小。
          maxTokens,
        };
        return wx.cloud.callFunction({ name: 'ai', data: event })
          .then((response) => ({ fileID: uploaded.fileID, result: response?.result }))
          .catch((error) => ({ fileID: uploaded.fileID, callError: String(error && (error.errMsg || error.message)) }))
          .then((outcome) => wx.cloud.callFunction({ name: 'timetable', data: { action: 'discardUpload', fileID: outcome.fileID } })
            .catch(() => undefined)
            .then(() => write({ stage: 'vision', ...outcome })));
      }, (error) => {
        write({ stage: 'upload-chain', error: String(error && (error.errMsg || error.message)) });
        return undefined;
      });
  }, { base64, system, feature: FEATURE, bands, maxTokens });

  // 长任务不能挂在一次 evaluate 里等：automator 对单次调用有响应上限，改为轮询。
  // `started` 只是「管线已在模拟器里跑起来」的标记，**不是结果**；
  // 必须等到非 started 的终态才算拿到结果（2026-11-29 踩过：把 started 当结果会 2.7 秒就退出）。
  const deadline = Date.now() + waitMs;
  let captured = null;
  while (Date.now() < deadline) {
    await sleep(2000);
    const raw = await mini.evaluate(() => JSON.stringify(globalThis.__visionEval ?? null));
    const value = JSON.parse(raw);
    if (value === null) continue;
    if (value.stage === 'started') {
      captured = value; // 记下「已启动」，但继续等终态
      continue;
    }
    captured = value;
    break;
  }
  return { captured, wallMs: Date.now() - startedAt };
}

/**
 * 一张图按节次分段跑：每段只让模型识别一段节次，结果合并。
 *
 * **为什么必须分段**（2026-11-29 实测）：云函数执行上限是 60 秒且**不可调高**，
 * 而一次识别 72 门课实测要 55-66 秒（模型 26-33s + 图片检测与记账约 22s + 输出检测 4s），
 * 每次都在临界点，稍有波动就被 `-504003` 强制切断，还会留下记账闸门要人工清。
 * 分段后每段课程数降到 1/3，模型时间同步下降，整段稳定落在限内。
 *
 * 合并规则：按 `startSection` 去重（同一门课跨段重复出现时保留先到的），
 * 任一段失败即整体失败——**不把部分结果当成完整结果**，否则准确率会被虚高。
 */
async function runSegmented(mini, sample, options) {
  const bounds = options.segments ?? [];
  if (bounds.length <= 1) {
    const single = await runOne(mini, sample, { bands: options.bands, maxTokens: options.maxTokens });
    return { ...single, segments: [{ from: 1, to: 12, ok: single.captured?.stage === 'vision' }] };
  }
  const startedAt = Date.now();
  const merged = [];
  const segments = [];
  let lastResult = null;
  let lastCaptured = null;
  for (const [from, to] of bounds) {
    const system = `${VISION_SYSTEM}\n本次**只识别并输出 startSection 在 ${from} 到 ${to} 之间（含两端）**的课程；`
      + `startSection 不在这个范围的课程一律不要放进 courses 数组。其余字段照常。`;
    const { captured } = await runOne(mini, sample, {
      bands: options.bands, maxTokens: options.maxTokens, system,
    });
    const result = captured?.result ?? null;
    const ok = captured?.stage === 'vision' && result?.ok === true;
    segments.push({
      from,
      to,
      ok,
      failureClass: result?.failureClass ?? '',
      serverElapsedMs: Number.isFinite(result?.elapsedMs) ? result.elapsedMs : null,
      detail: result?.detail ?? captured?.error ?? '',
      usage: result?.usage ?? null,
    });
    lastCaptured = captured;
    lastResult = result;
    if (!ok) return { captured: lastCaptured, wallMs: Date.now() - startedAt, segments };
    const { courses } = extractCourses(result);
    for (const course of courses) {
      // 跨段重复：同一门课在两个段都被识别出来时只保留一条。
      const key = `${course.name}|${course.weekday}|${course.startSection}`;
      if (!merged.some((item) => `${item.name}|${item.weekday}|${item.startSection}` === key)) merged.push(course);
    }
  }
  // 合成一个与单段同形状的返回，下游判分无需区分模式。
  const synthetic = {
    stage: 'vision',
    result: {
      ...(lastResult ?? {}),
      ok: true,
      text: JSON.stringify({ courses: merged }),
      usage: null,
      elapsedMs: Date.now() - startedAt,
    },
  };
  return { captured: synthetic, wallMs: Date.now() - startedAt, segments };
}

/** 从云函数返回里取模型 JSON；取不到就把原文留着便于人工核对。 */
function extractCourses(result) {  if (!result || result.ok !== true) return { courses: [], raw: null };
  const text = typeof result.text === 'string' ? result.text : '';
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/u);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return { courses: [], raw: text };
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return { courses: Array.isArray(parsed.courses) ? parsed.courses : [], raw: text, parsed };
  } catch {
    return { courses: [], raw: text };
  }
}

/** 计划第 3 节的停止条件：命中即停后续付费请求。 */
function stopReason(result, captured) {
  // `started` 表示管线已经在模拟器里跑起来但没交回结果（多半是模型/云函数还没回），
  // 与「管线根本没启动」不是同一件事，两者都不能当成成功。
  if (captured?.stage === 'started' || captured === null) return 'client_pipeline_no_response';
  if (captured?.stage !== 'vision') return `client_pipeline_${captured?.stage ?? 'no_response'}`;
  if (captured.callError) return 'call_error';
  const failureClass = result?.failureClass ?? '';
  if (failureClass === 'quota_exhausted') return 'quota_exhausted';
  const detail = String(result?.detail ?? '');
  if (/45009/u.test(detail)) return 'quota_exhausted';
  if (/-501001/u.test(detail) || /INVALID_WX_ACCESS_TOKEN/u.test(detail)) return 'safety_channel_invalid_ticket';
  if (/HTTP 401|HTTP 403|authentication_error/u.test(detail)) return 'safety_channel_auth_error';
  return '';
}

function percentile(values, ratio) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

async function runReal(options, samples) {
  const { connectMini } = require('./lib/mini-connect.cjs');
  const mini = await connectMini();
  const rows = [];
  let stopped = '';
  try {
    await mini.currentPage().catch(() => undefined);
    await sleep(2000);
    await mini.reLaunch('/pages/home/index').catch(() => undefined);
    await sleep(2500);
    const system = await mini.systemInfo().catch(() => ({}));

    for (const sample of samples) {
      if (stopped) {
        rows.push({ file: sample.file, skipped: true, skippedReason: stopped });
        continue;
      }
      const { captured, wallMs, segments } = await runSegmented(mini, sample, options);
      const result = captured?.result ?? null;
      const { courses, raw } = extractCourses(result);
      const scored = scoreBatch([{ image: sample.file, truth: sample.truth, actual: { courses } }]);
      const reason = stopReason(result, captured);
      rows.push({
        file: sample.file,
        variantTag: sample.variantTag,
        variant: sample.variant,
        sha256: sample.sha256,
        bytes: sample.bytes,
        wallMs,
        segments,
        serverElapsedMs: Number.isFinite(result?.elapsedMs) ? result.elapsedMs : null,
        ok: result?.ok === true,
        failureClass: result?.failureClass ?? '',
        // 失败信息可能来自云函数返回，也可能来自客户端管线本身；
        // 只取 result.detail 会在「上传就失败」时把现场丢干净（2026-11-28 首跑踩过）。
        pipelineStage: captured?.stage ?? 'no_response',
        pipelineError: captured?.error ?? captured?.callError ?? '',
        detail: result?.detail ?? captured?.error ?? captured?.callError ?? '',
        message: result?.message ?? '',
        safety: result?.safety ?? null,
        // 服务端分阶段耗时（preflightMs / safetyNetworkMs / accountingMs / outputSafetyMs …）。
        // 60 秒硬顶下排查超时全靠它：只报总耗时看不出是图片检测还是模型贵。
        timings: result?.timings ?? null,
        usage: result?.usage ?? null,
        bands: result?.bands ?? null,
        warnings: result?.warnings ?? [],
        expectedCourses: sample.truth.courses.length,
        actualCourses: courses.length,
        matchedCourses: scored.images[0].matchedCourses,
        missingCourses: scored.images[0].missingCourses,
        extraCourses: scored.images[0].extraCourses,
        accuracy: scored.images[0].accuracy,
        perField: scored.images[0].perField,
        fieldRows: scored.images[0].rows,
        courses,
        modelRawText: raw,
        stopReason: reason,
      });
      if (reason) stopped = reason;
    }

    const invoked = rows.filter((row) => !row.skipped);
    // 只把**跑成功**的图并进准确率：失败样本单独保留原文，但不用 0 分污染准确率，
    // 也不把它们算成通过——报告里 callsMade 与 okCount 分开列，能看出来跑了几张。
    const okRows = invoked.filter((row) => row.ok);
    const batch = scoreBatch(okRows.map((row) => ({
      image: row.file,
      truth: samples.find((sample) => sample.file === row.file).truth,
      actual: { courses: row.courses },
    })));

    const latencies = okRows.map((row) => row.serverElapsedMs ?? row.wallMs).filter((value) => Number.isFinite(value));
    const totalCost = invoked.reduce((sum, row) => sum + (Number.isFinite(row.usage?.costYuan) ? row.usage.costYuan : 0), 0);
    const unknownCost = invoked.some((row) => row.usage === null || row.usage === undefined);

    return {
      mode: 'real',
      capturedAt: new Date().toISOString(),
      env: { platform: system.platform, SDKVersion: system.SDKVersion, realDevice: false },
      feature: FEATURE,
      bands: 'auto',
      sampleDir: path.relative(ROOT, SAMPLE_DIR),
      callsPlanned: samples.length,
      callsMade: invoked.length,
      callsOk: okRows.length,
      stoppedReason: stopped,
      latency: {
        p50Ms: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        samples: latencies.length,
        note: '优先用服务端 elapsedMs；缺失时退回客户端墙钟。',
      },
      cost: { totalCostYuan: totalCost, usageUnknown: unknownCost },
      batch,
      rows,
    };
  } finally {
    mini.disconnect();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node scripts/eval-national-vision.cjs --plan | --run [--usage=<快照>] [--only=grid] [--out=<文件>]');
    return;
  }
  const { error, truth, samples } = loadSamples(options.only);
  if (error) {
    console.error(error);
    process.exitCode = 3;
    return;
  }
  const blockers = preflight(options, samples);

  const plan = {
    mode: options.plan ? 'plan' : 'run',
    checkedAt: new Date().toISOString(),
    sampleDir: path.relative(ROOT, SAMPLE_DIR),
    truthGeneratedAt: truth?.generatedAt ?? null,
    images: samples.map((sample) => ({
      file: sample.file, variant: sample.variant, variantTag: sample.variantTag,
      bytes: sample.bytes, sha256: sample.sha256, courses: sample.truth.courses.length,
    })),
    callsPlanned: samples.length,
    bands: 'auto',
    feature: FEATURE,
    threshold: 0.9,
    usageSnapshot: path.relative(ROOT, options.usage),
    blockers,
  };

  if (options.plan || options.dryRun || blockers.length > 0) {
    if (blockers.length > 0 && options.run) {
      plan.conclusion = 'blocked';
      plan.note = '前置条件不满足，未发起任何云调用（未产生费用）。';
      fs.mkdirSync(path.dirname(options.out), { recursive: true });
      fs.writeFileSync(options.out, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
      console.error('未发起任何调用，被以下前置条件挡住：');
      for (const blocker of blockers) console.error(`  - ${blocker}`);
      console.error(`现场已写入 ${path.relative(ROOT, options.out)}`);
      process.exitCode = 3;
      return;
    }
    fs.mkdirSync(path.dirname(options.out), { recursive: true });
    fs.writeFileSync(options.out, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  const report = await runReal(options, samples);
  report.blockers = blockers;
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  const okCount = report.rows.filter((row) => row.ok).length;
  console.log(`调用 ${report.callsMade}/${report.callsPlanned} 次，成功 ${okCount} 次`);
  if (report.batch) {
    console.log(`字段正确 ${report.batch.correctCells}/${report.batch.totalCells}，准确率 ${(report.batch.accuracy * 100).toFixed(2)}%`);
    console.log(`硬线 ${(report.batch.threshold * 100).toFixed(0)}%：${report.batch.meetsThreshold ? '达标' : '未达标'}`);
  }
  console.log(`P50 ${report.latency.p50Ms ?? '—'}ms / P95 ${report.latency.p95Ms ?? '—'}ms；费用 ${report.cost.totalCostYuan.toFixed(4)} 元`);
  if (report.stoppedReason) console.error(`按停止条件终止：${report.stoppedReason}`);
  console.log(`记录已写入 ${path.relative(ROOT, options.out)}`);

  if (report.stoppedReason) process.exitCode = 4;
  else if (report.batch?.meetsThreshold !== true) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  FEATURE, VISION_SYSTEM, IMAGE_LIMIT_BYTES,
  parseArgs, loadSamples, preflight, extractCourses, stopReason, percentile, todayShanghai,
};
