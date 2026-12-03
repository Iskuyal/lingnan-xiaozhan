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
  feedbackMatch,
  getPost,
  listMatches,
  matchesOf,
  postOf,
  transportMessage,
  userMessage,
  POST_STATUS_LABEL,
  POST_TYPE_LABEL,
} from '../../../services/lost-found/index';
import {
  RERANK_TOP_K,
  candidateOf,
  isAiRanked,
  matchStageNote,
  rerankMatches,
  rerankNote,
} from '../../../services/lost-found/match';
import { MatchView, PostView } from '../../../services/lost-found/types';

import { formatPostTime } from '../../../services/lost-found/format';
import { lostFoundDetailShare } from '../../../services/share';

interface DatasetEvent {
  currentTarget: { dataset: { id?: string; matchId?: string; feedback?: string } };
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
    /** 02 屏：这一批候选是怎么排出来的（AI 重排 / 规则召回 / 混合）。 */
    matchStageNote: '',
    /** AI 重排失败或不适用时的说明；空串表示这次是 AI 态。 */
    rerankNote: '',
    /** 正在做 AI 重排（页面显示「AI 比对中」）。 */
    rerankBusy: false,
    /** 记下每条候选是否 AI 排过（WXML 里不做函数调用）。 */
    aiRanked: [] as boolean[],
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
        this.applyMatches(matchesOf(result));
      })
      .catch((error) => {
        this.setData({ matchesError: transportMessage(error) });
      });
  },

  /** 落地候选并同步双态标记：AI 排过的才画金色，其余画规则召回。 */
  applyMatches(matches: MatchView[]) {
    // 优先使用服务端随公开视图返回的 candidateBrief；旧版后端缺失时收敛为空串避免 WXML 渲染 undefined。
    this.setData({
      matches: matches.map((match) => ({
        ...match,
        candidateBrief: typeof match.candidateBrief === 'string' ? match.candidateBrief : '',
      })),
      aiRanked: matches.map((match) => isAiRanked(match)),
      matchStageNote: matchStageNote(matches),
    });
  },

  /**
   * 手动触发一次 AI 证据重排（02 屏状态 A）。
   *
   * 为什么是手动而不是每次进页面都跑：重排要花一次模型调用与一次内容安全配额，
   * 而「看候选」是高频动作。页面首次只用规则召回（0 成本），要 AI 解释就点这一下。
   * 失败或输出不可用时退回规则态并把原因写在 `rerankNote` 里，绝不半截上屏。
   *
   * 候选的**公开正文**要现读：候选记录（服务端匹配表）只存解释与排名，
   * 不存正文；拿空标题去问模型等于让它凭编号猜，那正是「无依据解释」的来源。
   * 只读前 K 条，且只取公开字段（`getPost` 对非帖主不返回私密特征）。
   */
  rerankWithAi() {
    const post = this.data.post;
    if (post === null || this.data.rerankBusy || this.data.matches.length === 0) return undefined;
    const top = this.data.matches.slice(0, RERANK_TOP_K);
    this.setData({ rerankBusy: true, rerankNote: '' });
    return Promise.all(top.map((match) => getPost(match.candidatePostId).catch(() => null)))
      .then((results) => {
        const candidates = [];
        for (const [index, match] of top.entries()) {
          const result = results[index];
          const candidatePost = result !== null && result.ok ? postOf(result) : null;
          if (candidatePost === null) continue;
          // 只挑公开字段：`postOf` 里可能带 `verificationTraits`（仅本人视图），
          // `candidateOf` 的白名单会把它挡在外面。
          const candidate = candidateOf({
            postId: candidatePost.postId,
            title: candidatePost.title,
            description: candidatePost.description,
            locationArea: candidatePost.locationArea,
            timeRange: candidatePost.timeRange,
            timeSlot: candidatePost.timeSlot,
          }, match.matchId);
          if (candidate !== null) candidates.push(candidate);
        }
        if (candidates.length === 0) {
          this.setData({ rerankBusy: false, rerankNote: '候选帖暂时读不到，下面是规则召回的候选' });
          return null;
        }
        return rerankMatches(this.data.postId, { source: post, candidates })
          .then((outcome) => {
            this.setData({ rerankBusy: false, rerankNote: rerankNote(outcome) });
            if (outcome.kind !== 'rerank') return null;
            // 重排结果已落库（或写回失败但本地有解释）：重新读一遍候选，拿服务端的权威版本。
            return this.loadMatches();
          });
      })
      .catch((error) => {
        this.setData({ rerankBusy: false, rerankNote: transportMessage(error) });
      });
  },

  /** 「有帮助 / 不相关」反馈：只要不是本人帖子，服务端会拒；页面只负责发出去。 */
  sendFeedback(event: DatasetEvent) {
    const matchId = event.currentTarget.dataset.matchId;
    const feedback = event.currentTarget.dataset.feedback;
    if (typeof matchId !== 'string' || matchId === '') return undefined;
    if (feedback !== 'helpful' && feedback !== 'irrelevant') return undefined;
    return feedbackMatch(matchId, feedback)
      .then((result) => {
        if (!result.ok) {
          wx.showToast({ title: userMessage(result), icon: 'none' });
          return;
        }
        wx.showToast({ title: feedback === 'helpful' ? '已记录：有帮助' : '已记录：不相关', icon: 'none' });
      })
      .catch((error) => wx.showToast({ title: transportMessage(error), icon: 'none' }));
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

  /** 分享只取公开白名单字段，草稿与受控拒绝态自动退回校园页。 */
  onShareAppMessage() {
    return lostFoundDetailShare(this.data.post, this.data.gateBlocked);
  },
});
