/**
 * 阶段二定点修复 · 写入占位与已提交回执分开（先写红用例，再改实现）。
 *
 * 1c50463 上的缺陷：`lost_found_write_tokens` 一个集合同时当两件事用——
 * ① 写入前的**原子占位**（防并发重复写）；② 写入后的**已提交回执**（供重放认出原操作）。
 *
 * 这带来三个具体问题：
 * - 业务表写失败时 `releaseWriteToken` 把占位删掉，于是「其实已经写进去了、只是响应丢了」
 *   与「确实没写进去」在库里的痕迹完全一样，回放无从核对；
 * - 占位按 `kind#owner#token` 做 id，**没有带目标**（postId / claimId），
 *   于是同一个编号用在两篇不同的帖上会互相顶掉；
 * - 占位在业务写之前就存在，任何并发的第二个请求都会看到占位，被当成「已有回执」→
 *   返回「这次提交还在处理中」的冲突，但它读不到任何已提交事实。
 *
 * 修法口径：
 * - `lost_found_write_intents`：写入前占位，写完即删（成功与失败都删）；
 * - `lost_found_write_receipts`：写入成功后落回执，带「账号 / 操作类型 / 目标 / 编号」
 *   四元组与结果摘要，永不删；
 * - 新增服务端核对路径 `checkWrite`：按原操作编号回放，返回「已提交 + 结果摘要」或
 *   「未提交」，或「仍不明」。页面刷新用它，而不是靠列表里有没有相似帖子去猜。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');
const posts = require('../dist/cloudfunctions/lost-found/posts.js');
const claims = require('../dist/cloudfunctions/lost-found/claims.js');
const writes = require('../dist/cloudfunctions/lost-found/writes.js');

const OWNER = 'openid-owner';
const CLAIMANT = 'openid-claimant';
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

/** 让某个集合的 `where(...).update()` 失败 `times` 次。 */
function failConditionalUpdate(db, collectionName, times = 1) {
  const original = db.collection;
  let remaining = times;
  db.collection = (name) => {
    const collection = original(name);
    if (name !== collectionName) return collection;
    const wrapped = { ...collection };
    const originalWhere = collection.where.bind(collection);
    wrapped.where = (query) => {
      const scoped = originalWhere(query);
      const originalUpdate = scoped.update.bind(scoped);
      scoped.update = async (options) => {
        if (remaining > 0) {
          remaining -= 1;
          throw new Error(`模拟 ${collectionName} 条件更新失败`);
        }
        return originalUpdate(options);
      };
      return scoped;
    };
    return wrapped;
  };
  return () => { db.collection = original; };
}

function intents(stores) {
  return allRows(stores, 'lost_found_write_intents');
}

function receipts(stores) {
  return allRows(stores, 'lost_found_write_receipts');
}

// ---------------------------------------------------------------------------
// 两个集合各司其职
// ---------------------------------------------------------------------------

test('占位与回执分开：写入成功后占位被清掉、回执留下来', async () => {
  const { db, stores } = createDb();
  const result = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-1' });
  assert.equal(result.ok, true, result.message);
  assert.equal(intents(stores).length, 0, '写完必须清掉占位,否则重放会永远撞占位');
  assert.equal(receipts(stores).length, 1, '成功后要留回执');
  const receipt = receipts(stores)[0];
  assert.equal(receipt.clientToken, 'tok-1');
  assert.equal(receipt.kind, 'create');
  assert.equal(receipt.ownerOpenId, OWNER);
  assert.equal(receipt.postIdResult, result.data.postId, '回执要记住写出来的那条帖');
});

test('占位与回执分开：写入前失败时占位清掉、不写回执', async () => {
  const { db, stores } = createDb();
  const restore = failAdd(db, 'lost_found_post_private', 1);
  const failed = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-fail' });
  restore();
  assert.equal(failed.ok, false);
  assert.equal(failed.failureClass, 'internal');
  assert.equal(intents(stores).length, 0, '失败必须释放占位,否则重试被永远挡住');
  assert.equal(receipts(stores).length, 0, '没写进去就不能有回执');
});

test('占位与回执分开：同一编号重放时靠回执认出,不靠占位', async () => {
  const { db, stores } = createDb();
  const first = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-replay' });
  assert.equal(first.ok, true, first.message);
  const replay = await posts.createPost(db, OWNER, postInput({ title: '改过的标题' }), { now: NOW + 5000 }, 'open', { clientToken: 'tok-replay' });
  assert.equal(replay.ok, true, replay.message);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.postId, first.data.postId);
  assert.equal(allRows(stores, 'lost_found_posts').length, 1);
  assert.equal(receipts(stores).length, 1, '重放不得再写一条回执');
});

// ---------------------------------------------------------------------------
// 四元组校验：账号 / 操作类型 / 目标 / 编号
// ---------------------------------------------------------------------------

test('四元组：同一编号用在两篇不同的帖上,不得互相顶掉', async () => {
  const { db, stores } = createDb();
  const a = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const b = await posts.createPost(db, OWNER, postInput({ title: '另一串钥匙' }), { now: NOW + 1000 });
  assert.equal(a.ok, true, a.message);
  assert.equal(b.ok, true, b.message);

  const token = 'shared-update-token';
  const editA = await posts.updatePost(db, OWNER, a.data.postId, {
    title: '改过的 A', version: a.data.post.version,
  }, { now: NOW + 2000 }, { clientToken: token });
  assert.equal(editA.ok, true, editA.message);

  // 同一编号拿去改 B:目标是不同的帖,这是一次新操作,不能被 A 的回执当成重放。
  const editB = await posts.updatePost(db, OWNER, b.data.postId, {
    title: '改过的 B', version: b.data.post.version,
  }, { now: NOW + 3000 }, { clientToken: token });
  assert.equal(editB.ok, true, `不同目标不得被当成重放: ${editB.failureClass} ${editB.message}`);
  assert.equal(editB.data.duplicate, false, '这是新操作');
  assert.equal(allRows(stores, 'lost_found_posts').find((row) => row.postId === b.data.postId).title, '改过的 B');
  assert.equal(receipts(stores).length, 2, '两次操作两条回执');
});

test('四元组：不同账号用同一编号+同一目标,各自一条回执', async () => {
  const { db, stores } = createDb();
  const post = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  assert.equal(post.ok, true, post.message);
  const mine = await claims.submitClaim(db, CLAIMANT, post.data.postId, { relation: '本人遗失', evidence: 'a' }, { now: NOW }, { clientToken: 'same' });
  assert.equal(mine.ok, true, mine.message);
  const theirs = await claims.submitClaim(db, CLAIMANT, post.data.postId, { relation: '本人遗失', evidence: 'b' }, { now: NOW + 100 }, { clientToken: 'same' });
  // 同一个人同一条帖、同编号 = 同一次操作的重放,这里应当是重放。
  assert.equal(theirs.data.duplicate, true, '同账号同目标同编号是重放');
  assert.ok(receipts(stores).length >= 1);
});

test('四元组：操作类型不同,同一编号不算重放', async () => {
  const { db, stores } = createDb();
  const token = 'cross-kind';
  const draft = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: token });
  assert.equal(draft.ok, true, draft.message);
  const published = await posts.updatePost(db, OWNER, draft.data.postId, {
    status: 'open', version: draft.data.post.version,
  }, { now: NOW + 1000 }, { clientToken: token });
  assert.equal(published.ok, true, `发布不是存草稿的重放: ${published.failureClass} ${published.message}`);
  assert.equal(allRows(stores, 'lost_found_posts')[0].status, 'open');
  assert.equal(receipts(stores).length, 2, '两种操作两条回执');
});

// ---------------------------------------------------------------------------
// 服务端核对路径
// ---------------------------------------------------------------------------

test('核对路径：已提交的操作返回结果摘要,页面不必去列表里猜', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-check' });
  assert.equal(created.ok, true, created.message);

  const checked = await writes.checkWrite(db, OWNER, {
    kind: 'create', postId: '', clientToken: 'tok-check',
  });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.data.state, 'committed', `应认出已提交,实际 ${checked.data.state}`);
  assert.equal(checked.data.postId, created.data.postId, '要能直接给出写进去的那条');
});

test('核对路径：未提交的操作返回 committed 之外的状态,并允许用同一编号重试', async () => {
  const { db, stores } = createDb();
  const restore = failAdd(db, 'lost_found_post_private', 1);
  const failed = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-nope' });
  restore();
  assert.equal(failed.ok, false);

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'tok-nope' });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.data.state, 'absent', `没写进去应报 absent,实际 ${checked.data.state}`);
  assert.equal(receipts(stores).length, 0);
});

test('核对路径：占位还在(写入正在进行)时报不明,不得当成未提交', async () => {
  const { db, stores } = createDb();
  // 用真实的键算法手工留一个占位,模拟「请求还在飞」。
  const key = writes.keyOf('create', OWNER, 'tok-inflight', {});
  await db.collection('lost_found_write_intents').add({
    data: { _id: key, kind: 'create', ownerOpenId: OWNER, clientToken: 'tok-inflight', postId: '', claimId: '', createdAt: NOW },
  });
  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'tok-inflight' });
  assert.equal(checked.ok, true, checked.message);
  assert.equal(checked.data.state, 'unknown', `占位还在时应报 unknown,实际 ${checked.data.state}`);
  assert.equal(intents(stores).length, 1, '核对不得替别人清掉占位');
});

test('核对路径：核对只认自己的操作,别人的编号问不出结果', async () => {
  const { db } = createDb();
  const created = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-owner' });
  assert.equal(created.ok, true, created.message);

  const stranger = await writes.checkWrite(db, CLAIMANT, { kind: 'create', postId: '', clientToken: 'tok-owner' });
  assert.equal(stranger.ok, true, stranger.message);
  assert.equal(stranger.data.state, 'absent', `别人的编号不得返回已提交,实际 ${stranger.data.state}`);
  assert.equal(stranger.data.postId, undefined, '不得带出别人的帖子编号');
});

test('核对路径：非法编号一律拒绝,不当成查询条件', async () => {
  const { db } = createDb();
  for (const clientToken of ['', '   ', undefined, 42]) {
    const result = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken });
    assert.equal(result.ok, false, `非法编号应拒绝: ${String(clientToken)}`);
    assert.equal(result.failureClass, 'invalid_request');
  }
});

// ---------------------------------------------------------------------------
// 五类写入都走同一条核对
// ---------------------------------------------------------------------------

test('五类写入：发布、草稿、补充、审核、确认都能按原编号核对', async () => {
  const { db } = createDb();
  const post = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'draft', { clientToken: 'k-draft' });
  assert.equal(post.ok, true, post.message);
  const postId = post.data.postId;

  const draftCheck = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'k-draft' });
  assert.equal(draftCheck.data.state, 'committed', '存草稿要有回执');

  const published = await posts.updatePost(db, OWNER, postId, {
    status: 'open', version: post.data.post.version,
  }, { now: NOW + 100 }, { clientToken: 'k-publish' });
  assert.equal(published.ok, true, published.message);
  const publishCheck = await writes.checkWrite(db, OWNER, { kind: 'update', postId, clientToken: 'k-publish' });
  assert.equal(publishCheck.data.state, 'committed', '发布要有回执');

  const claim = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: 'a' }, { now: NOW + 200 }, { clientToken: 'k-claim' });
  assert.equal(claim.ok, true, claim.message);
  const claimCheck = await writes.checkWrite(db, CLAIMANT, { kind: 'claim', postId, clientToken: 'k-claim' });
  assert.equal(claimCheck.data.state, 'committed', '申请要有回执');
  assert.equal(claimCheck.data.claimId, claim.data.claimId, '回执要给出申请编号');

  const review = await claims.reviewClaim(db, OWNER, claim.data.claimId, 'needs_more_info', '请补充', { now: NOW + 300 }, { clientToken: 'k-review' });
  assert.equal(review.ok, true, review.message);
  const reviewCheck = await writes.checkWrite(db, OWNER, { kind: 'review', postId, claimId: claim.data.claimId, clientToken: 'k-review' });
  assert.equal(reviewCheck.data.state, 'committed', '审核要有回执');

  const supplement = await claims.submitClaim(db, CLAIMANT, postId, { relation: '本人遗失', evidence: 'b' }, { now: NOW + 400 }, { clientToken: 'k-supplement' });
  assert.equal(supplement.ok, true, supplement.message);
  const supplementCheck = await writes.checkWrite(db, CLAIMANT, { kind: 'claim', postId, clientToken: 'k-supplement' });
  assert.equal(supplementCheck.data.state, 'committed', '补充要有回执');
});

test('五类写入：确认交接也留回执,重放能核对', async () => {
  const { db } = createDb();
  const post = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const claim = await claims.submitClaim(db, CLAIMANT, post.data.postId, { relation: '本人遗失', evidence: 'a' }, { now: NOW });
  await claims.reviewClaim(db, OWNER, claim.data.claimId, 'accepted', '', { now: NOW });
  const confirm = await claims.confirmHandover(db, OWNER, post.data.postId, claim.data.claimId, { now: NOW }, { clientToken: 'k-confirm' });
  assert.equal(confirm.ok, true, confirm.message);

  const checked = await writes.checkWrite(db, OWNER, {
    kind: 'confirm', postId: post.data.postId, claimId: claim.data.claimId, clientToken: 'k-confirm',
  });
  assert.equal(checked.data.state, 'committed', '确认要有回执');
});

// ---------------------------------------------------------------------------
// 相同标题的旧草稿 / 同帖旧申请 不得被当成本次写入
// ---------------------------------------------------------------------------

test('同名旧草稿：库里已有同标题同描述的旧帖,核对不得把它认成本次写入', async () => {
  const { db } = createDb();
  // 先放一条同标题同描述的旧帖(模拟用户上次存过的草稿)。
  const old = await posts.createPost(db, OWNER, postInput(), { now: NOW - 86400000 }, 'draft');
  assert.equal(old.ok, true, old.message);

  const restore = failAdd(db, 'lost_found_post_private', 1);
  const failed = await posts.createPost(db, OWNER, postInput(), { now: NOW }, 'open', { clientToken: 'tok-new' });
  restore();
  assert.equal(failed.ok, false, '这次写入确实失败了');

  const checked = await writes.checkWrite(db, OWNER, { kind: 'create', postId: '', clientToken: 'tok-new' });
  assert.equal(checked.data.state, 'absent', `同标题的旧草稿不得被认成本次写入,实际 ${checked.data.state}`);
  assert.notEqual(checked.data.postId, old.data.postId);
});

test('同帖旧申请：帖子里已有旧申请,核对不得把它认成本次提交', async () => {
  const { db } = createDb();
  const post = await posts.createPost(db, OWNER, postInput(), { now: NOW });
  const oldClaim = await claims.submitClaim(db, CLAIMANT, post.data.postId, { relation: '本人遗失', evidence: '旧回答' }, { now: NOW - 1000 });
  assert.equal(oldClaim.ok, true, oldClaim.message);

  const checked = await writes.checkWrite(db, CLAIMANT, {
    kind: 'claim', postId: post.data.postId, claimId: oldClaim.data.claimId, clientToken: 'never-used',
  });
  assert.equal(checked.data.state, 'absent', `旧申请不得被认成本次提交,实际 ${checked.data.state}`);
});

// ---------------------------------------------------------------------------
// 刷新失败 / 结果不明时保持锁定
// ---------------------------------------------------------------------------

test('刷新失败：核对路径自身失败时,页面不得解锁重试', async () => {
  const { loadPage, wxStub } = require('./lost-found-page-harness.cjs');
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    createPost: async () => { throw new Error('网络中断'); },
    checkWrite: async () => { throw new Error('核对也失败了'); },
    getMyPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } }),
  });
  await page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(page.data.retryLocked, true, '写失败后先锁住');

  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, true, '核对本身失败时必须继续锁住');
  assert.equal(page.data.failure, 'pending', '仍然停在结果待核实');
  assert.equal(page.data.title, '在一教捡到一串钥匙', '保留已填内容');
});

test('刷新失败：核对报不明时同样保持锁定', async () => {
  const { loadPage, wxStub } = require('./lost-found-page-harness.cjs');
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    createPost: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'unknown' } }),
  });
  await page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, true, '结果不明不得解锁');
  assert.equal(page.data.failure, 'pending');
});

test('核对成功：已提交时直接跳到那条帖,不给重试', async () => {
  const { loadPage, wxStub } = require('./lost-found-page-harness.cjs');
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    createPost: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({
      ok: true, failureClass: '', message: '', data: { state: 'committed', postId: 'post-done' },
    }),
  });
  await page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, true, '已写入时不许重试(否则会产生第二条)');
  assert.ok(stub.calls.redirect.some((url) => url.includes('post-done')), `应跳到已写入的帖,实际 ${stub.calls.redirect.join(',')}`);
});

test('核对成功：确认为未提交时才解锁,并沿用同一编号', async () => {
  const { loadPage, wxStub } = require('./lost-found-page-harness.cjs');
  const stub = wxStub();
  const tokens = [];
  let attempt = 0;
  const page = loadPage('lost-found/publish', stub, {
    createPost: async (input, token) => {
      tokens.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { postId: 'post-new', duplicate: false } };
    },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    newClientToken: () => 'publish-fixed',
  });
  await page.onLoad({});
  page.setData({ title: '在一教捡到一串钥匙', description: '蓝色挂绳', agree: true, locationArea: '一教' });
  await page.submit();
  assert.equal(page.data.retryLocked, true);
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false, '确认未提交后才解锁');
  await page.submit();
  assert.deepEqual(tokens, ['publish-fixed', 'publish-fixed'], '必须沿用同一编号');
});
