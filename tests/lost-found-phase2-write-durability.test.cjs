/**
 * 阶段二复审修复 · 写入与核对的持久化缺口（先写红用例，再改实现）。
 *
 * 起点 `4d21fdb` 的四类失败都发生在**两个持久化动作之间**，靠跑两遍碰运气测不出来，
 * 所以用 `lost-found-faults.cjs` 按「集合 / 目标 / 第几次」精确注入：
 *
 * 1. **占位之后读回执超时**（`beginWrite` 抢占位成功 → 复查回执读失败）。
 *    旧实现在这里落到 `go`，因为 `readRecord` 的三态只用来区分 found/missing，
 *    抢到占位后的复查只判 `found`，`error` 与 `missing` 走了同一条路——
 *    于是「无法确认别人是否已经写完」被当成「确认别人没写」，写出第二条。
 * 2. **发布已落库但回读超时**（`posts.add` 报错 → 按自己编号回查超时）。
 *    旧实现的 `readPost` 把任何异常吞成 `null`，于是「读失败」被当成「没写进去」：
 *    公开行被删私密行补偿、占位被清、报 `internal`。库里可能已经有一条帖，
 *    而私密行没了——公开与私密不再配对，且同编号重试会再写一条。
 * 3. **核对跨过占位转回执**（`checkWrite` 读完回执为空 → 写入正好落地并清掉占位
 *    → 读占位又是空）。旧实现据此报 `absent`，把一次**已经提交**的写操作
 *    报成「确定没写」，页面随即解锁重试。
 * 4. **业务成功后两个持久化结果均失败**（先标占位、再落回执两步都失败）。
 *    旧实现在这条路径上只剩业务表，而 `checkWrite` 只认回执与占位 → 永远 `unknown`；
 *    同编号重试也永远撞 `inflight`。业务表本身带着编号，核对必须能读它。
 *
 * 验收口径：同一操作最多生效一次；公开与私密记录保持配对；结果未确定时保持 `unknown`；
 * 恢复后可按原编号核对；**只有确认未提交才返回 `absent` 并开放原编号重试**。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
const NOW = Date.now();

const RECEIPTS = 'lost_found_write_receipts';
const INTENTS = 'lost_found_write_intents';
const POSTS = 'lost_found_posts';
const PRIVATE = 'lost_found_post_private';
const CLAIMS = 'lost_found_claims';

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

const rows = (stores, name) => allRows(stores, name);

/** 「结果不明」的判据：核对必须给 unknown，页面据此保持锁定。 */
async function stateOf(db, kind, token, target = {}) {
  const checked = await writes.checkWrite(db, OWNER, { kind, clientToken: token, ...target });
  assert.equal(checked.ok, true, checked.message);
  return checked.data.state;
}

// ---------------------------------------------------------------------------
// 1. 占位之后读回执超时
// ---------------------------------------------------------------------------

test('占位后读回执超时：不写业务表,读未恢复前保持 unknown,不报「确定没写」', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'intent-then-receipt-timeout';
  // 第一次读回执（查重）放行，抢到占位之后的复查读失败。
  // 抓两次：写入时那次复查、以及「读还没恢复时的那次核对」。
  faults.times({ collection: RECEIPTS, target: 'doc.get', skip: 1 }, 2);

  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });

  assert.equal(result.ok, false, '无法确认别人写没写完时不得报成功');
  assert.notEqual(result.failureClass, 'invalid_request', '这不是「写入前被拒绝」');
  assert.equal(rows(stores, POSTS).length, 0, `占位后的复查读失败时不得写业务表,实际 ${rows(stores, POSTS).length} 条`);
  assert.equal(rows(stores, PRIVATE).length, 0, '没有公开行时不该留下私密行');
  // 读仍然不通：这时只能报不明,不得解锁重试。
  assert.equal(await stateOf(db, 'create', token), 'unknown', '读失败时结果不明,不得解锁重试');

  faults.restore();
  // 读恢复之后三方（回执 / 占位 / 业务表）都明确为空,才能给「确定没写」并放行重试。
  // 这一条是本轮补的恢复路径:否则一次中断就把编号永久锁死在 unknown 上。
  assert.equal(
    await stateOf(db, 'create', token), 'absent',
    '读恢复后仍报 unknown,用户既不能重试也核对不出结果',
  );
});

test('占位后读回执超时：恢复后可按原编号收尾,同一编号只生效一次', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'intent-then-receipt-timeout-recover';
  faults.once({ collection: RECEIPTS, target: 'doc.get', skip: 1 });
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  faults.restore();

  // 恢复之后用户用同一份输入重试：这一次要能正常写入（占位不能被永久占死）。
  const retried = await posts.createPost(db, OWNER, postInput(), { now: NOW + 3600_000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, `恢复后重试必须能收尾: ${retried.failureClass} ${retried.message}`);
  assert.equal(rows(stores, POSTS).length, 1, `同一编号最多生效一次,实际 ${rows(stores, POSTS).length} 条`);
  assert.equal(rows(stores, PRIVATE).length, 1, '公开与私密保持配对');
  assert.equal(rows(stores, PRIVATE)[0]._id, rows(stores, POSTS)[0]._id, '两条记录的 _id 必须指向同一条帖');
  assert.equal(await stateOf(db, 'create', token), 'committed');
});

// ---------------------------------------------------------------------------
// 2. 发布已落库但回读超时
// ---------------------------------------------------------------------------

test('发布回读超时：不得报「确定没写」,也不得清掉占位让重试再写一条', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'publish-readback-timeout';
  // 公开表写入成功但响应丢了，紧接着的「按自己编号回查」读失败。
  faults.once({ collection: POSTS, target: 'add', mode: 'lose-response' });
  faults.once({ collection: POSTS, target: 'doc.get' });

  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  faults.restore();

  assert.equal(first.ok, false, '回读失败时不能假装成功或不成功');
  assert.equal(rows(stores, POSTS).length, 1, '公开表其实已经写进去了');
  assert.equal(
    await stateOf(db, 'create', token), 'committed',
    '业务表按编号能查到就是已提交,报 unknown/absent 都会让用户重试一次已经生效的写入',
  );
  assert.notEqual(rows(stores, POSTS)[0].deleted, true, '不得把已写入的行标记为删除');
  assert.equal(
    rows(stores, PRIVATE).length, 1,
    '回读失败时不能删私密行:公开行已经在库里,删掉就留下一条读得到、却配不上私密记录的帖',
  );
});

test('发布回读超时：公开与私密记录保持配对,不留孤儿', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'publish-readback-pairing';
  faults.once({ collection: POSTS, target: 'add', mode: 'lose-response' });
  faults.once({ collection: POSTS, target: 'doc.get' });
  await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  faults.restore();

  const publicRows = rows(stores, POSTS);
  const privateRows = rows(stores, PRIVATE);
  assert.equal(publicRows.length, 1);
  assert.equal(privateRows.length, 1, `公开行还在时不得删掉私密行,实际 ${privateRows.length} 条`);
  assert.equal(privateRows[0]._id, publicRows[0]._id, '配对靠同一个 _id');

  // 同编号重试：认出是重放，不写第二条，也不再动那对记录。
  const retried = await posts.createPost(db, OWNER, postInput(), { now: NOW + 2000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, retried.message);
  assert.equal(retried.data.duplicate, true, '同一编号同目标是重放');
  assert.equal(retried.data.postId, publicRows[0].postId);
  assert.equal(rows(stores, POSTS).length, 1);
  assert.equal(rows(stores, PRIVATE).length, 1);
});

// ---------------------------------------------------------------------------
// 3. 核对跨过占位转回执
// ---------------------------------------------------------------------------

test('核对交错：读完回执为空、核对中写入落地并清掉占位,仍要报 committed', async () => {
  const { db, stores } = createDb();
  const token = 'check-cross-intent';
  const key = writes.keyOf('create', OWNER, token, {});
  // 现场造一个「写入正在飞」的占位。
  await db.collection(INTENTS).add({
    data: { _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: token, postId: '', claimId: '', createdAt: NOW },
  });

  const faults = createFaults(db);
  // 核对读完回执（空）之后、读占位之前，那笔写入正好落地：回执落下、占位清掉。
  faults.hook({
    collection: INTENTS,
    target: 'doc.get',
    act: async ({ run }) => {
      await db.collection(RECEIPTS).add({
        data: {
          _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: token, postId: '', claimId: '',
          createdAt: NOW, settled: true, postIdResult: 'post-landed', claimIdResult: '', status: 'open',
        },
      });
      await db.collection(INTENTS).doc(key).remove();
      return run();
    },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });
  faults.restore();

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `写入已经在核对过程中落地,报 ${checked.data.state} 会让页面解锁一次重复写入`,
  );
  assert.equal(checked.data.postId, 'post-landed', '核对要给出可用的结果摘要');
  assert.equal(rows(stores, INTENTS).length, 0);
});

test('核对交错：占位清掉后回执才落下,同样不得报 absent', async () => {
  const { db } = createDb();
  const token = 'check-cross-intent-reverse';
  const key = writes.keyOf('create', OWNER, token, {});

  const faults = createFaults(db);
  // 两次读都发生在落地之前:先回执空、再占位空，然后在返回前落下回执。
  // `run()` 在占位不存在时会抛「文档不存在」,这里要吞掉它——注入的目标是
  // 「读完之后、核对返回之前有一笔回执落地」,不是让读本身失败。
  faults.hook({
    collection: INTENTS,
    target: 'doc.get',
    act: async ({ run }) => {
      let read;
      try {
        read = await run();
      } catch {
        read = { state: 'missing' };
      }
      await db.collection(RECEIPTS).add({
        data: {
          _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: token, postId: '', claimId: '',
          createdAt: NOW, postIdResult: 'post-late', claimIdResult: '', status: 'open',
        },
      });
      return read;
    },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });
  faults.restore();

  assert.equal(
    checked.data.state, 'committed',
    `核对期间有回执落地就说明这次写入生效了,报 ${checked.data.state} 会让页面解锁重试`,
  );
  assert.equal(checked.data.postId, 'post-late');
});

// ---------------------------------------------------------------------------
// 4. 业务成功后两个持久化结果均失败
// ---------------------------------------------------------------------------

test('双持久化失败：业务已写入,核对仍要能报 committed', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'both-persistence-failed';
  // 先标占位失败，再落回执失败：业务表是唯一的证据。
  faults.once({ collection: INTENTS, target: 'doc.update' });
  faults.once({ collection: RECEIPTS, target: 'add' });

  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  faults.restore();

  assert.equal(first.ok, true, `业务表写成功了,这次发布本身是成功的: ${first.failureClass} ${first.message}`);
  assert.equal(rows(stores, POSTS).length, 1);
  assert.equal(await stateOf(db, 'create', token), 'committed', '业务表按编号查得到,就必须报 committed');
});

test('双持久化失败：同编号重试不产生第二条帖', async () => {
  const { db, stores } = createDb();
  const faults = createFaults(db);
  const token = 'both-persistence-failed-retry';
  faults.once({ collection: INTENTS, target: 'doc.update' });
  faults.once({ collection: RECEIPTS, target: 'add' });
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  faults.restore();
  assert.equal(first.ok, true, first.message);

  const retried = await posts.createPost(db, OWNER, postInput({ title: '改写过的标题' }), { now: NOW + 5000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, `重试必须能认出这是同一次写入: ${retried.failureClass} ${retried.message}`);
  assert.equal(retried.data.duplicate, true);
  assert.equal(retried.data.postId, first.data.postId);
  assert.equal(rows(stores, POSTS).length, 1, `重试不得再写一条,实际 ${rows(stores, POSTS).length} 条`);
  assert.equal(rows(stores, POSTS)[0].title, '在一教捡到一串钥匙', '重放不得改写已落库内容');
});

test('双持久化失败：认领申请同样按业务表恢复,不重复建申请', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'claim-both-persistence-failed';

  const faults = createFaults(db);
  faults.once({ collection: INTENTS, target: 'doc.update' });
  faults.once({ collection: RECEIPTS, target: 'add' });
  const first = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW }, { clientToken: token });
  faults.restore();

  assert.equal(first.ok, true, first.message);
  assert.equal(rows(stores, CLAIMS).length, 1);

  const checked = await writes.checkWrite(db, CLAIMANT, { kind: 'claim', clientToken: token, postId });
  assert.equal(checked.data.state, 'committed', `申请已经在库里,核对必须报 committed,实际 ${checked.data.state}`);
  assert.equal(checked.data.claimId, rows(stores, CLAIMS)[0].claimId);

  const retried = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: '回答' }, { now: NOW + 5000 }, { clientToken: token });
  assert.equal(retried.ok, true, retried.message);
  assert.equal(retried.data.claimId, first.data.claimId);
  assert.equal(rows(stores, CLAIMS).length, 1, '重试不得再建一条申请');
});

// ---------------------------------------------------------------------------
// absent 只在「确认未提交」时出现
// ---------------------------------------------------------------------------

test('核对三态：占位还活着时不得报 absent,过期后才允许按未提交处理', async () => {
  const { db, stores } = createDb();
  const token = 'stale-intent';
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection(INTENTS).add({
    data: { _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: token, postId: '', claimId: '', createdAt: NOW },
  });

  assert.equal(await stateOf(db, 'create', token), 'unknown', '占位还活着就不能解锁');

  // 占位老到没人会再来写：这才是「确认未提交」。
  rows(stores, INTENTS)[0].createdAt = NOW - 30 * 60 * 1000;
  assert.equal(await stateOf(db, 'create', token), 'absent', '过期占位要能被收尾,否则这个编号永久卡死');
});

test('核对三态：业务表读失败时不得报 absent', async () => {
  const { db } = createDb();
  const token = 'business-read-failed';
  const faults = createFaults(db);
  faults.times({ collection: POSTS, target: 'where.get' }, 99);
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });
  faults.restore();
  assert.equal(checked.data.state, 'unknown', `业务表读失败说明结果不明,实际 ${checked.data.state}`);
});
