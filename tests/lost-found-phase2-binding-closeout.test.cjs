/**
 * 阶段二收口（第三轮）· 写入回查与重放的四元组绑定，以及取消入口的边界收严。
 *
 * **先写红用例，再改实现。** 起点 `e7cf34a` 的六处偏差：
 *
 * 1. **`confirm` 业务回查把「最后一次写入是谁」当确认证据**。`findBusinessRow` 的
 *    `confirm` 分支把 `ownerConfirmToken` / `claimantConfirmToken` / `lastWriteToken`
 *    三个字段混在一个候选集合里比较。于是「A 用编号 X 确认过」这一事实，会让**任何**
 *    拿到 X 的账号（另一个认领人、旁观者）问出 `committed`——四元组里「操作者」那一维
 *    在业务表这条路上是空的。同理，一次**审核**留下的 `lastWriteToken` 也能被当成
 *    一次确认的证据，`checkWrite('confirm', 审核编号)` 会报 `committed`。
 * 2. **`review` 业务回查不绑定操作者**。查询只有 `{lastWriteToken, lastWriteKind}`，
 *    没有归属条件：非帖主拿同一串编号问 `review`，一样拿到 `committed`——那条申请
 *    到底是谁处理的，在这一步没有校验。
 * 3. **`beginWrite` / `takeIntent` 命中记账文档时不做四元组复核**。键是哈希，取回就信，
 *    而 `recordMatches` 对缺失字段是**放行**（`!== undefined` 才比），于是「一行缺字段的
 *    脏记录」会被当成自己的回执：`checkWrite` 报 `committed`、重放返回别人的结果。
 * 4. **业务行上的编号会被后一笔更新覆盖**。核对读完业务表为空之后，那一笔可能正好
 *    落库（回执落下、占位清掉），紧接着另一笔更新把共享的 `lastWriteToken` 改写成
 *    自己的——此刻业务表已经查不到原来那一笔，只复读一次回执会漏掉它，于是报
 *    `absent`，页面据此解锁一次重复写入。
 * 5. **`updatePost` / `reviewClaim` 先占位、后校验**。越权与不存在的请求会先往
 *    `lost_found_write_intents` 写一行再被拒——被拒的请求不该留下任何记账痕迹，
 *    更不该占用一个编号。
 * 6. **取消的两条边界不收口**。`rollbackSettlement` 吞掉失败仍然返回成功，
 *    帖子就会停在 `resolved + resolvedClaimId = 一条已取消的申请`；
 *    `reviewClaim(..., 'cancelled')` 绕过整套结案事实与对账仲裁，直接把赢家申请
 *    改成 `cancelled`。
 *
 * 验收口径（对应本轮要求第 1、2、4 条）：
 * - 写入回查按「操作者 / 操作类型 / 目标 / 编号」四元组绑定，缺字段与不匹配一律不认；
 * - 越权与不存在的请求零记账写入；
 * - `absent` 是稳定结论：核对期间落库的那一笔不得被后一笔覆盖而漏判；
 * - 取消入口的失败必须显式表达，且不产出「帖子 resolved 指向已取消申请」。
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
const OUTSIDER = 'openid-outsider';
const NOW = Date.now();

const RECEIPTS = 'lost_found_write_receipts';
const INTENTS = 'lost_found_write_intents';
const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';

const rows = (stores, name) => allRows(stores, name);
const postRow = (stores, postId) => rows(stores, POSTS).find((row) => row.postId === postId);
const claimRow = (stores, claimId) => rows(stores, CLAIMS).find((row) => row.claimId === claimId);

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

/** 一帖一申请，停在 `accepted`。 */
async function seedAccepted(db, claimant = CLAIMANT) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  const claimId = submitted.data.claimId;
  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'accepted', '', { now: NOW });
  assert.equal(reviewed.ok, true, reviewed.message);
  return { postId, claimId };
}

/** 一帖一申请，停在 `pending`（供「审核」这一类写入使用）。 */
async function seedPending(db, claimant = CLAIMANT) {
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(created.ok, true, created.message);
  const postId = created.data.postId;
  const submitted = await claims.submitClaim(db, claimant, postId, {
    relation: '本人遗失', evidence: '挂绳内侧写着两个字',
  }, { now: NOW });
  assert.equal(submitted.ok, true, submitted.message);
  return { postId, claimId: submitted.data.claimId };
}

/**
 * 把帖子直接改成「已宣告由某条申请结案」。
 *
 * 为什么要手工构造:确认路径的中间态（帖子 resolved、申请还没跟上）是两个条件更新
 * 之间的真实窗口,靠注入「申请那一步失败」能复现;但「只有一方确认过、帖子却已 resolved」
 * 是中断留下的假事实,得先造出这一态才能验取消的边界。
 */
async function forcePostResolved(db, postId, claimId) {
  const updated = await db.collection(POSTS).where({ postId }).update({
    data: { status: 'resolved', resolvedClaimId: claimId },
  });
  assert.equal(updated.stats.updated, 1, '前置条件:帖子要能被写成已结案');
}

async function stateOf(db, kind, openid, token, target = {}) {
  const checked = await writes.checkWrite(db, openid, { kind, clientToken: token, ...target });
  assert.equal(checked.ok, true, checked.message);
  return checked.data.state;
}

/** 数「写入记账」这两个集合发生了哪些写——被拒的请求必须一次都没有。 */
function countLedgerWrites(db) {
  const original = db.collection.bind(db);
  const calls = [];
  db.collection = (name) => {
    const real = original(name);
    const proxy = { ...real };
    proxy.add = async (options) => {
      calls.push(`${name}.add`);
      return real.add(options);
    };
    proxy.doc = (id) => {
      const scoped = real.doc(id);
      return {
        get: (options) => scoped.get(options),
        update: async (options) => {
          calls.push(`${name}.doc.update`);
          return scoped.update(options);
        },
        remove: async () => {
          calls.push(`${name}.doc.remove`);
          return scoped.remove();
        },
      };
    };
    proxy.where = (query) => {
      const scoped = real.where(query);
      return {
        get: (options) => scoped.get(options),
        count: () => scoped.count(),
        update: async (options) => {
          calls.push(`${name}.where.update`);
          return scoped.update(options);
        },
        remove: async (options) => {
          calls.push(`${name}.where.remove`);
          return scoped.remove(options);
        },
        orderBy: () => scoped.orderBy(),
      };
    };
    return proxy;
  };
  return {
    calls,
    ledgerWrites: () => calls.filter((one) => one.startsWith(INTENTS) || one.startsWith(RECEIPTS)),
    restore: () => { db.collection = original; },
  };
}

// ---------------------------------------------------------------------------
// 1. confirm 回查必须绑定操作者
// ---------------------------------------------------------------------------

test('确认回查按操作者绑定：A 确认后,别的账号拿同一串编号问不出 committed', async () => {
  const { db } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const tokenOfOwner = 'confirm-token-owner-only';

  const first = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW }, { clientToken: tokenOfOwner });
  assert.equal(first.ok, true, first.message);
  assert.equal(await stateOf(db, 'confirm', OWNER, tokenOfOwner, { postId, claimId }), 'committed');

  // 认领人手里可能有同一串编号（编号是客户端编的,不保证不撞），但那是**帖主**的操作。
  assert.equal(
    await stateOf(db, 'confirm', CLAIMANT, tokenOfOwner, { postId, claimId }), 'absent',
    '确认记录必须绑定操作者:认领人拿帖主的编号不得读到帖主那一笔',
  );
  assert.equal(
    await stateOf(db, 'confirm', OUTSIDER, tokenOfOwner, { postId, claimId }), 'absent',
    '旁观账号更不能读到别人的确认结果',
  );
});

test('确认回查按操作者绑定：认领人用同一串编号确认仍能正常落库并结案', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  // 同一串编号先被帖主用过,再被认领人使用:两次是**两笔**独立写入,各自都要能落库。
  const shared = 'confirm-token-shared';

  const ownerSide = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW }, { clientToken: shared });
  assert.equal(ownerSide.ok, true, ownerSide.message);

  const claimantSide = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: shared });
  assert.equal(
    claimantSide.ok, true,
    `认领人这一笔必须真的写进去,而不是被帖主那一笔当成重放: ${claimantSide.failureClass} ${claimantSide.message}`,
  );
  assert.equal(claimantSide.data.duplicate, undefined, '这不是重放,不得报 duplicate');

  const row = claimRow(stores, claimId);
  assert.equal(row.claimantConfirmedAt !== null, true, '认领人那半时间戳必须落库');
  assert.equal(row.status, 'completed', `双方都确认后申请应结案,实际 ${row.status}`);
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
  assert.equal(await stateOf(db, 'confirm', CLAIMANT, shared, { postId, claimId }), 'committed');
});

test('确认回查不得拿 lastWriteToken 当证据：审核编号问 confirm 必须返 absent', async () => {
  const { db } = createDb();
  const { postId, claimId } = await seedPending(db);
  const reviewToken = 'review-token-as-confirm';

  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充细节', { now: NOW }, { clientToken: reviewToken });
  assert.equal(reviewed.ok, true, reviewed.message);

  assert.equal(
    await stateOf(db, 'confirm', OWNER, reviewToken, { postId, claimId }), 'absent',
    '一次审核留下的编号不是确认证据:业务表的 lastWriteToken 不得冒充 confirm',
  );
});

// ---------------------------------------------------------------------------
// 2. review 回查必须绑定操作者
// ---------------------------------------------------------------------------

test('审核回查按帖主绑定：非帖主拿同一串编号问不出 committed', async () => {
  const { db } = createDb();
  const { claimId } = await seedPending(db);
  const reviewToken = 'review-token-owner-only';

  const reviewed = await claims.reviewClaim(db, OWNER, claimId, 'needs_more_info', '请补充细节', { now: NOW }, { clientToken: reviewToken });
  assert.equal(reviewed.ok, true, reviewed.message);
  assert.equal(await stateOf(db, 'review', OWNER, reviewToken, { claimId }), 'committed');

  assert.equal(
    await stateOf(db, 'review', CLAIMANT, reviewToken, { claimId }), 'absent',
    '审核记录必须绑定帖主:认领人不得读到一次自己没做过的处理',
  );
  assert.equal(await stateOf(db, 'review', OUTSIDER, reviewToken, { claimId }), 'absent');
});

// ---------------------------------------------------------------------------
// 3. 记账文档的四元组复核
// ---------------------------------------------------------------------------

test('记账复核：回执缺必填字段时不得当成自己的已提交结果', async () => {
  const { db } = createDb();
  const token = 'receipt-missing-fields';
  const key = writes.keyOf('create', OWNER, token, {});
  // 历史数据/人手改过的行可能缺字段。缺 `ownerOpenId` 就意味着「不知道是谁写的」,
  // 不能凭键取回就当成自己的回执。
  await db.collection(RECEIPTS).add({
    data: {
      _id: key, kind: 'create', clientToken: token, postId: '', claimId: '',
      postIdResult: 'post-foreign', claimIdResult: '', status: 'open',
    },
  });

  assert.equal(
    await stateOf(db, 'create', OWNER, token), 'absent',
    '缺必填字段的记录不是四元组证据:认了它会让页面跳到一个不属于自己的结果',
  );
});

test('记账复核：占位缺必填字段时同样不得当成自己的写入', async () => {
  const { db } = createDb();
  const token = 'intent-missing-fields';
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection(INTENTS).add({
    data: { _id: key, clientToken: token, createdAt: NOW, settled: true, postIdResult: 'post-foreign' },
  });

  assert.equal(await stateOf(db, 'create', OWNER, token), 'absent');
});

test('记账复核：别人的回执落在我的键上时,不当作重放', async () => {
  const { db, stores } = createDb();
  const token = 'receipt-foreign-owner';
  const key = writes.keyOf('create', OWNER, token, {});
  await db.collection(RECEIPTS).add({
    data: {
      _id: key, kind: 'create', ownerOpenId: OUTSIDER, clientToken: token, postId: '', claimId: '',
      postIdResult: 'post-foreign', claimIdResult: '', status: 'open',
    },
  });

  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(created.ok, true, created.message);
  assert.notEqual(created.data.postId, 'post-foreign', '不得把别人的结果当成本次发布');
  assert.notEqual(created.data.duplicate, true, '这一笔其实没写过,不是重放');
  assert.equal(rows(stores, POSTS).length, 1, '正常发布一条');
});

// ---------------------------------------------------------------------------
// 4. absent 必须是稳定结论：核对期间落库 + 后一笔覆盖
// ---------------------------------------------------------------------------

test('核对期间落库后另一笔覆盖业务行编号：仍必须报 committed', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'check-landed-then-overwritten';
  const key = writes.keyOf('update', OWNER, token, { postId });

  const faults = createFaults(db);
  // 第一次业务表回查放行（此刻那一笔还没落库）;第二次回查之前,那一笔落地并清掉占位,
  // 紧接着另一笔更新把共享的 `lastWriteToken` 改写成自己的。
  faults.hook({
    collection: POSTS,
    target: 'where.get',
    skip: 1,
    act: async ({ run }) => {
      await db.collection(RECEIPTS).add({
        data: {
          _id: key, kind: 'update', ownerOpenId: OWNER, clientToken: token, postId, claimId: '',
          postIdResult: postId, claimIdResult: '', status: 'open', settled: true,
        },
      });
      await db.collection(POSTS).where({ postId }).update({
        data: { lastWriteToken: 'another-write-token', lastWriteKind: 'update' },
      });
      return run();
    },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'update', clientToken: token, postId });
  faults.restore();

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `那一笔确实落库了:后一笔覆盖业务行编号不能把它变成 ${checked.data.state}`,
  );
  assert.equal(checked.data.postId, postId);
});

// ---------------------------------------------------------------------------
// 5. 越权请求零记账写入
// ---------------------------------------------------------------------------

test('越权编辑零记账：非帖主带编号编辑不写任何记账', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;

  const counter = countLedgerWrites(db);
  const denied = await posts.updatePost(
    db, OUTSIDER, postId, { title: '改名', version: 1 }, { now: NOW + 10 }, { clientToken: 'update-outsider' },
  );
  counter.restore();

  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'forbidden', `非帖主必须被拒,实际 ${denied.failureClass}`);
  assert.deepEqual(
    counter.ledgerWrites(), [],
    `被拒的请求不得碰记账集合,实际发生了 ${counter.ledgerWrites().join(', ')}`,
  );
  assert.equal(rows(stores, INTENTS).length, 0);
  assert.equal(rows(stores, RECEIPTS).length, 0);
});

test('越权审核零记账：非帖主带编号审核不写任何记账', async () => {
  const { db, stores } = createDb();
  const { claimId } = await seedPending(db);

  const counter = countLedgerWrites(db);
  const denied = await claims.reviewClaim(
    db, CLAIMANT, claimId, 'accepted', '', { now: NOW + 10 }, { clientToken: 'review-outsider' },
  );
  counter.restore();

  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'forbidden', `非帖主必须被拒,实际 ${denied.failureClass}`);
  assert.deepEqual(counter.ledgerWrites(), [], `被拒的请求不得碰记账集合,实际 ${counter.ledgerWrites().join(', ')}`);
  assert.equal(rows(stores, INTENTS).length, 0);
  assert.equal(rows(stores, RECEIPTS).length, 0);
  assert.equal(claimRow(stores, claimId).status, 'pending', '申请状态不得被越权请求改动');
});

// ---------------------------------------------------------------------------
// 6. 取消入口的边界
// ---------------------------------------------------------------------------

test('回滚写失败：单方确认残留 resolved 时取消返 internal,且不产出指向已取消申请的结案', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  // 帖主先确认一半,再把帖子手工写成「已宣告由本条结案」——单方确认 + 帖子 resolved,
  // 这正是中断留下的假事实。
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  const faults = createFaults(db);
  // 让「把帖子退回 verifying」那一步持续失败。
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'verifying' },
    99,
  );
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  faults.restore();

  assert.equal(cancelled.ok, false, '回滚没成功,取消就不能得手');
  assert.equal(
    cancelled.failureClass, 'internal',
    `回滚失败必须显式表达为 internal 让用户重试,实际 ${cancelled.failureClass}`,
  );
  assert.notEqual(claimRow(stores, claimId).status, 'cancelled', '申请不得被取消');
  assert.equal(
    postRow(stores, postId).resolvedClaimId, claimId,
    '帖子仍写着由本条结案,而申请没有取消——不变量没有被破坏',
  );
});

test('对账读申请失败（非双确认短路）：取消返 internal,帖子与申请都不动', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  await forcePostResolved(db, postId, claimId);

  const before = { ...claimRow(stores, claimId) };
  const faults = createFaults(db);
  // 第一次读申请（入口校验）放行;对账那一次读失败。
  faults.once({ collection: CLAIMS, target: 'doc.get', skip: 1 });
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  faults.restore();

  assert.equal(cancelled.ok, false, '对账没读成不等于结案不成立,取消必须失败');
  assert.equal(cancelled.failureClass, 'internal', `必须是 internal,实际 ${cancelled.failureClass}`);
  assert.equal(claimRow(stores, claimId).status, before.status, '申请状态不得变化');
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
});

test('结案补完失败：取消返 internal,不得把「补完失败」静默忽略', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  // 最后一方确认:自己那半写成功,帖子那一步持续失败 → 双方确认都在、帖子还待更新。
  const faults = createFaults(db);
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'resolved' },
    99,
  );
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  assert.equal(claimRow(stores, claimId).status, 'accepted', '前置条件:申请还没跟上');
  assert.equal(postRow(stores, postId).status !== 'resolved', true, '前置条件:帖子还没结案');

  const faults2 = createFaults(db);
  faults2.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'resolved' },
    99,
  );
  const cancelled = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
  faults2.restore();

  assert.equal(cancelled.ok, false, '结案事实成立,取消必须失败');
  assert.equal(
    cancelled.failureClass, 'internal',
    `补完结案失败时必须显式报 internal（不得静默当成已补完）,实际 ${cancelled.failureClass}`,
  );
  assert.notEqual(claimRow(stores, claimId).status, 'cancelled');
});

// ---------------------------------------------------------------------------
// 7. reviewClaim(..., 'cancelled') 不得绕过交接仲裁
// ---------------------------------------------------------------------------

test('审核取消旁路：双方确认都已落库时,reviewClaim(cancelled) 必须被拒并把结案补完', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
  const faults = createFaults(db);
  faults.times(
    { collection: POSTS, target: 'where.update', when: (payload) => payload.data.status === 'resolved' },
    99,
  );
  await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 });
  faults.restore();
  assert.equal(postRow(stores, postId).status !== 'resolved', true, '前置条件:帖子还没结案');

  const bypass = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不交了', { now: NOW + 200 });

  assert.equal(
    bypass.ok, false,
    '双方确认已落库时,「取消」这条审核动作不得夺走一个已经成立的结案',
  );
  assert.equal(claimRow(stores, claimId).status, 'completed', `申请必须补完为结案,实际 ${claimRow(stores, claimId).status}`);
  assert.equal(postRow(stores, postId).status, 'resolved');
  assert.equal(postRow(stores, postId).resolvedClaimId, claimId);
});

test('审核取消旁路：假事实（单方确认 + 帖子已 resolved）下与 cancelClaim 同规', async () => {
  // 「帖子已宣告由本条结案、但只有一方确认」是中断留下的假事实。领域文档 §2.2 的
  // 口径是:结案不成立 → 取消可以赢,但**帖子必须同时退出结案**。
  // 要害不是「这条申请一定不能取消」,而是「审核入口不得比 cancelClaim 更宽松」:
  // 两条路必须在同一交错下产出一致的终态。
  const viaCancel = await (async () => {
    const { db, stores } = createDb();
    const { postId, claimId } = await seedAccepted(db);
    assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
    await forcePostResolved(db, postId, claimId);
    const response = await claims.cancelClaim(db, OWNER, claimId, { now: NOW + 200 });
    return { stores, postId, claimId, response };
  })();

  const viaReview = await (async () => {
    const { db, stores } = createDb();
    const { postId, claimId } = await seedAccepted(db);
    assert.equal((await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW })).ok, true);
    await forcePostResolved(db, postId, claimId);
    const response = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不交了', { now: NOW + 200 });
    return { stores, postId, claimId, response };
  })();

  // 终态一致:同一个交错,两条入口必须给出同样的结论。
  assert.equal(
    viaReview.response.ok, viaCancel.response.ok,
    `审核入口与 cancelClaim 必须同规,实际 ok=${viaReview.response.ok} / ${viaCancel.response.ok}`,
  );
  assert.equal(
    claimRow(viaReview.stores, viaReview.claimId).status,
    claimRow(viaCancel.stores, viaCancel.claimId).status,
    '两条入口的申请终态必须一致',
  );
  assert.equal(
    postRow(viaReview.stores, viaReview.postId).status,
    postRow(viaCancel.stores, viaCancel.postId).status,
    '两条入口的帖子终态必须一致',
  );

  // 无论哪条入口赢,不变量都必须成立:已取消的申请不得被帖子认作结案申请。
  for (const [label, run] of [['cancelClaim', viaCancel], ['reviewClaim', viaReview]]) {
    const post = postRow(run.stores, run.postId);
    const claim = claimRow(run.stores, run.claimId);
    if (claim.status === 'cancelled') {
      assert.equal(
        post.resolvedClaimId, '',
        `${label}: 申请被取消时帖子不得仍写着由它结案,实际 ${post.resolvedClaimId}`,
      );
      assert.notEqual(post.status, 'resolved', `${label}: 申请被取消时帖子不得停在已结案`);
    } else {
      assert.equal(claim.status, 'completed', `${label}: 未取消就必须补完为结案`);
    }
  }
});

test('审核取消仍然是正常路径：待核验的申请可以由帖主取消', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedPending(db);

  const cancelled = await claims.reviewClaim(db, OWNER, claimId, 'cancelled', '不处理了', { now: NOW + 10 });

  assert.equal(cancelled.ok, true, `待核验申请取消是合法处理: ${cancelled.failureClass} ${cancelled.message}`);
  assert.equal(claimRow(stores, claimId).status, 'cancelled');
  assert.equal(postRow(stores, postId).status, 'open', '没有活跃申请时帖子回到可认领');
});
