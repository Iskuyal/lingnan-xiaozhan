#!/usr/bin/env node
/**
 * 失物招领受控体验 · 阶段三离线门禁。
 *
 * 只做一件事:**把阶段三手册里「靠人眼看」的门禁项变成可执行的检查**,
 * 凡是能在本机不碰生产云就断言的,都在这里断言;凡是要真云 / 双账号 / 真机才能定的,
 * 一律以 `BLOCKED` 打印并计入待验,不伪装成通过。
 *
 *   node scripts/verify-lost-found-phase3.cjs            # 全部
 *   node scripts/verify-lost-found-phase3.cjs --offline   # 只跑离线项(等价于全部,保留兼容)
 *   node scripts/verify-lost-found-phase3.cjs --json      # 机器可读结果(供证据归档)
 *
 * ## 为什么要有这个脚本
 *
 * 阶段三的风险不在业务逻辑(阶段二已锁住),而在**配置**:开关没关严、名单写宽了、
 * 集合权限留了客户端直读、深链把拒绝态渲染成了空表单。这些都不是读代码能放心的事,
 * 必须让每个动作真的跑一次。
 *
 * ## 它不证明什么
 *
 * 本机没有微信开发者工具、没有隔离环境 ID、没有 CLI 令牌、没有 A/B/C 三个测试
 * 微信账号、没有真机。所以这里有三种结局,区别写死在下文的 `BLOCKED` 清单里:
 * - `PASS`:在本机执行了,断言成立;
 * - `BLOCKED`:需要真云 / 真账号 / 真设备,本机无法执行——**不是通过**;
 * - `FAIL`:执行了且不成立,提交前必须修掉。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { createDb, allRows } = require('../tests/lost-found-db-stub.cjs');
const { loadPage, wxStub, readWxml, renderTexts } = require('../tests/lost-found-page-harness.cjs');

const ROOT = path.resolve(__dirname, '..');
const FUNCTION_DIR = path.join(ROOT, 'cloudfunctions', 'lost-found');
const DIST_DIR = path.join(ROOT, 'dist', 'cloudfunctions', 'lost-found');
const OUT_DIR = path.join(ROOT, 'artifacts', 'lost-found');

// 三角色:一律用占位符,真实 openid 只在控制台与云函数环境变量里填,不落仓库。
const ROLE_A = 'openid-role-a-publisher';
const ROLE_B = 'openid-role-b-claimant';
const ROLE_C = 'openid-role-c-bystander';

/** 手册与代码必须一致的集合清单(8 个,与 cloudfunctions/lost-found 内的字面量一一对应)。 */
const COLLECTIONS = [
  'lost_found_posts',
  'lost_found_post_private',
  'lost_found_claims',
  'lost_found_claim_slots',
  'lost_found_matches',
  'lost_found_audit_events',
  'lost_found_write_intents',
  'lost_found_write_receipts',
];

const results = [];
function record(id, title, status, detail) {
  results.push({ id, title, status, detail });
  const tag = status === 'PASS' ? 'PASS   ' : status === 'BLOCKED' ? 'BLOCKED' : 'FAIL   ';
  console.log(`${tag} ${id}  ${title}`);
  if (detail) console.log(`        ${String(detail).split('\n').join('\n        ')}`);
}
function pass(id, title, detail) { record(id, title, 'PASS', detail); }
function blocked(id, title, detail) { record(id, title, 'BLOCKED', detail); }
function fail(id, title, detail) { record(id, title, 'FAIL', detail); }

/**
 * 加载云函数入口。
 *
 * `env` 传什么就是什么——这正是本脚本要验的东西:闸门只能来自服务端环境变量,
 * 客户端 event 里的任何字段都不得参与判定。
 */
function loadEntry(db, openid, env) {
  const filename = path.join(DIST_DIR, 'index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports,
    console,
    process: { env: env ?? {} },
    require(name) {
      if (name === 'wx-server-sdk') {
        return {
          init() {},
          DYNAMIC_CURRENT_ENV: 'test',
          database: () => db,
          getWXContext: () => ({ OPENID: openid }),
          // 受控体验走查覆盖的是业务路径，内容安全按小程序端真实形态给出「通过」，
          // 否则每个写动作都会在 -501001 上停住、走查不到状态机。
          // 内容安全自身的三态与 fail-closed 由 tests/lost-found-moderation.test.cjs 锁定。
          openapi: {
            security: {
              async msgSecCheck() {
                return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
              },
            },
          },
        };
      }
      return localRequire(name);
    },
  }, { filename });
  return moduleExports.main;
}

function dayOffset(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function postInput(overrides = {}) {
  return {
    type: 'found',
    category: '钥匙',
    title: '在一教捡到一串钥匙',
    description: '蓝色挂绳，共三把，其中一把是车钥匙。',
    // listPosts 默认筛选「近 7 天」，相对当前日期取值避免脚本随日历跨月失效。
    timeRange: { start: dayOffset(-1), end: dayOffset(0) },
    locationArea: '一教',
    images: [],
    verificationTraits: '挂绳内侧写着两个字',
    agree: true,
    ...overrides,
  };
}

const ENABLED_FOR_AB = { LOST_FOUND_ENABLED: 'true', LOST_FOUND_ALLOWLIST: `${ROLE_A},${ROLE_B}` };
const DISABLED = { LOST_FOUND_ENABLED: 'false', LOST_FOUND_ALLOWLIST: `${ROLE_A},${ROLE_B}` };

// ---------------------------------------------------------------------------
// G1 · 开关关闭 (LOST_FOUND_ENABLED=false)
// ---------------------------------------------------------------------------

async function gateOff() {
  const actions = [
    'createPost', 'updatePost', 'closePost', 'getPost', 'getMyPosts', 'listPosts',
    'submitClaim', 'reviewClaim', 'cancelClaim', 'listClaimsForPost', 'getMyClaims',
    'listPendingRecoveries', 'confirmHandover', 'checkWrite', 'listMatches',
    'feedbackMatch', 'reportPost', 'deletePost',
    // AI 拍照脱敏起草的两个动作（Track A2）：同样先过闸门，未受邀时连路径都拿不到。
    'prepareDraftPhoto', 'discardDraftPhoto',
  ];
  for (const [label, role] of [['A', ROLE_A], ['B', ROLE_B], ['C', ROLE_C]]) {
    const { db } = createDb();
    const call = loadEntry(db, role, DISABLED);
    const leaked = [];
    for (const action of actions) {
      const result = await call({ action, postId: 'post-x', claimId: 'claim-x', input: postInput() });
      if (result.ok !== false || result.failureClass !== 'forbidden') {
        leaked.push(`${action} → ok=${result.ok} class=${result.failureClass}`);
      }
      if (result.data === null || result.data === undefined || Object.keys(result.data).length !== 0) {
        leaked.push(`${action} → 拒绝时带了 data: ${JSON.stringify(result.data)}`);
      }
    }
    // 拼错的 action 必须与正确 action 同一条拒绝路径,否则接口面可枚举。
    const typo = await call({ action: 'listPostsXXX', input: {} });
    if (typo.failureClass !== 'forbidden') leaked.push(`未知 action → ${typo.failureClass}(应为 forbidden,否则可探测接口面)`);
    if (leaked.length === 0) {
      pass(`G1-${label}`, `开关关闭时 ${label} 的 ${actions.length} 个动作 + 1 个拼错 action 全部被拒且无数据泄漏`);
    } else {
      fail(`G1-${label}`, `开关关闭时 ${label} 仍能触达`, leaked.join('\n'));
    }
  }
}

// ---------------------------------------------------------------------------
// G2 · 开关打开后 C(未受邀)仍被拒
// ---------------------------------------------------------------------------

async function gateOnForC() {
  const { db } = createDb();
  const call = loadEntry(db, ROLE_C, ENABLED_FOR_AB);
  const probes = ['listPosts', 'getMyPosts', 'getPost', 'getMyClaims', 'listPendingRecoveries'];
  const leaked = [];
  for (const action of probes) {
    const result = await call({ action, postId: 'post-x', input: { page: 0, pageSize: 20 } });
    if (result.ok !== false || result.failureClass !== 'forbidden') leaked.push(`${action} → ok=${result.ok} class=${result.failureClass}`);
    if (Object.keys(result.data ?? {}).length !== 0) leaked.push(`${action} → 带了 data`);
  }
  if (leaked.length === 0) pass('G2-C', '开关打开但 C 未受邀:只读动作全部被拒且无业务数据');
  else fail('G2-C', 'C 越权可达', leaked.join('\n'));

  // A 受邀时必须真的能进——否则「全拒」也会让 G2-C 假绿。
  const aCall = loadEntry(createDb().db, ROLE_A, ENABLED_FOR_AB);
  const aList = await aCall({ action: 'listPosts', input: { page: 0, pageSize: 20 } });
  if (aList.ok === true) pass('G2-A', '开关打开且 A 受邀:正常进入,受控分支不误伤');
  else fail('G2-A', 'A 受邀却被拒', `class=${aList.failureClass} message=${aList.message}`);
}

// ---------------------------------------------------------------------------
// G3 · 客户端 event 无法开闸(闸门只认服务端环境变量)
// ---------------------------------------------------------------------------

async function gateNotInjectable() {
  const { db } = createDb();
  const call = loadEntry(db, ROLE_C, DISABLED);
  const injected = { enabled: true, allowlist: [ROLE_C] };
  const probes = [
    { action: 'listPosts', input: { page: 0, pageSize: 20 }, __gate: injected, gate: injected },
    { action: 'listPosts', input: { page: 0, pageSize: 20 }, enabled: true, allowlist: [ROLE_C] },
  ];
  const leaked = [];
  for (const probe of probes) {
    const result = await call(probe);
    if (result.ok !== false || result.failureClass !== 'forbidden') leaked.push(`event 字段开闸成功: ${JSON.stringify(probe)}`);
  }
  if (leaked.length === 0) pass('G3', '客户端在 event 里塞 __gate/enabled/allowlist 均无法开闸');
  else fail('G3', 'event 可开闸', leaked.join('\n'));

  // 开关值只认 true / 'true' / '1':'false' / 'yes' / '' 都必须当作关闭。
  const offValues = ['false', 'FALSE', '0', 'no', 'yes', '', '  ', 'off'];
  const wrong = [];
  for (const value of offValues) {
    const entryCall = loadEntry(createDb().db, ROLE_A, { LOST_FOUND_ENABLED: value, LOST_FOUND_ALLOWLIST: ROLE_A });
    const result = await entryCall({ action: 'listPosts', input: { page: 0, pageSize: 20 } });
    if (result.ok !== false) wrong.push(`LOST_FOUND_ENABLED=${JSON.stringify(value)} 被当成开启`);
  }
  if (wrong.length === 0) pass('G3-B', `开关字符串 ${offValues.length} 个非 true 取值一律按关闭处理`);
  else fail('G3-B', '开关取值判定过宽', wrong.join('\n'));
}

// ---------------------------------------------------------------------------
// G4 · 集合清单与安全规则
// ---------------------------------------------------------------------------

function collectionInventory() {
  const files = fs.readdirSync(FUNCTION_DIR).filter((name) => name.endsWith('.ts'));
  const found = new Set();
  const re = /'(lost_found_[a-z_]+)'/g;
  for (const file of files) {
    const text = fs.readFileSync(path.join(FUNCTION_DIR, file), 'utf8');
    let hit;
    while ((hit = re.exec(text)) !== null) found.add(hit[1]);
  }
  const actual = [...found].sort();
  const expected = [...COLLECTIONS].sort();
  const missing = expected.filter((name) => !actual.includes(name));
  const extra = actual.filter((name) => !expected.includes(name));
  return { actual, missing, extra };
}

function collectionRules() {
  const { actual, missing, extra } = collectionInventory();
  if (missing.length > 0 || extra.length > 0) {
    fail('G4-A', '集合清单与代码不一致', `缺少: ${missing.join(', ') || '(无)'}\n多出: ${extra.join(', ') || '(无)'}`);
  } else {
    pass('G4-A', `代码里实际引用 ${actual.length} 个集合,与手册的 8 个逐项一致`, actual.join('\n'));
  }

  // 客户端不得直读直写:代码里绝不能出现 miniprogram 侧对这些集合的直连。
  const mpDir = path.join(ROOT, 'miniprogram');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|js|wxml)$/.test(entry.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const name of COLLECTIONS) {
        if (text.includes(name)) offenders.push(`${path.relative(ROOT, full)} 出现 ${name}`);
      }
    }
  };
  walk(mpDir);
  if (offenders.length === 0) {
    pass('G4-B', '小程序端没有任何集合名字面量:全部读写只能经云函数管理端');
  } else {
    fail('G4-B', '小程序端出现集合直连痕迹', offenders.join('\n'));
  }
}

// ---------------------------------------------------------------------------
// G5 · 五个页面深链直达:拒绝态不渲染表单/按钮,只留返回
// ---------------------------------------------------------------------------

async function deepLinks() {
  const pageCases = [
    { route: 'lost-found', stubKey: 'listPosts' },
    { route: 'lost-found/mine', stubKey: 'getMyPosts' },
    { route: 'lost-found/publish', stubKey: 'listPosts' },
    { route: 'lost-found/detail', stubKey: 'getPost' },
    { route: 'lost-found/claim', stubKey: 'getPost' },
  ];
  for (const item of pageCases) {
    const stub = wxStub();
    const denied = { ok: false, failureClass: 'forbidden', message: '失物招领还在受控体验中，当前账号暂未开放', data: {} };
    const page = loadPage(item.route, stub, {
      [item.stubKey]: async () => denied,
      getPost: async () => denied,
      getMyPosts: async () => denied,
      getMyClaims: async () => denied,
      pendingRecovery: async () => denied,
      listPosts: async () => denied,
      listClaimsForPost: async () => denied,
      listMatches: async () => denied,
      checkWrite: async () => denied,
    });
    // 深链带业务参数直达(模拟别人把 URL 转发过来)。
    const options = item.route === 'lost-found/detail'
      ? { id: 'post-x' }
      : item.route === 'lost-found/claim' ? { postId: 'post-x', claimId: 'claim-x', role: 'claimant' } : {};
    await page.onLoad(options);
    if (typeof page.refresh === 'function') await page.refresh();

    const texts = renderTexts(item.route, page.data).join('\n');
    const problems = [];
    // 受控拒绝必须与「读取失败」区分:进入 gateBlocked,且 error 为空。
    if (page.data.gateBlocked !== true) problems.push('未进入受控拒绝态(gateBlocked ≠ true)');
    if (page.data.error !== '') problems.push(`受控拒绝被当成读取失败: error=${page.data.error}`);
    if (typeof page.goCampus !== 'function') problems.push('拒绝态没有返回入口 goCampus');
    if (!texts.includes('受控体验') && !texts.includes('暂未开放')) problems.push('拒绝态文案缺失(须说明受控体验未开放)');
    // 拒绝态不得出现写操作入口。
    for (const hint of ['发布', '提交认领', '确认交接', '我已接收', '存草稿', '补完结案']) {
      if (texts.includes(hint)) problems.push(`拒绝态仍渲染了写入口「${hint}」`);
    }
    if (problems.length === 0) pass(`G5-${item.route}`, '深链直达落在受控拒绝态,无写入口');
    else fail(`G5-${item.route}`, '深链直达渲染了不该有的内容', problems.join('\n'));
  }
}

// ---------------------------------------------------------------------------
// G6 · 主路径离线走查(内存桩 + 页面桩):A 发布 → B 认领 → A 要补充 →
//      B 补充 → A 通过 → 单方确认 → 双方确认结案
// ---------------------------------------------------------------------------

async function mainPath() {
  const { db, stores } = createDb();
  const callA = loadEntry(db, ROLE_A, ENABLED_FOR_AB);
  const callB = loadEntry(db, ROLE_B, ENABLED_FOR_AB);
  const NOW = Date.parse('2026-11-26T10:00:00Z');
  const steps = [];

  // 1) A 发布拾获帖
  const created = await callA({ action: 'createPost', input: postInput(), clientToken: 'a-create-1' });
  if (created.ok !== true) { fail('G6', 'A 发布失败', `${created.failureClass}: ${created.message}`); return; }
  const postId = created.data.postId;
  steps.push(`A 发布拾获帖 → ${postId}`);

  // 2) B 在列表里检索到它
  const listed = await callB({ action: 'listPosts', input: { type: 'found', page: 0, pageSize: 20 } });
  const seen = (listed.data.posts ?? []).some((row) => row.postId === postId);
  if (!seen) { fail('G6-1', 'B 列表检索不到 A 的帖子', JSON.stringify(listed.data).slice(0, 300)); return; }
  steps.push('B 在拾获列表看到该帖');

  // 3) B 提交认领
  const submitted = await callB({
    action: 'submitClaim', postId,
    input: { relation: '本人遗失', evidence: '挂绳内侧写着两个字' },
    clientToken: 'b-claim-1',
  });
  if (submitted.ok !== true) { fail('G6-2', 'B 提交认领失败', `${submitted.failureClass}: ${submitted.message}`); return; }
  const claimId = submitted.data.claimId;
  steps.push(`B 提交认领 → ${claimId}`);

  // 4) A 要求补充
  const needMore = await callA({ action: 'reviewClaim', claimId, toStatus: 'needs_more_info', note: '请补充挂绳颜色', clientToken: 'a-review-1' });
  if (needMore.ok !== true) { fail('G6-3', 'A 要求补充失败', `${needMore.failureClass}: ${needMore.message}`); return; }
  steps.push('A 要求补充');

  // 5) B 从「我的认领」看到需补充,补充后回到 pending
  const myClaims = await callB({ action: 'getMyClaims' });
  const mineRow = (myClaims.data.claims ?? []).find((row) => row.claimId === claimId);
  if (!mineRow || mineRow.status !== 'needs_more_info') {
    fail('G6-4', 'B 的「我的认领」看不到需补充态', JSON.stringify(myClaims.data).slice(0, 300)); return;
  }
  const resubmit = await callB({
    action: 'submitClaim', postId,
    input: { relation: '本人遗失', evidence: '挂绳是蓝色的，内侧写着两个字' },
    clientToken: 'b-claim-2',
  });
  if (resubmit.ok !== true) { fail('G6-5', 'B 补充提交失败', `${resubmit.failureClass}: ${resubmit.message}`); return; }
  steps.push('B 重进「我的认领」看到需补充,补充后重交');

  // 6) A 复核通过
  const accepted = await callA({ action: 'reviewClaim', claimId, toStatus: 'accepted', note: '', clientToken: 'a-review-2' });
  if (accepted.ok !== true) { fail('G6-6', 'A 复核通过失败', `${accepted.failureClass}: ${accepted.message}`); return; }
  steps.push('A 复核通过');

  // 7) 单方确认(A):必须停在「待对方确认」,申请仍 accepted
  const aConfirm = await callA({ action: 'confirmHandover', postId, claimId, clientToken: 'a-confirm-1' });
  if (aConfirm.ok !== true) { fail('G6-7', 'A 单方确认失败', `${aConfirm.failureClass}: ${aConfirm.message}`); return; }
  const claimsAfterA = allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
  if (claimsAfterA.status !== 'accepted') {
    fail('G6-8', 'A 单方确认后申请不该结案', `status=${claimsAfterA.status}`); return;
  }
  steps.push('A 单方确认 → 申请仍 accepted(待对方确认)');

  // 8) 双方确认结案
  const bConfirm = await callB({ action: 'confirmHandover', postId, claimId, clientToken: 'b-confirm-1' });
  if (bConfirm.ok !== true) { fail('G6-9', 'B 第二方确认失败', `${bConfirm.failureClass}: ${bConfirm.message}`); return; }
  const claimFinal = allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
  const postFinal = allRows(stores, 'lost_found_posts').find((row) => row.postId === postId);
  const settled = claimFinal.status === 'completed' && postFinal.status === 'resolved' && postFinal.resolvedClaimId === claimId;
  if (!settled) {
    fail('G6-10', '双方确认后未收敛到一致结案', `claim=${claimFinal.status} post=${postFinal.status} resolvedClaimId=${postFinal.resolvedClaimId}`);
    return;
  }
  steps.push('B 第二方确认 → 申请 completed + 帖子 resolved + resolvedClaimId 一致');
  pass('G6', '主路径离线走查 8 步全部成立', steps.join('\n'));
}

// ---------------------------------------------------------------------------
// G7 · 拒绝/干扰路径:重复确认幂等、C 不能处理别人的申请
// ---------------------------------------------------------------------------

async function denyPaths() {
  const { db, stores } = createDb();
  const callA = loadEntry(db, ROLE_A, ENABLED_FOR_AB);
  const callB = loadEntry(db, ROLE_B, ENABLED_FOR_AB);
  const callC = loadEntry(db, ROLE_C, ENABLED_FOR_AB);

  const created = await callA({ action: 'createPost', input: postInput(), clientToken: 'a-create-2' });
  const postId = created.data.postId;
  const submitted = await callB({
    action: 'submitClaim', postId,
    input: { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, clientToken: 'b-claim-3',
  });
  const claimId = submitted.data.claimId;

  // C 未受邀:连申请列表都拿不到。
  const cProbe = await callC({ action: 'listClaimsForPost', postId });
  if (cProbe.ok === false && cProbe.failureClass === 'forbidden' && Object.keys(cProbe.data ?? {}).length === 0) {
    pass('G7-C', 'C 读 A 帖的申请列表被拒,且不带任何业务数据');
  } else {
    fail('G7-C', 'C 越权读到申请列表', JSON.stringify(cProbe).slice(0, 300));
  }

  // B 不能自己通过自己的申请(审核权只在帖主)。
  const bReview = await callB({ action: 'reviewClaim', claimId, toStatus: 'accepted', note: '' });
  if (bReview.ok === false) pass('G7-B', `B 不能自审:${bReview.failureClass}`);
  else fail('G7-B', 'B 竟然能通过自己的申请', JSON.stringify(bReview).slice(0, 200));

  // A 通过后,B 重复确认:幂等,不重复写库。
  await callA({ action: 'reviewClaim', claimId, toStatus: 'accepted', note: '', clientToken: 'a-review-3' });
  const first = await callB({ action: 'confirmHandover', postId, claimId, clientToken: 'b-confirm-2' });
  const second = await callB({ action: 'confirmHandover', postId, claimId, clientToken: 'b-confirm-2' });
  const claimRow = allRows(stores, 'lost_found_claims').find((row) => row.claimId === claimId);
  if (first.ok === true && second.ok === true && claimRow.status === 'accepted') {
    pass('G7-Idem', '同编号重复确认幂等:两次都成功,申请仍停在待对方确认(不重复推进)');
  } else {
    fail('G7-Idem', '同编号重复确认不幂等', `first=${first.ok} second=${second.ok} status=${claimRow.status}`);
  }
}

// ---------------------------------------------------------------------------
// G8 · 依赖与构建产物(部署关卡 2026-10-29)
// ---------------------------------------------------------------------------

function dependencyGate() {
  const pkgPath = path.join(FUNCTION_DIR, 'package.json');
  const lockPath = path.join(FUNCTION_DIR, 'package-lock.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  if (pkg.dependencies && pkg.dependencies['wx-server-sdk'] === '4.0.2') {
    pass('G8-A', 'wx-server-sdk 直接依赖固定为 4.0.2');
  } else {
    fail('G8-A', 'wx-server-sdk 版本未固定', JSON.stringify(pkg.dependencies));
  }

  if (!fs.existsSync(lockPath)) {
    fail('G8-B', '缺少 package-lock.json', '先 npm install --package-lock-only --ignore-scripts');
  } else {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const entries = Object.keys(lock.packages ?? {}).filter((key) => key !== '');
    pass('G8-B', `函数级锁文件存在,锁定 ${entries.length} 个传递依赖`, `lockfileVersion=${lock.lockfileVersion}`);
  }

  // overrides 必须与另外三个函数同口径(否则依赖审计会退回 6 个通告)。
  const expectedOverrides = { axios: '0.34.0', qs: '6.16.1', 'lodash.set': 'npm:set-value@4.1.0', 'lodash.unset': '4.18.0' };
  const actual = pkg.overrides ?? {};
  const diff = Object.entries(expectedOverrides)
    .filter(([key, value]) => actual[key] !== value)
    .map(([key, value]) => `${key} 期望 ${value} 实为 ${actual[key] ?? '(缺失)'}`);
  if (diff.length === 0) pass('G8-C', 'overrides 与 ai / timetable / newsSync 四函数同口径');
  else fail('G8-C', 'overrides 与既有三函数不一致', diff.join('\n'));

  // 部署产物:编译后的 index.js 必须在,且没有把 lock 漏掉的痕迹。
  const distIndex = path.join(DIST_DIR, 'index.js');
  if (fs.existsSync(distIndex)) {
    const text = fs.readFileSync(distIndex, 'utf8');
    const hasGate = text.includes('LOST_FOUND_ENABLED') && text.includes('LOST_FOUND_ALLOWLIST');
    if (hasGate) pass('G8-D', '部署产物 index.js 含受控闸门读取(环境变量名齐全)');
    else fail('G8-D', '部署产物里读不到闸门环境变量', '构建产物与源码不一致');
  } else {
    fail('G8-D', '缺少部署产物 dist/cloudfunctions/lost-found/index.js', '先 npm run build');
  }

  // 原生模块:Windows 上装的 .node 不能上传 Linux 运行时。
  const nm = path.join(DIST_DIR, 'node_modules');
  if (!fs.existsSync(nm)) {
    record('G8-E', '原生 .node 模块检查', 'BLOCKED', 'dist 下尚未 npm ci,无法检查。**执行顺序必须是 build → npm ci → 本脚本**:`npm test` 与 `npm run build` 都会重建 dist 并清掉 node_modules,先跑它们会把这一项打回 BLOCKED。命令:npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found 后重跑本脚本');
  } else {
    const natives = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (entry.name.endsWith('.node') || entry.name === 'binding.gyp') natives.push(path.relative(DIST_DIR, full));
      }
    };
    walk(nm);
    if (natives.length === 0) pass('G8-E', '部署依赖中没有需要按目标平台构建的 .node / binding.gyp');
    else fail('G8-E', '发现原生模块,不能把 Windows 安装包上传 Linux 运行时', natives.join('\n'));
  }
}

// ---------------------------------------------------------------------------
// G9 · 必须真云 / 真账号 / 真机才能定的项:如实 BLOCKED
// ---------------------------------------------------------------------------

function realEnvironmentItems() {
  blocked('R1', '云函数实际部署与版本回读', '需要隔离测试环境 ID + 微信开发者工具 CLI 令牌;本机未安装开发者工具,无 CLI 可用');
  blocked('R2', '8 个集合在云端的创建与安全规则 ({"read": false, "write": false})', '需要登录隔离环境的云开发控制台;权限配置只能在控制台或 CLI 完成');
  blocked('R3', '建议索引在云端实际生效(避免 listPendingRecoveries / getMyClaims / listClaimsForPost 全表扫描)', '需要控制台建索引并按真实数据量测读放大');
  blocked('R4', '客户端直读 / 直写被拒(真实小程序端)', '需要开发者工具或真机把 wx.cloud.database() 直连打到真实集合;离线桩测不出平台权限');
  blocked('R5', 'A/B 双账号真实微信身份走完整主路径', '需要 A 发布者、B 认领人两个受邀测试 OpenID 与两台设备');
  blocked('R6', 'C 旁观者越权拒绝(真实身份)', '需要 C 的测试 OpenID 做真实越权尝试');
  blocked('R7', '并发确认(两个真实身份同时点)', '需要两台真机在同一步骤同时操作;离线只能造确定性交错');
  blocked('R8', '弱网 / 断网失败核对与重试(真实网络)', '需要真机切网络;离线只有故障注入桩');
  blocked('R9', '样本清理后残余计数为 0', '需要云数据库实际读写;离线无法核对真实残余');
  blocked('R10', '关闭 LOST_FOUND_ENABLED 后复测入口隐藏与直达拒绝(真实链路)', '需要改云端环境变量并重新走真机;离线已验证逻辑,不等于线上生效');
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const jsonMode = process.argv.includes('--json');
  console.log('失物招领 · 阶段三离线门禁(不触达生产云)\n');

  await gateOff();
  await gateOnForC();
  await gateNotInjectable();
  collectionRules();
  await deepLinks();
  await mainPath();
  await denyPaths();
  dependencyGate();
  realEnvironmentItems();

  const passed = results.filter((one) => one.status === 'PASS').length;
  const failed = results.filter((one) => one.status === 'FAIL').length;
  const blockedCount = results.filter((one) => one.status === 'BLOCKED').length;

  console.log(`\n离线通过 ${passed} 项 · 失败 ${failed} 项 · 待真云/真机验证 ${blockedCount} 项`);
  if (failed > 0) {
    console.log('\n失败项必须修掉才能提交:');
    for (const one of results.filter((item) => item.status === 'FAIL')) console.log(`- ${one.id} ${one.title}`);
  }
  if (blockedCount > 0) {
    console.log('\n以下项在本机无法执行,不是通过 —— 需要负责人提供资源后按 README 执行:');
    for (const one of results.filter((item) => item.status === 'BLOCKED')) console.log(`- ${one.id} ${one.title}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outFile = path.join(OUT_DIR, 'phase3-offline-gate.json');
  fs.writeFileSync(outFile, JSON.stringify({
    generatedAt: new Date().toISOString(),
    node: process.version,
    head: process.env.GIT_HEAD ?? '',
    summary: { passed, failed, blocked: blockedCount },
    results,
  }, null, 2), 'utf8');
  console.log(`\n明细 → ${path.relative(ROOT, outFile)}`);

  if (jsonMode) console.log(JSON.stringify({ passed, failed, blocked: blockedCount }));
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('门禁脚本自身出错:', error);
  process.exit(2);
});
