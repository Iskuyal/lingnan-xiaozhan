/**
 * 部门首次产品云采集；题集先冻结，三项评分由逐题来源核对给出。
 *
 * kind 旧标签说明：第一轮 2026-11-28 冻结题集（docs/evidence/national-2026-12/department-questions.json）
 * 早于允许集合收敛，f10/f11 写的是 "missing"、f13 写的是 "unsupported"。题集已冻结不得改动，
 * 所以这里把两个旧标签并入允许集合（只放宽校验，不放宽判据），并在 LEGACY_KIND_ALIASES 里登记
 * 归一化展示值。新题集一律只用新集合的七个值（base/activity/organizer_unknown/detail_missing/
 * latest_unknown/no_hit/event_date_unknown），禁止再用 "missing"/"unsupported"。
 */
const fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashLf = file => createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
/** 仓库证据目录根；来源快照只允许落在它之内，判定用 realpath 后的真实路径。 */
const EVIDENCE_ROOT = path.join(root, 'docs/evidence');
const evidenceRootReal = () => { try { return fs.realpathSync(EVIDENCE_ROOT); } catch { return path.resolve(EVIDENCE_ROOT); } };
/**
 * 旧 kind 标签的展示归一化。只影响报告行的派生字段 normalizedKind，不改判据、不改题库对象。
 * 'missing' → 'detail_missing'（第一轮 f10/f11）；'unsupported' 保持自身语义（第一轮 f13）。
 * 新题集不得再写这两个标签。
 */
const LEGACY_KIND_ALIASES = { missing: 'detail_missing', unsupported: 'unsupported' };
const normalizedKind = kind => LEGACY_KIND_ALIASES[kind] ?? kind;
function parseArgs(argv) {
    const o = { plan: false, maxCalls: 10, out: 'artifacts/department-rag/cloud.json', questions: '', budget: '', cloudManifest: '', blockedReason: '' };
    const fields = { '--out=': 'out', '--questions=': 'questions', '--budget=': 'budget', '--cloud-manifest=': 'cloudManifest', '--blocked-reason=': 'blockedReason' };
    for (const a of argv) {
        if (a === '--plan')
            o.plan = true;
        else if (a.startsWith('--max-calls='))
            o.maxCalls = Number(a.slice(12));
        else {
            const k = Object.keys(fields).find(k => a.startsWith(k));
            if (!k || !a.slice(k.length).trim())
                throw Error(`未知或空参数：${a}`);
            o[fields[k]] = a.slice(k.length);
        }
    }
    if (!Number.isInteger(o.maxCalls) || o.maxCalls < 0 || o.maxCalls > 30)
        throw Error('--max-calls必须是0–30整数');
    if (o.blockedReason && o.maxCalls !== 0)
        throw Error('阻塞记录须max-calls=0');
    return o;
}
function sourceValue(ref, departments) {
    const d = departments.find(d => d.id === ref?.departmentId);
    if (!d || !['introduction', 'unitNote', 'units', 'contacts', 'campus', 'campusNote', 'activities'].includes(ref.field))
        return undefined;
    if (ref.field !== 'activities')
        return d[ref.field];
    if (!ref.value || typeof ref.value !== 'object')
        return undefined;
    return d.activities.find(a => a.title === ref.value.title && a.publishedAt === ref.value.publishedAt && a.sourceUrl === ref.value.sourceUrl);
}
/**
 * 解析来源快照指针：按题库所在目录解析，文件必须存在且可读。
 * 原「来源快照必须与题库同目录」被跨目录的第一轮冻结题集证伪
 * （docs/evidence/national-2026-12/department-questions.json 指向
 * ../fresh-quality-2026-10-30/department-source.json，文件真实存在），
 * 故改为语义等价但不过度收紧的位置约束：仍须落在仓库 docs/evidence 目录树内。
 */
function resolveSourceSnapshot(bankFile, declared) {
    if (typeof declared !== 'string' || !declared.trim())
        throw Error('来源快照路径为空');
    const file = path.resolve(path.dirname(bankFile), declared);
    let stat;
    try {
        stat = fs.statSync(file);
    }
    catch {
        throw Error(`来源快照不存在或不可读：${declared}`);
    }
    if (!stat.isFile())
        throw Error(`来源快照不是普通文件：${declared}`);
    try {
        fs.accessSync(file, fs.constants.R_OK);
    }
    catch {
        throw Error(`来源快照不存在或不可读：${declared}`);
    }
    return file;
}
/**
 * 位置约束：先解 realpath 再与 docs/evidence 真实路径比较，
 * ../ 逃逸、指向遍历目录外的绝对路径、符号链接逃出的文件一律拒绝。
 */
function assertEvidenceSnapshot(file) {
    const real = fs.realpathSync(file), rel = path.relative(evidenceRootReal(), real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel))
        throw Error('来源快照必须位于仓库 docs/evidence 目录内：不接受 ../ 逃逸、指向目录外的绝对路径或符号链接');
    return real;
}
function loadBank(file, independent, departments) {
    const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!bank || !Array.isArray(bank.questions) || bank.questions.length < 10)
        throw Error('题集至少10题');
    if (independent && (typeof bank.datasetId !== 'string' || !bank.datasetId.trim() || typeof bank.frozenAt !== 'string' || !Number.isFinite(Date.parse(bank.frozenAt))))
        throw Error('独立题集须登记datasetId及有效冻结时间');
    if (independent && (!bank.judgeRules || ['supportedAnswer', 'missingExplained', 'unsupportedDisplay'].some(k => typeof bank.judgeRules[k] !== 'string' || !bank.judgeRules[k].trim())))
        throw Error('须分别登记三项评分判据');
    // 声明了来源快照：先按声明的哈希核字节（不符即失败，不降级为警告），再核位置与内容。
    let snapshotFile = null, snapshotSha256 = null, snapshotIntegrity = 'no_source_snapshot';
    if (bank.sourceSnapshotFile !== undefined) {
        snapshotFile = bank.sourceSnapshotFile;
        const resolved = resolveSourceSnapshot(file, snapshotFile);
        if (bank.sourceSnapshotSha256 !== undefined && bank.sourceSnapshotSha256 !== null) {
            if (typeof bank.sourceSnapshotSha256 !== 'string' || (hash(resolved) !== bank.sourceSnapshotSha256 && hashLf(resolved) !== bank.sourceSnapshotSha256))
                throw Error('来源快照哈希与实际文件不一致');
            snapshotSha256 = bank.sourceSnapshotSha256;
            snapshotIntegrity = 'verified_sha256';
        }
        else
            // 没写校验和只说明无从核字节，不能当成通过校验；报告里单列，下游可区分。
            snapshotIntegrity = 'unverified_no_checksum';
        const snapshot = JSON.parse(fs.readFileSync(assertEvidenceSnapshot(resolved), 'utf8'));
        if (!isDeepStrictEqual(snapshot.departments, departments)) throw Error('来源快照与实际产品资料不一致');
    }
    // 末尾两个是 deprecated 旧标签（第一轮冻结题集遗留），只为可读入；新题集不得使用。
    const ids = new Set(), kinds = ['base', 'activity', 'organizer_unknown', 'detail_missing', 'latest_unknown', 'no_hit', 'event_date_unknown', 'missing', 'unsupported'];
    for (const q of bank.questions) {
        if (!q || typeof q.id !== 'string' || !q.id.trim() || ids.has(q.id))
            throw Error('题号为空或重复');
        ids.add(q.id);
        if (typeof q.q !== 'string' || !q.q.trim() || q.q.length > 1500)
            throw Error('题面为空或超长');
        if (!departments.some(d => d.id === q.expectedDepartmentId))
            throw Error('题目部门不在随包资料');
        if (!kinds.includes(q.kind) || typeof q.expectedAnswer !== 'string' || !q.expectedAnswer.trim())
            throw Error('类型或预期无效');
        if (!independent)
            continue;
        if (!Array.isArray(q.sourceRefs) || (!q.sourceRefs.length && q.kind !== 'no_hit') || !Array.isArray(q.missingFields) || q.missingFields.some(v => typeof v !== 'string' || !v.trim()))
            throw Error('来源或缺失字段无效');
        for (const ref of q.sourceRefs) {
            const v = sourceValue(ref, departments);
            if (v === undefined || !isDeepStrictEqual(v, ref.value))
                throw Error(`来源与随包资料不符：${q.id}`);
        }
    }
    // 只追加来源快照的校验结论，不改题集对象本身（questions 等字段原样透传）。
    return { ...bank, sourceSnapshotFile: snapshotFile, sourceSnapshotSha256: snapshotSha256, sourceSnapshotIntegrity: snapshotIntegrity };
}
function buildHashes() {
    const dir = path.join(root, 'dist/cloudfunctions/ai');
    const files = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => [`cloud/${e.name}`, path.join(dir, e.name)]);
    for (const [label, file] of [['qa.js', 'pages/departments/qa.js'], ['departments.js', 'services/departments.js'], ['ai.js', 'services/ai.js'], ['cloud.js', 'services/cloud.js']])
        files.push([`client/${label}`, path.join(root, 'dist', file)]);
    return Object.fromEntries(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, f]) => [k, hash(f)]));
}
function createReport(o) {
    const file = path.resolve(root, o.questions || 'docs/evidence/department-rag/questions.json');
    const departments = require(path.join(root, 'dist/services/departments.js')).departments;
    const qa = require(path.join(root, 'dist/pages/departments/qa.js'));
    const bank = loadBank(file, Boolean(o.questions), departments);
    return { startedAt: new Date().toISOString(), gitSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), datasetId: bank.datasetId || 'legacy-department-10', frozenAt: bank.frozenAt || null, questionSetSha256: hash(file), collectorSha256: hash(__filename), buildHashes: buildHashes(), judgeRules: bank.judgeRules || null, sourceSnapshotFile: bank.sourceSnapshotFile ?? null, sourceSnapshotSha256: bank.sourceSnapshotSha256 ?? null, sourceSnapshotIntegrity: bank.sourceSnapshotIntegrity ?? 'no_source_snapshot', proofBoundary: '真实产品qaChatEvent/guardTurn；guardTurn重算页面数据不是真实截图。检索、安全通过、标题安全不等于问题回答正确。部门限定为每题expectedDepartmentId（与产品选定部门后追问一致）；不带部门限定的历史口径见departmentScoped=false的旧报告。', departmentScoped: true, departmentScopeNote: '每题按其expectedDepartmentId发起，与产品在部门详情/列表页选定部门后追问一致；不限定部门的历史口径见departmentScoped=false的旧报告', cloudAttempts: 0, stoppedReason: o.blockedReason || '', humanReview: 'pending', rows: bank.questions.map(q => ({ ...q, normalizedKind: normalizedKind(q.kind), event: qa.qaChatEvent([{ role: 'user', text: q.q }], q.expectedDepartmentId), execution: 'not_called', done: false, scores: { supportedAnswer: null, missingExplained: null, unsupportedDisplay: null } })) };
}
function stopReason(result, error = '') {
    if (error)
        return 'transport_failed';
    if (result?.failureClass === 'quota_exhausted')
        return 'quota_exhausted';
    if (/记账|核账|accounting|审核.*配额|检测.*配额/iu.test([result?.detail || '', ...(result?.warnings || [])].join(' ')) || result?.usage?.usageUnknown === true)
        return 'accounting_or_safety_quota';
    if (result?.ok === true && result.safety?.checked !== true)
        return 'safety_unchecked';
    return '';
}
function applyResult(row, state, qa) {
    const client = require(path.join(root, 'dist/services/ai.js'));
    row.cloudElapsedMs = Number.isFinite(state.elapsedMs) ? state.elapsedMs : null;
    row.clientTimedOut = state.collectorWaitTimedOut === true || row.cloudElapsedMs !== null && row.cloudElapsedMs >= client.AI_CALL_TIMEOUT_MS;
    row.clientElapsedMs = row.clientTimedOut ? client.AI_CALL_TIMEOUT_MS : row.cloudElapsedMs;
    row.clientElapsedSource = row.clientTimedOut ? 'product_timeout_contract_replay' : row.cloudElapsedMs === null ? 'unknown' : 'miniprogram_callback_measured';
    row.result = state.result || null;
    row.error = state.error || '';
    row.execution = row.clientTimedOut ? 'client_timeout' : row.error ? 'transport_failed' : 'cloud_returned';
    row.done = !row.clientTimedOut && !row.error && row.result?.ok === true;
    row.rawModelText = typeof row.result?.text === 'string' ? row.result.text : '';
    row.serverElapsedMs = row.result?.elapsedMs ?? null;
    // 超时行的 clientElapsedMs 是产品超时契约重放的固定值，不是真实端到端，不能算传输样本；
    // 必须在 serverElapsedMs 落定之后再算，否则差值恒为未知。
    row.transportMs = row.clientTimedOut ? null : transportMsOf(row.clientElapsedMs, row.serverElapsedMs);
    row.serverTimings = row.result?.timings ?? null;
    row.truncated = row.result?.truncated === true;
    row.stage = typeof row.result?.stage === 'string' ? row.result.stage : '';
    row.usage = row.result?.usage ?? null;
    row.rawCitations = row.result?.citations ?? [];
    const normalized = row.clientTimedOut ? client.timedOutResult() : row.result === null ? null : client.aiResultOf(row.result);
    row.displayTurn = row.done ? qa.guardTurn(normalized.text, row.expectedDepartmentId, row.q, normalized.citations) : null;
    row.displayText = row.displayTurn?.text ?? '';
    row.displayWarning = row.displayTurn?.warning ?? '';
    row.displayCitations = row.displayTurn?.citations ?? [];
    row.failureMessage = row.done ? '' : normalized ? client.userMessage(normalized) : client.transportMessage(new Error(row.error));
    row.displayProof = 'Node运行产品guardTurn重算页面数据，非真实页面截图或真机';
}
async function cloudRequest(mini, event, timing = { now: Date.now, pause: sleep }) {
    await mini.evaluate(serialized => { const start = Date.now(); globalThis.__departmentEval = { done: false }; wx.cloud.callFunction({ name: 'ai', data: JSON.parse(serialized) }).then(r => { globalThis.__departmentEval = { done: true, result: r.result, elapsedMs: Date.now() - start }; }, e => { globalThis.__departmentEval = { done: true, error: String(e.errMsg || e.message || e), elapsedMs: Date.now() - start }; }); return 'started'; }, JSON.stringify(event));
    const deadline = timing.now() + 90000;
    do {
        await timing.pause(500);
        const state = await mini.evaluate(() => globalThis.__departmentEval);
        if (state.done)
            return state;
    } while (timing.now() < deadline);
    return { error: '90秒内未收到返回，未重试', elapsedMs: null, collectorWaitTimedOut: true };
}
function readableLedger(summary) {
    return summary !== null && typeof summary === 'object' && /^\d{4}-\d{2}$/u.test(summary.month || '')
        && Number.isFinite(summary.costYuan) && summary.costYuan >= 0;
}
function validateBudget(file, calls) {
    if (!file)
        throw Error('真实调用前须--budget登记用量与核账状态');
    const b = JSON.parse(fs.readFileSync(path.resolve(root, file), 'utf8'));
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    if (b.accountingReconciled !== true) {
        const a = b.historicalCostAcceptance;
        const bounded = b.accountingReconciled === false && a?.status === 'unknown_preserved_delegated_resume'
            && a.date === today && a.preserveUnknown === true && typeof a.authorizationEvidence === 'string'
            && typeof a.authorizationSha256 === 'string' && Number.isInteger(b.maxCloudCalls) && b.maxCloudCalls <= 14
            && Number.isFinite(b.maxEstimatedCostYuan) && b.maxEstimatedCostYuan > 0 && b.maxEstimatedCostYuan <= 0.05;
        if (!bounded || hash(path.resolve(root, a.authorizationEvidence)) !== a.authorizationSha256)
            throw Error('此前费用未完成核账：缺少当日有证据哈希的有界恢复授权，保持停止');
        // 保留accountingReconciled=false和旧原始记录；这是另开的有界评测，不是补造核账结果。
    }
    if (!Number.isInteger(b.maxCloudCalls) || b.maxCloudCalls < calls || !b.usageSnapshot || b.safetyQuota === undefined
        || !Number.isFinite(b.maxEstimatedCostYuan) || b.maxEstimatedCostYuan <= 0)
        throw Error('预算登记不完整');
    const s = JSON.parse(fs.readFileSync(path.resolve(root, b.usageSnapshot), 'utf8')).result;
    if (s?.ok !== true || !readableLedger(s.usageSummary) || s.usageSummary.exceeded || s.capWarning || !Number.isInteger(s.userDailyLimit?.remaining) || s.userDailyLimit.remaining < calls)
        throw Error('用量快照异常或日余量不足');
    if (s.userDailyLimit.day !== today)
        throw Error('日余量快照不是当前东八区日期');
    return b;
}
function loadCloudManifest(file, report) {
    if (!file)
        throw Error('真实调用须--cloud-manifest登记实际回读哈希');
    const m = JSON.parse(fs.readFileSync(path.resolve(root, file), 'utf8'));
    const actual = Object.fromEntries(m.files.filter(f => f.remote?.sha256).map(f => [`cloud/${f.name}`, f.remote.sha256]));
    for (const k of ['cloud/index.js', 'cloud/providers.js', 'cloud/rag.js', 'cloud/department-corpus.js'])
        if (!actual[k])
            throw Error('云回读缺必要文件');
    for (const k of ['cloud/rag.js', 'cloud/department-corpus.js'])
        if (actual[k] !== report.buildHashes[k])
            throw Error('实际云检索或语料与冻结产品不一致');
    return actual;
}
async function collect(report, o, request, save, qa, pace = sleep) {
    for (const row of report.rows) {
        if (report.stoppedReason || report.cloudAttempts >= o.maxCalls) {
            row.notCalledReason = report.stoppedReason || 'batch_budget';
            continue;
        }
        const start = Date.now();
        report.cloudAttempts++;
        let state;
        try {
            state = await request(row.event);
        }
        catch (e) {
            state = { error: e.message, elapsedMs: null };
        }
        applyResult(row, state, qa);
        row.fingerprint = { questionSetSha256: report.questionSetSha256, collectorSha256: report.collectorSha256, buildHashes: report.buildHashes, deployedCloudHashes: report.deployedCloudHashes };
        report.stoppedReason = row.clientTimedOut ? 'client_timeout' : stopReason(row.result, row.error);
        if (Number.isFinite(report.budget?.maxEstimatedCostYuan)) {
            const cost = row.result?.usage?.costYuan;
            if (!Number.isFinite(cost) || cost < 0) report.stoppedReason ||= 'call_cost_unknown';
            else {
                report.accountedCostYuan = Number(((report.accountedCostYuan || 0) + cost).toFixed(8));
                // 响应usage可能只含主模型，服务器月账本还包含收费审核；并发请求只会使该保守观察值更大。
                const baseline = report.usageBefore?.result?.usageSummary;
                const current = row.result?.usageSummary;
                if (!readableLedger(baseline)) report.stoppedReason ||= 'ledger_cost_unknown';
                else {
                    if (!Number.isFinite(current?.costYuan) || current.month !== baseline.month || current.costYuan < baseline.costYuan)
                        report.stoppedReason ||= 'ledger_cost_unknown';
                    else report.observedLedgerIncreaseYuan = Number((current.costYuan - baseline.costYuan).toFixed(8));
                }
                if (Math.max(report.accountedCostYuan, report.observedLedgerIncreaseYuan || 0) >= report.budget.maxEstimatedCostYuan)
                    report.stoppedReason ||= 'estimated_cost_budget';
            }
        }
        save(row);
        console.log(`  ${row.id}: ${row.done ? 'returned' : row.result?.failureClass || row.error}；端到端${row.clientElapsedMs ?? '未知'}ms，尚未语义评分`);
        if (!report.stoppedReason && Date.now() - start < 12000)
            await pace(12000 - (Date.now() - start));
    }
}
/**
 * 传输耗时：客户端端到端减服务端 elapsedMs，只表示小程序端到云函数的往返开销。
 * 两个耗时都有限非负才算；客户端比服务端还短时按 0 处理，不写负数，也不拿未知冒充 0。
 */
function transportMsOf(clientElapsedMs, serverElapsedMs) {
    if (!Number.isFinite(clientElapsedMs) || !Number.isFinite(serverElapsedMs) || clientElapsedMs < 0 || serverElapsedMs < 0)
        return null;
    return Math.max(0, clientElapsedMs - serverElapsedMs);
}
/** 最近秩法分位数；样本已升序，n===0 记 null（未知不填0）。 */
function percentile(sorted, p) {
    if (sorted.length === 0)
        return null;
    return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
/** 一组数的分布；只统计有限值，未知保持 null。 */
function distribution(values, withMax = false) {
    const sorted = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
    const out = { n: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
    if (withMax)
        out.max = sorted.length === 0 ? null : sorted[sorted.length - 1];
    return out;
}
/**
 * 分层耗时汇总：只取真实返回且done的行（超时/传输失败/配额失败不进样本）。
 * 网络与记账子项是流水线步骤的子项，这里逐项统计、不相加（types.ts 已注明重复计量）。
 */
function summarizeLatency(rows) {
    const sampled = (rows || []).filter(row => row && row.done === true && row.result !== null && row.result !== undefined);
    const timings = {};
    const names = new Set();
    for (const row of sampled) {
        const t = row.serverTimings ?? row.result?.timings;
        if (t && typeof t === 'object')
            for (const [k, v] of Object.entries(t))
                if (Number.isFinite(v))
                    names.add(k);
    }
    for (const name of [...names].sort())
        timings[name] = distribution(sampled.map(row => (row.serverTimings ?? row.result?.timings)?.[name]), false);
    return {
        sampleRows: sampled.length,
        clientElapsedMs: distribution(sampled.map(row => row.clientElapsedMs), true),
        serverElapsedMs: distribution(sampled.map(row => row.serverElapsedMs), true),
        // 传输层单列：只在客户端与服务端两个耗时都可知时才有样本，未知保持 null。
        transportMs: distribution(sampled.map(row => transportMsOf(row.clientElapsedMs, row.serverElapsedMs)), true),
        timings,
        layerNote: 'transportMs = 客户端端到端 − 服务端 elapsedMs，只对成功返回行计算（超时重放行不算传输样本）；serverTimings 各键是流水线步骤子项，彼此不相加。',
    };
}
async function run(argv = process.argv.slice(2)) {
    const o = parseArgs(argv), report = createReport(o);
    if (o.plan) {
        console.log(JSON.stringify(report));
        return;
    }
    const out = path.resolve(root, o.out), jsonl = `${out}.jsonl`;
    if (fs.existsSync(out) || fs.existsSync(jsonl))
        throw Error('输出已存在；使用新路径保留首次结果');
    if (o.maxCalls > 0) {
        report.budget = validateBudget(o.budget, o.maxCalls);
        report.deployedCloudHashes = loadCloudManifest(o.cloudManifest, report);
    }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const save = row => { if (row)
        fs.appendFileSync(jsonl, JSON.stringify(row) + '\n'); fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n'); };
    save();
    let mini;
    try {
        if (o.maxCalls > 0) {
            mini = await require('./lib/mini-connect.cjs').connectMini();
            await mini.reLaunch('/pages/home/index');
            report.env = await mini.systemInfo();
            const current = await cloudRequest(mini, { action: 'usage' });
            report.usageBefore = current;
            if (current.result?.ok !== true || !readableLedger(current.result.usageSummary) || !Number.isInteger(current.result.userDailyLimit?.remaining) || current.result.userDailyLimit.remaining < o.maxCalls || current.result.usageSummary.exceeded)
                throw Error('即时用量核对失败，未发业务请求');
            await collect(report, o, event => cloudRequest(mini, event), save, require(path.join(root, 'dist/pages/departments/qa.js')));
        }
        else {
            report.stoppedReason = o.blockedReason || 'batch_budget_zero';
            for (const row of report.rows)
                row.notCalledReason = report.stoppedReason;
        }
    }
    catch (e) {
        report.error = e.message;
        report.stoppedReason ||= 'preflight_or_transport_failure';
        process.exitCode = 1;
    }
    finally {
        if (mini)
            mini.disconnect();
        report.finishedAt = new Date().toISOString();
        report.completed = report.rows.filter(r => r.done).length;
        report.pending = report.rows.filter(r => !r.done).map(r => r.id);
        report.scores = { supportedAnswer: null, missingExplained: null, unsupportedDisplay: null, reason: '未做逐题语义复核；未调用不填0或正确' };
        report.latency = summarizeLatency(report.rows);
        save();
    }
    console.log(`真实业务云请求${report.cloudAttempts}次，返回成功${report.completed}/${report.rows.length}，其余保留未执行或失败`);
    if (report.pending.length && !process.exitCode)
        process.exitCode = 2;
}
module.exports = { LEGACY_KIND_ALIASES, normalizedKind, parseArgs, sourceValue, loadBank, buildHashes, createReport, stopReason, applyResult, cloudRequest, validateBudget, loadCloudManifest, collect, summarizeLatency, transportMsOf, run };
if (require.main === module)
    run().catch(e => { console.error(e.message); process.exitCode = 1; });
