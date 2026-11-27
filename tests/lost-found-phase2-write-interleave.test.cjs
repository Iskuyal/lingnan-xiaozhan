/**
 * 阶段二复审修复 · 同编号发布的交错与回执恢复（先写红用例，再改实现）。
 *
 * eae28a2 上 `writes.ts` 的顺序是「先查回执 → 抢占位」。这个顺序对「写完之后的重放」
 * 是对的，但对**交错**是错的：
 *
 *   请求 A 查回执（没有）→ A 暂停
 *   请求 B 查回执（没有）→ B 抢占位 → B 写业务表 → B 落回执 → B 释放占位
 *   请求 A 恢复 → A 抢占位（现在能抢到了）→ A 写业务表 → 第二条帖
 *
 * 实测（eae28a2 复现）: `posts=2 receipts=1`。A 与 B 用的是同一个编号，本该是
 * 同一次操作，结果落了两条帖、两份内容，而回执只有一份——第三条请求重放时会
 * 命中 B 那条，A 那条从此无人认领。
 *
 * 同样被本文件锁定的还有回执链路上的两个缺口:
 *
 * - **业务写入成功但响应丢失**: 业务表已写入、`commitWrite` 还没来得及落回执,
 *   进程就没了。eae28a2 的补偿路径把占位删掉,于是「其实已写进去」与「确实没写进去」
 *   在库里痕迹一致,同编号重试会再写一条（实测 `posts=2`）。
 * - **业务已提交但回执写入失败**: `commitWrite` 吞掉回执写失败、保留占位,
 *   之后同编号请求永远看到 `inflight` → `conflict`,核对永远 `unknown`（实测）。
 *   这条最要命:用户被锁死在一个既不能重试、也开不了口的确认框里。
 *
 * 修法口径:
 * - 抢到占位后**必须复查回执**——占位能抢到只说明别人已释放,不说明别人没写完;
 * - 写业务表成功后**先把占位就地标成「已提交」并带上结果摘要**,再去写回执。
 *   占位文档已经存在,就地 `update` 不撞唯一键,比新建回执更不容易失败;
 *   回执只是可读副本,不是唯一凭据;
 * - 核对时区分「明确不存在」与「读失败」: 只有明确未提交才允许解锁重试。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const STRANGER = 'openid-stranger';
const NOW = Date.now();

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

function posts_(stores) {
  return allRows(stores, 'lost_found_posts');
}

function claims_(stores) {
  return allRows(stores, 'lost_found_claims');
}

function receipts(stores) {
  return allRows(stores, 'lost_found_write_receipts');
}

function intents(stores) {
  return allRows(stores, 'lost_found_write_intents');
}

/**
 * 卡住请求 A：读回执之后、抢占位之前停住，直到 `release()`。
 *
 * 这正是缺陷所在的窗口——A 已经确认「没有回执」，但还没占住位。
 *
 * 为什么卡在 `intents.add` 的**入口**而不是别处:
 * - 卡在读回执之前，测的是「还没读到」，不是那个窗口；
 * - 卡在读回执之后，需要「谁先读到」的额外约定，一旦 B 先读到就互相等死。
 * 入口处的语义是确定的:能走到这里，说明 A 已经读过回执且读到了空。
 *
 * `paused` 让调用方**等它真的停住了**再放 B 进——否则 B 可能先跑完，
 * 测的就不是交错了。
 */
function pauseBeforeTakingIntent(db) {
  const original = db.collection;
  let armed = true;
  let release;
  let markPaused;
  const gate = new Promise((resolve) => { release = resolve; });
  const paused = new Promise((resolve) => { markPaused = resolve; });
  db.collection = (name) => {
    const collection = original(name);
    if (name !== 'lost_found_write_intents') return collection;
    const wrapped = { ...collection };
    wrapped.add = async (options) => {
      if (armed) {
        armed = false;
        markPaused();
        await gate;
      }
      return collection.add(options);
    };
    return wrapped;
  };
  return {
    paused,
    release: () => release(),
    restore: () => { db.collection = original; },
  };
}

/** 让某个集合的 `add()` 失败 `times` 次。 */
function failAdd(db, collectionName, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    wrapped.add = async (options) => {
      if (remaining > 0) {
        remaining -= 1;
        throw new Error(`模拟 ${collectionName}.add 失败`);
      }
      return collection.add(options);
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

/** 让某个集合的 `doc(id).update()` 失败 `times` 次。 */
function failDocUpdate(db, collectionName, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    const originalDoc = collection.doc.bind(collection);
    wrapped.doc = (id) => {
      const scoped = originalDoc(id);
      const originalUpdate = scoped.update.bind(scoped);
      scoped.update = async (options) => {
        if (remaining > 0) {
          remaining -= 1;
          throw new Error(`模拟 ${collectionName}.doc().update() 失败`);
        }
        return originalUpdate(options);
      };
      return scoped;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

/** 让某个集合的 `doc(id).get()` 抛「读失败」（不是「不存在」）。 */
function failDocGet(db, collectionName, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    const originalDoc = collection.doc.bind(collection);
    wrapped.doc = (id) => {
      const scoped = originalDoc(id);
      const originalGet = scoped.get.bind(scoped);
      scoped.get = async () => {
        if (remaining > 0) {
          remaining -= 1;
          const error = new Error('数据库读失败: connection reset');
          error.errCode = -500001;
          throw error;
        }
        return originalGet();
      };
      return scoped;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

/** 模拟「业务表写成功后、响应回给调用方之前」的连接断掉。 */
function loseResponseAfterAdd(db, collectionName) {
  const original = db.collection;
  let armed = true;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    wrapped.add = async (options) => {
      const result = await collection.add(options);
      if (armed) {
        armed = false;
        const error = new Error('网络中断:响应没有回到客户端');
        error.errCode = -1;
        throw error;
      }
      return result;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

// ---------------------------------------------------------------------------
// 交错:A 查不到回执后暂停 → B 提交并释放占位 → A 恢复
// ---------------------------------------------------------------------------

test('同编号交错：A 查不到回执后暂停,B 提交并释放占位,A 恢复后只留一条帖与一份回执', async () => {
  const { db, stores } = createDb();
  const token = 'publish-interleave';
  const pause = pauseBeforeTakingIntent(db);

  const aPromise = posts.createPost(db, OWNER, postInput({ title: 'A 的帖' }), { now: NOW }, 'open', { clientToken: token });
  // 等 A 真的停在「已读到没有回执、还没抢占位」这个窗口上,再放 B 进。
  await pause.paused;

  // B 用同一个编号完整跑完（不受 A 的暂停影响:pause 只卡第一次读）。
  const b = await posts.createPost(db, OWNER, postInput({ title: 'B 的帖' }), { now: NOW + 100 }, 'open', { clientToken: token });
  assert.equal(b.ok, true, `B 应当成功: ${b.failureClass} ${b.message}`);

  // A 恢复。
  pause.release();
  const a = await aPromise;
  pause.restore();

  assert.equal(posts_(stores).length, 1, `同一个编号只能留一条帖,实际 ${posts_(stores).length} 条: ${posts_(stores).map((row) => row.title).join(' / ')}`);
  assert.equal(receipts(stores).length, 1, `只应有一份回执,实际 ${receipts(stores).length} 份`);
  assert.equal(a.ok, true, `A 恢复后必须给出可用的答复: ${a.failureClass} ${a.message}`);
  assert.equal(a.data.postId, b.data.postId, 'A 与 B 是同一次操作,必须指向同一条帖');
  assert.equal(a.data.duplicate, true, 'A 恢复后必须认出这是重放');
  assert.equal(posts_(stores)[0].title, 'B 的帖', '已落库内容不得被 A 改写');
});

test('同编号交错：A 恢复时 B 还在写(占位在、回执没有) → 报处理中,不写第二条', async () => {
  const { db, stores } = createDb();
  const token = 'publish-interleave-inflight';
  // 手工留一个占位,模拟 B 正在写。
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection('lost_found_write_intents').add({
    data: {
      _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: token, postId: '', claimId: '', createdAt: NOW,
    },
  });

  const late = await posts.createPost(db, OWNER, postInput(), { now: NOW + 100 }, 'open', { clientToken: token });
  assert.equal(late.ok, false, '别人正在写时不得再写一条');
  assert.equal(late.failureClass, 'conflict');
  assert.equal(posts_(stores).length, 0);
  assert.equal(intents(stores).length, 1, '核对不得替别人清掉占位');
});

test('同编号交错：认领申请上的同一交错也只留一条申请', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'claim-interleave';
  const pause = pauseBeforeTakingIntent(db);

  const aPromise = claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: 'A 的回答' }, { now: NOW }, { clientToken: token });
  await pause.paused;

  const b = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: 'B 的回答' }, { now: NOW + 100 }, { clientToken: token });
  assert.equal(b.ok, true, `B 应当成功: ${b.failureClass} ${b.message}`);

  pause.release();
  const a = await aPromise;
  pause.restore();

  assert.equal(claims_(stores).length, 1, `同一个编号只能留一条申请,实际 ${claims_(stores).length} 条`);
  assert.equal(receipts(stores).length, 1);
  assert.equal(a.ok, true, a.message);
  assert.equal(a.data.claimId, b.data.claimId, 'A 与 B 必须指向同一条申请');
  assert.equal(a.data.duplicate, true);
});

// ---------------------------------------------------------------------------
// 业务写入成功但数据库响应丢失
// ---------------------------------------------------------------------------

test('响应丢失：公开表已写入但响应丢了,同编号重试必须返回同一条帖', async () => {
  const { db, stores } = createDb();
  const token = 'publish-lost-response';
  const restore = loseResponseAfterAdd(db, 'lost_found_posts');
  const first = await posts.createPost(db, OWNER, postInput({ title: '已写进去的帖' }), { now: NOW }, 'open', { clientToken: token });
  restore();

  assert.equal(posts_(stores).length, 1, '业务表其实已经写进去了');

  const retried = await posts.createPost(db, OWNER, postInput({ title: '已写进去的帖' }), { now: NOW + 2000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, `重试必须能恢复: ${retried.failureClass} ${retried.message}`);
  assert.equal(posts_(stores).length, 1, `重试不得再写一条,实际 ${posts_(stores).length} 条`);
  assert.equal(retried.data.postId, posts_(stores)[0].postId, '重试必须返回同一条帖');
  assert.equal(retried.data.duplicate, true, '要如实告诉调用方这是重放');
  assert.equal(receipts(stores).length, 1, '恢复后应补齐回执');
  assert.equal(intents(stores).length, 0, '恢复后不应残留占位');
});

test('响应丢失：认领申请已写入但响应丢了,同编号重试返回同一条申请', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const token = 'claim-lost-response';
  const restore = loseResponseAfterAdd(db, 'lost_found_claims');
  await claims.submitClaim(db, CLAIMANT, created.data.postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW }, { clientToken: token });
  restore();
  assert.equal(claims_(stores).length, 1, '申请其实已经写进去了');

  const retried = await claims.submitClaim(db, CLAIMANT, created.data.postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW + 2000 }, { clientToken: token });
  assert.equal(retried.ok, true, `重试必须能恢复: ${retried.failureClass} ${retried.message}`);
  assert.equal(claims_(stores).length, 1, '重试不得再写一条申请');
  assert.equal(retried.data.claimId, claims_(stores)[0].claimId);
  assert.equal(retried.data.duplicate, true);
});

// ---------------------------------------------------------------------------
// 业务已提交但回执写入失败
// ---------------------------------------------------------------------------

test('回执失败：业务已提交但回执写不进去时,同编号重试必须能恢复并返回同一结果', async () => {
  const { db, stores } = createDb();
  const token = 'receipt-write-failed';
  const restore = failAdd(db, 'lost_found_write_receipts', 1);
  const first = await posts.createPost(db, OWNER, postInput({ title: '回执失败的帖' }), { now: NOW }, 'open', { clientToken: token });
  restore();
  assert.equal(first.ok, true, '业务表写成功了,这次发布本身是成功的');
  assert.equal(posts_(stores).length, 1);

  const retried = await posts.createPost(db, OWNER, postInput({ title: '回执失败的帖' }), { now: NOW + 2000 }, 'open', { clientToken: token });
  assert.equal(
    retried.ok, true,
    `回执写失败不能让重试被永久挡住: ${retried.failureClass} ${retried.message}`,
  );
  assert.equal(posts_(stores).length, 1, `重试不得再写一条,实际 ${posts_(stores).length} 条`);
  assert.equal(retried.data.postId, posts_(stores)[0].postId, '重试必须返回同一条帖');
  assert.equal(receipts(stores).length, 1, '重试时应把缺的回执补上');
});

test('回执失败：业务已提交但回执写不进去时,核对不得报「确定没写」', async () => {
  const { db } = createDb();
  const token = 'receipt-write-failed-check';
  const restore = failAdd(db, 'lost_found_write_receipts', 1);
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  restore();

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: token });
  assert.equal(checked.ok, true, checked.message);
  assert.notEqual(
    checked.data.state, 'absent',
    '业务其实已经写进去了,报 absent 会让页面解锁重试并写出第二条',
  );
  assert.equal(checked.data.state, 'committed', `已提交就应当报 committed,实际 ${checked.data.state}`);
});

test('回执失败：占位已标为已提交、但清占位那一步失败时,重试仍然只是重放', async () => {
  const { db, stores } = createDb();
  const token = 'intent-release-failed';
  // 让写回执成功、清占位失败：占位残留但已标记提交。
  const restore = failAdd(db, 'lost_found_write_receipts', 0);
  const originalCollection = db.collection;
  db.collection = (name) => {
    const collection = originalCollection(name);
    if (name !== 'lost_found_write_intents') return collection;
    const wrapped = { ...collection };
    const originalDoc = collection.doc.bind(collection);
    wrapped.doc = (id) => {
      const scoped = originalDoc(id);
      scoped.remove = async () => { throw new Error('模拟清占位失败'); };
      return scoped;
    };
    return wrapped;
  };
  const first = await posts.createPost(db, OWNER, postInput({ title: '占位没清掉的帖' }), { now: NOW }, 'open', { clientToken: token });
  db.collection = originalCollection;
  restore();
  assert.equal(first.ok, true, first.message);

  const retried = await posts.createPost(db, OWNER, postInput({ title: '占位没清掉的帖' }), { now: NOW + 2000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, `残留占位不能让重试卡死: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.postId, first.data.postId);
  assert.equal(posts_(stores).length, 1);
});

// ---------------------------------------------------------------------------
// 核对区分「明确不存在」与「读失败」
// ---------------------------------------------------------------------------

test('核对三态：明确不存在才报 absent', async () => {
  const { db } = createDb();
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'never-used' });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.data.state, 'absent', `从未写过的编号应报 absent,实际 ${checked.data.state}`);
});

test('核对三态：读回执失败时不得报 absent', async () => {
  const { db } = createDb();
  const restore = failDocGet(db, 'lost_found_write_receipts', 99);
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'unknown-read' });
  restore();
  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'unknown',
    `读失败说明暂时无法核实,不得当成没写过并解锁重试,实际 ${checked.data.state}`,
  );
});

test('核对三态：读回执失败而占位也读不到时,仍不得报 absent', async () => {
  const { db } = createDb();
  const restore = failDocGet(db, 'lost_found_write_receipts', 99);
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'unknown-read-2' });
  restore();
  assert.notEqual(checked.data.state, 'absent');
});

test('核对三态：占位读失败时不得报 absent', async () => {
  const { db } = createDb();
  const restore = failDocGet(db, 'lost_found_write_intents', 99);
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'intent-read-fail' });
  restore();
  assert.equal(checked.data.state, 'unknown', `占位读不到时结果不明,不得解锁,实际 ${checked.data.state}`);
});

test('核对三态：占位还在时报 unknown,并且不得替别人清掉占位', async () => {
  const { db, stores } = createDb();
  const key = writes.keyOf('create', OWNER, 'still-inflight', {});
  await db.collection('lost_found_write_intents').add({
    data: {
      _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: 'still-inflight', postId: '', claimId: '', createdAt: NOW,
    },
  });
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'still-inflight' });
  assert.equal(checked.data.state, 'unknown');
  assert.equal(intents(stores).length, 1);
});

// ---------------------------------------------------------------------------
// 回执与重放核对完整的账号 / 操作类型 / 目标 / 编号
// ---------------------------------------------------------------------------

test('四元组核对：别人账号拿同一串编号问不出结果', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'owner-token' });
  assert.equal(created.ok, true, created.message);
  const stranger = await writes.checkWrite(db, STRANGER, { kind: 'create', postId: '', clientToken: 'owner-token' });
  assert.equal(stranger.data.state, 'absent', `别人的编号不得返回已提交,实际 ${stranger.data.state}`);
  assert.equal(stranger.data.postId, undefined, '不得带出别人的帖子编号');
});

test('四元组核对：操作类型不同不算同一次', async () => {
  const { db } = createDb();
  const token = 'same-token-two-kinds';
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: token });
  assert.equal(draft.ok, true, draft.message);

  const asUpdate = await writes.checkWrite(db, OWNER, { kind: 'update', postId: draft.data.postId, clientToken: token });
  assert.equal(asUpdate.data.state, 'absent', '存草稿的回执不得被当成编辑的回执');
  const asCreate = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: token });
  assert.equal(asCreate.data.state, 'committed');
});

test('四元组核对：目标不同不算同一次', async () => {
  const { db } = createDb();
  const a = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const b = await posts.createPost(db, OWNER, postInput({ title: '另一串钥匙' }), { now: NOW + 1000 });
  const token = 'target-token';
  const editA = await posts.updatePost(db, OWNER, a.data.postId, { version: a.data.post.version, title: 'A 改过' }, { now: NOW + 2000 }, { clientToken: token });
  assert.equal(editA.ok, true, editA.message);

  const onA = await writes.checkWrite(db, OWNER, { kind: 'update', postId: a.data.postId, clientToken: token });
  assert.equal(onA.data.state, 'committed');
  const onB = await writes.checkWrite(db, OWNER, { kind: 'update', postId: b.data.postId, clientToken: token });
  assert.equal(onB.data.state, 'absent', '另一个目标上的同一串编号不是同一次操作');
});

test('四元组核对：回执内容被改成别的账号时不认', async () => {
  const { db, stores } = createDb();
  const token = 'tampered-receipt';
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(created.ok, true, created.message);
  // 人为把回执的账号改成别人（模拟历史数据或写错键），**结果摘要也一并篡改**：
  // 只改归属证明不了「答案来自业务表」——回执里那份摘要仍可能是被读出来的。
  const receipt = receipts(stores)[0];
  receipt.ownerOpenId = STRANGER;
  receipt.postIdResult = 'post-spoofed';
  receipt.status = 'closed';

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: token });
  // 前提已更新（第 4 轮）：一份**不匹配**的记账文档不再直接短路成 `absent`，
  // 它只是「对本调用方无效」，核对继续回查业务表。要害是——不得凭这份脏回执
  // 认成自己的结果；答案必须来自业务表里**本账号真实那条**帖子。
  assert.equal(
    checked.data.state, 'committed',
    `帖子确实已落库,答案必须来自业务表而不是脏回执,实际 ${checked.data.state}`,
  );
  assert.equal(
    checked.data.postId, created.data.postId,
    '不得把脏回执里的结果摘要当成本次发布的结果',
  );
  assert.notEqual(
    checked.data.postId, 'post-spoofed',
    '回执被篡改成另一条帖子编号时,答案不得跟着走',
  );
  assert.equal(
    checked.data.status, 'open',
    `状态同样必须取自业务表,实际取到了 ${checked.data.status}`,
  );
});

test('四元组核对：回执里的操作编号对不上时不认', async () => {
  const { db, stores } = createDb();
  const token = 'tampered-token';
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(created.ok, true, created.message);
  const receipt = receipts(stores)[0];
  receipt.clientToken = 'someone-else-token';
  receipt.postIdResult = 'post-spoofed';
  receipt.status = 'closed';

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: token });
  // 同上：编号对不上的回执对本调用方无效，但业务表里那一笔真实存在。
  assert.equal(
    checked.data.state, 'committed',
    `帖子确实已落库,不得因编号对不上就报 ${checked.data.state}`,
  );
  assert.equal(checked.data.postId, created.data.postId);
  assert.notEqual(checked.data.postId, 'post-spoofed', '答案必须取自业务表,不是脏回执的摘要');
  assert.equal(
    checked.data.status, 'open',
    `状态同样必须取自业务表,实际取到了 ${checked.data.status}`,
  );
});

// ---------------------------------------------------------------------------
// 五类写入同样受这套交错保护
// ---------------------------------------------------------------------------

test('五类写入：确认交接的回执写失败后,同编号重试恢复且不重复确认', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const submitted = await claims.submitClaim(db, CLAIMANT, created.data.postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW });
  await claims.reviewClaim(db, OWNER, submitted.data.claimId, 'accepted', '', { now: NOW });

  const token = 'confirm-receipt-failed';
  const restore = failAdd(db, 'lost_found_write_receipts', 1);
  const first = await claims.confirmHandover(db, OWNER, created.data.postId, submitted.data.claimId, { now: NOW }, { clientToken: token });
  restore();
  assert.equal(first.ok, true, first.message);
  const afterFirst = claims_(stores)[0];
  const firstOwnerAt = afterFirst.ownerConfirmedAt;
  const firstVersion = afterFirst.version;
  assert.notEqual(firstOwnerAt, null, '第一次确认应当落库');

  const retried = await claims.confirmHandover(db, OWNER, created.data.postId, submitted.data.claimId, { now: NOW + 2000 }, { clientToken: token });
  assert.equal(retried.ok, true, `重试必须恢复: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.duplicate, true, '同一编号同目标就是重放');
  const claim = claims_(stores)[0];
  assert.equal(claim.ownerConfirmedAt, firstOwnerAt, '重放不得刷新已落库的确认时间戳');
  assert.equal(claim.version, firstVersion, '重放不再推版本');
  assert.equal(claim.claimantConfirmedAt, null, '重放不得凭空造出另一方的确认');
  assert.equal(claim.status, 'accepted', '单方确认后仍停在已通过');
});

test('五类写入：审核的回执写失败后,同编号重试恢复且不重复处理', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const submitted = await claims.submitClaim(db, CLAIMANT, created.data.postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW });

  const token = 'review-receipt-failed';
  const restore = failAdd(db, 'lost_found_write_receipts', 1);
  const first = await claims.reviewClaim(db, OWNER, submitted.data.claimId, 'accepted', '', { now: NOW }, { clientToken: token });
  restore();
  assert.equal(first.ok, true, first.message);

  const retried = await claims.reviewClaim(db, OWNER, submitted.data.claimId, 'accepted', '', { now: NOW + 2000 }, { clientToken: token });
  assert.equal(retried.ok, true, `重试必须恢复: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.duplicate, true);
  assert.equal(claims_(stores)[0].status, 'accepted');
});
