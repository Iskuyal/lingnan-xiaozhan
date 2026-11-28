/**
 * 阶段二复审修复 · 页面恢复（先写红用例，再改实现）。
 *
 * 起点 `4d21fdb` 的三处页面缺陷：
 *
 * 1. **待核实时锁住核对按钮**。`retryLocked` 为真时,交接页把「刷新核对结果」按钮
 *    设成 `disabled`——于是「刷新」这个唯一判据来源被锁掉了:用户既不能重试、也不能核对,
 *    只能退出去。设计 25 屏要的是「锁住**重新提交**」,不是锁住核对。
 * 2. **核对用的是核对那一刻的页面状态**。`checkAfterPending` 现读 `this.data.clientToken`
 *    / `pendingKind`;而核对过程中(或用户切页返回后)一次并行的合法操作会把这些字段
 *    改写,核对就会拿另一个编号去问,答案必然是「没写过」,于是解锁一次本该被拦住的写入。
 *    发送时保存的那份快照才是唯一正确的输入。
 * 3. **核对成功后不释放锁**。`committed` 分支把 `retryLocked` 留在 `true`,
 *    于是这条页面上后续**合法的新操作**全部被挡——用户看到「已提交」却什么都不能做。
 *
 * 另外两处:
 *
 * - 服务端要把「写入前拒绝」与「结果未知」分清楚:前者确定没写库,后者不能解锁。
 *   页面据此渲染两副不同的面孔(设计 25 屏失败态 A/B)。
 * - 同页并行请求不得覆盖待核对编号:`loadClaims` 之类的重读不能把 `pendingKind`
 *   或 `cardPending` 冲掉。
 *
 * 验证一律从 WXML 的按钮触发(按模板编译器折出的 dataset 键构造事件),覆盖:
 * A 从详情进入确认、B 从「我的认领」确认、审核核对成功后继续交接。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadPage, wxStub, renderWxml, readWxml, dataBindings } = require('./lost-found-page-harness.cjs');

const postOwn = {
  postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
  description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
  locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
  closedAt: null, verificationTraits: '挂绳内侧写着两个字', isOwner: true,
};
const postOther = { ...postOwn, isOwner: false, verificationTraits: undefined };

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

/**
 * 单方确认已落库时的真实核对结果。
 *
 * 第六轮起 `checkWrite` 对确认类 `committed` 会带出结案快照:这一笔确认确实记下了,
 * 但结案还早(只确认了一方,本来就该停在 accepted 等对方)。页面靠 `bothConfirmed`
 * 区分「正常单方确认」与「双方都已确认、结案没落地」——前者必须照旧释放锁。
 * 桩里带这份快照,是为了让旧用例比对的仍是它原本要验的那条行为。
 */
const SETTLED_SINGLE_SIDE = {
  known: true, claimStatus: 'accepted', postStatus: 'verifying', resolvedClaimId: '',
  bothConfirmed: false, closedOut: false,
};

function claimPage(stub, service, options = {}) {
  const page = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST(options.owner === true ? postOwn : postOther),
    getMyClaims: async () => OK_CLAIMS(options.claims ?? [claim()]),
    listClaimsForPost: async () => OK_CLAIMS(options.claims ?? [claim()]),
    ...service,
  });
  page.onLoad({ postId: 'post-1', claimId: 'claim-1', role: options.owner === true ? 'owner' : 'claimant' });
  return page;
}

function minePage(stub, service, claims = [claim()]) {
  const page = loadPage('lost-found/mine', stub, {
    getMyClaims: async () => OK_CLAIMS(claims),
    ...service,
  });
  return page;
}

/** 按模板编译器的换算折出 dataset 键（`data-claim-id` → `claimId`）。 */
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
// 1. 待核实时核对按钮必须可点
// ---------------------------------------------------------------------------

test('待核实渲染：核对按钮存在且不被禁用（锁的只是「重新提交」）', async () => {
  const rendered = renderWxml('lost-found/claim', {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: postOther, claims: [], myClaim: claim(),
    handoverAction: 'confirm', evidence: '', relation: '', submitting: false, confirming: false,
    loading: false, error: '', actionError: '', claimStatusLabel: '已通过', postStatusLabel: '待核验',
    claimStatusLabelOf: {}, failure: 'pending', retryLocked: true, clientToken: 'tok',
    gateBlocked: false, gateMessage: '', reviewNote: '', pendingKind: 'confirm', pendingClaimId: 'claim-1',
  });
  const check = rendered.find((node) => node.handler === 'checkAfterPending');
  assert.ok(check !== undefined, '待核实时必须给出核对入口,否则用户既不能重试也不能核对');
  assert.notEqual(
    String(check.attributes.disabled ?? ''), 'true',
    `核对按钮不得在锁定期禁用——锁的是重新提交,不是核对（实际 disabled=${check.attributes.disabled}）`,
  );
});

test('待核实渲染：重新提交/确认按钮确实被锁住', async () => {
  const rendered = renderWxml('lost-found/claim', {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: postOther, claims: [], myClaim: claim(),
    handoverAction: 'confirm', evidence: '', relation: '', submitting: false, confirming: false,
    loading: false, error: '', actionError: '', claimStatusLabel: '已通过', postStatusLabel: '待核验',
    claimStatusLabelOf: {}, failure: 'pending', retryLocked: true, clientToken: 'tok',
    gateBlocked: false, gateMessage: '', reviewNote: '', pendingKind: 'confirm', pendingClaimId: 'claim-1',
  });
  const confirmButtons = rendered.filter((node) => node.handler === 'confirm' && node.name === 'button');
  assert.equal(confirmButtons.length, 0, '待核实时不得留下可点的确认按钮');
});

test('我的认领渲染：卡片待核实时核对按钮可点', async () => {
  const rendered = renderWxml('lost-found/mine', {
    tab: 'claims', posts: [], claims: [claim()], loading: false, error: '', actionError: '',
    statusLabelOf: {}, typeLabelOf: {}, claimStatusLabelOf: {},
    handoverOf: { 'claim-1': 'confirm' }, confirming: '',
    cardPending: { claimId: 'claim-1', postId: 'post-1', clientToken: 'tok', retryLocked: true },
    gateBlocked: false, gateMessage: '',
  });
  const check = rendered.find((node) => node.handler === 'checkAfterPending');
  assert.ok(check !== undefined, '卡片待核实要有核对入口');
  assert.notEqual(String(check.attributes.disabled ?? ''), 'true', '核对按钮不得被禁用');
});

// ---------------------------------------------------------------------------
// 2. 核对使用发送时保存的操作类型、编号与目标
// ---------------------------------------------------------------------------

test('发送时快照：核对按发送那一刻的编号与目标问,不被后来的合法操作改写', async () => {
  const stub = wxStub();
  const asked = [];
  let issued = 0;
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async (input) => {
      asked.push(input);
      return { ok: true, failureClass: '', message: '', data: { state: 'absent' } };
    },
    newClientToken: () => { issued += 1; return `confirm-${issued}`; },
  });
  await page.refresh();
  await page.confirm();
  assert.equal(page.data.clientToken, 'confirm-1', '第一次确认的编号要落进页面状态');

  // 核对的**中途**来了一次同页并行请求：它把页面状态刷新成「没有待核对」。
  // 核对仍然必须用发送时那一份。
  const before = page.data.clientToken;
  page.setData({ clientToken: '', pendingKind: '', pendingClaimId: '' });

  await page.checkAfterPending();
  assert.equal(asked.length, 1, `核对必须真的发出一次,实际 ${asked.length} 次`);
  assert.equal(asked[0].clientToken, before, '核对用的是发送时保存的编号,不是核对那一刻的页面状态');
  assert.equal(asked[0].kind, 'confirm');
  assert.equal(asked[0].postId, 'post-1');
  assert.equal(asked[0].claimId, 'claim-1');
});

test('发送时快照：审核的核对用发送时的申请编号,不受后续审核另一条影响', async () => {
  const stub = wxStub();
  const asked = [];
  const page = claimPage(stub, {
    reviewClaim: async () => { throw new Error('网络中断'); },
    checkWrite: async (input) => {
      asked.push(input);
      return { ok: true, failureClass: '', message: '', data: { state: 'unknown' } };
    },
    newClientToken: () => 'review-tok',
  }, { owner: true, claims: [claim({ claimId: 'claim-1' }), claim({ claimId: 'claim-2', relation: '代同学认领' })] });
  await page.refresh();
  await page.doReview('claim-1', 'accepted', '');
  // 一次并行的另一条审核把 pendingClaimId 改写。
  page.setData({ pendingClaimId: 'claim-2', clientToken: 'other-tok' });

  await page.checkAfterPending();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].claimId, 'claim-1', '核对问的是发送时那一条申请');
  assert.equal(asked[0].clientToken, 'review-tok');
});

test('发送时快照：我的认领卡片的核对用发送时的编号', async () => {
  const stub = wxStub();
  const asked = [];
  const page = minePage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async (input) => {
      asked.push(input);
      return { ok: true, failureClass: '', message: '', data: { state: 'absent' } };
    },
    newClientToken: () => 'card-tok',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  const before = page.data.cardPending.clientToken;

  // 同页并行重读:不能把待核对编号冲掉。
  await page.loadClaims();
  assert.equal(page.data.cardPending.clientToken, before, '重读列表不得覆盖待核对编号');

  await page.checkAfterPending();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].clientToken, before);
  assert.equal(asked[0].claimId, 'claim-1');
});

// ---------------------------------------------------------------------------
// 3. 核对成功后释放已完成操作的锁
// ---------------------------------------------------------------------------

test('核对成功：已提交后释放锁,新出现的合法操作可以继续', async () => {
  const stub = wxStub();
  let reads = 0;
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({
      ok: true, failureClass: '', message: '',
      data: { state: 'committed', claimId: 'claim-1', settlement: SETTLED_SINGLE_SIDE },
    }),
    newClientToken: () => 'confirm-ok',
    // 核对之后重读:这条申请换成另一条新的已通过申请（一个合法的新操作）。
    getMyClaims: async () => {
      reads += 1;
      return OK_CLAIMS([claim({ claimId: 'claim-2', relation: '另一条' })]);
    },
  });
  await page.refresh();
  await page.confirm();
  assert.equal(page.data.retryLocked, true, '核对前是锁着的');
  await page.checkAfterPending();

  assert.equal(page.data.retryLocked, false, '已提交后必须释放锁,否则后续合法操作全被挡');
  assert.equal(page.data.pendingKind, '', '已提交后不再有待核对的操作');
  assert.equal(page.data.clientToken, '', '已用掉的编号必须丢掉,否则下一次确认会被当重放');
  assert.equal(page.data.myClaim.claimId, 'claim-2', '重读要真的落地');
});

test('核对成功：解锁之后同一个确认按钮能再次写入', async () => {
  const stub = wxStub();
  const writes = [];
  let attempt = 0;
  const page = claimPage(stub, {
    confirmHandover: async (postId, claimId, token) => {
      writes.push(token);
      attempt += 1;
      if (attempt === 1) throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { claim: claim({ claimantConfirmedAt: 9 }) } };
    },
    checkWrite: async () => ({
      ok: true, failureClass: '', message: '',
      data: { state: 'committed', settlement: SETTLED_SINGLE_SIDE },
    }),
    newClientToken: () => `confirm-seq-${attempt + 1}`,
  });
  await page.refresh();
  await page.confirm();
  await page.checkAfterPending();
  assert.equal(page.data.retryLocked, false);

  await page.confirm();
  assert.equal(writes.length, 2, '解锁后必须能再写一次');
  assert.notEqual(writes[1], writes[0], '新的一次操作要用新编号,不能复用已提交的那一个');
});

test('我的认领卡片核对：已提交后释放锁并允许后续确认', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    checkWrite: async () => ({
      ok: true, failureClass: '', message: '',
      data: { state: 'committed', settlement: SETTLED_SINGLE_SIDE },
    }),
    newClientToken: () => 'card-ok',
  });
  await page.onLoad({ tab: 'claims' });
  await page.confirmFromCard({ currentTarget: { dataset: { postId: 'post-1', claimId: 'claim-1' } } });
  assert.equal(page.data.cardPending.retryLocked, true);
  await page.checkAfterPending();
  assert.equal(page.data.cardPending.retryLocked, false, '已提交后必须释放卡片的锁');
  assert.equal(page.data.cardPending.clientToken, '', '用掉的编号丢掉');
});

// ---------------------------------------------------------------------------
// 4. 服务端明确区分「写入前拒绝」与「结果未知」
// ---------------------------------------------------------------------------

test('两副面孔：服务端写入前拒绝走「未提交 · 需修改」,不进待核实', async () => {
  const stub = wxStub();
  const page = claimPage(stub, {
    confirmHandover: async () => ({
      ok: false, failureClass: 'conflict', message: '帖子状态已变化，请刷新后重试', data: {},
    }),
    newClientToken: () => 'confirm-rejected',
  });
  await page.refresh();
  await page.confirm();

  assert.equal(page.data.failure, 'rejected', '明确拒绝是「未提交 · 需修改」,不是结果待核实');
  assert.equal(page.data.retryLocked, false, '确定没写库就不该锁');
  assert.equal(page.data.clientToken, '', '确定没写库的编号不再需要');
});

test('两副面孔：传输失败走「结果待核实」并锁住,渲染出核对入口', async () => {
  const stub = wxStub();
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'confirm-pending',
  });
  await page.refresh();
  await page.confirm();
  assert.equal(page.data.failure, 'pending');
  assert.equal(page.data.retryLocked, true);

  const rendered = renderWxml('lost-found/claim', page.data);
  assert.ok(rendered.some((node) => node.handler === 'checkAfterPending'), '待核实态必须渲染核对入口');
  assert.equal(rendered.filter((node) => node.handler === 'confirm').length, 0, '待核实态不得留下确认按钮');
});

// ---------------------------------------------------------------------------
// 5. 从 WXML 按钮触发：A 详情进确认 / B 我的认领确认 / 审核成功后继续交接
// ---------------------------------------------------------------------------

test('A 从详情进入确认：WXML 的确认按钮带得到数据,核对成功后可继续交接', async () => {
  const stub = wxStub();
  const writes = [];
  const page = loadPage('lost-found/detail', stub, {
    getPost: async () => OK_POST(postOwn),
    listMatches: async () => ({ ok: true, failureClass: '', message: '', data: { matches: [] } }),
  });
  page.onLoad({ id: 'post-1' });
  await page.refresh();

  // 详情页的「处理申请」入口:它本身不带 data-*,不能靠 dataBindings 找到,
  // 直接在 WXML 里定位那个按钮(与既有的认领入口用例同一手法)。
  const markup = readWxml('lost-found/detail');
  const entry = /<button\b[^>]*bindtap="goClaim"[^>]*>/.exec(markup);
  assert.ok(entry !== null, '详情页要有进申请处理的入口');
  page.goClaim();
  const target = stub.calls.navigate[0] ?? '';
  assert.ok(target.includes('/pages/lost-found/claim/index'), `要进交接页,实际 ${target}`);
  assert.ok(target.includes('role=owner'), 'A 侧要带 owner 角色');

  // 交接页：审核通过之后继续交接。
  let reviewed = false;
  const ownerPage = loadPage('lost-found/claim', stub, {
    getPost: async () => OK_POST({ ...postOwn, status: 'verifying' }),
    listClaimsForPost: async () => OK_CLAIMS([claim({ status: reviewed ? 'accepted' : 'pending' })]),
    reviewClaim: async () => {
      reviewed = true;
      return { ok: true, failureClass: '', message: '', data: { claim: claim({ status: 'accepted' }) } };
    },
    confirmHandover: async (postId, claimId, token) => {
      writes.push(token);
      return { ok: true, failureClass: '', message: '', data: { claim: claim({ ownerConfirmedAt: 5 }) } };
    },
    newClientToken: (prefix) => `${prefix}-tok`,
  });
  ownerPage.onLoad({ postId: 'post-1', claimId: 'claim-1', role: 'owner' });
  await ownerPage.refresh();

  // 用 WXML 的「通过」按钮真实触发审核。
  const claimMarkup = readWxml('lost-found/claim');
  const acceptRow = dataBindings(claimMarkup).find(
    (row) => row.handler === 'review' && String(row.attributes['data-to-status'] ?? '') === 'accepted',
  );
  assert.ok(acceptRow !== undefined, '要有「通过」按钮');
  ownerPage.review({ currentTarget: { dataset: datasetFor(acceptRow, { 'data-to-status': 'accepted', 'data-claim-id': 'claim-1' }) } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reviewed, true, '审核必须真的调用接口');
  await ownerPage.refresh();
  assert.equal(ownerPage.data.handoverAction, 'confirm', '审核通过后交接入口要出现');

  // 再用 WXML 的确认按钮触发交接。它不带 data-*（目标是页面自己加载的那条申请）,
  // 所以按绑定名定位——验证的仍然是「这个按钮真的接上了 handler」。
  const confirmEntry = /<button\b[^>]*bindtap="confirm"[^>]*>/.exec(claimMarkup);
  assert.ok(confirmEntry !== null, '交接页要有确认按钮');
  const handler = /bindtap="([^"]+)"/.exec(confirmEntry[0])[1];
  await ownerPage[handler]();
  assert.equal(writes.length, 1, '交接必须真的写一次');
  assert.ok(String(writes[0]).startsWith('confirm'), `交接要带可核对编号,实际 ${writes[0]}`);
});

test('B 从「我的认领」确认：WXML 按钮触发,成功与待核实两态都对', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async (postId, claimId, token) => {
      if (token === 'card-bad') throw new Error('网络中断');
      return { ok: true, failureClass: '', message: '', data: { claim: claim({ claimantConfirmedAt: 9 }) } };
    },
    newClientToken: () => 'card-good',
  });
  await page.onLoad({ tab: 'claims' });

  const markup = readWxml('lost-found/mine');
  const cardRow = dataBindings(markup).find((row) => row.handler === 'confirmFromCard');
  assert.ok(cardRow !== undefined, '「对方已确认、本侧未确认」的卡片要有「我已接收」按钮');
  const dataset = datasetFor(cardRow, { 'data-post-id': 'post-1', 'data-claim-id': 'claim-1' });

  await page[cardRow.handler]({ currentTarget: { dataset } });
  assert.equal(page.data.cardPending.clientToken, '', '成功后丢弃编号');
  assert.equal(page.data.cardPending.retryLocked, false, '成功后不留锁');
});

test('B 从「我的认领」确认：传输失败后渲染出可点的核对入口', async () => {
  const stub = wxStub();
  const page = minePage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'card-pending',
  });
  await page.onLoad({ tab: 'claims' });

  const markup = readWxml('lost-found/mine');
  const cardRow = dataBindings(markup).find((row) => row.handler === 'confirmFromCard');
  const dataset = datasetFor(cardRow, { 'data-post-id': 'post-1', 'data-claim-id': 'claim-1' });
  await page[cardRow.handler]({ currentTarget: { dataset } });

  const rendered = renderWxml('lost-found/mine', page.data);
  const check = rendered.find((node) => node.handler === 'checkAfterPending');
  assert.ok(check !== undefined, '卡片待核实要渲染核对入口');
  assert.notEqual(String(check.attributes.disabled ?? ''), 'true', '核对按钮必须可点');
});

// ---------------------------------------------------------------------------
// 6. 同页并行请求不覆盖待核对编号
// ---------------------------------------------------------------------------

test('并行请求：交接页重读不覆盖待核对状态', async () => {
  const stub = wxStub();
  let value = claim();
  const page = claimPage(stub, {
    confirmHandover: async () => { throw new Error('网络中断'); },
    getMyClaims: async () => OK_CLAIMS([value]),
    newClientToken: () => 'confirm-keep',
  });
  await page.refresh();
  await page.confirm();
  assert.equal(page.data.pendingKind, 'confirm');

  // 一次并行的重读（例如 onShow）把数据换成另一条申请。
  value = claim({ claimId: 'claim-9' });
  await page.refresh();

  assert.equal(page.data.pendingKind, 'confirm', '重读不得清掉待核对的操作类型');
  assert.equal(page.data.clientToken, 'confirm-keep', '重读不得清掉待核对的编号');
  assert.equal(page.data.retryLocked, true, '待核实期间重读不得解锁');
});

test('并行请求：发布页重读不覆盖待核对编号', async () => {
  const stub = wxStub();
  const page = loadPage('lost-found/publish', stub, {
    getMyPosts: async () => ({ ok: true, failureClass: '', message: '', data: { posts: [], total: 0 } }),
    createPost: async () => { throw new Error('网络中断'); },
    newClientToken: () => 'publish-keep',
  });
  page.onLoad({});
  page.onTitle({ detail: { value: '钥匙' } });
  page.onDescription({ detail: { value: '蓝色挂绳' } });
  page.onAgree();
  await page.submit();
  const before = page.data.clientToken;
  assert.equal(before, 'publish-keep');

  await page.checkGate();
  assert.equal(page.data.clientToken, before, '受控检查不得清掉待核对编号');
  assert.equal(page.data.retryLocked, true);
});
