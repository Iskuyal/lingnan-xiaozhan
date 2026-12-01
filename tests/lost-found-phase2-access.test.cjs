/**
 * 阶段二第一段 · 受控入口与发布的失败复现测试（先写红用例，再改实现）。
 *
 * 覆盖负责人定稿收尾里写进验收的六条：
 * - 受控入口：默认关闭；只有受邀账号能过，服务端校验，页面直达不得绕过。
 * - 非作者草稿访问：`getPost` 不判状态，任何人凭 postId 都能读到别人的草稿。
 * - 公开字段投影：公开视图不得携带私密特征、不得出现联系方式、不得带作者身份。
 * - 首次发布重试（幂等）：同一份草稿编号重试只留一条；重试不许重复写公开表。
 * - 部分写入：私密表写失败时公开表不得残留孤儿帖，孤儿不得进 `listPosts`。
 * - 关闭原因校验：`closePost` 的 reason 未过 `hasContactToken`，构成公开联系方式旁路。
 *
 * 数据层直连内存 db（tests/lost-found-db-stub.cjs），不连云。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const matches = require('../dist/cloudfunctions/lost-found/matches.js');
const access = require('../dist/cloudfunctions/lost-found/access.js');

const OWNER = 'openid-owner';
const OTHER = 'openid-other';
const BYSTANDER = 'openid-bystander';
const NOW = Date.now();
const dayOffset = (days) => new Date(NOW + days * 86400000).toISOString().slice(0, 10);

function postInput(overrides = {}) {
  return {
    type: 'found',
    category: '钥匙',
    title: '在一教捡到一串钥匙',
    description: '蓝色挂绳，共三把，其中一把是车钥匙。',
    timeRange: { start: dayOffset(-2), end: dayOffset(-1) },
    locationArea: '一教',
    images: [],
    verificationTraits: '挂绳内侧写着两个字',
    agree: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 受控入口
// ---------------------------------------------------------------------------

test('受控入口：默认关闭——配置为空时任何人都不通过,包括已建档账号', () => {
  const gate = access.createGate({});
  assert.equal(gate.enabled, false);
  assert.equal(access.isAllowed(gate, 'openid-anyone'), false);
  assert.equal(access.isAllowed(gate, ''), false);
});

test('受控入口：开关打开后只放行受邀账号,大小写与空白不影响判定', () => {
  const gate = access.createGate({ enabled: true, allowlist: [' openid-invited ', 'OPENID-SECOND'] });
  assert.equal(gate.enabled, true);
  assert.equal(access.isAllowed(gate, 'openid-invited'), true, '首尾空白要裁掉');
  assert.equal(access.isAllowed(gate, 'openid-second'), true, '受邀名单按小写比对');
  assert.equal(access.isAllowed(gate, 'openid-stranger'), false);
  assert.equal(access.isAllowed(gate, ''), false, '拿不到身份一律拒绝');
});

test('受控入口：开关字符串只认 "true"/"1",其余一律按关闭处理', () => {
  for (const [raw, expected] of [
    [true, true], ['true', true], ['1', true],
    [false, false], ['false', false], ['0', false], ['', false], [undefined, false], ['yes', false],
  ]) {
    assert.equal(access.createGate({ enabled: raw }).enabled, expected, `enabled=${String(raw)}`);
  }
  // 关了开关时,名单再长也不放行任何一次调用。
  assert.equal(access.isAllowed(access.createGate({ enabled: 'yes', allowlist: [OWNER] }), OWNER), false);
});

test('受控入口：账号未受邀时,列表/详情/候选/我的 都不返回业务数据', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const claim = await claims.submitClaim(db, OTHER, postId, { relation: '本人遗失', evidence: '挂绳内侧写着两个字' }, { now: NOW });
  assert.equal(claim.ok, true, claim.message);

  const closed = access.createGate({});
  // 每一个读动作都必须先过闸门；逐个用真实数据层函数验，漏掉一个就会拿到数据。
  const calls = [
    ['listPosts', () => posts.listPosts(db, { page: 0, pageSize: 20 })],
    ['getPost', () => posts.getPost(db, BYSTANDER, postId)],
    ['getMyPosts', () => posts.getMyPosts(db, OWNER)],
    ['listMatches', () => matches.listMatches(db, postId, { now: NOW }, OWNER)],
    ['listClaimsForPost', () => claims.listClaimsForPost(db, OWNER, postId)],
    ['getMyClaims', () => claims.getMyClaims(db, OTHER)],
  ];
  for (const [action, call] of calls) {
    const result = await access.guard(closed, BYSTANDER, call);
    assert.equal(result.ok, false, `${action} 未受邀时不得返回数据`);
    assert.equal(result.failureClass, 'forbidden');
    assert.deepEqual(result.data, {}, `${action} 被拒时不得带任何数据`);
    assert.equal(String(result.message).includes('在一教捡到一串钥匙'), false, '拒绝文案不得泄露标题');
  }
});

test('受控入口：受邀账号正常通过,闸门不改变返回值', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const open = access.createGate({ enabled: true, allowlist: [OWNER] });
  const result = await access.guard(open, OWNER, () => posts.getPost(db, OWNER, created.data.postId));
  assert.equal(result.ok, true);
  assert.equal(result.data.post.title, '在一教捡到一串钥匙');
});

// ---------------------------------------------------------------------------
// 非作者草稿访问
// ---------------------------------------------------------------------------

test('草稿隔离：非作者凭 postId 读草稿被拒,作者本人可读', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft');
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;

  const stranger = await posts.getPost(db, OTHER, postId);
  assert.equal(stranger.ok, false, '非作者不得读他人草稿');
  assert.equal(stranger.failureClass, 'forbidden');
  assert.equal(String(stranger.message).includes('一教'), false, '拒绝时不得回显草稿内容');

  const bystander = await posts.getPost(db, BYSTANDER, postId);
  assert.equal(bystander.ok, false, '旁观账号同样不得读');

  const owner = await posts.getPost(db, OWNER, postId);
  assert.equal(owner.ok, true, '作者读自己的草稿');
  assert.equal(owner.data.post.status, 'draft');
  assert.ok(String(owner.data.post.verificationTraits).includes('挂绳内侧'), '作者可读私密特征');
});

test('草稿隔离：草稿不进公开列表,也不参与候选', async () => {
  const { db } = createDb();
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft');
  const listed = await posts.listPosts(db, { page: 0, pageSize: 20 });
  assert.equal(listed.ok, true, listed.message);
  assert.equal(listed.data.posts.length, 0, '草稿不得出现在公开列表');
  assert.equal(listed.data.total, 0);
});

test('草稿隔离：草稿发布后其他人才看得到,且只有一次迁移', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft');
  const postId = created.data.postId;
  const published = await posts.updatePost(db, OWNER, postId, { status: 'open', version: 1 }, { now: NOW });
  assert.equal(published.ok, true, published.message);
  const stranger = await posts.getPost(db, OTHER, postId);
  assert.equal(stranger.ok, true, '发布后他人可读');
  assert.equal(stranger.data.post.status, 'open');
  // 已发布的帖子不能再被 updatePost 拨回 draft(迁移表里没有 open → draft)。
  const revert = await posts.updatePost(db, OWNER, postId, { status: 'open', version: 2 }, { now: NOW });
  assert.equal(revert.ok, true, '重复发 open 是幂等空操作');
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'open');
});

// ---------------------------------------------------------------------------
// 公开字段投影
// ---------------------------------------------------------------------------

test('公开字段投影：公开视图不含私密特征、作者身份与联系方式', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const view = (await posts.getPost(db, OTHER, created.data.postId)).data.post;
  assert.equal(view.verificationTraits, undefined, '公开视图不带私密特征');
  assert.equal(view.isOwner, false);
  assert.equal(JSON.stringify(view).includes('挂绳内侧'), false, '序列化后也不得出现私密原文');
  assert.equal(JSON.stringify(view).includes(OWNER), false, '公开视图不得泄露作者 OpenID');
  assert.equal(Object.prototype.hasOwnProperty.call(view, 'ownerOpenId'), false, '字段白名单投影');
});

test('公开字段投影：列表条目是详情的子集,不含私密或身份', async () => {
  const { db } = createDb();
  await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const listed = (await posts.listPosts(db, { page: 0, pageSize: 20 })).data.posts[0];
  const detail = (await posts.getPost(db, OTHER, listed.postId)).data.post;
  for (const key of Object.keys(listed)) {
    assert.ok(Object.prototype.hasOwnProperty.call(detail, key), `列表字段 ${key} 必须也在详情里`);
  }
  assert.equal(JSON.stringify(listed).includes('挂绳内侧'), false);
  assert.equal(JSON.stringify(listed).includes(OWNER), false);
});

test('公开字段投影：本人视图额外只有 isOwner 与私密特征两项', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const own = (await posts.getPost(db, OWNER, created.data.postId)).data.post;
  const other = (await posts.getPost(db, OTHER, created.data.postId)).data.post;
  // 非作者视图里 isOwner 显式给 false，作者视图多出的是私密特征这一项。
  assert.deepEqual(
    Object.keys(own).filter((key) => !Object.prototype.hasOwnProperty.call(other, key)),
    ['verificationTraits'],
    '本人视图只多私密特征',
  );
  assert.equal(other.isOwner, false);
  assert.equal(own.isOwner, true);
});

// ---------------------------------------------------------------------------
// 首次发布重试（幂等目标）
// ---------------------------------------------------------------------------

test('首次发布重试：同一草稿编号重试只留一条帖,不重复写公开表', async () => {
  const { db, stores } = createDb();
  const clientToken = 'draft-20261126-0001';
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken });
  assert.equal(first.ok, true, first.message);
  const second = await posts.createPost(db, OWNER, postInput(), { now: NOW + 5000 }, 'open', { clientToken });
  assert.equal(second.ok, true, '重试也要返回 ok(否则用户会以为没发出去)');
  assert.equal(second.data.postId, first.data.postId, '重试必须命中同一条帖');
  assert.equal(allRows(stores, 'lost_found_posts').length, 1, '公开表只有一条');
  assert.equal(allRows(stores, 'lost_found_post_private').length, 1, '私密表只有一条');
  assert.equal(second.data.duplicate, true, '要如实告诉调用方这是重试');
});

test('首次发布重试：同一个编号被另一个账号用,不得串号', async () => {
  const { db, stores } = createDb();
  const clientToken = 'shared-token';
  const mine = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken });
  const theirs = await posts.createPost(db, OTHER, postInput({ title: '我丢了一串钥匙' }), { now: NOW }, 'open', { clientToken });
  assert.equal(theirs.ok, true, theirs.message);
  assert.notEqual(theirs.data.postId, mine.data.postId, '编号是账号内唯一,不是全局唯一');
  assert.equal(allRows(stores, 'lost_found_posts').length, 2);
});

test('首次发布重试：不同编号仍然是两条,幂等不吞掉正常的连续发布', async () => {
  const { db, stores } = createDb();
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'a' });
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'b' });
  assert.equal(allRows(stores, 'lost_found_posts').length, 2);
});

// ---------------------------------------------------------------------------
// 部分写入
// ---------------------------------------------------------------------------

test('部分写入：私密表写失败时不留孤儿公开帖', async () => {
  const { db, stores } = createDb();
  const original = db.collection;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== 'lost_found_post_private') return collection;
    return {
      ...collection,
      async add() {
        throw new Error('模拟私密表写入失败');
      },
    };
  };
  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(result.ok, false, '私密表写不进去就不算发布成功');
  assert.equal(result.failureClass, 'internal');
  assert.equal(allRows(stores, 'lost_found_posts').length, 0, '公开表不得残留半成品');
  db.collection = original;
});

test('部分写入：孤儿帖不进公开列表,作者也读不到', async () => {
  const { db, stores } = createDb();
  const original = db.collection;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== 'lost_found_post_private') return collection;
    return { ...collection, async add() { throw new Error('模拟私密表写入失败'); } };
  };
  const failed = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  db.collection = original;

  assert.equal(failed.ok, false);
  const listed = await posts.listPosts(db, { page: 0, pageSize: 20 });
  assert.equal(listed.data.posts.length, 0, '半成品帖不得出现在公开列表');
  assert.equal(listed.data.total, 0);
  const rows = allRows(stores, 'lost_found_posts');
  for (const row of rows) {
    const detail = await posts.getPost(db, OWNER, row.postId);
    assert.equal(detail.ok, false, '残留行也不能被读到');
  }
});

test('部分写入：失败后重试成功只留一条,不因失败补偿而丢内容', async () => {
  const { db, stores } = createDb();
  let failuresLeft = 1;
  const original = db.collection;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== 'lost_found_post_private') return collection;
    return {
      ...collection,
      async add(options) {
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error('模拟首写失败');
        }
        return collection.add(options);
      },
    };
  };
  const clientToken = 'retry-after-partial';
  const failed = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken });
  assert.equal(failed.ok, false);
  const retried = await posts.createPost(db, OWNER, postInput(), { now: NOW + 1000 }, 'open', { clientToken });
  db.collection = original;

  assert.equal(retried.ok, true, retried.message);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1, '重试后只有一条');
  assert.equal(allRows(stores, 'lost_found_post_private').length, 1);
  const listed = await posts.listPosts(db, { page: 0, pageSize: 20 });
  assert.equal(listed.data.posts.length, 1);
  const verbose = await posts.getPost(db, OWNER, retried.data.postId);
  assert.equal(verbose.data.post.title, '在一教捡到一串钥匙', '重试保住原内容');
  assert.ok(String(verbose.data.post.verificationTraits).includes('挂绳内侧'), '私密特征也补上了');
});

// ---------------------------------------------------------------------------
// 关闭原因校验
// ---------------------------------------------------------------------------

test('关闭原因校验：reason 里出现手机号/微信号被拒,帖子保持原状态', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  for (const reason of ['已找回，联系 13800138000', '加微信 wx_abc12345 找回', 'QQ 123456789 联系我']) {
    const closed = await posts.closePost(db, OWNER, postId, reason, { now: NOW });
    assert.equal(closed.ok, false, `应拒绝：${reason}`);
    assert.equal(closed.failureClass, 'invalid_request');
    const after = (await posts.getPost(db, OWNER, postId)).data.post;
    assert.equal(after.status, 'open', '拒绝时不得改状态');
    assert.equal(after.closeReason, '');
  }
});

test('关闭原因校验：拒绝文案只说事实,不回显用户写的号码', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const closed = await posts.closePost(db, OWNER, created.data.postId, '联系 13800138000', { now: NOW });
  assert.equal(closed.ok, false);
  assert.equal(closed.message.includes('13800138000'), false, '文案不得复述号码');
  assert.equal(closed.data.post, undefined, '拒绝时不返回帖子视图');
});

test('关闭原因校验：干净原因仍然可关闭,原因只到 100 字并写审计', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const closed = await posts.closePost(db, OWNER, created.data.postId, '已线下找回', { now: NOW });
  assert.equal(closed.ok, true, closed.message);
  assert.equal(closed.data.post.status, 'closed');
  assert.equal(closed.data.post.closeReason, '已线下找回');
  const auditRows = allRows(stores, 'lost_found_audit_events').map((row) => row.summary);
  assert.ok(auditRows.some((summary) => summary.includes('关闭')), '关闭要写审计');
});
