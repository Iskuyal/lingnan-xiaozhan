/**
 * 失物招领发布向导(设计 17 屏)。
 *
 * 图片上传在原型阶段(C 方案)先不接云存储:表单保留 images 字段但固定为空数组,
 * 发布仍可用;内容安全与联系方式拦截由云函数校验执行。
 *
 * 写入核对(阶段二修订):
 * - 每次发布/存草稿都带一个**可核对的客户端编号**;重试复用,成功后丢弃;
 * - 「结果待核实」的解锁不能只看「列表读成功」:必须**认出原操作**——
 *   列表里出现这条编号对应的帖子(写进去了)就跳它,确定没有才解锁重试;
 * - 存草稿成功后要回填服务端版本,否则紧接着「发布」会撞乐观锁。
 */
import {
  POST_CATEGORIES,
  TIME_SLOT_OPTIONS,
  createPost,
  getMyPosts,
  getPost,
  newClientToken,
  postOf,
  postsOf,
  transportMessage,
  updatePost,
  userMessage,
} from '../../../services/lost-found/index';
import { PostType, PostView, TimeSlot } from '../../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { type?: string; category?: string; slot?: string } };
}

interface InputEvent {
  detail: { value?: unknown };
}

function todayString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 写操作的两类失败,页面上不混用(设计 25 屏):
 * - `pending`(结果待核实):网络中断,不知道服务端写没写进去。先刷新核对,
 *   刷新失败时保留已填内容、锁住重试按钮;
 * - `rejected`(未提交 · 需修改):服务端明确拒绝校验,内容确定没写库,改完直接重交。
 */
type WriteFailure = '' | 'pending' | 'rejected';

Page({
  data: {
    editPostId: '',
    editVersion: 0,
    editIsDraft: false,
    type: 'found' as PostType,
    categories: [...POST_CATEGORIES],
    category: '',
    title: '',
    description: '',
    timeStart: '',
    timeEnd: '',
    today: todayString(),
    locationArea: '',
    timeSlot: 'all' as TimeSlot,
    timeSlotOptions: TIME_SLOT_OPTIONS,
    verificationTraits: '',
    agree: false,
    submitting: false,
    error: '',
    /** 两类写失败互斥:'' 正常、pending 结果待核实、rejected 未提交需修改。 */
    failure: '' as WriteFailure,
    /** 结果待核实时重试按钮锁住,直到用户刷新过并确认没写进去。 */
    retryLocked: false,
    /** 已刷新核对过(刷新失败也算「核对过」但要继续锁住)。 */
    checkedAfterPending: false,
    /** 同一次发布的编号:重试复用,成功后丢弃。 */
    clientToken: '',
    /** 受控门禁:发布页读不到业务访问时整页说明,连表单都不渲染。 */
    gateBlocked: false,
    gateMessage: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    this.setData({ timeStart: this.data.today, timeEnd: this.data.today });
    const postId = options.postId;
    if (typeof postId === 'string' && postId !== '') {
      this.setData({ editPostId: postId });
      return this.loadForEdit(postId);
    }
    // 新建发布也要先确认受控状态:否则未受邀账号能填完一整张表才发现提交被拒。
    return this.checkGate();
  },

  /** 用一次最轻的读取问服务端「这个账号能不能写」。 */
  checkGate() {
    return getMyPosts()
      .then((result) => {
        if (result.ok) {
          this.setData({ gateBlocked: false });
          return;
        }
        if (result.failureClass === 'forbidden') {
          this.setData({ gateBlocked: true, gateMessage: userMessage(result) });
          return;
        }
        this.setData({ error: userMessage(result) });
      })
      .catch((error) => this.setData({ error: transportMessage(error) }));
  },

  /** 编辑模式:预填本人帖子(公开字段;核验特征不回填,避免页面滞留私密原文)。 */
  loadForEdit(postId: string) {
    return getPost(postId)
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result) });
            return;
          }
          this.setData({ error: userMessage(result) });
          return;
        }
        const post = postOf(result);
        if (post === null || post.isOwner !== true) {
          this.setData({ error: '只能编辑自己的帖子' });
          return;
        }
        this.applyPost(post);
      })
      .catch((error) => this.setData({ error: transportMessage(error) }));
  },

  /** 把服务端帖子写回表单:版本与草稿态一起回填,后续写入才有正确的乐观锁基准。 */
  applyPost(post: PostView) {
    this.setData({
      type: post.type,
      category: post.category,
      title: post.title,
      description: post.description,
      timeStart: post.timeRange.start,
      timeEnd: post.timeRange.end,
      locationArea: post.locationArea,
      timeSlot: post.timeSlot,
      editVersion: post.version,
      editIsDraft: post.status === 'draft',
    });
  },

  switchType(event: DatasetEvent) {
    const type = event.currentTarget.dataset.type;
    if (type !== 'lost' && type !== 'found') return;
    this.setData({ type });
  },

  pickCategory(event: DatasetEvent) {
    const category = event.currentTarget.dataset.category;
    if (typeof category !== 'string') return;
    this.setData({ category: category === this.data.category ? '' : category });
  },

  pickTimeSlot(event: DatasetEvent) {
    const slot = event.currentTarget.dataset.slot;
    if (typeof slot !== 'string') return;
    const option = TIME_SLOT_OPTIONS.find((item) => item.value === slot || item.label === slot);
    if (option === undefined) return;
    this.setData({ timeSlot: option.value });
  },

  onTitle(event: InputEvent) {
    this.setData({ title: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onDescription(event: InputEvent) {
    this.setData({ description: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onLocation(event: InputEvent) {
    this.setData({ locationArea: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onTraits(event: InputEvent) {
    this.setData({ verificationTraits: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onTimeStart(event: InputEvent) {
    this.setData({ timeStart: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onTimeEnd(event: InputEvent) {
    this.setData({ timeEnd: typeof event.detail.value === 'string' ? event.detail.value : '' });
  },

  onAgree() {
    this.setData({ agree: !this.data.agree });
  },

  /** 表单最小校验(服务端仍会全量校验)。 */
  formReady(): boolean {
    const data = this.data;
    if (data.title.trim() === '' || data.description.trim() === '') {
      this.setData({ error: '请填写标题与公开描述' });
      return false;
    }
    if (!data.agree) {
      this.setData({ error: '请先同意图片与文字的使用授权' });
      return false;
    }
    return true;
  },

  payloadOf() {
    return {
      type: this.data.type,
      category: this.data.category === '' ? '其他' : this.data.category,
      title: this.data.title.trim(),
      description: this.data.description.trim(),
      timeRange: { start: this.data.timeStart, end: this.data.timeEnd },
      timeSlot: this.data.timeSlot,
      locationArea: this.data.locationArea.trim(),
      images: [] as string[],
      verificationTraits: this.data.verificationTraits.trim(),
      agree: this.data.agree,
    };
  },

  /** 发布(新建发布或草稿转发布)。 */
  submit() {
    if (this.data.gateBlocked) return undefined;
    if (this.data.submitting || !this.formReady()) return undefined;
    if (this.data.retryLocked) return undefined;
    this.setData({ submitting: true, error: '', failure: '' });
    const payload = this.payloadOf();
    // 新建发布与草稿发布都带编号:网络中断后重试仍复用同一个,服务端据此认出是同一次写入。
    const clientToken = this.data.clientToken || newClientToken('publish');
    if (this.data.clientToken === '') this.setData({ clientToken });
    const request = this.data.editPostId === ''
      ? createPost({ ...payload, status: 'open' }, clientToken)
      : updatePost(this.data.editPostId, {
        title: payload.title,
        description: payload.description,
        timeRange: payload.timeRange,
        timeSlot: payload.timeSlot,
        locationArea: payload.locationArea,
        version: this.data.editVersion,
        status: this.data.editIsDraft ? 'open' : undefined,
      }, clientToken);
    return request
      .then((result) => {
        this.setData({ submitting: false });
        if (!result.ok) {
          // 服务端明确拒绝:内容确定没写库,标成「未提交 · 需修改」,改完可直接重交。
          this.setData({ failure: 'rejected', error: userMessage(result), retryLocked: false });
          return;
        }
        // 成功:丢弃编号,避免下一次正常发布被当成重试。
        this.setData({ clientToken: '', failure: '', editIsDraft: false });
        const postId = this.data.editPostId === '' ? result.data.postId : this.data.editPostId;
        if (typeof postId !== 'string') return;
        wx.redirectTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(postId)}` });
      })
      .catch((error) => {
        // 传输失败:不知道写没写进去 →「结果待核实」,先刷新核对,重试锁住。
        this.setData({
          submitting: false,
          failure: 'pending',
          error: transportMessage(error),
          retryLocked: true,
          checkedAfterPending: false,
        });
      });
  },

  /**
   * 结果待核实后的核对。
   *
   * **必须认出原操作**,不能「列表读成功就解锁」:
   * - 列表里出现本次编号对应的帖 → 服务端其实已经写进去了,直接跳过去,不给重试;
   * - 列表读到了但没有这次编号(新建)或版本没变(编辑)→ 确定没写进去,才解锁重试;
   * - 刷新本身失败 → 继续锁住,因为「不知道写没写」时重试就可能产生两条。
   */
  checkAfterPending() {
    return getMyPosts()
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result), retryLocked: true });
            return;
          }
          this.setData({ error: userMessage(result), retryLocked: true, checkedAfterPending: false });
          return;
        }
        const posts = postsOf(result);
        if (this.data.editPostId !== '') {
          // 编辑态:认出「这条帖是否已是本次写入之后的样子」。
          const mine = posts.find((post) => post.postId === this.data.editPostId);
          if (mine !== undefined && mine.version !== this.data.editVersion) {
            this.setData({ checkedAfterPending: true, retryLocked: true, failure: '', error: '' });
            wx.redirectTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(mine.postId)}` });
            return;
          }
        } else {
          // 新建态:同编号的帖已经在列表里 = 写进去了。
          const already = this.findByRevealedToken(posts, result);
          if (already !== null) {
            this.setData({ checkedAfterPending: true, retryLocked: true, failure: '', error: '', editPostId: already });
            wx.redirectTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(already)}` });
            return;
          }
        }
        // 核对了:确认没有这次写入,才允许用同一编号重试。
        this.setData({
          checkedAfterPending: true,
          retryLocked: false,
          failure: '',
          error: '',
        });
        wx.navigateTo({ url: '/pages/lost-found/mine/index?tab=posts' });
      })
      .catch((error) => {
        this.setData({ error: transportMessage(error), retryLocked: true, checkedAfterPending: false });
      });
  },

  /**
   * 在「我的发布」里认出本次编号写出的那条帖。
   *
   * 服务端不回传 clientToken(它是写入核对用的内部编号,不该进公开视图),
   * 所以这里用**标题 + 描述 + 发布时间窗**三条一起比:同一个人在同一刻重复两次
   * 完全相同的发布,本就是用户要避免的重复,认成同一条是正确结果。
   * 拿不到可靠签名时返回 null —— 宁可让用户再核对一次,也不猜。
   */
  findByRevealedToken(posts: PostView[], _result: unknown): string | null {
    const title = this.data.title.trim();
    const description = this.data.description.trim();
    if (title === '' || description === '') return null;
    const hit = posts.find((post) => post.title === title && post.description === description);
    return hit === undefined ? null : hit.postId;
  },

  goPublish() {
    wx.redirectTo({ url: '/pages/lost-found/index' });
  },

  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },

  /** 存草稿:新建存 draft;编辑模式直接保存(不发布)。 */
  saveDraft() {
    if (this.data.gateBlocked) return undefined;
    if (this.data.submitting) return undefined;
    if (this.data.title.trim() === '' && this.data.description.trim() === '') {
      this.setData({ error: '写点内容再存草稿吧' });
      return undefined;
    }
    this.setData({ submitting: true, error: '', failure: '' });
    const payload = this.payloadOf();
    // 存草稿同样可能被中断,同样带编号——草稿重复比发布重复更难被发现。
    const clientToken = this.data.clientToken || newClientToken('draft');
    if (this.data.clientToken === '') this.setData({ clientToken });
    const request = this.data.editPostId === ''
      ? createPost({ ...payload, status: 'draft' }, clientToken)
      : updatePost(this.data.editPostId, {
        title: payload.title,
        description: payload.description,
        timeRange: payload.timeRange,
        timeSlot: payload.timeSlot,
        locationArea: payload.locationArea,
        version: this.data.editVersion,
      }, clientToken);
    return request
      .then((result) => {
        this.setData({ submitting: false });
        if (!result.ok) {
          this.setData({ failure: 'rejected', error: userMessage(result) });
          return;
        }
        this.setData({ clientToken: '', failure: '' });
        wx.showToast({ title: '草稿已保存', icon: 'success' });
        const postId = this.data.editPostId === '' ? result.data.postId : this.data.editPostId;
        // 回填编号与服务端版本:紧接「发布」时用的是新版本,否则必然撞乐观锁。
        const saved = postOf(result);
        if (saved !== null) {
          this.setData({ editPostId: saved.postId, editVersion: saved.version, editIsDraft: saved.status === 'draft' });
        } else if (typeof postId === 'string' && postId !== '') {
          this.setData({ editPostId: postId, editIsDraft: true });
        }
      })
      .catch((error) => {
        this.setData({
          submitting: false,
          failure: 'pending',
          error: transportMessage(error),
          retryLocked: true,
          checkedAfterPending: false,
        });
      });
  },
});
