/**
 * 我的失物招领(设计 26/27 屏):「我的发布」与「我的认领」两个页签。
 *
 * 为什么有这一页:认领人退出后必须能回来查进度——只靠记住帖子编号走不通(阶段一 D1)。
 * 已通过之后的按钮不按 claim 状态一刀切,而是按 `ownerConfirmedAt` / `claimantConfirmedAt`
 * 投影:三态的 claim 状态都是 accepted,能做什么取决于谁已经确认过。
 */
import {
  confirmHandover,
  getMyClaims,
  getMyPosts,
  claimsOf,
  postsOf,
  transportMessage,
  userMessage,
  POST_STATUS_LABEL,
  POST_TYPE_LABEL,
  CLAIM_STATUS_LABEL,
} from '../../../services/lost-found/index';
import { ClaimView, PostView, handoverAction } from '../../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { id?: string; tab?: string; claimId?: string; postId?: string; action?: string } };
}

type Tab = 'posts' | 'claims';

/** 一屏只显示一个页签的数据;两个页签各自有 loading/error,互不覆盖。 */
Page({
  data: {
    tab: 'posts' as Tab,
    posts: [] as PostView[],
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
  },

  onLoad(options: Record<string, string | undefined>) {
    const tab = options.tab === 'claims' ? 'claims' : 'posts';
    this.setData({ tab });
  },

  onShow() {
    this.refresh();
  },

  refresh() {
    return this.data.tab === 'claims' ? this.loadClaims() : this.loadPosts();
  },

  loadPosts() {
    this.setData({ loading: true, error: '' });
    return getMyPosts()
      .then((result) => {
        if (!result.ok) {
          // 读取失败保留上次成功的列表,只在顶部插错误条:刷成空白会让人以为帖子丢了。
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        this.setData({ loading: false, posts: postsOf(result) });
      })
      .catch((error) => this.setData({ loading: false, error: transportMessage(error) }));
  },

  /** 服务端已明确答复的那条失败要留下来——重读列表不能顺手把它擦掉。 */
  loadClaims(options: { keepActionError?: boolean } = {}) {
    this.setData(options.keepActionError === true ? { loading: true, error: '' } : { loading: true, error: '', actionError: '' });
    return getMyClaims()
      .then((result) => {
        if (!result.ok) {
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        const claims = claimsOf(result);
        const handoverOf: Record<string, string> = {};
        for (const claim of claims) handoverOf[claim.claimId] = handoverAction(claim, 'claimant');
        this.setData({ loading: false, claims, handoverOf });
      })
      .catch((error) => this.setData({ loading: false, error: transportMessage(error) }));
  },

  switchTab(event: DatasetEvent) {
    const tab = event.currentTarget.dataset.tab;
    if (tab !== 'posts' && tab !== 'claims') return;
    if (tab === this.data.tab) return;
    this.setData({ tab, error: '', actionError: '' });
    this.refresh();
  },

  openDetail(event: DatasetEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    wx.navigateTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(id)}` });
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

  openClaimHandover(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return;
    wx.navigateTo({
      url: `/pages/lost-found/claim/index?postId=${encodeURIComponent(postId)}&claimId=${encodeURIComponent(claimId)}&role=claimant`,
    });
  },

  /**
   * 卡片直点确认(设计 27 屏 C②):与交接页写的是同一个字段,不产生第二条申请。
   * 成功后重读列表,让三态自己落位——界面不猜。
   */
  confirmFromCard(event: DatasetEvent) {
    const { postId, claimId } = event.currentTarget.dataset;
    if (typeof postId !== 'string' || postId === '' || typeof claimId !== 'string' || claimId === '') return;
    if (this.data.confirming !== '') return;
    this.setData({ confirming: claimId, actionError: '' });
    return confirmHandover(postId, claimId)
      .then((result) => {
        this.setData({ confirming: '' });
        if (!result.ok) {
          // 服务端明确拒绝(状态已变化等):如实告知并重读,不假装成功。
          // 重读时保留这条提示——用户要看到「为什么没成功」。
          this.setData({ actionError: userMessage(result) });
          this.loadClaims({ keepActionError: true });
          return;
        }
        wx.showToast({ title: '已记录确认', icon: 'none' });
        this.loadClaims();
      })
      .catch((error) => {
        // 网络中断:保留页面内容,提示先刷新,不自动重试。
        this.setData({ confirming: '', actionError: transportMessage(error) });
      });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/lost-found/publish/index' });
  },

  goInbox() {
    wx.navigateTo({ url: '/pages/lost-found/index' });
  },
});
