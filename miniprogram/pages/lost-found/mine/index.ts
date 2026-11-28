/**
 * 我的失物招领(设计 26/27 屏):「我的发布」与「我的认领」两个页签。
 *
 * 为什么有这一页:认领人退出后必须能回来查进度——只靠记住帖子编号走不通(阶段一 D1)。
 * 已通过之后的按钮不按 claim 状态一刀切,而是按 `ownerConfirmedAt` / `claimantConfirmedAt`
 * 投影:三态的 claim 状态都是 accepted,能做什么取决于谁已经确认过。
 *
 * 受控门禁(阶段二修订):两个页签的任何一次读取被 `forbidden` 拒绝,整页换成说明,
 * 只留返回入口;此时「发布」「处理申请」等写入口一并不渲染。
 */
import {
  checkWrite,
  confirmHandover,
  getMyClaims,
  getMyPosts,
  claimsOf,
  isUnknownFailure,
  newClientToken,
  pendingRecovery,
  postsOf,
  recoveriesOf,
  settlementOfResult,
  transportMessage,
  userMessage,
  writeStateOf,
  POST_STATUS_LABEL,
  POST_TYPE_LABEL,
  CLAIM_STATUS_LABEL,
} from '../../../services/lost-found/index';
import { formatPostTime } from '../../../services/lost-found/format';
import { ClaimView, PostView, handoverAction } from '../../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { id?: string; tab?: string; claimId?: string; postId?: string; action?: string } };
}

type Tab = 'posts' | 'claims';

/** 卡片上待核实的确认:记下是哪一条、用的是哪个编号、锁没锁。 */
interface CardPending {
  claimId: string;
  postId: string;
  clientToken: string;
  retryLocked: boolean;
}

const EMPTY_CARD_PENDING: CardPending = { claimId: '', postId: '', clientToken: '', retryLocked: false };

Page({
  data: {
    tab: 'posts' as Tab,
    posts: [] as (PostView & { timeLabel: string })[],
    postsLoaded: false,
    claimsLoaded: false,
    claims: [] as ClaimView[],
    loading: false,
    error: '',
    actionError: '',
    statusLabelOf: POST_STATUS_LABEL,
    typeLabelOf: POST_TYPE_LABEL,
    claimStatusLabelOf: CLAIM_STATUS_LABEL,
    /** 每条已通过申请在本角色下的可操作性:confirm = 还能点,readonly = 只读。 */
    handoverOf: {} as Record<string, string>,
    confirming: '',
    /** 卡片上待核实的确认（传输失败后要能按原编号问服务端）。 */
    cardPending: { ...EMPTY_CARD_PENDING } as CardPending,
    /**
     * 半结案卡片上的原编号（设计 27 屏态 C③）。
     *
     * 与 `cardPending` 分开:后者是「刚发起、结果不明」的临时状态,会随核对被清掉;
     * 这一份是**半结案本身**——确认都已落库、只差收尾,退出重进后仍在,直到补完为止。
     * 它按 claimId 索引,因为同一页可能有多条半结案。
     */
    recoveryOf: {} as Record<string, string>,
    /** 受控门禁:任一页签读取被拒即整页说明。 */
    gateBlocked: false,
    gateMessage: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    const tab = options.tab === 'claims' ? 'claims' : 'posts';
    this.setData({ tab });
    // 进页就按当前页签读一次:只靠 onShow 会让「首次进入」与「返回重读」
    // 依赖小程序生命周期顺序,页面行为测不准,用户也可能看到一段空档。
    return this.refresh();
  },

  onShow() {
    // 从交接页返回必须重读:交接会 push 双方确认时间戳,列表不能停在旧快照。
    // 受控拒绝态不再重读——重读只会重复撞同一个拒绝。
    if (this.data.gateBlocked) return undefined;
    if (this.data.loading) return undefined;
    return this.refresh();
  },

  refresh() {
    return this.data.tab === 'claims' ? this.loadClaims() : this.loadPosts();
  },

  /**
   * 认回半结案卡片上的原编号（设计 27 屏态 C③）。
   *
   * 与交接页同一套依据:编号不能靠页面内存,必须由服务端按本侧从业务行认回来。
   * 列表里「双方都已确认、帖子还没收尾」的卡片据此长出「补完结案」,并用**原编号**重放。
   *
   * 只取本角色即为认领人视角（本页永远是本人申请列表),所以只认 `side === 'claimant'` 的项。
   */
  restoreRecoveries() {
    return pendingRecovery()
      .then((result) => {
        if (!result.ok) {
          if (this.handleGate(result)) return;
          // 恢复清单读失败不该覆盖列表读取的结论:列表已经显示出来了,
          // 只是「补完」入口暂时不可用。如实告知即可。
          this.setData({ actionError: this.data.actionError === '' ? userMessage(result) : this.data.actionError });
          return;
        }
        const recoveryOf: Record<string, string> = {};
        for (const item of recoveriesOf(result)) {
          if (item.side !== 'claimant') continue;
          recoveryOf[item.claimId] = item.clientToken;
        }
        this.setData({ recoveryOf });
      })
      .catch((error) => this.setData({
        actionError: this.data.actionError === '' ? transportMessage(error) : this.data.actionError,
      }));
  },

  /** 统一处理受控拒绝:一旦被拒就整页说明,不再保留半份数据。 */
  handleGate(result: { failureClass: string; message: string }): boolean {
    if (result.failureClass !== 'forbidden') return false;
    this.setData({
      loading: false,
      gateBlocked: true,
      gateMessage: result.message,
      posts: [],
      claims: [],
      error: '',
      actionError: '',
      handoverOf: {},
    });
    return true;
  },

  loadPosts() {
    this.setData({ loading: true, error: '' });
    return getMyPosts()
      .then((result) => {
        if (!result.ok) {
          if (this.handleGate(result)) return;
          // 读取失败保留上次成功的列表,只在顶部插错误条:刷成空白会让人以为帖子丢了。
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        const posts = postsOf(result).map((post) => ({ ...post, timeLabel: formatPostTime(post.timeRange, post.timeSlot) }));
        this.setData({ loading: false, gateBlocked: false, posts, postsLoaded: true });
      })
      .catch((error) => this.setData({ loading: false, error: transportMessage(error) }));
  },

  /** 服务端已明确答复的那条失败要留下来——重读列表不能顺手把它擦掉。 */
  loadClaims(options: { keepActionError?: boolean } = {}) {
    this.setData(options.keepActionError === true ? { loading: true, error: '' } : { loading: true, error: '', actionError: '' });
    return getMyClaims()
      .then((result) => {
        if (!result.ok) {
          if (this.handleGate(result)) return;
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        const claims = claimsOf(result);
        const handoverOf: Record<string, string> = {};
        // 这一页永远是认领人视角:本人申请列表,角色固定 claimant。
        for (const claim of claims) handoverOf[claim.claimId] = handoverAction(claim, 'claimant');
        this.setData({ loading: false, gateBlocked: false, claims, handoverOf, claimsLoaded: true });
        // 列表落位之后再认回半结案编号:卡片文案与按钮都依赖它。
        return this.restoreRecoveries();
      })
      .catch((error) => this.setData({ loading: false, error: transportMessage(error) }));
  },

  switchTab(event: DatasetEvent) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'posts' && tab !== 'claims') return;
    if (tab === this.data.tab) return;
    this.setData({ tab, error: '', actionError: '' });
    return this.refresh();
  },

  openDetail(event: DatasetEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    wx.navigateTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(id)}` });
  },

  /**
   * 草稿的「继续编辑」必须进发布页的编辑态,不能跳详情。
   *
   * 跳详情的话用户看到的是只读内容,没有编辑入口——发布页支持 `?postId=` 预填,
   * 草稿的唯一可写入口就在这里。`data-post-id` 会被模板编译器小写成
   * `data-postid`,折出的 dataset 键是 `postid`,所以属性名必须写 `data-post-id`。
   */
  editDraft(event: DatasetEvent) {
    const postId = event.currentTarget.dataset.postId;
    if (typeof postId !== 'string' || postId === '') return;
    wx.navigateTo({ url: `/pages/lost-found/publish/index?postId=${encodeURIComponent(postId)}` });
  },

  /** 从「我的发布」进交接页:A 回这一页,交接页按角色回跳。 */
  openHandover(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '') return;
    const query = typeof claimId === 'string' && claimId !== ''
      ? `postId=${encodeURIComponent(postId)}&claimId=${encodeURIComponent(claimId)}&role=owner`
      : `postId=${encodeURIComponent(postId)}&role=owner`;
    wx.navigateTo({ url: `/pages/lost-found/claim/index?${query}` });
  },

  /**
   * 卡片进交接页(设计 27 屏):只导航,绝不写库。
   *
   * 「双方均未确认」时也要先进交接页看到双方进度与交接说明,由用户在那页明确点
   * 「我已接收」才写入——卡片直点就写会让一次误触变成一次不可撤回的确认。
   */
  openClaimHandover(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return;
    wx.navigateTo({
      url: `/pages/lost-found/claim/index?postId=${encodeURIComponent(postId)}&claimId=${encodeURIComponent(claimId)}&role=claimant`,
    });
  },

  /**
   * 卡片上「我已接收」(仅「对方已确认、本侧未确认」这一态出现):与交接页写的是
   * 同一个字段,不产生第二条申请。成功后重读列表,让三态自己落位——界面不猜。
   *
   * 与发布页、交接页共用同一套核对流程:带编号、失败进「结果待核实」并锁住。
   * 旧实现失败后只留一句错误文案就重读列表——重读只能回答「现在的状态是什么」,
   * 回答不了「我刚才那一次有没有写进去」,而后者才是用户要不要再点一次的依据。
   */
  confirmFromCard(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return;
    if (this.data.confirming !== '') return;
    const pending = this.data.cardPending;
    if (pending.retryLocked) return;

    // 同一条卡片的重试沿用原编号;换一条就是新的一次确认。
    const reuse = pending.claimId === claimId && pending.clientToken !== '';
    const clientToken = reuse ? pending.clientToken : newClientToken('confirm');
    this.setData({ confirming: claimId, actionError: '', cardPending: { claimId, postId, clientToken, retryLocked: false } });
    return confirmHandover(postId, claimId, clientToken)
      .then((result) => {
        this.setData({ confirming: '' });
        if (!result.ok) {
          // 服务端说「还在处理中」= 结果未知:保留编号并锁住,等用户核对。
          if (isUnknownFailure(result)) {
            this.setData({
              actionError: userMessage(result),
              cardPending: { claimId, postId, clientToken, retryLocked: true },
            });
            return;
          }
          // 服务端明确拒绝(状态已变化等):如实告知并重读,不假装成功。
          // 确定没写库,所以清掉待核实状态,不锁重试。
          this.setData({ actionError: userMessage(result), cardPending: { ...EMPTY_CARD_PENDING } });
          this.loadClaims({ keepActionError: true });
          return;
        }
        this.setData({ cardPending: { ...EMPTY_CARD_PENDING } });
        wx.showToast({ title: '已记录确认', icon: 'none' });
        this.loadClaims();
      })
      .catch((error) => {
        // 网络中断:不知道写没写进去。保留编号并锁住重试,等用户核对。
        this.setData({
          confirming: '',
          actionError: transportMessage(error),
          cardPending: { claimId, postId, clientToken, retryLocked: true },
        });
      });
  },

  /**
   * 卡片确认的结果待核实核对:按原编号问服务端,三种回答三种处理。
   *
   * 与另外两处（发布页、交接页）同一口径:只有**明确未提交**才解锁重试,
   * 暂时无法核实一律保持锁定——此时重试可能产生第二条确认。
   */
  checkAfterPending() {
    const pending = this.data.cardPending;
    if (pending.clientToken === '' || pending.claimId === '') return undefined;
    return checkWrite({
      kind: 'confirm',
      clientToken: pending.clientToken,
      postId: pending.postId,
      claimId: pending.claimId,
    })
      .then((result) => {
        if (!result.ok) {
          if (this.handleGate(result)) return;
          this.setData({ actionError: userMessage(result), cardPending: { ...pending, retryLocked: true } });
          return;
        }
        const state = writeStateOf(result);
        if (state === 'committed') {
          // **「已落库」不等于「结案已收尾」。** 确认要写五个地方(自己那半时间戳 /
          // 帖子 resolved / 申请 completed / 同帖其它申请 / 槽位),中断会留下
          // 「双方确认都在、申请仍 accepted、帖子仍 verifying」的半结案态。此刻核对报
          // committed 只说明这一笔确认记下了。若无条件收尾并清编号,结案永远不落地,
          // 且再没有入口把它补完——编号被删了。
          const snapshot = settlementOfResult(result);
          if (snapshot === null || snapshot.known !== true) {
            // 判不出来:保住锁与编号。把它当已收尾会删掉编号,而结案可能真的没落地。
            this.setData({ actionError: '这次确认已经记下，但结案状态暂时核对不到。原编号已保留，请稍后再核对一次。' });
            this.loadClaims({ keepActionError: true });
            return;
          }
          // **只有「双方确认都已落库」才谈得上收尾。** 单方确认本来就该停在 accepted
          // 等对方,`closedOut` 为假是正常的——把它当半结案会让每次正常确认都多要点一次核对。
          if (snapshot.bothConfirmed === true && snapshot.closedOut !== true) {
            this.setData({ actionError: '这次确认已经记下，但结案还没完成：帖子仍停在待核验。原编号已保留，可回交接页再核对一次补完。' });
            this.loadClaims({ keepActionError: true });
            return;
          }
          // 已落库且已收尾:收尾这一次并**解除锁**。锁只针对「结果不明的那一次」,
          // 结果清楚了就该放开,否则这一页后续的合法确认全被挡住。
          this.setData({ cardPending: { ...EMPTY_CARD_PENDING }, actionError: '' });
          this.loadClaims();
          return;
        }
        if (state === 'absent') {
          // 确定没写进去:解锁,允许用同一编号重试。
          this.setData({ cardPending: { ...pending, retryLocked: false }, actionError: '' });
          return;
        }
        // unknown:写入可能还在飞,不许解锁。
        this.setData({ cardPending: { ...pending, retryLocked: true } });
      })
      .catch((error) => {
        this.setData({ actionError: transportMessage(error), cardPending: { ...pending, retryLocked: true } });
      });
  },

  /**
   * 半结案卡片的「补完结案」（设计 27 屏态 C③）:用**原编号**重放一次确认。
   *
   * 为什么不是再点一次「我已接收」:本侧已经确认过,新编号会撞「本侧已确认」的幂等分支,
   * 看着像成功却什么都不推进,而且原编号从此查不到。原编号由 `restoreRecoveries` 从服务端
   * 认回来并存进 `recoveryOf`,所以退出重进之后这条路仍然走得通。
   */
  replayFromCard(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return;
    if (this.data.confirming !== '') return;
    const clientToken = this.data.recoveryOf[claimId] ?? '';
    if (clientToken === '') return;
    this.setData({ confirming: claimId, actionError: '' });
    return confirmHandover(postId, claimId, clientToken)
      .then((result) => {
        this.setData({ confirming: '' });
        if (!result.ok) {
          // 没补成:结果未知时编号与入口都留着(服务端清单下次还会给);但**确定性拒绝**
          // 必须重读——帖子已被他人结案或已关闭时,卡片上那句「补完结案」已经过期,
          // 留着它等于给用户一个点了必然失败的按钮。
          this.setData({ actionError: userMessage(result) });
          if (isUnknownFailure(result)) return;
          return this.loadClaims({ keepActionError: true });
        }
        wx.showToast({ title: '结案已补完', icon: 'none' });
        return this.loadClaims();
      })
      .catch((error) => {
        // 网络中断:编号在服务端清单里,重进还能再补,不锁死这一页。
        this.setData({ confirming: '', actionError: transportMessage(error) });
      });
  },

  /**
   * 半结案卡片的「刷新核对结果」（设计 27 屏态 C③ 的第二个按钮）。
   *
   * 与「补完结案」分开:补完是一次写入(带原编号重放),核对**一次写库都没有**——
   * 它只按原编号问服务端「这一笔确认和结案现在是什么状态」。界面上两个按钮并存,
   * 是因为用户需要先看清状态、再决定要不要补:只有先核对才知道帖子是被别人结案了、
   * 还是只差收尾。
   *
   * 核对结论直接落进错误条那一行(与交接页同一口径):`committed + 未收尾` 说明还差
   * 收尾,`absent` 说明这一笔其实没落库,`unknown` 说明这次判不出来。
   */
  checkRecovery(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return undefined;
    const clientToken = this.data.recoveryOf[claimId] ?? '';
    if (clientToken === '') return undefined;
    return checkWrite({ kind: 'confirm', clientToken, postId, claimId })
      .then((result) => {
        if (!result.ok) {
          if (this.handleGate(result)) return undefined;
          // 核对本身失败:结论仍不明,不动编号。
          this.setData({ actionError: userMessage(result) });
          return undefined;
        }
        const state = writeStateOf(result);
        if (state === 'committed') {
          const snapshot = settlementOfResult(result);
          if (snapshot === null || snapshot.known !== true) {
            this.setData({ actionError: '这次确认已经记下，但结案状态暂时核对不到。原编号已保留，请稍后再核对一次。' });
            return undefined;
          }
          if (snapshot.bothConfirmed === true && snapshot.closedOut !== true) {
            this.setData({ actionError: '这次确认已经记下，但结案还没完成：帖子仍停在待核验。原编号已保留，点「补完结案」可以收尾。' });
            return undefined;
          }
          // 已收尾:这次待核实到此结束,重读让卡片落到终态。
          this.setData({ actionError: '' });
          return this.loadClaims();
        }
        if (state === 'absent') {
          this.setData({ actionError: '这次确认没有写入，可以回到交接页重新确认一次。' });
          return undefined;
        }
        this.setData({ actionError: '这次确认的结果暂时无法核对，原编号已保留，请稍后再试。' });
        return undefined;
      })
      .catch((error) => this.setData({ actionError: transportMessage(error) }));
  },

  goPublish() {
    if (this.data.gateBlocked) return;
    wx.navigateTo({ url: '/pages/lost-found/publish/index' });
  },

  goInbox() {
    if (this.data.gateBlocked) return;
    wx.navigateTo({ url: '/pages/lost-found/index' });
  },

  /** 受控拒绝页的出口:回校园页。 */
  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },
});
