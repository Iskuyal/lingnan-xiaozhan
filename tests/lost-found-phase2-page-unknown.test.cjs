/**
 * 阶段二收口 · 页面保留原操作并可点击核对（先写红用例，再改实现）。
 *
 * 设计 25 屏定的是：失败态 A「结果待核实」下，**先刷新、保留已填内容、锁住重新提交**，
 * 而且「刷新是唯一判据来源」——所以核对必须针对**原来那一次操作**，
 * 后续合法操作不因此被挡住。
 *
 * 起点 `5f8056f` 的三处偏差：
 *
 * 1. **两条审核响应逆序到达时，后回来的旧响应把页面状态改错**。审核没有序号，
 *    先发的「要求补充」后回来，就会把已经写好的「通过」覆盖成 `needs_more_info`，
 *    卡片与弹窗显示的状态与库里的相反。
 * 2. **发布待核实时点「存草稿」会另起一次操作**。`saveDraft` 不检查 `failure === 'pending'`，
 *    于是「上一次发布结果还不知道」的页面上，用户一点存草稿就发出第二次写入，
 *    并把待核对的编号冲掉——原来那一次从此无法核对。
 * 3. **服务端处理中的响应被当成普通失败**。`conflict` 会同时被用在「写入前拒绝」
 *    与「这次还在处理、请核对」两种含义上，页面把后者也渲染成「未提交 · 需修改」，
 *    用户于是改完直接重交——正好撞上服务端还在跑的那一次。
 *
 * 验收口径（对应本轮要求第 3 条）：
 * - 服务端能明确表达「结果未知」，页面据此进「结果待核实」；
 * - 各页面保留该次操作的编号、目标与输入，并提供可点击的只读核对；
 * - 核对针对原操作，后续合法操作仍可正常进行。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadPage, wxStub, renderWxml, readWxml, dataBindings } = require('./lost-found-page-harness.cjs');

const postOwn = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  timeSlot: 'all', locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: true,
};

function claim(overrides = {}) {
  return {
    claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
    reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
    postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
    ...overrides,
  };
}

const OK_POST = (post) => ({ ok: true, failureClass: '', message: '', data: { post } });
const OK_CLAIMS = (claims) => ({ ok: true, failureClass: '', message: '', data: { claims } });

function ownerPage(stub, service, claims = [claim()]) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(postOwn),
    listClaimsForPost: async () => OK_CLAIMS(claims),
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  return page;
}

function publishPage(stub, service) {
  const page = loadPage('lost-found/publish', stub, {
    getMyPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } }),
    ...service,
  });
  page.onLoad({});
  return page;
}

function datasetFor(row, values) {
  const dataset = {};
  for (const name of row.dataAttributes) {
    const key = name.toLowerCase().slice('data-'.length).split('-')
      .reduce((acc, part, index) => (index === 0 ? part : acc + part.charAt(0).toUpperCase() + part.slice(1)), '');
    dataset[key] = values[name] ?? values[name.replace('data-', '')] ?? '';
  }
  return dataset;
}

// ---------------------------------------------------------------------------
// 1. 两条审核响应逆序到达
// ---------------------------------------------------------------------------

test('审核响应逆序：先发的「要求补充」后带着错误回来,不得覆盖已经落位的「通过」', async () => {
  const stub = wxStub();
  const deferred = [];
  const page = ownerPage(stub, {
    reviewClaim: (claimId, toStatus) => new Promise((resolve) => {
      deferred.push({ claimId, toStatus, resolve });
    }),
    newClientToken: () => `review-${deferred.length + 1}`,
  }, [claim({ claimId: 'claim-1', status: 'pending' }), claim({ claimId: 'claim-2', status: 'pending' })]);
  await page.refresh();

  // 两次审核几乎同时发出:先「要求补充 claim-1」,再「通过 claim-2」。
  const first = page.doReview('claim-1', 'needs_more_info', '请补充细节');
  const second = page.doReview('claim-2', 'accepted', '');
  assert.equal(deferred.length, 2, `两次审核都要真的发出,实际 ${deferred.length} 次`);

  // 后发的先回来:通过成功,页面落位。
  deferred[1].resolve({ ok: true, failureClass: '', message: '', data: { claim: claim({ claimId: 'claim-2', status: 'accepted' }) } });
  await second;
  await new Promise((resolve) => setImmediate(resolve));

  // 先发的后回来,而且是一次失败（服务端处理时那条申请已被别处改过）。
  deferred[0].resolve({ ok: false, failureClass: 'conflict', message: '申请状态已变化，请刷新后重试', data: {} });
  await first;
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(
    page.data.failure, '',
    `旧响应不得把页面标成失败,实际 failure=${page.data.failure}（${page.data.actionError}）`,
  );
  assert.equal(page.data.actionError, '', `旧响应不得写入错误文案,实际「${page.data.actionError}」`);
  assert.equal(page.data.clientToken, '', '旧响应不得把已用掉的编号塞回页面状态');
  assert.equal(page.data.pendingKind, '', '旧响应不得重新立起一个待核对操作');
});

// ---------------------------------------------------------------------------
// 2. 发布待核实时点「存草稿」
// ---------------------------------------------------------------------------

test('发布待核实时存草稿：不得另起一次写入,也不得冲掉待核对的编号', async () => {
  const stub = wxStub();
  const writes = [];
  const page = publishPage(stub, {
    createPost: async (input, token) => {
      writes.push(token);
      if (writes.length === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { postId: 'post-2', duplicate: false } };
    },
    newClientToken: (prefix) => `${prefix}-${writes.length + 1}`,
  });
  page.onTitle({ detail: { value: '一串钥匙' } });
  page.onDescription({ detail: { value: '蓝色挂绳' } });
  page.onAgree();

  await page.submit();
  assert.equal(page.data.failure, 'pending', '前置条件:发布已进入结果待核实');
  const pending = page.data.clientToken;
  assert.notEqual(pending, '');

  await page.saveDraft();

  assert.equal(writes.length, 1, `待核实期间不得发出第二次写入,实际 ${writes.length} 次`);
  assert.equal(page.data.clientToken, pending, '待核对的编号不得被冲掉');
  assert.equal(page.data.failure, 'pending', '仍应停在结果待核实');
  assert.equal(page.data.retryLocked, true, '锁必须保持');
  assert.equal(page.data.description, '蓝色挂绳', '已填内容必须保留');
});

test('发布待核实时存草稿：提示指向核对,而不是假装存好了', async () => {
  const stub = wxStub();
  const page = publishPage(stub, {
    createPost: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'draft-pending',
  });
  page.onTitle({ detail: { value: '一串钥匙' } });
  page.onDescription({ detail: { value: '蓝色挂绳' } });
  page.onAgree();
  await page.submit();

  await page.saveDraft();
  assert.equal(
    stub.calls.toast.includes('草稿已保存'), false,
    '结果未确定时不得提示「草稿已保存」——那会让人以为这一次已经写进去了',
  );
  assert.ok(
    page.data.error.includes('核对') || page.data.actionError.includes('核对'),
    `提示要指向核对,实际「${page.data.error}${page.data.actionError}」`,
  );

  const rendered = renderWxml('lost-found/publish', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '待核实态必须渲染核对入口');
});

// ---------------------------------------------------------------------------
// 3. 确认收到服务端「处理中」响应
// ---------------------------------------------------------------------------

test('服务端处理中：确认入口收到 conflict 时进结果待核实,不得当成未提交', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST({ ...postOwn, isOwner: false, verificationTraits: undefined }),
    getMyClaims: async () => OK_CLAIMS([claim()]),
    confirmHandover: async () => ({
      ok: false,
      failureClass: 'conflict',
      message: '这次确认还在进行中，请稍后刷新核对',
      data: { state: 'unknown' },
    }),
    newClientToken: () => 'confirm-inflight',
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'claimant' });
  await page.refresh();
  await page.confirm();

  assert.equal(
    page.data.failure, 'pending',
    `服务端说「还在处理中」时结果是未知,不能当成未提交,实际 failure=${page.data.failure}`,
  );
  assert.equal(page.data.retryLocked, true, '结果未知时不得解锁重试');
  assert.equal(page.data.clientToken, 'confirm-inflight', '保留原编号以便核对');

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '必须给出核对入口');
  assert.equal(
    rendered.filter((node) => node.handler === 'confirm').length, 0,
    '结果未知时不得留下可点的确认按钮',
  );
});

test('服务端处理中：提交核验收到 conflict 时同样进结果待核实', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST({ ...postOwn, isOwner: false, verificationTraits: undefined }),
    getMyClaims: async () => OK_CLAIMS([]),
    submitClaim: async () => ({
      ok: false,
      failureClass: 'conflict',
      message: '这次提交还在处理中，请稍后刷新核对',
      data: { state: 'unknown' },
    }),
    newClientToken: () => 'claim-inflight',
  });
  page.onLoad({ postId: 'post-1', role: 'claimant' });
  await page.refresh();
  page.onRelation({ detail: { value: '本人遗失' } });
  page.onEvidence({ detail: { value: '挂绳内侧写着两个字' } });
  await page.submit();

  assert.equal(page.data.failure, 'pending', `处理中要按未知处理,实际 ${page.data.failure}`);
  assert.equal(page.data.retryLocked, true);
  assert.equal(page.data.clientToken, 'claim-inflight');
  assert.equal(page.data.evidence, '挂绳内侧写着两个字', '已填内容必须保留');
});

test('服务端处理中：我的发布里的确认同样保留原编号并可核对', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => OK_CLAIMS([claim({ ownerConfirmedAt: 7 })]),
    confirmHandover: async () => ({
      ok: false, failureClass: 'conflict', message: '这次确认还在进行中，请稍后刷新核对', data: { state: 'unknown' },
    }),
    newClientToken: () => 'card-inflight',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });

  assert.equal(page.data.cardPending.retryLocked, true, '结果未知时必须锁住重试');
  assert.equal(page.data.cardPending.clientToken, 'card-inflight', '保留原编号');
  const rendered = renderWxml('lost-found/mine', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '卡片要给出核对入口');
});

// ---------------------------------------------------------------------------
// 4. 核对针对原操作,后续合法操作不被挡住
// ---------------------------------------------------------------------------

test('只读核对：核对按钮不写库,且后续合法操作仍可继续', async () => {
  const stub = wxStub();
  const writes = [];
  let attempt = 0;
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST({ ...postOwn, isOwner: false, verificationTraits: undefined }),
    getMyClaims: async () => OK_CLAIMS([claim({ claimId: 'claim-1' })]),
    confirmHandover: async (postId, claimId, token) => {
      writes.push(token);
      attempt += 1;
      if (attempt === 1) {
        return { ok: false, failureClass: 'conflict', message: '这次确认还在进行中，请稍后刷新核对', data: { state: 'unknown' } };
      }
      return { ok: true, failureClass: '', message: '', data: { claim: claim({ claimantConfirmedAt: 9 }) } };
    },
    checkWrite: async () => ({ ok: true, failureClass: '', message: '', data: { state: 'absent' } }),
    newClientToken: () => `confirm-${writes.length + 1}`,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'claimant' });
  await page.refresh();

  await page.confirm();
  assert.equal(page.data.retryLocked, true, '结果未知时必须锁住');

  // 核对报「确定没写」:解锁。
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false, '确定没写就该解锁,否则后续合法操作全被挡住');
  assert.equal(writes.length, 1, '核对本身不得写业务');

  // 后续合法操作继续:确认的那一次写入真的重新发生。
  await page.confirm();
  assert.equal(writes.length, 2, '解锁后必须能再写一次');
  assert.equal(
    writes[1], writes[0],
    '「确定没写」的解锁沿用同一编号——那是同一次操作的重试,换编号会让它变成两笔',
  );
  assert.equal(page.data.retryLocked, false, '这次成功后仍不锁');
});

test('只读核对：核对按钮可点,且不被硬禁用', async () => {
  // 核对按钮不带 `data-*`（目标是页面自己保存的快照）,所以按绑定名定位,
  // 与既有「确认按钮」用例同一手法。
  const markup = readWxml('lost-found/claim');
  const entries = [...markup.matchAll(/<button\b[^>]*bindtap="checkAfterPending"[^>]*>/g)].map((one) => one[0]);
  assert.ok(entries.length > 0, '交接页要有核对入口');
  for (const entry of entries) {
    assert.equal(
      /\bdisabled\s*=/.test(entry), false,
      `核对按钮不得带 disabled:锁的是重新提交,不是核对。实际 ${entry}`,
    );
  }

  // 待核实态真的把它渲染出来（而不是被某个 wx:if 挡住）。
  const rendered = renderWxml('lost-found/claim', {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: postOwn, claims: [], myClaim: claim(),
    handoverAction: 'confirm', evidence: '挂绳内侧写着两个字', relation: '本人遗失', submitting: false,
    confirming: false, loading: false, error: '', actionError: '这次确认还在进行中，请稍后刷新核对',
    claimStatusLabel: '已通过', postStatusLabel: '待核验', claimStatusLabelOf: {}, failure: 'pending',
    retryLocked: true, clientToken: 'tok', gateBlocked: false, gateMessage: '', reviewNote: '',
    pendingKind: 'confirm', pendingClaimId: 'claim-1',
  });
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '待核实态必须渲染核对入口');
  assert.equal(
    rendered.filter((node) => node.handler === 'confirm').length, 0,
    '待核实态不得留下可点的确认按钮',
  );
});
