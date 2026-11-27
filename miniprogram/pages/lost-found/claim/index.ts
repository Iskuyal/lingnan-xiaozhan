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
  isUnknownFailure,
  listClaimsForPost,
  newClientToken,
  postOf,
  reviewClaim,
  settlementOfResult,
  isSettledByServer,
  submitClaim,
  transportMessage,
  userMessage,
  writeStateOf,
  CLAIM_STATUS_LABEL,
  POST_STATUS_LABEL,
} from '../../../services/lost-found/index';
import { ClaimView, LostFoundResult, PostView, handoverAction } from '../../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { claimId?: string; toStatus?: string } };
}

interface InputEvent {
  detail: { value?: unknown };
}

type Role = 'owner' | 'claimant';

type WriteFailure = '' | 'pending' | 'rejected' | 'settled';

/**
 * 待核实的是哪一次写操作。
 *
 * 这一页有三条写路径（提交核验 / 审核 / 确认交接）,它们共用同一套
 * 「编号 → 传输失败 → 核对 → 放行或锁定」的流程,所以必须记住「待核实的是哪一条」,
 * 否则核对会拿着确认的编号去问申请的写入结果,永远问不出东西。
 *
 * **发送时保存**这一点同样重要:核对是一次独立的往返,这中间页面状态可能被同页的
 * 另一次操作改写(切页返回、onShow 重读、另点一条申请)。核对必须按**发送那一刻**
 * 的编号与目标去问,现读 `this.data` 会问到另一次操作上,答案必然是「没写过」,
 * 于是解锁一次本该被拦住的重复写入。
 */
type PendingKind = '' | 'claim' | 'confirm' | 'review';

interface PendingWrite {
  kind: PendingKind;
  clientToken: string;
  postId: string;
  claimId: string;
}

const NO_PENDING: PendingWrite = { kind: '', clientToken: '', postId: '', claimId: '' };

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
    /** 待核对的操作:提交 / 审核 / 确认。 */
    pendingKind: '' as PendingKind,
    /** 审核待核对的申请编号（审核的目标是申请,不是帖子）。 */
    pendingClaimId: '',
    clientToken: '',
    /**
     * 待核对的**发送时快照**。
     *
     * 与 `pendingKind` / `pendingClaimId` / `clientToken` 并存是有意的:那三个是渲染用的
     * 页面状态,会被同页的另一次操作改写;核对只认这一份快照,保证问的是同一次操作。
     */
    pendingWrite: { ...NO_PENDING } as PendingWrite,
    /**
     * 核对后「这一笔确认已落库、但结案还没收尾」的标记。
     *
     * 它与 `failure === 'pending'` 的区别是**知道多少**:`pending` 是「不知道写没写」,
     * 这个是「确认已经写了,只是结案没落地」——所以文案与下一步动作不同:不再让人担心
     * 重复提交,而是给出「带原编号重放补完结案」这一条路,并把原编号继续留在页面上。
     */
    settlementPending: false,
    confirming: false,
    /** 发布者填写「要求补充」的说明。 */
    reviewNote: '',
    /** 受控门禁:读不到业务访问时整页说明,表单与审核按钮都不渲染。 */
    gateBlocked: false,
    gateMessage: '',
    /**
     * 最近一次**发出的**审核序号。
     *
     * 审核是这一页唯一能连点两次的写操作（两条申请各点一次）。回包顺序不保证与发出
     * 顺序一致：后发的先回来、先发的后回来是常态。没有序号时，后回来的旧响应会把
     * 已经落位的新结果覆盖掉——页面显示「需补充」，库里却是「已通过」。
     * 只有序号等于最新那次的回包才允许改写页面状态。
     */
    reviewSeq: 0,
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
    // 只清「与数据相关」的错误:待核实状态(锁、编号、待核对快照)属于页面自己的
    // 进行中操作,不能被一次重读冲掉——冲掉了用户就没法再核对那一次写入。
    // 「已按最新状态处理」同理:它是服务端刚给出的解释,而它出现后会立刻触发重读,
    // 冲掉就等于那句解释从未出现过。
    const keepActionError = this.data.failure === 'pending' || this.data.failure === 'settled';
    this.setData({ loading: true, error: '', actionError: keepActionError ? this.data.actionError : '' });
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
    this.setData({
      pendingKind: 'claim',
      // 发送时快照:核对只认这一份,不受同页后续操作影响。
      pendingWrite: { kind: 'claim', clientToken, postId: data.postId, claimId: data.claimId },
    });
    return submitClaim(data.postId, { relation: data.relation.trim(), evidence: data.evidence.trim() }, clientToken)
      .then((result) => {
        this.setData({ submitting: false });
        if (!result.ok) {
          // 服务端说「这次还在处理中」= 结果未知:保留输入与原编号,进待核实并锁住重试。
          // 把它当成「未提交 · 需修改」会让用户改完直接重交,正好撞上还在跑的那一次。
          if (isUnknownFailure(result)) {
            this.setData({ failure: 'pending', actionError: userMessage(result), retryLocked: true });
            return;
          }
          this.setData({
            failure: 'rejected', actionError: userMessage(result), pendingKind: '', pendingWrite: { ...NO_PENDING },
          });
          return;
        }        this.setData({
          relation: '', evidence: '', clientToken: '', failure: '', pendingKind: '', pendingWrite: { ...NO_PENDING },
        });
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
   * 三种回答对应三种处理:已提交 → 收尾并放行后续操作;确定没写 → 解锁并沿用同一编号;
   * 仍不明(核对失败或占位还在)→ 保持锁定。
   *
   * **确认类的「已提交」还要再分一层。** 确认写的是五个独立的条件更新(自己那半时间戳 /
   * 帖子 resolved / 申请 completed / 同帖其它申请 / 槽位),`committed` 只回答第一件事。
   * 起点把「已落库」直接当成「已收尾」:清掉 clientToken 与 pendingWrite、放开锁、刷新,
   * 而库里申请永远停在 accepted、帖子永远停在 verifying——结案不会自己落地,编号又被删了,
   * 用户再没有入口把它补完。所以这里按服务端带出的结案快照分流:
   * - 已收尾(或没有快照的非确认类)→ 照旧收尾并释放锁;
   * - 未收尾 → **保留编号与锁**,只把待核实换成「结案还没完成」,并继续给核对入口。
   *
   * 输入只取 `pendingWrite` 这一份发送时快照:现读 `this.data` 会在同页另一次操作
   * 之后问到另一次写入上(见 `PendingWrite` 的说明)。
   */
  checkAfterPending() {
    const pending = this.data.pendingWrite;
    if (pending.kind === '' || pending.clientToken === '') return undefined;
    return checkWrite({
      kind: pending.kind,
      clientToken: pending.clientToken,
      postId: pending.postId,
      claimId: pending.claimId,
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
          if (this.settlementUnfinished(result)) {
            // 确认已落库、结案未收尾:编号与锁都必须留着,否则再也补不完。
            this.setData({
              failure: 'pending',
              settlementPending: true,
              retryLocked: true,
              actionError: '这次确认已经记下，但结案还没完成。请再核对一次，或稍后重试。',
            });
            this.refresh();
            return;
          }
          // 已落库且已收尾:收尾这一次待核实。**必须解锁**——锁的语义是「这次写入的
          // 结果不明,别再交一遍」,结果清楚了锁就该放开,否则这条页面上后续的合法操作
          // 全被挡住。编号同时丢掉,免得下一次正常操作被当成重放。
          this.setData({
            retryLocked: false,
            failure: '',
            settlementPending: false,
            actionError: '',
            clientToken: '',
            pendingKind: '',
            pendingClaimId: '',
            pendingWrite: { ...NO_PENDING },
          });
          this.refresh();
          return;
        }
        if (state === 'absent') {
          // 确定没写进去:解锁,允许用同一编号重试。
          this.setData({ retryLocked: false, failure: '', settlementPending: false, actionError: '' });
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

  /**
   * 这次 `committed` 是否「确认已落库、但结案没落地」。
   *
   * 判据全部来自服务端带出的快照,页面不自己推断:
   * - 非确认类写操作没有结案这回事,一律按已收尾处理;
   * - 快照缺失或 `known: false`(服务端读失败)→ 按未收尾处理,保住锁与编号。
   *   反过来把它当已收尾就会删掉编号,而结案可能真的没落地——那个错误不可恢复;
   * - **只有「双方确认都已落库」才谈得上收尾。** 单方确认本来就该停在 `accepted`
   *   等对方,`closedOut` 为假是正常的,不能因此把锁留下——那会把正常的单方确认
   *   当成半结案,用户每次确认完都要多点一次核对。
   * - 双方都已确认时,只有 `closedOut` 才是收尾完成。
   */
  settlementUnfinished(result: LostFoundResult): boolean {
    if (this.data.pendingWrite.kind !== 'confirm') return false;
    const snapshot = settlementOfResult(result);
    if (snapshot === null || snapshot.known !== true) return true;
    return snapshot.bothConfirmed === true && snapshot.closedOut !== true;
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

  /**
   * 审核（发布者处理申请）。
   *
   * 与发布页、交接确认走同一条核对流程:编号先落进页面状态,传输失败进「结果待核实」
   * 并锁住重试。旧实现把编号用完就丢,传输失败后连「刚才那次是哪一次」都无从问起,
   * 用户只能祈祷它没写进去。
   */
  doReview(claimId: string, toStatus: string, note: string) {
    if (this.data.retryLocked) return undefined;
    // 重试时沿用原编号;新的一次处理才生成新编号。
    const reusing = this.data.pendingKind === 'review' && this.data.pendingClaimId === claimId;
    const clientToken = reusing && this.data.clientToken !== '' ? this.data.clientToken : newClientToken('review');
    const seq = this.data.reviewSeq + 1;
    this.setData({
      reviewSeq: seq,
      clientToken,
      pendingKind: 'review',
      pendingClaimId: claimId,
      // 审核的目标是申请,不是帖子:快照里也记申请编号。
      pendingWrite: { kind: 'review', clientToken, postId: this.data.postId, claimId },
      actionError: '',
      failure: '',
    });
    // 只让「最新发出」的那次回包改写页面状态:审核可以连点两次,回包顺序不保证。
    const isLatest = (): boolean => this.data.reviewSeq === seq;
    return reviewClaim(claimId, toStatus, note, clientToken)
      .then((result) => {
        if (!isLatest()) return;
        if (!result.ok) {
          // 服务端处理中/状态变化 = 结果未知:保留编号与目标,进待核实并锁住。
          if (isUnknownFailure(result)) {
            this.setData({ actionError: userMessage(result), failure: 'pending', retryLocked: true });
            return;
          }
          // **拒绝同时写了库。** 「取消一条已通过申请」撞上「双方确认都在」时,服务端
          // 会先把结案补完再回来拒绝取消。它不是「未提交 · 需修改」:那条路意味着
          // 内容确定没写库、改完可以直接重交——而这里既写了库,也没有内容可改。
          if (isSettledByServer(result)) {
            this.setData({
              actionError: userMessage(result),
              clientToken: '',
              pendingKind: '',
              pendingClaimId: '',
              pendingWrite: { ...NO_PENDING },
              failure: 'settled',
            });
            this.refresh();
            return;
          }
          // 服务端明确拒绝:确定没写库,清掉待核实标记,改完可直接重试。
          this.setData({
            actionError: userMessage(result),
            clientToken: '',
            pendingKind: '',
            pendingClaimId: '',
            pendingWrite: { ...NO_PENDING },
            failure: 'rejected',
          });
          return;
        }
        this.setData({
          reviewNote: '', clientToken: '', pendingKind: '', pendingClaimId: '', pendingWrite: { ...NO_PENDING }, failure: '',
        });
        wx.showToast({ title: '已处理', icon: 'none' });
        this.refresh();
      })
      .catch((error) => {
        if (!isLatest()) return;
        this.setData({ actionError: transportMessage(error), failure: 'pending', retryLocked: true });
      });
  },

  /**
   * 双方确认交接。按钮文案按角色:发布者「我已交付」、认领人「我已接收」。
   * 成功后重读——第一方看到「待对方确认」,第二方直接看到「已结案」。
   *
   * 与发布页同一套核对流程:带编号、失败进「结果待核实」并锁住,核对走 `checkWrite`。
   * 这是本轮复审点名的那处:旧实现失败后只留一句错误文案,用户再点一次就是
   * 一次全新的确认请求,谁也说不清上一条到底有没有落库。
   */
  confirm() {
    const claim = this.data.myClaim;
    if (claim === null || this.data.confirming) return undefined;
    if (this.data.handoverAction !== 'confirm') return undefined;
    if (this.data.gateBlocked) return undefined;
    if (this.data.retryLocked) return undefined;
    this.setData({ confirming: true, actionError: '', failure: '' });
    const clientToken = this.data.clientToken || newClientToken('confirm');
    this.setData({
      clientToken,
      pendingKind: 'confirm',
      pendingClaimId: claim.claimId,
      pendingWrite: { kind: 'confirm', clientToken, postId: this.data.postId, claimId: claim.claimId },
    });
    return confirmHandover(this.data.postId, claim.claimId, clientToken)
      .then((result) => {
        this.setData({ confirming: false });
        if (!result.ok) {
          // 服务端说「还在处理中」= 结果未知:保留编号,进待核实并锁住。
          if (isUnknownFailure(result)) {
            this.setData({ actionError: userMessage(result), failure: 'pending', retryLocked: true });
            return;
          }
          // 服务端明确拒绝:确定没写库。清掉待核实标记,重读让界面落位。
          this.setData({
            actionError: userMessage(result),
            clientToken: '',
            pendingKind: '',
            pendingClaimId: '',
            pendingWrite: { ...NO_PENDING },
            failure: 'rejected',
          });
          this.refresh();
          return;
        }
        this.setData({
          clientToken: '', pendingKind: '', pendingClaimId: '', pendingWrite: { ...NO_PENDING }, failure: '',
        });
        wx.showToast({ title: '已记录确认', icon: 'none' });
        this.refresh();
      })
      .catch((error) => {
        // 传输失败:不知道写没写进去,锁住重试等核对。
        this.setData({ confirming: false, actionError: transportMessage(error), failure: 'pending', retryLocked: true });
      });
  },

  /**
   * 半结案态的补完:用**原编号**重放一次确认。
   *
   * 为什么必须带原编号:服务端按四元组判成重放,只补完「帖子 resolved / 申请 completed /
   * 槽位释放」这些没落地的收尾,不会把这一次确认再记一遍。换一个新编号就是一次全新的
   * 确认请求——在半结案态下它会撞上「本侧已确认」的幂等分支,看起来像成功,其实什么都没推进,
   * 而且原编号从此再也查不到。
   *
   * 编号从 `pendingWrite` 取(发送时快照);没有待核对快照时退回页面上的 `clientToken`。
   */
  replayConfirm() {
    if (this.data.confirming) return undefined;
    if (this.data.gateBlocked) return undefined;
    const claim = this.data.myClaim;
    if (claim === null) return undefined;
    const pending = this.data.pendingWrite;
    const clientToken = pending.kind === 'confirm' && pending.clientToken !== ''
      ? pending.clientToken
      : this.data.clientToken;
    if (clientToken === '') return undefined;
    this.setData({ confirming: true, actionError: '' });
    return confirmHandover(this.data.postId, claim.claimId, clientToken)
      .then((result) => {
        this.setData({ confirming: false });
        if (!result.ok) {
          // 重放没成:结果仍不明,编号与锁一律保留,让用户还能再核对、再补一次。
          this.setData({
            failure: 'pending',
            settlementPending: true,
            retryLocked: true,
            actionError: userMessage(result),
          });
          return;
        }
        // 补完了:这一次待核实到此结束,编号可以丢掉(下一次是新的一次确认)。
        this.setData({
          clientToken: '',
          pendingKind: '',
          pendingClaimId: '',
          pendingWrite: { ...NO_PENDING },
          failure: '',
          settlementPending: false,
          retryLocked: false,
          actionError: '',
        });
        wx.showToast({ title: '结案已补完', icon: 'none' });
        this.refresh();
      })
      .catch((error) => {
        this.setData({
          confirming: false,
          failure: 'pending',
          settlementPending: true,
          retryLocked: true,
          actionError: transportMessage(error),
        });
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
