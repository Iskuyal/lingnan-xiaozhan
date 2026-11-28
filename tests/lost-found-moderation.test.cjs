/**
 * 失物招领 UGC 内容安全（Track A1，先写红用例）。
 *
 * 契约（docs/planning/national-ai-upgrade-plan-2026-11-28.md A1）：
 * - 标题/描述/关闭原因与认领核验信息必须先过 `security.msgSecCheck`；
 * - 违规 → `content_rejected`；服务不可用/超时 → `model_unavailable` / `internal`，
 *   **绝不把「没检测」当成通过**（fail-closed）；
 * - 保留既有正则联系方式过滤（它先于内容安全执行，且两者都要成立）。
 *
 * 这里只打桩微信云调用（`security.msgSecCheck`），不联网、不需要密钥。
 *
 * 数据层的 `moderation` 选项是**入口注入的闸门**：不传表示「本次不做内容安全」
 * （只有数据层单测会这样调）；入口一律显式传，因此生产路径是 fail-closed 的
 * （见本文件末尾的入口用例）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const moderation = require('../dist/cloudfunctions/lost-found/moderation.js');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');

const OWNER = 'openid-moderation-owner';
const CLAIMANT = 'openid-moderation-claimant';
const NOW = Date.parse('2026-11-28T10:00:00Z');

/** 通过判定的微信桩：errcode 0 + suggest=pass（v2 形态）。 */
function passingApi() {
  const calls = [];
  return {
    calls,
    api: {
      async msgSecCheck(params) {
        calls.push(params);
        return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
      },
    },
  };
}

/** 违规桩：微信 v1 形态以 87014 表示被拒（可能 resolve 也可能 reject）。 */
function rejectingApi() {
  return {
    async msgSecCheck() {
      throw { errCode: 87014, errMsg: 'risky content detected' };
    },
  };
}

/** 超时桩：永不 resolve。 */
function hangingApi() {
  return { msgSecCheck: () => new Promise(() => {}) };
}

/** 配置不可用桩：模拟未拿到 cloud.openapi.security。 */
function missingApi() {
  return undefined;
}

function postInput(overrides = {}) {
  return {
    type: 'found',
    category: '钥匙',
    title: '在一教捡到一串钥匙',
    description: '蓝色挂绳，共三把，其中一把是车钥匙。',
    timeRange: { start: '2026-11-24', end: '2026-11-25' },
    locationArea: '一教',
    images: [],
    verificationTraits: '挂绳内侧写着两个字',
    agree: true,
    ...overrides,
  };
}

/** 数据层的闸门选项形状（入口负责注入真实云调用接口）。 */
function gate(api, timeoutMs = 500) {
  return { moderation: { api, timeoutMs } };
}

// ---------------------------------------------------------------------------
// 检查器本身：三态判定
// ---------------------------------------------------------------------------

test('moderation：检测通过时放行并标记 checked=true', async () => {
  const { api, calls } = passingApi();
  const result = await moderation.checkUserText(api, '在一教捡到一串钥匙', { timeoutMs: 200, openid: OWNER });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.checked, true);
  assert.equal(calls.length, 1, '应当真的调用一次 msgSecCheck');
});

test('moderation：被判违规时报 content_rejected，且不回显内容原文', async () => {
  const result = await moderation.checkUserText(rejectingApi(), '违规样本文字', { timeoutMs: 200, openid: OWNER });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(JSON.stringify(result).includes('违规样本文字'), false, 'detail 不得回显用户原文');
});

test('moderation：检测接口不可用时报 internal，绝不当作通过', async () => {
  const result = await moderation.checkUserText(missingApi(), '随便一段文字', { timeoutMs: 200, openid: OWNER });
  assert.equal(result.ok, false, '没有检测能力时必须 fail-closed');
  assert.equal(result.failureClass, 'internal');
  assert.equal(result.checked, false);
});

test('moderation：检测超时报 model_unavailable（可重试语义）', async () => {
  const result = await moderation.checkUserText(hangingApi(), '随便一段文字', { timeoutMs: 30, openid: OWNER });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'model_unavailable');
  assert.equal(result.checked, false);
});

test('moderation：空文本不发起检测，也不当成「已检」', async () => {
  const { api, calls } = passingApi();
  const result = await moderation.checkUserText(api, '   ', { timeoutMs: 200, openid: OWNER });
  assert.equal(result.ok, true);
  assert.equal(result.checked, false, '空文本没有可检内容，checked 必须为 false');
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------
// 接入 posts.ts：发布 / 编辑 / 关闭原因
// ---------------------------------------------------------------------------

test('createPost：标题或描述违规时拒绝发布且不写任何库', async () => {
  const { db, stores } = createDb();
  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(rejectingApi()));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0);
  assert.equal(allRows(stores, 'lost_found_post_private').length, 0);
});

test('createPost：内容安全服务不可用时按 internal 拒绝，不落库', async () => {
  const { db, stores } = createDb();
  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(missingApi()));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0);
});

test('createPost：检测通过时正常发布，联系方式正则仍然先拦', async () => {
  const { db, stores } = createDb();
  const passed = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(passingApi().api));
  assert.equal(passed.ok, true, passed.message);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1);

  const { db: db2, stores: stores2 } = createDb();
  const contact = await posts.createPost(
    db2, OWNER, postInput({ description: '杯子在我这，电话 13800138000' }), { now: NOW }, 'open', gate(passingApi().api),
  );
  assert.equal(contact.ok, false);
  assert.equal(contact.failureClass, 'invalid_request', '联系方式先由正则拦下，不改分类');
  assert.equal(allRows(stores2, 'lost_found_posts').length, 0);
});

test('updatePost：编辑后的标题/描述同样过内容安全', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(passingApi().api));
  assert.equal(created.ok, true);
  const post = created.data.post;
  const edited = await posts.updatePost(
    db, OWNER, post.postId,
    { title: '违规新标题', version: post.version },
    { now: NOW },
    gate(rejectingApi()),
  );
  assert.equal(edited.ok, false);
  assert.equal(edited.failureClass, 'content_rejected');
});

test('closePost：关闭原因违规时拒绝，原因合规时正常放行', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(passingApi().api));
  const postId = created.data.postId;

  const rejected = await posts.closePost(db, OWNER, postId, '违规关闭原因', { now: NOW }, gate(rejectingApi()));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.failureClass, 'content_rejected');

  const closed = await posts.closePost(db, OWNER, postId, '已经找回', { now: NOW }, gate(passingApi().api));
  assert.equal(closed.ok, true, closed.message);
});

// ---------------------------------------------------------------------------
// 接入 claims.ts：认领关系与核验回答
// ---------------------------------------------------------------------------

function seedFoundPost() {
  const { db, stores } = createDb();
  return posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', gate(passingApi().api))
    .then((created) => ({ db, stores, postId: created.data.postId }));
}

test('submitClaim：核验回答违规时拒绝，且不写申请与槽位', async () => {
  const { db, stores, postId } = await seedFoundPost();
  const result = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '违规核验回答' },
    { now: NOW }, gate(rejectingApi()),
  );
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(allRows(stores, 'lost_found_claims').length, 0);
  assert.equal(allRows(stores, 'lost_found_claim_slots').length, 0);
});

test('submitClaim：内容安全通过时正常写入，关系说明也过同一道检测', async () => {
  const { db, stores, postId } = await seedFoundPost();
  const seen = [];
  const api = {
    async msgSecCheck(params) {
      seen.push(params.content);
      return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
    },
  };
  const result = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '挂绳内侧写着两个字' },
    { now: NOW }, gate(api),
  );
  assert.equal(result.ok, true, result.message);
  assert.equal(allRows(stores, 'lost_found_claims').length, 1);
  assert.ok(seen.some((text) => text.includes('本人遗失')), '关系说明必须被检测');
  assert.ok(seen.some((text) => text.includes('挂绳内侧')), '核验回答必须被检测');
});

test('submitClaim：内容安全不可用时拒绝（不写半条申请）', async () => {
  const { db, stores, postId } = await seedFoundPost();
  const result = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '挂绳内侧写着两个字' },
    { now: NOW }, gate(missingApi()),
  );
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(allRows(stores, 'lost_found_claims').length, 0);
});

test('submitClaim：需补充后再次提交同样重新过内容安全', async () => {
  const { db, stores, postId } = await seedFoundPost();
  const first = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '挂绳内侧写着两个字' },
    { now: NOW }, gate(passingApi().api),
  );
  assert.equal(first.ok, true, first.message);
  const claimId = first.data.claimId;
  const needMore = await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充颜色', { now: NOW }, gate(passingApi().api));
  assert.equal(needMore.ok, true, needMore.message);

  const rejected = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '违规补充回答' },
    { now: NOW }, gate(rejectingApi()),
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.failureClass, 'content_rejected');
  const row = allRows(stores, 'lost_found_claims').find((item) => item.claimId === claimId);
  assert.equal(row.status, 'needs_more_info', '被拒的补充不得改变申请状态');
});

test('reviewClaim：处理备注违规时拒绝，且不改变申请状态', async () => {
  const { db, stores, postId } = await seedFoundPost();
  const submitted = await claims.submitClaim(
    db, CLAIMANT, postId,
    { relation: '本人遗失', evidence: '挂绳内侧写着两个字' },
    { now: NOW }, gate(passingApi().api),
  );
  assert.equal(submitted.ok, true);
  const claimId = submitted.data.claimId;
  const result = await claims.reviewClaim(
    db, OWNER, claimId, 'needs_more_info', '违规备注内容', { now: NOW }, gate(rejectingApi()),
  );
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  const row = allRows(stores, 'lost_found_claims').find((item) => item.claimId === claimId);
  assert.equal(row.status, 'pending', '被拒的审核不得推进申请');
});

// ---------------------------------------------------------------------------
// 入口：生产路径必须真的带闸门（fail-closed）
// ---------------------------------------------------------------------------

/** 装载入口；`withSecurity=false` 模拟「云函数没拿到 openapi.security」。 */
function loadEntry(db, openid, withSecurity) {
  const filename = path.resolve('dist/cloudfunctions/lost-found/index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports,
    console,
    process: { env: { LOST_FOUND_ENABLED: 'true', LOST_FOUND_ALLOWLIST: `${OWNER},${CLAIMANT}` } },
    require(name) {
      if (name === 'wx-server-sdk') {
        const stub = {
          init() {},
          DYNAMIC_CURRENT_ENV: 'test',
          database: () => db,
          getWXContext: () => ({ OPENID: openid }),
        };
        if (withSecurity) {
          stub.openapi = {
            security: {
              async msgSecCheck() {
                return { errCode: 87014, errMsg: 'risky' };
              },
            },
          };
        }
        return stub;
      }
      return localRequire(name);
    },
  }, { filename });
  return (input) => moduleExports.main(input);
}

test('入口：真的把内容安全接进了写路径（违规内容进不了库）', async () => {
  const { db, stores } = createDb();
  const call = loadEntry(db, OWNER, true);
  const result = await call({ action: 'createPost', input: postInput() });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'content_rejected');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0);
});

test('入口：没有内容安全能力时拒绝写入，不把「未检测」当通过', async () => {
  const { db, stores } = createDb();
  const call = loadEntry(db, OWNER, false);
  const result = await call({ action: 'createPost', input: postInput() });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'internal');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0);
});

test('config.json 声明 security.msgSecCheck 云调用权限', () => {
  const config = JSON.parse(fs.readFileSync(path.resolve('cloudfunctions/lost-found/config.json'), 'utf8'));
  assert.ok(Array.isArray(config.permissions.openapi), 'permissions.openapi 必须是数组');
  assert.ok(config.permissions.openapi.includes('security.msgSecCheck'), '必须声明 security.msgSecCheck');
});
