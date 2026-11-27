/**
 * 阶段二第六轮 · 半结案态的交接文案不得与时间轴自相矛盾（先红后绿）。
 *
 * 起点 a8739cf 的缺陷（B-2）:
 *
 * 交接卡片的药丸按「双方都未确认 / handoverAction === 'readonly' / 其它」三分,
 * 而 `handoverAction` 只看**本侧**有没有确认过。于是双方确认时间都已落库、
 * 申请仍是 accepted 的半结案态下:
 *
 * - 两侧都显示「待对方确认」——帖主说「等认领人确认」,认领人也说「等发布者确认」,
 *   而两人其实都已经确认过;
 * - 同一张卡片的 timeline 已经写着「发布者已确认交付」+「认领人已确认接收」。
 *
 * 药丸与时间轴互相打脸,用户唯一能做的动作（核对结案）也没有入口。
 *
 * 修法按设计 22/23/24 屏的三态判据补第四态:双方均已确认、结案未完成。
 * 这一份用例同时锁住前三态不被改坏——尤其是 23 屏的两个单方确认分支。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { renderTexts, renderWxml } = require('./lost-found-page-harness.cjs');

function claim(overrides = {}) {
  return {
    claimId: 'claim-1', postId: 'post-1', status: 'accepted', relation: '本人遗失', evidence: '',
    reviewerNote: '', createdAt: 1, updatedAt: 2, claimantConfirmedAt: null, ownerConfirmedAt: null,
    postTitle: '在一教捡到一串钥匙', postStatus: 'verifying', postCategory: '钥匙',
    ...overrides,
  };
}

function claimPageData(overrides = {}) {
  const myClaim = overrides.myClaim ?? claim();
  return {
    postId: 'post-1', claimId: 'claim-1', role: 'claimant', isOwner: false,
    post: {
      postId: 'post-1', version: 2, type: 'found', category: '钥匙', title: '在一教捡到一串钥匙',
      description: '蓝色挂绳', images: [], timeRange: { start: '2026-11-24', end: '2026-11-25' },
      locationArea: '一教', status: 'verifying', closeReason: '', createdAt: 1, updatedAt: 2,
      closedAt: null, isOwner: false,
    },
    claims: [myClaim], myClaim,
    handoverAction: 'readonly', relation: '', evidence: '', submitting: false, confirming: false,
    loading: false, error: '', actionError: '', claimStatusLabel: '已通过', postStatusLabel: '待核验',
    claimStatusLabelOf: {}, failure: '', retryLocked: false, clientToken: '',
    gateBlocked: false, gateMessage: '', reviewNote: '', pendingKind: '', pendingClaimId: '',
    pendingWrite: { kind: '', clientToken: '', postId: '', claimId: '' },
    ...overrides,
  };
}

/** 药丸文案:card-head 里那枚 pill。 */
function pillTexts(data) {
  const rendered = renderWxml('lost-found/claim', data);
  return rendered
    .filter((node) => String(node.classes ?? '').includes('pill'))
    .map((node) => String(node.attributes.class ?? ''));
}

// ---------------------------------------------------------------------------
// 第四态:双方均已确认、结案未完成
// ---------------------------------------------------------------------------

test('半结案态：两侧都不许再显示「待对方确认」,且与时间轴不矛盾', () => {
  const both = claim({ ownerConfirmedAt: 11, claimantConfirmedAt: 12 });

  const claimantTexts = renderTexts('lost-found/claim', claimPageData({ myClaim: both, isOwner: false })).join('\n');
  assert.equal(
    claimantTexts.includes('待对方确认'),
    false,
    `认领人侧不得在双方都已确认时显示「待对方确认」:\n${claimantTexts}`,
  );
  assert.equal(
    claimantTexts.includes('等你确认'),
    false,
    `认领人侧自己已经确认过,不得显示「等你确认」:\n${claimantTexts}`,
  );
  assert.ok(
    claimantTexts.includes('双方都已确认'),
    `认领人侧要给第四态文案「双方都已确认…」:\n${claimantTexts}`,
  );
  assert.ok(
    claimantTexts.includes('结案') && claimantTexts.includes('还没完成'),
    `第四态必须说明结案还没完成:\n${claimantTexts}`,
  );

  // 时间轴:两个时间戳都在,必须两条都显示「已确认」。
  assert.ok(claimantTexts.includes('发布者已确认交付'), '时间轴要显示帖主已确认');
  assert.ok(claimantTexts.includes('认领人已确认接收'), '时间轴要显示认领人已确认');
  assert.equal(
    claimantTexts.includes('发布者尚未确认交付') || claimantTexts.includes('认领人尚未确认接收'),
    false,
    `双方都已确认时,时间轴不得出现「尚未确认」:\n${claimantTexts}`,
  );

  const ownerTexts = renderTexts('lost-found/claim', claimPageData({ myClaim: both, isOwner: true })).join('\n');
  assert.equal(ownerTexts.includes('待对方确认'), false, `帖主侧同样不得显示「待对方确认」:\n${ownerTexts}`);
  assert.equal(ownerTexts.includes('等你确认'), false, `帖主侧自己已确认,不得显示「等你确认」:\n${ownerTexts}`);
  assert.ok(ownerTexts.includes('双方都已确认'), `帖主侧要给第四态文案:\n${ownerTexts}`);
});

test('半结案态：第四态不得复用「待双方确认」或 23 屏的两个单方文案', () => {
  const both = claim({ ownerConfirmedAt: 11, claimantConfirmedAt: 12 });
  const texts = renderTexts('lost-found/claim', claimPageData({ myClaim: both })).join('\n');
  for (const banned of ['待双方确认', '待对方确认', '等你确认']) {
    assert.equal(texts.includes(banned), false, `第四态不得复用「${banned}」`);
  }
});

// ---------------------------------------------------------------------------
// 对照:22 屏「双方均未确认」与 23 屏两个单方分支不得被改坏
// ---------------------------------------------------------------------------

test('22 屏对照：双方均未确认时显示「待双方确认」', () => {
  const texts = renderTexts('lost-found/claim', claimPageData({ myClaim: claim(), handoverAction: 'confirm' })).join('\n');
  assert.ok(texts.includes('待双方确认'), `双方均未确认要给「待双方确认」:\n${texts}`);
  assert.equal(texts.includes('双方都已确认'), false, '还没确认时不得显示第四态');
});

test('23 屏对照 · 仅自己已确认：本侧「待对方确认」+ 无确认按钮', () => {
  const onlyMine = claim({ claimantConfirmedAt: 12 });
  const data = claimPageData({ myClaim: onlyMine, isOwner: false, handoverAction: 'readonly' });
  const texts = renderTexts('lost-found/claim', data).join('\n');
  assert.ok(texts.includes('待对方确认'), `认领人自己已确认时要显示「待对方确认」:\n${texts}`);
  assert.equal(texts.includes('双方都已确认'), false, '只有一方确认时不得显示第四态');
  const rendered = renderWxml('lost-found/claim', data);
  assert.equal(
    rendered.filter((node) => node.handler === 'confirm' && node.name === 'button').length,
    0,
    '本侧已确认后不得留下确认按钮',
  );
});

test('23 屏对照 · 仅对方已确认：本侧「等你确认」+ 确认按钮仍在', () => {
  const onlyOther = claim({ ownerConfirmedAt: 11 });
  const data = claimPageData({ myClaim: onlyOther, isOwner: false, handoverAction: 'confirm' });
  const texts = renderTexts('lost-found/claim', data).join('\n');
  assert.ok(texts.includes('等你确认'), `对方已确认、本侧未确认时要显示「等你确认」:\n${texts}`);
  assert.equal(texts.includes('双方都已确认'), false, '只有一方确认时不得显示第四态');
  const rendered = renderWxml('lost-found/claim', data);
  const confirmButtons = rendered.filter((node) => node.handler === 'confirm' && node.name === 'button');
  assert.equal(confirmButtons.length, 1, '这是最后一次点击,确认按钮必须在');
});

test('23 屏对照 · 帖主侧仅对方已确认：显示「等你确认」并可点确认', () => {
  const onlyOther = claim({ claimantConfirmedAt: 12 });
  const data = claimPageData({ myClaim: onlyOther, isOwner: true, handoverAction: 'confirm' });
  const texts = renderTexts('lost-found/claim', data).join('\n');
  assert.ok(texts.includes('等你确认'), `帖主侧看到认领人已确认时要显示「等你确认」:\n${texts}`);
  const rendered = renderWxml('lost-found/claim', data);
  assert.equal(
    rendered.filter((node) => node.handler === 'confirm' && node.name === 'button').length,
    1,
    '帖主侧「我已交付」必须可点',
  );
});
