/**
 * 阶段二收口 · 写入、重放与核对共用的那一份操作记录（先写红用例，再改实现）。
 *
 * 起点 `5f8056f` 的问题不是「没有记账」，而是**记账没有按操作者绑定结果**，
 * 于是「谁写的这一笔」在不同路径上被同一个字段覆盖掉：
 *
 * 1. **确认记录只留最后一次写入**。`attemptConfirm` 把本侧确认的编号写进
 *    `lastWriteToken`，双方用的都是这一个字段。A 确认（业务行写成、回执与占位标记
 *    都失败）之后 B 再确认，同一个字段被改写成 B 的编号——A 那一笔从此在业务表上
 *    找不到痕迹，`checkWrite` 只能报 `unknown`。而它其实**已经落库**了：
 *    A 那一半的确认时间戳就在库里。
 * 2. **下 `absent` 之前只复读回执与占位，不复读业务表**。核对不是原子的：读完业务表
 *    为空之后，那一笔可能正好落库并清掉占位（且两个记账写入都失败）。此时两次回执
 *    读、两次占位读都为空，按当时的口径就是「确定没写」——而它已经提交了。
 * 3. **「无法确认」留下的占位没有恢复路径**。写入时业务表读失败 → 占位被标成
 *    `abandoned + abandonedCertain: false` → 核对报 `unknown`。读早就恢复了，
 *    业务表也确实没有这一笔，可这个编号仍然永远停在未知：用户既不能重试，
 *    也核对不出结果，只能等 15 分钟残骸窗口过去。
 * 4. **确认入口先占位、后校验**。陌生账号、或拿着别的帖子的申请编号来确认，
 *    都会先往 `lost_found_write_intents` 写一行占位再被拒。被拒的请求不该留下
 *    任何写入痕迹，也不该占用一个编号（用户拿同一串编号正常确认时会被当成重放）。
 *
 * 验收口径（对应本轮要求第 1 条）：
 * - 操作记录按「操作者 / 操作类型 / 目标 / 编号」四元组绑定，后续操作不得覆盖前笔结果；
 * - 已提交的操作不得报 `absent`，也不得因为别人的写入变成 `unknown`；
 * - 暂时无法判断时必须存在可继续核对的恢复路径，读恢复后能收敛成确定结论；
 * - 确认入口先校验参与方与目标，再占位、重放或对账。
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

/** 核对状态；`openid` 必须显式给出——「谁问的」本身就是四元组的一部分。 */
async function stateOf(db, kind, openid, token, target = {}) {
  const checked = await writes.checkWrite(db, openid, { kind, clientToken: token, ...target });
  assert.equal(checked.ok, true, checked.message);
  return checked.data.state;
}

/**
 * 数一次调用里发生了哪些写入。
 *
 * 「被拒的请求不该留下副作用」不能靠「事后 residue 为空」证明：占位是先加后删的，
 * 最终库里一样是空的，可它确实写过。只有把写调用本身数出来，才能断言「一次都没发生」。
 */
function countWrites(db) {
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
        get: () => scoped.get(),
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
        get: () => scoped.get(),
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
    /** 只关心写入记账这两个集合：业务表的读写由其它断言覆盖。 */
    ledgerWrites: () => calls.filter((one) => one.startsWith(INTENTS) || one.startsWith(RECEIPTS)),
    restore: () => { db.collection = original; },
  };
}

// ---------------------------------------------------------------------------
// 1. 改已有行的操作：业务行写成、两个记账写入都失败时仍要能核对
// ---------------------------------------------------------------------------

test('编辑记录：已落库但占位标记与回执都失败时,核对仍报已提交,重放不改写内容', async () => {
  const { db, stores } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const postId = created.data.postId;
  const token = 'update-both-persistence-failed';

  const faults = createFaults(db);
  faults.once({ collection: INTENTS, target: 'doc.update' });
  faults.once({ collection: RECEIPTS, target: 'add' });
  const edited = await posts.updatePost(
    db, OWNER, postId, { title: '改成新标题', version: 1 }, { now: NOW + 10 }, { clientToken: token },
  );
  faults.restore();

  assert.equal(edited.ok, true, `业务行已经写成,这次编辑是成功的: ${edited.failureClass} ${edited.message}`);
  assert.equal(
    await stateOf(db, 'update', OWNER, token, { postId }), 'committed',
    '占位与回执都失败时只剩业务行,核对必须能读它',
  );

  const retried = await posts.updatePost(
    db, OWNER, postId, { title: '第二次尝试改标题', version: 1 }, { now: NOW + 20 }, { clientToken: token },
  );
  assert.equal(retried.ok, true, retried.message);
  assert.equal(retried.data.duplicate, true, '同一编号同目标是重放');
  assert.equal(rows(stores, POSTS)[0].title, '改成新标题', '重放不得改写已落库内容');
  assert.equal(rows(stores, POSTS)[0].version, 2, '重放不得再推一次版本');
});

// ---------------------------------------------------------------------------
// 2. 确认记录必须按操作者绑定,后来的确认不得抹掉前一笔的痕迹
// ---------------------------------------------------------------------------

test('确认记录按操作者绑定：A 确认后 B 确认,不得把 A 的已提交结果变成未知', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const tokenOfOwner = 'confirm-token-owner';
  const tokenOfClaimant = 'confirm-token-claimant';

  // A 那一笔:业务行写成,但占位标记与回执都没落——只剩业务表能回答「写没写」。
  const faults = createFaults(db);
  faults.once({ collection: INTENTS, target: 'doc.update' });
  faults.once({ collection: RECEIPTS, target: 'add' });
  const first = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW }, { clientToken: tokenOfOwner });
  faults.restore();
  assert.equal(first.ok, true, first.message);
  assert.equal(await stateOf(db, 'confirm', OWNER, tokenOfOwner, { postId, claimId }), 'committed');

  // B 接着确认:它会改写业务行上「最后一次写入是谁」的痕迹。
  const second = await claims.confirmHandover(db, CLAIMANT, postId, claimId, { now: NOW + 100 }, { clientToken: tokenOfClaimant });
  assert.equal(second.ok, true, second.message);

  assert.equal(
    await stateOf(db, 'confirm', OWNER, tokenOfOwner, { postId, claimId }), 'committed',
    '后续 B 的确认不得把 A 的已提交结果覆盖成 unknown/absent',
  );
  assert.equal(await stateOf(db, 'confirm', CLAIMANT, tokenOfClaimant, { postId, claimId }), 'committed');

  const row = rows(stores, CLAIMS)[0];
  assert.equal(row.ownerConfirmedAt !== null, true, 'A 的确认时间戳在库里');
  assert.equal(row.claimantConfirmedAt !== null, true, 'B 的确认时间戳在库里');
  assert.notEqual(row.ownerConfirmToken, row.claimantConfirmToken, '两笔确认的编号必须各自留痕');
});

// ---------------------------------------------------------------------------
// 3. 核对期间有写入落库:只能报已提交
// ---------------------------------------------------------------------------

test('核对期间提交：核对途中有写入落库,只能报已提交,不得报确定没写', async () => {
  const { db, stores } = createDb();
  const token = 'check-during-commit';
  const landedId = 'post-landed-during-check';

  const faults = createFaults(db);
  // 第一次读回执（查重）放行;复读回执时,那一笔刚好落库并清掉占位——
  // 而它的两个记账写入都失败了,只剩业务表。
  faults.once({
    collection: RECEIPTS,
    target: 'doc.get',
    skip: 1,
    mode: 'hook',
    act: async ({ run }) => {
      await db.collection(POSTS).add({
        data: {
          _id: landedId, postId: landedId, ownerOpenId: OWNER, clientToken: token, writeKind: 'create',
          type: 'found', category: '钥匙', title: '核对期间落库', description: '', images: [],
          timeRange: { start: '2026-11-24', end: '2026-11-25' }, timeSlot: 'all', locationArea: '一教',
          status: 'open', closeReason: '', version: 1, deleted: false,
          createdAt: NOW, updatedAt: NOW, closedAt: null,
        },
      });
      return run();
    },
  });

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', clientToken: token });
  faults.restore();

  assert.equal(checked.ok, true, checked.message);
  assert.equal(
    checked.data.state, 'committed',
    `核对期间写入已经落地,报 ${checked.data.state} 会让页面解锁一次重复写入`,
  );
  assert.equal(checked.data.postId, landedId, '核对要给出可用的结果摘要');
  assert.equal(rows(stores, POSTS).length, 1);
});

// ---------------------------------------------------------------------------
// 4. 「无法确认」留下的占位必须能随读恢复而收敛
// ---------------------------------------------------------------------------

test('恢复路径：写入时读失败留下的占位,读恢复后必须收敛为「确定没写」并能重试', async () => {
  const { db, stores } = createDb();
  const token = 'intent-abandoned-uncertain';

  const faults = createFaults(db);
  // 抢占位成功后复查回执读失败 → 占位被标成「已放弃 · 无法确认」。
  // 抓住两次:第 2 次给写入时的复查,第 3 次给「故障还在时的那次核对」。
  faults.times({ collection: RECEIPTS, target: 'doc.get', skip: 1 }, 2);
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: token });
  assert.equal(first.ok, false, '无法排除别人已经写完时不得报成功');
  assert.equal(rows(stores, POSTS).length, 0, '业务表确实没有这一笔');

  // 读仍然不通:此时只能报「不确定」,不得解锁重试。
  assert.equal(await stateOf(db, 'create', OWNER, token), 'unknown', '读失败时确实无法判断');
  faults.restore();

  // 读已经恢复:回执、占位、业务表三方都明确为空,就该允许用同一编号重试。
  assert.equal(
    await stateOf(db, 'create', OWNER, token), 'absent',
    '读恢复之后仍报未知,用户既不能重试也核对不出结果',
  );

  const retried = await posts.createPost(db, OWNER, postInput(), { now: NOW + 60_000 }, 'open', { clientToken: token });
  assert.equal(retried.ok, true, `恢复后重试必须能收尾: ${retried.failureClass} ${retried.message}`);
  assert.equal(rows(stores, POSTS).length, 1, `同一编号最多生效一次,实际 ${rows(stores, POSTS).length} 条`);
  assert.equal(await stateOf(db, 'create', OWNER, token), 'committed');
});

// ---------------------------------------------------------------------------
// 5. 确认入口:先校验参与方与目标,再占位
// ---------------------------------------------------------------------------

test('确认入口：陌生账号的确认不得留下任何记账写入,也不得占用编号', async () => {
  const { db, stores } = createDb();
  const { postId, claimId } = await seedAccepted(db);
  const token = 'confirm-token-outsider';

  const counter = countWrites(db);
  const denied = await claims.confirmHandover(db, OUTSIDER, postId, claimId, { now: NOW }, { clientToken: token });
  counter.restore();

  assert.equal(denied.ok, false);
  assert.equal(denied.failureClass, 'forbidden', `旁观者必须被拒,实际 ${denied.failureClass}`);
  assert.deepEqual(
    counter.ledgerWrites(), [],
    `被拒的请求不得碰写入记账集合,实际发生了 ${counter.ledgerWrites().join(', ')}`,
  );
  assert.equal(rows(stores, INTENTS).length, 0);
  assert.equal(rows(stores, RECEIPTS).length, 0);

  // 编号没被占用:本人随后用同一串编号确认仍能正常写入。
  const mine = await claims.confirmHandover(db, OWNER, postId, claimId, { now: NOW + 100 }, { clientToken: token });
  assert.equal(mine.ok, true, `同一编号在本人手里必须是新写入: ${mine.failureClass} ${mine.message}`);
  assert.equal(mine.data.duplicate, undefined, '不得把别人的失败尝试当成本人的重放');
});

test('确认入口：申请与帖子对不上时先判不存在,不得写下任何记账', async () => {
  const { db, stores } = createDb();
  const first = await seedAccepted(db);
  const created = await posts.createPost(db, OWNER, postInput({ title: '另一条帖' }), { now: NOW });
  const otherPostId = created.data.postId;

  const counter = countWrites(db);
  const mismatched = await claims.confirmHandover(
    db, OWNER, otherPostId, first.claimId, { now: NOW }, { clientToken: 'confirm-token-mismatch' },
  );
  counter.restore();

  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.failureClass, 'not_found', `目标不符必须判不存在,实际 ${mismatched.failureClass}`);
  assert.deepEqual(counter.ledgerWrites(), [], '目标不符时一次记账写入都不该发生');
  assert.equal(rows(stores, INTENTS).length, 0);
  assert.equal(rows(stores, RECEIPTS).length, 0);
});
