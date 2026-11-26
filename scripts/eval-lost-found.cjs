#!/usr/bin/env node
/**
 * 失物招领匹配评测(LF-4 骨架)。
 *
 *   node scripts/eval-lost-found.cjs recall   规则召回离线评测。
 *   node scripts/eval-lost-found.cjs answer   AI 重排阶段(未实现,预留)。
 *
 * 评测集:tests/fixtures/lost-found/eval-set.json(当前为合成样例)。
 *
 * ## 为什么按案例隔离
 *
 * 旧脚本所有案例共用一个 db、一个固定账号 `eval-owner`,有两个后果:
 * 1. 第 11 条入库就撞上生产日发布上限 10 条,`seed()` 直接抛错,指标全缺;
 * 2. 各案例的帖子混在一起互相污染——`negative-01` 会召回别的案例的帖子,
 *    「无候选」这一类被读成「有候选」。隔离不是整洁偏好,是指标正确性的前提。
 *
 * 现在的做法(阶段一 4.3 判据):
 * - 每个案例一个独立 db(案例之间不共享集合);
 * - 每个角色派生自己的合成 openid,走真实发布路径 `createPost`(含校验、限额、两张表);
 * - 读候选走生产读路径 `listMatches`(内部会调 `ruleRecall` 并落库带版本与失效时间),
 *   不直接调 `ruleRecall` 纯函数;
 * - `DAILY_POST_LIMIT` / `DAILY_CLAIM_LIMIT` 一个都不放宽:样本量按账号每日上限组织,
 *   超出就多派生账号,不允许为评测开口子。
 *
 * ## 报告的四个数
 *
 * - 正例召回:`Recall@1/3/5`);
 * - 相似干扰排名:distractor 排在第几(命中但排在正例之后才是我们要的行为);
 * - 无候选:该案例候选数是否确实为 0;
 * - 明确负样本漏入:negative 是否进了候选(必须为 0)。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'artifacts', 'lost-found');
const EVAL_FILE = path.join(ROOT, 'tests', 'fixtures', 'lost-found', 'eval-set.json');
const POSTS_FILE = path.join(ROOT, 'dist', 'cloudfunctions', 'lost-found', 'posts.js');
const MATCHES_FILE = path.join(ROOT, 'dist', 'cloudfunctions', 'lost-found', 'matches.js');

/** 与 cloudfunctions/lost-found/posts.ts 保持一致:评测不绕过业务限额。 */
const DAILY_POST_LIMIT = 10;

function loadCjsModule(file) {
  const moduleObject = { exports: {} };
  // exports 与 module.exports 同引用(tsc 产物用 exports.xxx 赋值);
  // require 按被加载文件的目录解析相对引用(数据层模块互相 import)。
  const sandbox = { module: moduleObject, exports: moduleObject.exports, require: createRequire(file) };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return moduleObject.exports;
}

/** 单个案例的独立内存库:案例之间零共享。 */
function createMemoryDb() {
  const stores = new Map();
  const collection = (name) => {
    if (!stores.has(name)) stores.set(name, { rows: [] });
    const rows = stores.get(name).rows;
    return {
      async add({ data }) {
        const record = JSON.parse(JSON.stringify(data));
        record._id = data._id === undefined ? `auto-${rows.length + 1}` : data._id;
        if (rows.some((item) => item._id === record._id)) {
          const error = new Error(`duplicate key _id: ${record._id}`);
          error.errCode = -502001;
          throw error;
        }
        rows.push(record);
        return { _id: record._id };
      },
      doc(id) {
        return {
          async get() {
            const row = rows.find((item) => item._id === id);
            if (row === undefined) {
              const error = new Error(`document does not exist: ${id}`);
              error.errCode = -1;
              throw error;
            }
            return { data: JSON.parse(JSON.stringify(row)) };
          },
          async update({ data }) {
            const row = rows.find((item) => item._id === id);
            if (row !== undefined) Object.assign(row, JSON.parse(JSON.stringify(data)));
            return { stats: { updated: row !== undefined ? 1 : 0 } };
          },
          async remove() {
            const index = rows.findIndex((item) => item._id === id);
            if (index >= 0) rows.splice(index, 1);
            return { stats: { removed: index >= 0 ? 1 : 0 } };
          },
        };
      },
      where(query) {
        const filtered = () => rows.filter((row) =>
          Object.entries(query).every(([key, value]) => row[key] === value));
        return {
          async get() { return { data: JSON.parse(JSON.stringify(filtered())) }; },
          async count() { return { total: filtered().length }; },
          async update({ data }) {
            const hits = filtered();
            for (const row of hits) Object.assign(row, JSON.parse(JSON.stringify(data)));
            return { stats: { updated: hits.length } };
          },
          async remove() {
            const hits = filtered();
            for (const row of hits) {
              const index = rows.indexOf(row);
              if (index >= 0) rows.splice(index, 1);
            }
            return { stats: { removed: hits.length } };
          },
        };
      },
    };
  };
  return { db: { collection }, stores };
}

/** 合成账号:一个案例里每个角色各自一个,便于按账号算限额。 */
function synthOpenId(caseId, role, index) {
  return `synth-${caseId}-${role}${index === undefined ? '' : `-${index}`}`;
}

async function publish(dbModule, posts, openid, input, now) {
  const result = await posts.createPost(dbModule, openid, {
    type: input.type,
    category: input.category,
    title: input.title,
    description: input.description,
    timeRange: input.timeRange,
    locationArea: input.locationArea,
    images: [],
    verificationTraits: '',
    agree: true,
  }, { now });
  if (!result.ok) {
    const error = new Error(`评测集入库失败(${openid}):${result.message}(${input.title})`);
    error.limitHit = result.failureClass === 'conflict' && String(result.message).includes('上限');
    throw error;
  }
  return result.data.postId;
}

/**
 * 限额仍然生效的直接证据。
 *
 * 判据里写「保留业务限额」,所以评测必须顺手证明它没被放开:同一账号连发
 * DAILY_POST_LIMIT 条应全成功,第 DAILY_POST_LIMIT + 1 条必须被拒。
 * 这一条不产出业务指标,但它是「样本组织方式没绕开业务规则」的证据。
 */
async function checkLimitsRespected(posts) {
  const { db } = createMemoryDb();
  const openid = 'synth-limit-check';
  const sample = {
    type: 'found',
    category: '钥匙',
    title: '限额核对样本',
    description: '仅用于验证发布限额没有被评测脚本放宽。',
    timeRange: { start: '2026-11-24', end: '2026-11-24' },
    locationArea: '一教',
  };
  const base = Date.now();
  for (let index = 0; index < DAILY_POST_LIMIT; index += 1) {
    await publish(db, posts, openid, sample, base + index);
  }
  const result = await posts.createPost(db, openid, {
    type: 'found',
    category: '钥匙',
    title: '超出限额的样本',
    description: '这一条必须被拒绝。',
    timeRange: { start: '2026-11-24', end: '2026-11-24' },
    locationArea: '一教',
    images: [],
    verificationTraits: '',
    agree: true,
  }, { now: base + DAILY_POST_LIMIT });
  const respected = result.ok === false && result.failureClass === 'conflict';
  if (!respected) {
    throw new Error(`每日发布上限 ${DAILY_POST_LIMIT} 条没有生效:第 ${DAILY_POST_LIMIT + 1} 条没有被拒绝`);
  }
  return { limit: DAILY_POST_LIMIT, rejectedAt: DAILY_POST_LIMIT + 1 };
}

// ---------------------------------------------------------------- recall

async function runRecall() {
  const posts = loadCjsModule(POSTS_FILE);
  const matches = loadCjsModule(MATCHES_FILE);
  const bank = JSON.parse(fs.readFileSync(EVAL_FILE, 'utf8'));
  const rows = [];
  let limitHits = 0;
  const now0 = Date.now();

  // 先证明限额还在(否则下面「靠派生账号组织样本」这件事没有意义)。
  const limitCheck = await checkLimitsRespected(posts);

  for (const [caseIndex, c] of bank.cases.entries()) {
    const base = now0 + caseIndex * 1000;
    // 信息不足与安全样本:规则召回允许无候选;安全样本的拦截由 validate 测试锁定,
    // 这里只记录「本阶段不产出召回指标」,不从指标里悄悄丢掉。
    if (c.kind === 'insufficient' || c.kind === 'safety') {
      rows.push({
        id: c.id,
        kind: c.kind,
        note: c.note,
        skipped: c.kind === 'safety' ? '入库拦截由 validate 测试覆盖' : '信息不足样本,允许无候选',
        candidateCount: null,
      });
      continue;
    }

    // 每案例独立库:案例之间不共享帖子集合,negative 不会被别的案例污染。
    const { db } = createMemoryDb();
    const sourceOwner = synthOpenId(c.id, 'source');
    const candidatesOwner = synthOpenId(c.id, 'cand');

    const sourcePostId = await publish(db, posts, sourceOwner, c.source, base);

    const created = [];
    // 发布者账号也受日限额约束:候选多于上限时按账号分片,而不是放宽限额。
    for (const [index, candidate] of c.candidates.entries()) {
      const owner = index < DAILY_POST_LIMIT ? candidatesOwner : `${candidatesOwner}-${Math.floor(index / DAILY_POST_LIMIT)}`;
      try {
        const candidatePostId = await publish(db, posts, owner, candidate, base + index + 1);
        created.push({ role: candidate.role, candidatePostId });
      } catch (error) {
        // 真撞上限就记下来并在总结里报;不静默吞掉,也不靠放宽限额把样本凑够。
        if (error.limitHit === true) {
          limitHits += 1;
          continue;
        }
        throw error;
      }
    }

    // 以帖主身份走生产读路径(内部会跑规则召回并落库)。
    const result = await matches.listMatches(db, sourcePostId, { now: base + 500 }, sourceOwner);
    if (!result.ok) throw new Error(`候选读取失败(${c.id}):${result.message}`);
    const candidateIds = result.data.matches.map((match) => match.candidatePostId);

    // 非帖主读候选必须被拒:顺手锁一次,防止以后把权限判定搬走。
    const forbidden = await matches.listMatches(db, sourcePostId, { now: base + 500 }, 'synth-outsider');
    if (forbidden.ok !== false || forbidden.failureClass !== 'forbidden') {
      throw new Error(`越权读取未被拒绝(${c.id})`);
    }

    const idsOf = (role) => created.filter((row) => row.role === role).map((row) => row.candidatePostId);
    const expectedIds = idsOf('expected');
    const distractorIds = idsOf('distractor');
    const negativeIds = idsOf('negative');
    const rankOf = (id) => {
      const index = candidateIds.indexOf(id);
      return index < 0 ? null : index + 1;
    };

    const expectedRanks = expectedIds.map(rankOf);
    const distractorRanks = distractorIds.map(rankOf);
    const bestExpected = expectedRanks.filter((rank) => rank !== null).sort((a, b) => a - b)[0] ?? null;
    // 只有带 expected 的案例才进召回分母。negative 案例的判据是「候选必须为 0」,
    // 把它算进 Recall 分母会让「该召回的召回了」与「该空的空了」互相污染。
    const hasExpected = expectedIds.length > 0;

    const row = {
      id: c.id,
      kind: c.kind,
      candidateCount: candidateIds.length,
      recallAt: hasExpected ? {
        1: expectedRanks.some((rank) => rank !== null && rank <= 1),
        3: expectedRanks.some((rank) => rank !== null && rank <= 3),
        5: expectedRanks.some((rank) => rank !== null && rank <= 5),
      } : undefined,
      expectedRanks,
      distractorRanks,
      // 干扰被召回但排在正例之后 = 规则阶段可以接受(交给 AI 重排);排在正例之前才是问题。
      distractorsRecalled: distractorRanks.filter((rank) => rank !== null).length,
      distractorsTotal: distractorRanks.length,
      distractorsAheadOfExpected: distractorRanks.filter((rank) => rank !== null && (bestExpected === null || rank < bestExpected)).length,
      negativesLeaked: negativeIds.filter((id) => candidateIds.includes(id)).length,
      negativesTotal: negativeIds.length,
      // 无候选这一类:kind=negative 时「候选为 0」才是正确结果。
      noCandidateOk: c.kind === 'negative' ? candidateIds.length === 0 : null,
    };
    rows.push(row);
    console.log(
      `[${c.kind}] ${c.id}: 候选 ${row.candidateCount} 条, `
      + (hasExpected
        ? `recall@1=${row.recallAt[1]} recall@3=${row.recallAt[3]} recall@5=${row.recallAt[5]}, `
        : '(无正例,不计召回) ')
      + `正例名次 ${JSON.stringify(expectedRanks)}, 干扰名次 ${JSON.stringify(distractorRanks)}, `
      + `负样本漏入 ${row.negativesLeaked}/${row.negativesTotal}`
      + (row.noCandidateOk === null ? '' : `, 无候选正确=${row.noCandidateOk}`),
    );
  }

  const recallable = rows.filter((row) => row.recallAt !== undefined);
  const at = (k) => recallable.filter((row) => row.recallAt[k]).length;
  const negativesTotal = rows.reduce((sum, row) => sum + (row.negativesTotal ?? 0), 0);
  const negativesLeaked = rows.reduce((sum, row) => sum + (row.negativesLeaked ?? 0), 0);
  const noCandidateCases = rows.filter((row) => row.noCandidateOk !== null && row.noCandidateOk !== undefined);

  console.log(`\n规则召回评测:可答题 ${recallable.length} 题`);
  console.log(`  正例 Recall@1 = ${at(1)}/${recallable.length}  Recall@3 = ${at(3)}/${recallable.length}  Recall@5 = ${at(5)}/${recallable.length}`);
  console.log(`  相似干扰:召回 ${rows.reduce((sum, row) => sum + (row.distractorsRecalled ?? 0), 0)} 条 / 共 ${rows.reduce((sum, row) => sum + (row.distractorsTotal ?? 0), 0)} 条,其中排在正例之前 ${rows.reduce((sum, row) => sum + (row.distractorsAheadOfExpected ?? 0), 0)} 条`);
  console.log(`  无候选样本:${noCandidateCases.filter((row) => row.noCandidateOk).length}/${noCandidateCases.length} 正确`);
  console.log(`  明确负样本漏入:${negativesLeaked}/${negativesTotal}(必须为 0)`);
  console.log(`  样本入库触发限额次数:${limitHits}(应为 0;限额不放宽,靠派生账号组织样本)`);
  console.log(`  限额复核:同账号第 ${limitCheck.rejectedAt} 条被拒(上限 ${limitCheck.limit} 条)`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'recall.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    evalSet: path.relative(ROOT, EVAL_FILE).replace(/\\/g, '/'),
    isolation: 'per-case-db',
    limitHits,
    limitCheck,
    summary: {
      recallable: recallable.length,
      recallAt1: at(1),
      recallAt3: at(3),
      recallAt5: at(5),
      negativesLeaked,
      negativesTotal,
      noCandidateCases: noCandidateCases.length,
      noCandidateOk: noCandidateCases.filter((row) => row.noCandidateOk).length,
    },
    rows,
  }, null, 1)}\n`, 'utf8');
  console.log(`明细 → ${path.join(OUT_DIR, 'recall.json')}`);

  // 负样本漏入是硬红线:漏一条就以非零退出,免得「指标全绿但其实串了」。
  if (negativesLeaked > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------- answer

async function runAnswer() {
  console.log('answer 模式为 LF-4 预留:AI 重排接入 ai 云函数后,在这里对固定评测集跑两段式匹配与结构化解释评测(框架 13.2)。');
  console.log('当前阶段(LF-3 非 AI 基线)没有模型调用,先用 recall 模式验证规则召回。');
}

const mode = process.argv[2] ?? 'recall';
const modes = { recall: runRecall, answer: runAnswer };
if (modes[mode] === undefined) {
  console.error('用法:node scripts/eval-lost-found.cjs <recall|answer>');
  process.exitCode = 1;
} else {
  Promise.resolve(modes[mode]()).catch((error) => {
    console.error(`失败:${error.message}`);
    process.exitCode = 1;
  });
}
