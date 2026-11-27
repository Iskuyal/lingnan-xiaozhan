/**
 * 阶段二收口（第四轮）· `checkWrite` 的记账短路与末尾复读。
 *
 * **先写红用例，再改实现。** `writes.ts` 的 `checkWrite` 在起点有三处会漏判：
 *
 * 1. 回执命中但 `!recordMatches(...)` 直接 `return absentResponse(kind)`。
 *    一行**缺字段的旧格式回执**（例如没有 `ownerOpenId`）就把一笔**已经落库**的
 *    写入报成「确定没写」，页面据此解锁一次重复写入；
 * 2. 占位命中但不匹配时同样直接 `absent`，跳过业务表这条唯一的权威兜底；
 * 3. `intentAgain.value.abandoned === true` 且 `abandonedCertain: false` 时，
 *    业务表回查为空后于中途直接返回 `absent`，跳过了末尾那次 `RECEIPTS` 复读。
 *    于是「核对途中并发接手提交、落回执，紧接着 T2 覆盖 `lastWriteToken`」
 *    这条交错被判成「确定没写」。
 *
 * 三条的要害相同：**记账文档不匹配 ≠ 这一笔没写**。业务表才是「生效了没有」的
 * 最终事实，脏的记账文档只能被忽略，不能拿它下 `absent` 结论。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const { createFaults } = require('./lost-found-faults.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const NOW = Date.now();

const POSTS = 'lost_found_posts';
const RECEIPTS = 'lost_found_write_receipts';
const INTENTS = 'lost_found_write_intents';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);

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

// ---------------------------------------------------------------------------
// 1. 回执缺字段：不得短路,业务表仍能证明已落库
// ---------------------------------------------------------------------------

test('记账短路：真实已落库的帖子 + 回执缺 ownerOpenId,checkWrite 仍须返 committed', async () => {
  const { db, stores } = createDb();
  const token = 'receipt-missing-owner-still-committed';
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;

  // 真实发布留下的回执被写成「缺字段的旧格式」（历史数据 / 人手改过的行）。
  const receipt = rows(stores, RECEIPTS)[0];
  assert.notEqual(receipt, undefined, '前置条件:发布时落了回执');
  delete receipt.ownerOpenId;

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `帖子确实已经落库；一份缺字段的回执不能把它判成 ${checked.data.state}`,
  );
  assert.equal(checked.data.postId, postId, '结果摘要要指向真实的帖子');
});

test('记账短路：占位缺字段时同样继续查业务表,不得直接 absent', async () => {
  const { db, stores } = createDb();
  const token = 'intent-missing-owner-still-committed';
  // 帖子已经在库里、业务行上带着这次操作的编号（两个记账写入都失败的那条路）。
  await db.collection(POSTS).add({
    data: {
      _id: 'post-landed', postId: 'post-landed', ownerOpenId: OWNER, clientToken: token,
      writeKind: 'create', status: 'open', deleted: false, title: '一串钥匙',
      category: '钥匙', type: 'found', description: '蓝色挂绳', images: [],
      timeRange: { start: '2026-11-24', end: '2026-11-25' }, timeSlot: 'all',
      locationArea: '一教', closeReason: '', version: 1, createdAt: NOW, updatedAt: NOW, closedAt: null,
    },
  });
  // 占位缺 `ownerOpenId`：对本调用方无效，但不是「没写」的证据。
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection(INTENTS).add({
    data: { _id: key, kind: 'create', clientToken: token, postId: '', claimId: '', createdAt: NOW },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `业务表里那一笔是权威事实；占位缺字段不能把它判成 ${checked.data.state}`,
  );
  assert.equal(checked.data.postId, 'post-landed');
});

// ---------------------------------------------------------------------------
// 2. abandoned 分支：业务表空之后仍须走到末尾回执复读
// ---------------------------------------------------------------------------

test('abandoned 分支：核对途中并发接手提交并落回执 + T2 覆盖业务行编号,仍须返 committed', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'abandoned-then-landed';

  // 形状：写入时读失败 → 占位被标成「已放弃且无法确认」。
  const key = writes.keyOf('update', OWNER, token, { postId });
  await db.collection(INTENTS).add({
    data: {
      _id: key, kind: 'update', ownerOpenId: OWNER, clientToken: token,
      postId, claimId: '', createdAt: NOW, abandoned: true, abandonedCertain: false,
    },
  });

  const faults = createFaults(db);
  // 时序：核对先读回执（空）→ 读占位（命中 abandoned）→ 回查业务表（这一次放行、为空）
  // → 走到末尾复读之前，另一笔接手提交**落回执**，紧接着 T2 把业务行的
  // `lastWriteToken` 覆盖掉。末尾那次回执复读是唯一还能认出「已提交」的地方。
  //
  // 钩子挂在**第二次** `where.get` 上：第一次是分派前的业务表回查，第二次才是
  // 下结论前那次。挂在第一次会赶在 `abandoned` 分支自己的回查之前，测不到这条交错。
  faults.hook({
    collection: POSTS,
    target: 'where.get',
    skip: 1,
    act: async ({ run }) => {
      const result = await run();
      await db.collection(RECEIPTS).add({
        data: {
          _id: key, kind: 'update', ownerOpenId: OWNER, clientToken: token,
          // `postId` 是四元组的「目标」那一维：缺了它，这份回执对本次询问无效，
          // 也就测不到末尾复读。真实 `commitWrite` 一定会写它。
          postId, claimId: '', createdAt: NOW, settled: true,
          postIdResult: postId, claimIdResult: '', status: 'open',
        },
      });
      await db.collection(POSTS).where({ postId }).update({
        data: { lastWriteToken: 'another-write-token', lastWriteKind: 'update', lastWriteActorOpenId: OWNER },
      });
      return result;
    },
  });

  // 核对必须带上同一个目标：`update` 的四元组键把 `postId` 算进去，
  // 少传它就等于问另一个键，测的就不是这条交错了。
  const checked = await writes.checkWrite(db, OWNER, { kind: 'update', clientToken: token, postId });
  faults.restore();

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `接管的那一笔确实落了回执；跳过末尾复读会把它报成 ${checked.data.state}`,
  );
  assert.equal(checked.data.postId, postId);
  // 业务行编号确实被覆盖了——这就是「只靠业务表查不到」的那条路。
  assert.equal(postRow(stores, postId).lastWriteToken, 'another-write-token');
});

// ---------------------------------------------------------------------------
// 3. 对照：确实没写过时仍必须报 absent（修复不得把 absent 也吃掉）
// ---------------------------------------------------------------------------

test('对照：回执缺字段且业务表确实没有这一笔时,仍报 absent', async () => {
  const { db } = createDb();
  const token = 'receipt-dirty-truly-absent';
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection(RECEIPTS).add({
    data: { _id: key, kind: 'create', clientToken: token, postId: '', claimId: '', postIdResult: 'ghost' },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'absent',
    `业务表没有这一笔,就该放行重试；实际 ${checked.data.state}`,
  );
});
