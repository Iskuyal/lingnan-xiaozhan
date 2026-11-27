/**
 * 失物招领认领核验页(设计 18–25 屏):两种角色共用一页。
 *
 * - 认领人(B):提交核验 / 补充核验 / 确认接收;表单默认留空——服务端对认领人视角把
 *   `evidence` 投影为空,预填一律与实现冲突。
 * - 发布者(A):查看申请列表、要求补充、拒绝、通过、确认交付。
 *
 * 确认按钮不按 claim 状态一刀切:三态的 claim 状态都是 accepted,能做什么取决于
 * `ownerConfirmedAt` / `claimantConfirmedAt` 谁已经有值(设计 22–24 屏)。
 *
 * 写入核对(阶段二修订):提交与补充都带**可核对的客户端编号**。补充的重放要能被认出,
 * 否则「写完但响应丢了」后的重试会撞 `needs_more_info` 条件更新而失败。
 */
import {
  checkWrite,
  claimsOf,
  confirmHandover,
  getMyClaims,
  getPost,
  listClaimsForPost,
  newClientToken,
  postOf,
  reviewClaim,
  submitClaim,
  transportMessage,
  userMessage,
  writeStateOf,
  CLAIM_STATUS_LABEL,
  POST_STATUS_LABEL,
} from '../../../services/lost-found/index';
import { ClaimView, PostView, handoverAction } from '../../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { claimId?: string; toStatus?: string } };
}

interface InputEvent {
  detail: { value?: unknown };
}

type Role = 'owner' | 'claimant';

type WriteFailure = '' | 'pending' | 'rejected';

Page({
  data: {
    postId: '',
    claimId: '',
    role: '' as Role | '',
    post: null as PostView | null,
    isOwner: false,
    claims: [] as ClaimView[],
    /** 本角色这条申请的当前状态(认领人视角就一条)。 */
    myClaim: null as ClaimView | null,
    /** 本角色能不能点确认:confirm / readonly。 */
    handoverAction: 'readonly' as 'confirm' | 'readonly',
    relation: '',
    evidence: '',
    submitting: false,
    loading: true,
    error: '',
    actionError: '',
    claimStatusLabel: '',
    claimStatusLabelOf: CLAIM_STATUS_LABEL,
    postStatusLabel: '',
    failure: '' as WriteFailure,
    retryLocked: false,
    clientToken: '',
    confirming: false,
    /** 发布者填写「要求补充」的说明。 */
    reviewNote: '',
    /** 受控门禁:读不到业务访问时整页说明,表单与审核按钮都不渲染。 */
    gateBlocked: false,
    gateMessage: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    const postId = options.postId;
    if (typeof postId !== 'string' || postId === '') {
      this.setData({ loading: false, error: '缺少帖子编号' });
      return;
    }
    const role = options.role === 'owner' || options.role === 'claimant' ? (options.role as Role) : '';
    const claimId = typeof options.claimId === 'string' ? options.claimId : '';
    this.setData({ postId, role, claimId });
    return this.refresh();
  },

  onShow() {
    // 从「我的认领」补充完再回来时重读,避免显示旧状态。受控拒绝态不再重读。
    if (this.data.postId === '' || this.data.gateBlocked) return undefined;
    if (this.data.loading) return undefined;
    return this.refresh();
  },

  refresh() {
    this.setData({ loading: true, error: '', actionError: '' });
    return getPost(this.data.postId)
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({
              loading: false, gateBlocked: true, gateMessage: userMessage(result), post: null, claims: [], myClaim: null, error: '',
            });
            return;
          }
          this.setData({ loading: false, error: userMessage(result) });
          return;
        }
        const post = postOf(result);
        const isOwner = post !== null && post.isOwner === true;
        this.setData({
          loading: false,
          gateBlocked: false,
          post,
          isOwner,
          role: this.data.role === '' ? (isOwner ? 'owner' : 'claimant') : this.data.role,
          postStatusLabel: post === null ? '' : (POST_STATUS_LABEL[post.status] ?? post.status),
        });
        if (isOwner) return this.loadClaimsForOwner();
        return this.loadMyClaim();
      })
      .catch((error) => this.setData({ loading: false, error: transportMessage(error) }));
  },

  /** 发布者视角:帖内全部申请。 */
  loadClaimsForOwner() {
    return listClaimsForPost(this.data.postId)
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result), claims: [], myClaim: null });
            return;
          }
          this.setData({ actionError: userMessage(result) });
          return;
        }
        const claims = claimsOf(result);
        const accepted = claims.find((claim) => claim.status === 'accepted' || claim.status === 'completed') ?? null;
        this.setData({
          claims,
          myClaim: accepted,
          handoverAction: accepted === null ? 'readonly' : handoverAction(accepted, 'owner'),
          claimStatusLabel: accepted === null ? '' : (CLAIM_STATUS_LABEL[accepted.status] ?? accepted.status),
        });
      })
      .catch((error) => this.setData({ actionError: transportMessage(error) }));
  },

  /** 认领人视角:自己那条申请。 */
  loadMyClaim() {
    return getMyClaims()
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result), claims: [], myClaim: null });
            return;
          }
          this.setData({ actionError: userMessage(result) });
          return;
        }
        const claims = claimsOf(result).filter((claim) => claim.postId === this.data.postId);
        const mine = claims.length > 0 ? claims[0] : null;
        this.setData({
          claims,
          myClaim: mine,
          claimId: mine === null ? this.data.claimId : mine.claimId,
          handoverAction: mine === null ? 'readonly' : handoverAction(mine, 'claimant'),
          claimStatusLabel: mine === null ? '' : (CLAIM_STATUS_LABEL[mine.status] ?? mine.status),
        });
      })
      .catch((error) => this.setData({ actionError: transportMessage(error) }));
  },

  onRelation(event: InputEvent) {
    this.setData({ relation: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onEvidence(event: InputEvent) {
    this.setData({ evidence: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onNote(event: InputEvent) {
    this.setData({ reviewNote: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  /** 认领人:首次提交或补充。两种情况都复用同一接口,服务端按状态分流。 */
  submit() {
    const data = this.data;
    if (data.gateBlocked) return undefined;
    if (data.submitting || data.retryLocked) return undefined;
    if (data.relation.trim() === '' || data.evidence.trim() === '') {
      this.setData({ actionError: '请填写关系说明与核验信息' });
      return undefined;
    }
    this.setData({ submitting: true, actionError: '', failure: '' });
    const clientToken = data.clientToken || newClientToken('claim');
    if (data.clientToken === '') this.setData({ clientToken });
    return submitClaim(data.postId, { relation: data.relation.trim(), evidence: data.evidence.trim() }, clientToken)
      .then((result) => {
        this.setData({ submitting: false });
        if (!result.ok) {
          this.setData({ failure: 'rejected', actionError: userMessage(result) });
          return;
        }
        this.setData({ relation: '', evidence: '', clientToken: '', failure: '' });
        wx.showToast({ title: '核验信息已提交，等待发布者复核', icon: 'none' });
        this.refresh();
      })
      .catch((error) => {
        // 传输失败:保留输入,标「结果待核实」并锁住重试。
        this.setData({
          submitting: false,
          failure: 'pending',
          actionError: transportMessage(error),
          retryLocked: true,
        });
      });
  },

  /**
   * 结果待核实后的核对。
   *
   * **必须按原操作编号问服务端**,不能「读一遍我的认领、看到有申请就解锁」——
   * 同一条帖上早就有旧申请时,那个判断会把「其实没写进去」看成「已经写进去了」。
   * 三种回答对应三种处理:已提交 → 跳过去,不许重试;确定没写 → 解锁并沿用同一编号;
   * 仍不明(核对失败或占位还在)→ 保持锁定。
   */
  checkAfterPending() {
    return checkWrite({
      kind: 'claim',
      clientToken: this.data.clientToken,
      postId: this.data.postId,
      claimId: this.data.claimId,
    })
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result), retryLocked: true });
            return;
          }
          // 核对本身失败:结果仍不明,保持锁定。
          this.setData({ actionError: userMessage(result), retryLocked: true });
          return;
        }
        const state = writeStateOf(result);
        if (state === 'committed') {
          this.setData({ retryLocked: true, failure: '', actionError: '', clientToken: '' });
          this.refresh();
          wx.navigateTo({ url: '/pages/lost-found/mine/index?tab=claims' });
          return;
        }
        if (state === 'absent') {
          this.setData({ retryLocked: false, failure: '', actionError: '' });
          wx.navigateTo({ url: '/pages/lost-found/mine/index?tab=claims' });
          return;
        }
        // unknown:写入可能还在飞,不许解锁。
        this.setData({ retryLocked: true });
      })
      .catch((error) => {
        // 核对请求本身失败:保留输入并继续锁住。
        this.setData({ actionError: transportMessage(error), retryLocked: true });
      });
  },

  review(event: DatasetEvent) {
    const { claimId, toStatus } = event.currentTarget.dataset;
    if (typeof claimId !== 'string' || typeof toStatus !== 'string') return;
    if (toStatus === 'accepted') {
      wx.showModal({
        title: '通过申请',
        content: '通过后进入交接确认，请确认对方信息与你的核验特征相符。',
        confirmText: '通过',
        success: (res) => {
          if (!res.confirm) return;
          this.doReview(claimId, toStatus, '');
        },
      });
      return;
    }
    if (toStatus === 'needs_more_info') {
      // 要求补充必须带说明:认领人看不到要求原文就没法补。
      const note = this.data.reviewNote.trim() === '' ? '请再补充一个只有失主才知道的细节' : this.data.reviewNote.trim();
      this.doReview(claimId, toStatus, note);
      return;
    }
    this.doReview(claimId, toStatus, this.data.reviewNote.trim() === '' ? '核验信息不符' : this.data.reviewNote.trim());
  },

  doReview(claimId: string, toStatus: string, note: string) {
    // 审核同样带编号:写完但响应丢了,重放能认出来,而不是再处理一次。
    const clientToken = newClientToken('review');
    return reviewClaim(claimId, toStatus, note, clientToken)
      .then((result) => {
        if (!result.ok) {
          this.setData({ actionError: userMessage(result) });
          return;
        }
        this.setData({ reviewNote: '' });
        wx.showToast({ title: '已处理', icon: 'none' });
        this.refresh();
      })
      .catch((error) => this.setData({ actionError: transportMessage(error) }));
  },

  /**
   * 双方确认交接。按钮文案按角色:发布者「我已交付」、认领人「我已接收」。
   * 成功后重读——第一方看到「待对方确认」,第二方直接看到「已结案」。
   */
  confirm() {
    const claim = this.data.myClaim;
    if (claim === null || this.data.confirming) return undefined;
    if (this.data.handoverAction !== 'confirm') return undefined;
    if (this.data.gateBlocked) return undefined;
    this.setData({ confirming: true, actionError: '' });
    return confirmHandover(this.data.postId, claim.claimId)
      .then((result) => {
        this.setData({ confirming: false });
        if (!result.ok) {
          this.setData({ actionError: userMessage(result) });
          this.refresh();
          return;
        }
        wx.showToast({ title: '已记录确认', icon: 'none' });
        this.refresh();
      })
      .catch((error) => {
        this.setData({ confirming: false, actionError: transportMessage(error) });
      });
  },

  /** 返回:按角色回各自的重进落点(设计 22–24 屏的返回路径)。 */
  goBack() {
    const target = this.data.isOwner ? 'posts' : 'claims';
    wx.navigateTo({ url: `/pages/lost-found/mine/index?tab=${target}` });
  },

  goMine() {
    wx.navigateTo({ url: '/pages/lost-found/mine/index?tab=claims' });
  },

  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },
});
