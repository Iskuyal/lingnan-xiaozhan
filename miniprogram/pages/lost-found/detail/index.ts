/**
 * 失物招领帖子详情(设计 16 屏):公开信息、本人视角(私密特征/关闭/删除/候选)、
 * 他人视角(拾获帖才有认领入口)。候选列表为规则召回(未经 AI 比对,如实标注)。
 *
 * 认领入口只看拾获帖:丢失帖用来登记并发现拾获候选,对它提认领没有意义
 * (服务端同样拒绝,页面隐藏只是不让用户白填表)。
 */
import {
  closePost,
  deletePost,
  getPost,
  listMatches,
  matchesOf,
  postOf,
  transportMessage,
  userMessage,
  POST_STATUS_LABEL,
  POST_TYPE_LABEL,
} from '../../../services/lost-found/index';
import { MatchView, PostView } from '../../../services/lost-found/types';

import { formatPostTime } from '../../../services/lost-found/format';

interface DatasetEvent {
  currentTarget: { dataset: { id?: string; matchId?: string } };
}

Page({
  data: {
    postId: '',
    post: null as PostView | null,
    matches: [] as MatchView[],
    matchesError: '',
    loading: true,
    error: '',
    statusLabel: '',
    timeLabel: '',
    typeLabel: '',
    /** 能不能认领:只有拾获帖、且帖子还活跃、且不是本人发的。 */
    canClaim: false,
    claimBlockedReason: '',
    gateBlocked: false,
    gateMessage: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    const id = options.id;
    if (typeof id !== 'string' || id === '') {
      this.setData({ loading: false, error: '缺少帖子编号' });
      return;
    }
    this.setData({ postId: id });
    return this.refresh();
  },

  onShow() {
    // 从交接页返回必须重读:帖子可能已经 resolved 或 closed,不能停在旧状态。
    if (this.data.postId === '' || this.data.gateBlocked) return undefined;
    if (this.data.loading) return undefined;
    return this.refresh();
  },

  refresh() {
    this.setData({ loading: true, error: '' });
    return getPost(this.data.postId)
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({
              loading: false, gateBlocked: true, gateMessage: userMessage(result), post: null, matches: [], error: '',
            });
            return;
          }
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        const post = postOf(result);
        const claimState = this.claimStateOf(post);
        this.setData({
          loading: false,
          gateBlocked: false,
          post,
          statusLabel: post === null ? '' : (POST_STATUS_LABEL[post.status] ?? post.status),
          timeLabel: post === null ? '' : formatPostTime(post.timeRange, post.timeSlot, false),
          typeLabel: post === null ? '' : POST_TYPE_LABEL[post.type],
          canClaim: claimState.canClaim,
          claimBlockedReason: claimState.reason,
        });
        if (post !== null && post.isOwner === true && (post.status === 'open' || post.status === 'verifying' || post.status === 'matching')) {
          this.loadMatches();
        }
      })
      .catch((error) => {
        this.setData({ loading: false, error: transportMessage(error) });
      });
  },

  /** 认领入口的可用性:类型、活跃态、是否本人,三条各自给一句原因。 */
  claimStateOf(post: PostView | null): { canClaim: boolean; reason: string } {
    if (post === null) return { canClaim: false, reason: '' };
    if (post.isOwner === true) return { canClaim: false, reason: '这是你发布的帖子' };
    if (post.type !== 'found') return { canClaim: false, reason: '丢失帖用于登记并等待拾获候选，不接受认领' };
    if (post.status !== 'open' && post.status !== 'verifying' && post.status !== 'matching') {
      return { canClaim: false, reason: '这条帖子已不再接受认领' };
    }
    return { canClaim: true, reason: '' };
  },

  loadMatches() {
    this.setData({ matchesError: '' });
    return listMatches(this.data.postId)
      .then((result) => {
        if (!result.ok) {
          this.setData({ matchesError: userMessage(result) });
          return;
        }
        this.setData({ matches: matchesOf(result) });
      })
      .catch((error) => {
        this.setData({ matchesError: transportMessage(error) });
      });
  },

  goPublishEdit() {
    const post = this.data.post;
    if (post === null) return;
    wx.navigateTo({ url: `/pages/lost-found/publish/index?postId=${encodeURIComponent(post.postId)}` });
  },

  closeCurrent() {
    const post = this.data.post;
    if (post === null) return;
    wx.showModal({
      title: '关闭帖子',
      content: '关闭后将不再接受认领与匹配。是否关闭？',
      confirmText: '关闭',
      success: (res) => {
        if (!res.confirm) return;
        closePost(post.postId, '发布者主动关闭')
          .then((result) => {
            if (!result.ok) {
              wx.showToast({ title: userMessage(result), icon: 'none' });
              return;
            }
            wx.showToast({ title: '已关闭', icon: 'success' });
            this.refresh();
          })
          .catch((error) => wx.showToast({ title: transportMessage(error), icon: 'none' }));
      },
    });
  },

  deleteCurrent() {
    const post = this.data.post;
    if (post === null) return;
    wx.showModal({
      title: '删除帖子',
      content: '删除后其他人将无法查看。是否删除？',
      confirmText: '删除',
      success: (res) => {
        if (!res.confirm) return;
        deletePost(post.postId)
          .then((result) => {
            if (!result.ok) {
              wx.showToast({ title: userMessage(result), icon: 'none' });
              return;
            }
            wx.showToast({ title: '已删除', icon: 'success' });
            wx.navigateBack();
          })
          .catch((error) => wx.showToast({ title: transportMessage(error), icon: 'none' }));
      },
    });
  },

  openCandidate(event: DatasetEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    wx.navigateTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(id)}` });
  },

  /** 帖主从详情进申请处理页(带角色,返回路径按角色区分)。 */
  goClaim() {
    if (this.data.gateBlocked) return;
    wx.navigateTo({
      url: `/pages/lost-found/claim/index?postId=${encodeURIComponent(this.data.postId)}${this.data.post !== null && this.data.post.isOwner === true ? '&role=owner' : ''}`,
    });
  },

  goMine() {
    if (this.data.gateBlocked) return;
    const tab = this.data.post !== null && this.data.post.isOwner === true ? 'posts' : 'claims';
    wx.navigateTo({ url: `/pages/lost-found/mine/index?tab=${tab}` });
  },

  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },
});
