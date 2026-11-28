/**
 * 阶段二复审修复 · 审核 / 交接页确认 / 我的认领卡片确认接入同一条核对流程
 * （先写红用例，再改实现）。
 *
 * eae28a2 上三处确认只有发布页接了核对流程（`checkAfterPending` + `checkWrite`），
 * 另外三处各写一套，而且都不完整：
 *
 * - **交接页 `confirm()`**（`claim/index.ts`）：`confirmHandover` 不带编号，传输失败只
 *   设一个 `actionError`。用户看到「失物招领服务暂时不可用」，没有核对入口，
 *   再点一次就是新的确认请求——既不知道上一条有没有落库，也没有可核对的编号。
 * - **我的认领卡片 `confirmFromCard()`**（`mine/index.ts`）：同样不带编号，
 *   失败后 `actionError` 一句，重读列表。重读只能告诉你「现在的状态」，
 *   回答不了「我刚才那一次有没有写进去」。
 * - **审核 `doReview()`**（`claim/index.ts`）：带了编号，但编号用完就丢，
 *   传输失败后连编号都没留下，核对无从谈起；重试等于换一个新编号的新操作。
 *
 * 本轮要求（第 3 条）：**勾上同一流程**——三处都要
 *
 * 1. 提交前生成编号并留在页面状态里（重试用同一个）；
 * 2. 传输失败进入 `pending`（结果待核实），锁住重试；
 * 3. 核对走 `checkWrite`，按「已提交 / 明确未提交 / 暂时无法核实」三分支处理；
 * 4. 只有明确未提交才解锁，且沿用原编号；暂时无法核实保留输入与原编号；
 * 5. 核对本身失败同样保持锁定。
 *
 * 保留的既有回归：发布页的同一套流程见 `-write-receipt.test.cjs`，不重复。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadPage, wxStub, renderWxml } = require('./lost-found-page-harness.cjs');

const postOwn = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: true,
};
const postOther = { ...postOwn, isOwner: false, verificationTraits: undefined };

const claimAcceptedNone = {
  claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
  reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
  postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
};

const OK_POST = (post) => ({ ok: true, failureClass: '', message: '', data: { post } });

function claimPage(stub, service) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(postOther),
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'claimant' });
  return page;
}

function ownerClaimPage(stub, service) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(postOwn),
    listClaimsForPost: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  return page;
}

function minePage(stub, service) {
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => ({ ok: true, failureClass: '', message: '', data: { claims: [claimAcceptedNone] } }),
    ...service,
  });
  return page;
}

// ---------------------------------------------------------------------------
// 交接页确认
// ---------------------------------------------------------------------------

test('交接页确认：传输失败进入结果待核实并锁住重试,保留原编号', async () => {
  const stub = wxStub();
  const tokens = [];
  const page = claimPage(stub, {
    confirmHandover: async (postId, claimId, token) => {
      tokens.push(token);
      throw new Error('网络中断');
    },
    newClientToken: () => 'confirm-fixed',
  });
  await page.refresh();
  await page.confirm();

  assert.equal(page.data.failure, 'pending', '传输失败是「结果待核实」,不是普通错误');
  assert.equal(page.data.retryLocked, true, '核对前不许重试');
  assert.equal(page.data.clientToken, 'confirm-fixed', '必须留下可核对的编号');
  assert.deepEqual(tokens, ['confirm-fixed'], '确认请求必须带编号');
});

test('交接页确认：核对报不明时保持锁定并保留输入与原编号', async () => {
  const stub = wxStub();
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'unknown' } }),
    newClientToken: () => 'confirm-unknown',
  });
  await page.refresh();
  await page.confirm();
  await page.checkAfterPending();

  assert.equal(page.data.retryLocked, true, '暂时无法核实不得解锁');
  assert.equal(page.data.failure, 'pending');
  assert.equal(page.data.clientToken, 'confirm-unknown', '原编号要留着,重试仍用它');
});

test('交接页确认：核对本身失败时同样保持锁定', async () => {
  const stub = wxStub();
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => { throw new Error('核对也失败了'); },
  });
  await page.refresh();
  await page.confirm();
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, true, '核对失败说明结果仍不明');
  assert.equal(page.data.failure, 'pending');
});

test('交接页确认：只有核对明确未提交才解锁,并且沿用同一编号重试', async () => {
  const stub = wxStub();
  const tokens = [];
  let attempt = 0;
  const page = claimPage(stub, {
    confirmHandover: async (postId, claimId, token) => {
      tokens.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { claim: { ...claimAcceptedNone, claimantConfirmedAt: 9 } } };
    },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    newClientToken: () => 'confirm-reuse',
  });
  await page.refresh();
  await page.confirm();
  assert.equal(page.data.retryLocked, true);
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false, '明确未提交才解锁');
  await page.confirm();
  assert.deepEqual(tokens, ['confirm-reuse', 'confirm-reuse'], '重试必须沿用同一编号');
});

test('交接页确认：核对报已提交时不重复确认,但锁要放开给后续操作', async () => {
  const stub = wxStub();
  let confirmedAt = null;
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'committed', claimId: 'claim-1' } }),
    // 核对之后重读:这一笔已经落库,申请变成「本侧已确认」。
    getMyClaims: async () => ({
      ok: true, failureClass: '', message: '',
      data: { claims: [{ ...claimAcceptedNone, claimantConfirmedAt: 9 }] },
    }),
  });
  await page.refresh();
  await page.confirm();
  await page.checkAfterPending();

  assert.equal(page.data.failure, '', '已提交就不再是待核实');
  assert.equal(page.data.clientToken, '', '已确认的编号要丢掉');
  // 这一条的前提在本轮改了:旧断言要求 `retryLocked` 留在 true,那正好是第 3 条缺陷
  // （已完成的操作把后续合法操作一起锁死）。锁放开之后,「不许再确认一次」由
  // 重读后的状态保证——申请已经带本侧确认时间,`handoverAction` 变成 readonly。
  assert.equal(page.data.retryLocked, false, '结果清楚了就必须释放锁,否则后续合法操作全被挡住');
  assert.equal(page.data.myClaim.claimantConfirmedAt, 9, '重读要把已落库的确认带回来');
  assert.equal(page.data.handoverAction, 'readonly', '本侧已确认时不能再确认一次');
});

test('交接页确认：核对按「账号/类型/目标/编号」四元组发起', async () => {
  const stub = wxStub();
  const asked = [];
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async (input) => {
      asked.push(input);
      return { ok: true, failureClass: '', message: '', data: { state: 'unknown' } };
    },
    newClientToken: () => 'confirm-quad',
  });
  await page.refresh();
  await page.confirm();
  await page.checkAfterPending();
  // 逐字段比对而不是 deepEqual:页面在 vm 领域里跑,它构造的对象原型来自那个领域,
  // deepEqual 会因「结构相同但原型不同」判不等——高频噪声,不是被测行为。
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, 'confirm');
  assert.equal(asked[0].clientToken, 'confirm-quad');
  assert.equal(asked[0].postId, 'post-1');
  assert.equal(asked[0].claimId, 'claim-1');
});

// ---------------------------------------------------------------------------
// 我的认领卡片确认
// ---------------------------------------------------------------------------

test('我的认领卡片确认：传输失败进入结果待核实并锁住,保留编号', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'card-fixed',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });

  assert.equal(page.data.cardPending.claimId, 'claim-1', '要记住是哪一条卡片的确认待核实');
  assert.equal(page.data.cardPending.retryLocked, true, '核对前不许重试');
  assert.equal(page.data.cardPending.clientToken, 'card-fixed');
});

test('我的认领卡片确认：核对报不明时保持锁定', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'unknown' } }),
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  await page.checkAfterPending();

  assert.equal(page.data.cardPending.retryLocked, true, '暂时无法核实不得解锁');
});

test('我的认领卡片确认：明确未提交才解锁并沿用编号', async () => {
  const stub = wxStub();
  const tokens = [];
  let attempt = 0;
  const page = minePage(stub, {
    confirmHandover: async (postId, claimId, token) => {
      tokens.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { claim: claimAcceptedNone } };
    },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    newClientToken: () => 'card-reuse',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  await page.checkAfterPending();
  assert.equal(page.data.cardPending.retryLocked, false, '明确未提交才解锁');
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.deepEqual(tokens, ['card-reuse', 'card-reuse'], '重试必须沿用同一编号');
});

test('我的认领卡片确认：成功后丢弃编号', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async () => ({ ok: true, failureClass: '', message: '', data: { claim: claimAcceptedNone } }),
    newClientToken: () => 'card-ok',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.equal(page.data.cardPending.clientToken, '', '成功后必须丢弃编号,否则下一次确认会被当重放');
});

// ---------------------------------------------------------------------------
// 审核
// ---------------------------------------------------------------------------

test('审核：传输失败进入结果待核实并锁住,保留原编号', async () => {
  const stub = wxStub();
  const page = ownerClaimPage(stub, {
    reviewClaim: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'review-fixed',
  });
  await page.refresh();
  await page.doReview('claim-1', 'accepted', '');
  assert.equal(page.data.failure, 'pending');
  assert.equal(page.data.retryLocked, true);
  assert.equal(page.data.clientToken, 'review-fixed');
});

test('审核：核对报不明时保持锁定', async () => {
  const stub = wxStub();
  const page = ownerClaimPage(stub, {
    reviewClaim: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'unknown' } }),
  });
  await page.refresh();
  await page.doReview('claim-1', 'accepted', '');
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, true);
});

test('审核：明确未提交才解锁并沿用同一编号', async () => {
  const stub = wxStub();
  const tokens = [];
  let attempt = 0;
  const page = ownerClaimPage(stub, {
    reviewClaim: async (claimId, toStatus, note, token) => {
      tokens.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { claim: claimAcceptedNone } };
    },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    newClientToken: () => 'review-reuse',
  });
  await page.refresh();
  await page.doReview('claim-1', 'accepted', '');
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false);
  await page.doReview('claim-1', 'accepted', '');
  assert.deepEqual(tokens, ['review-reuse', 'review-reuse'], '重试必须沿用同一编号');
});

test('审核：核对按 review 类型 + 申请编号发起', async () => {
  const stub = wxStub();
  const asked = [];
  const page = ownerClaimPage(stub, {
    reviewClaim: async () => { throw new Error('网络中断'); },
    checkWrite: async (input) => {
      asked.push(input);
      return { ok: true, failureClass: '', message: '', data: { state: 'unknown' } };
    },
    newClientToken: () => 'review-quad',
  });
  await page.refresh();
  await page.doReview('claim-1', 'accepted', '');
  await page.checkAfterPending();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, 'review');
  assert.equal(asked[0].claimId, 'claim-1');
  assert.equal(asked[0].clientToken, 'review-quad');
});

// ---------------------------------------------------------------------------
// 渲染：待核实态必须给出核对入口
// ---------------------------------------------------------------------------

test('交接页渲染：结果待核实时有核对按钮,没有可点的确认按钮', async () => {
  const rendered = renderWxml('lost-found/claim', {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: postOther, claims: [], myClaim: claimAcceptedNone,
    handoverAction: 'confirm', evidence: '', relation: '', submitting: false, confirming: false,
    loading: false, error: '', actionError: '', claimStatusLabel: '已通过', postStatusLabel: '待核验',
    claimStatusLabelOf: {}, failure: 'pending', retryLocked: true, clientToken: 'tok', gateBlocked: false, gateMessage: '',
    reviewNote: '',
  });
  const handlers = rendered.filter((node) => node.handler !== '').map((node) => node.handler);
  assert.ok(handlers.includes('checkAfterPending'), `待核实时要有核对入口,实际 handler: ${handlers.join(',')}`);

  const confirmButtons = rendered.filter((node) => node.handler === 'confirm' && node.name === 'button');
  assert.equal(confirmButtons.length, 0, '待核实态不得留下可点的确认按钮');
});

test('交接页渲染：锁定态下核对按钮是禁用的', async () => {
  const rendered = renderWxml('lost-found/claim', {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: postOther, claims: [], myClaim: claimAcceptedNone,
    handoverAction: 'confirm', evidence: '', relation: '', submitting: false, confirming: false,
    loading: false, error: '', actionError: '', claimStatusLabel: '已通过', postStatusLabel: '待核验',
    claimStatusLabelOf: {}, failure: 'pending', retryLocked: true, clientToken: 'tok', gateBlocked: false, gateMessage: '',
    reviewNote: '',
  });
  const check = rendered.find((node) => node.handler === 'checkAfterPending');
  assert.ok(check !== undefined, '要有核对入口');
  assert.equal(String(check.attributes.disabled ?? '').includes('false'), false, '核对进行中不得可重复点');
});

test('我的认领渲染：卡片待核实时给出核对入口', async () => {
  const rendered = renderWxml('lost-found/mine', {
    tab: 'claims', posts: [], claims: [claimAcceptedNone], loading: false, error: '', actionError: '',
    statusLabelOf: {}, typeLabelOf: {}, claimStatusLabelOf: {},
    handoverOf: { 'claim-1': 'confirm' }, confirming: '',
    cardPending: { claimId: 'claim-1', postId: 'post-1', clientToken: 'tok', retryLocked: true },
    gateBlocked: false, gateMessage: '',
  });
  const handlers = rendered.filter((node) => node.handler !== '').map((node) => node.handler);
  assert.ok(handlers.includes('checkAfterPending'), `卡片待核实时要有核对入口,实际 handler: ${handlers.join(',')}`);
});
