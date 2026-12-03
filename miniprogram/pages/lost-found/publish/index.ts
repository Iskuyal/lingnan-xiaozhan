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
  LOCATION_AREAS,
  POST_CATEGORIES,
  TIME_SLOT_OPTIONS,
  checkWrite,
  createPost,
  getMyPosts,
  getPost,
  isUnknownFailure,
  newClientToken,
  postOf,
  prepareDraftPhoto,
  transportMessage,
  updatePost,
  uploadDraftPhoto,
  userMessage,
  writeStateOf,
} from '../../../services/lost-found/index';
import { DraftSuggestion, adoptPatch, draftFromPhoto } from '../../../services/lost-found/ai';
import { TraceSuggestion, loadTraceSuggestions } from '../../../services/lost-found/trace';
import { PostType, PostView, TimeSlot } from '../../../services/lost-found/types';
import { CompressionStep, planCompression } from '../../../services/timetable/photo';

interface DatasetEvent {
  currentTarget: { dataset: { area?: string; type?: string; category?: string; slot?: string; label?: string } };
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
    locationOptions: [...LOCATION_AREAS],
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
    /** AI 拍照脱敏起草（01 屏）：本机照片路径、识别中标记、建议与错误。 */
    draftPhotoPath: '',
    draftBusy: false,
    draftError: '',
    draftSuggestion: null as DraftSuggestion | null,
    /** 这次的图片是否真的过了内容安全（决定金色 tag 还是琥珀警告）。 */
    draftChecked: false,
    /** 已经出过图（用于区分「还没拍」与「拍过但没过检」两种 tag 条件）。 */
    draftCovered: false,
    /** 私密特征建议的预览串（WXML 里不做 join）。 */
    draftTraitsPreview: '',
    /** 本机课表轨迹回溯（01 屏）：胶囊、加载态、错误与当前选中的那枚。 */
    traceSuggestions: [] as TraceSuggestion[],
    traceLoading: false,
    traceError: '',
    tracePicked: '',
  },

  onLoad(options: Record<string, string | undefined>) {
    this.setData({ timeStart: this.data.today, timeEnd: this.data.today });
    const postId = options.postId;
    if (typeof postId === 'string' && postId !== '') {
      this.setData({ editPostId: postId });
      return this.loadForEdit(postId);
    }
    if (options.type === 'lost') this.setData({ type: 'lost' });
    // 新建发布也要先确认受控状态:否则未受邀账号能填完一整张表才发现提交被拒。
    return this.checkGate();
  },

  /** 用一次最轻的读取问服务端「这个账号能不能写」。 */
  checkGate() {
    return getMyPosts()
      .then((result) => {
        if (result.ok) {
          this.setData({ gateBlocked: false });
          if (this.data.type === 'lost' && this.data.traceSuggestions.length === 0 && this.data.traceError === '') {
            this.loadTrace();
          }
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
    // 轨迹只在寻物态有意义：切过去时按需读一次本机课表，读失败不影响手填。
    if (type === 'lost' && this.data.traceSuggestions.length === 0 && this.data.traceError === '') {
      this.loadTrace();
    }
  },

  /**
   * 01 屏 · 从昨天课表回填地点与时段（寻物态）。
   *
   * **纯端侧**：只调本机的 `listCourses()` / `readSettings()`，不上传课表、不写云数据库。
   * 产物只有两枚枚举字段（locationArea / timeSlot），课程名与教室号留在手机里。
   */
  loadTrace() {
    if (this.data.traceLoading) return undefined;
    this.setData({ traceLoading: true, traceError: '' });
    return loadTraceSuggestions()
      .then((outcome) => {
        this.setData({
          traceLoading: false,
          traceSuggestions: outcome.suggestions,
          traceError: outcome.error,
        });
      })
      .catch(() => {
        this.setData({ traceLoading: false, traceSuggestions: [], traceError: '暂时读不到本机课表，可以先手工填写' });
      });
  },

  /** 点一枚胶囊：只填地点与时段，不改标题、描述与私密特征。 */
  applyTrace(event: DatasetEvent) {
    const area = event.currentTarget.dataset.area;
    const slot = event.currentTarget.dataset.slot;
    const label = event.currentTarget.dataset.label;
    if (typeof area !== 'string' || area === '') return;
    const patch: Record<string, unknown> = { locationArea: area };
    if (slot === 'morning' || slot === 'noon' || slot === 'afternoon' || slot === 'evening' || slot === 'all') {
      patch.timeSlot = slot;
    }
    if (typeof label === 'string') patch.tracePicked = label;
    this.setData(patch);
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

  pickLocation(event: DatasetEvent) {
    const area = this.data.locationOptions.find((option) => option === event.currentTarget.dataset.area);
    if (area !== undefined && !this.data.gateBlocked) this.setData({ locationArea: area });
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

  /**
   * 01 屏 · 拍一张物品照片做 AI 脱敏起草。
   *
   * 全链路都是**尽力而为**：拿路径、上传、识别、内容安全任一环失败都只写 `draftError`，
   * 不动手工表单的可用性，也不清用户已经填好的内容。临时云图由服务层在用后删除。
   */
  takeDraftPhoto() {
    if (this.data.gateBlocked || this.data.draftBusy) return undefined;
    return new Promise<string>((resolve, reject) => {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['camera', 'album'],
        sizeType: ['compressed'],
        success: (result) => {
          const files = result.tempFiles ?? [];
          const first = files.length > 0 ? files[0].tempFilePath : '';
          if (typeof first !== 'string' || first === '') {
            reject(new Error('没有拿到照片'));
            return;
          }
          resolve(first);
        },
        fail: reject,
      });
    })
      .then((tempPath) => this.runDraft(tempPath))
      .catch((error) => {
        // 用户取消选图不是错误：只关闭忙碌态，不弹提示。
        const text = transportMessage(error);
        const cancelled = /cancel/i.test(text);
        this.setData({ draftBusy: false, draftError: cancelled ? '' : text });
      });
  },

  /** 读取本机临时图片大小；测试桩无文件系统接口时返回 null，不阻断原流程。 */
  draftPhotoSizeOf(filePath: string): Promise<number | null> {
    return new Promise((resolve) => {
      try {
        if (typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') {
          resolve(null);
          return;
        }
        const manager = wx.getFileSystemManager();
        if (manager === undefined || typeof manager.getFileInfo !== 'function') {
          resolve(null);
          return;
        }
        manager.getFileInfo({
          filePath,
          success: (result) => resolve(typeof result.size === 'number' ? result.size : null),
          fail: () => resolve(null),
        });
      } catch {
        resolve(null);
      }
    });
  },

  /** 走与课表识图一致的压缩阶梯，避免手机实拍原图超过 1MB 被服务端拒收。 */
  async compressDraftPhoto(filePath: string, bytes: number): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
    let current = filePath;
    let size = bytes;
    for (let attempt = 0; ; attempt += 1) {
      const step = planCompression(size, attempt);
      if (step === 'none') return { ok: true, path: current };
      if (step === 'give-up') {
        return { ok: false, message: '照片压缩后仍超过 1MB 上限，请换一张清晰小图或直接手工填写' };
      }
      const next = await this.applyDraftCompressionStep(step, current);
      if (next === null) {
        return { ok: false, message: '照片超过 1MB 且自动压缩失败，请换一张清晰小图或直接手工填写' };
      }
      current = next.path;
      size = next.size;
    }
  },

  applyDraftCompressionStep(
    step: CompressionStep,
    filePath: string,
  ): Promise<{ path: string; size: number } | null> {
    if (step === 'quality-80' || step === 'quality-60' || step === 'quality-40') {
      const quality = Number(step.slice('quality-'.length));
      return new Promise((resolve) => {
        if (typeof wx === 'undefined' || typeof wx.compressImage !== 'function') {
          resolve(null);
          return;
        }
        wx.compressImage({
          src: filePath,
          quality,
          success: (result) => {
            void this.draftPhotoSizeOf(result.tempFilePath).then((size: number | null) => resolve(size === null ? null : { path: result.tempFilePath, size }));
          },
          fail: () => resolve(null),
        });
      });
    }
    const scale = Number(step.slice('canvas-'.length));
    return new Promise((resolve) => {
      if (typeof wx === 'undefined' || typeof wx.getImageInfo !== 'function' || typeof wx.createOffscreenCanvas !== 'function') {
        resolve(null);
        return;
      }
      wx.getImageInfo({
        src: filePath,
        success: (info) => {
          try {
            const canvas = wx.createOffscreenCanvas({
              type: '2d',
              width: Math.max(1, Math.floor(info.width * scale)),
              height: Math.max(1, Math.floor(info.height * scale)),
            });
            const context = canvas.getContext('2d');
            const image = canvas.createImage();
            image.onload = () => {
              try {
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                wx.canvasToTempFilePath({
                  canvas,
                  success: (result) => {
                    void this.draftPhotoSizeOf(result.tempFilePath).then((size: number | null) => resolve(size === null ? null : { path: result.tempFilePath, size }));
                  },
                  fail: () => resolve(null),
                });
              } catch {
                resolve(null);
              }
            };
            image.onerror = () => resolve(null);
            image.src = filePath;
          } catch {
            resolve(null);
          }
        },
        fail: () => resolve(null),
      });
    });
  },

  /** 压缩（必要时）→ 上传临时图 → 让 AI 起草 → 落地建议；失败只提示，不阻断。 */
  async runDraft(tempPath: string) {
    this.setData({
      draftBusy: true, draftError: '', draftSuggestion: null, draftPhotoPath: tempPath, draftChecked: false, draftCovered: false,
    });
    let readyPath = tempPath;
    const rawSize = await this.draftPhotoSizeOf(tempPath);
    if (rawSize !== null) {
      const compressed = await this.compressDraftPhoto(tempPath, rawSize);
      if (!compressed.ok) {
        this.setData({ draftBusy: false, draftError: compressed.message });
        return null;
      }
      readyPath = compressed.path;
    }
    const extension = /\.[A-Za-z0-9]+$/u.exec(readyPath);
    const fileName = `draft${extension === null ? '.jpg' : extension[0].toLowerCase()}`;
    return prepareDraftPhoto(fileName)
      .then((prepared) => {
        if (!prepared.ok) {
          this.setData({ draftBusy: false, draftError: userMessage(prepared) });
          return null;
        }
        const cloudPath = prepared.data.cloudPath;
        if (typeof cloudPath !== 'string' || cloudPath === '') {
          this.setData({ draftBusy: false, draftError: '这次没能申请到上传路径，可以先手工填写' });
          return null;
        }
        return uploadDraftPhoto(cloudPath, readyPath)
          .catch((error) => {
            this.setData({ draftBusy: false, draftError: transportMessage(error) });
            return '';
          });
      })
      .then((fileID) => {
        if (typeof fileID !== 'string' || fileID === '') return null;
        return draftFromPhoto(fileID, { type: this.data.type }).then((outcome) => {
          if (outcome.kind === 'unavailable') {
            this.setData({ draftBusy: false, draftError: outcome.message, draftCovered: false });
            return null;
          }
          this.setData({
            draftBusy: false,
            draftError: outcome.note,
            draftSuggestion: outcome.suggestion,
            draftChecked: outcome.checked,
            draftCovered: true,
            draftTraitsPreview: outcome.suggestion.privateTraits.join('；'),
          });
          return null;
        });
      });
  },

  /**
   * 采纳建议：只填**类别 / 标题 / 公开描述 / 私密核验特征**，不发布、不动时间与地点。
   *
   * 只填空字段还是覆盖？覆盖。设计 01 屏的「一键采纳」语义是「按 AI 的起草重写这一版」，
   * 而用户在点之前已经看到了建议原文；保留旧值会拼出一段谁都没写过的文案。
   */
  adoptDraft() {
    const suggestion = this.data.draftSuggestion;
    if (suggestion === null) return;
    const patch = adoptPatch(suggestion);
    this.setData({
      category: patch.category === '' ? this.data.category : patch.category,
      title: patch.title === '' ? this.data.title : patch.title,
      description: patch.description === '' ? this.data.description : patch.description,
      verificationTraits: patch.verificationTraits === '' ? this.data.verificationTraits : patch.verificationTraits,
      draftSuggestion: null,
      draftError: '',
    });
    wx.showToast({ title: '已采纳 AI 草稿', icon: 'none' });
  },

  /** 忽略建议：清掉卡片，保留已填内容，也保留已选的图（用户可能只是想重拍）。 */
  ignoreDraft() {
    this.setData({ draftSuggestion: null, draftError: '', draftTraitsPreview: '' });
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
          // 服务端说「还在处理中」= 结果未知:与传输失败同一副面孔,保留输入与原编号。
          if (isUnknownFailure(result)) {
            this.setData({
              failure: 'pending', error: userMessage(result), retryLocked: true, checkedAfterPending: false,
            });
            return;
          }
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
   * **按原操作编号问服务端**,而不是「列表读成功就解锁」:列表里可能有同标题的旧草稿、
   * 同描述的历史帖,拿它们猜「这次写进去了」会把重试挡死,或者反过来把「其实已写入」
   * 当成没写入而重发出第二条。三种回答:
   * - `committed` → 直接跳到那条帖,不给重试;
   * - `absent` → 确定没写,解锁并沿用同一编号;
   * - `unknown`(或核对本身失败)→ 保持锁定、保留输入。
   */
  checkAfterPending() {
    if (this.data.clientToken === '') return undefined;
    return checkWrite({
      kind: this.data.editPostId === '' ? 'create' : 'update',
      clientToken: this.data.clientToken,
      postId: this.data.editPostId,
    })
      .then((result) => {
        if (!result.ok) {
          if (result.failureClass === 'forbidden') {
            this.setData({ gateBlocked: true, gateMessage: userMessage(result), retryLocked: true });
            return;
          }
          this.setData({ error: userMessage(result), retryLocked: true, checkedAfterPending: false });
          return;
        }
        const state = writeStateOf(result);
        if (state === 'committed') {
          const postId = typeof result.data.postId === 'string' && result.data.postId !== ''
            ? result.data.postId
            : this.data.editPostId;
          this.setData({ checkedAfterPending: true, retryLocked: true, failure: '', error: '' });
          if (postId !== '') {
            wx.redirectTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(postId)}` });
          }
          return;
        }
        if (state === 'absent') {
          // 确定没写进去:解锁,允许用同一编号重试。
          this.setData({ checkedAfterPending: true, retryLocked: false, failure: '', error: '' });
          wx.navigateTo({ url: '/pages/lost-found/mine/index?tab=posts' });
          return;
        }
        // unknown:写入可能还在飞,继续锁住并保留输入。
        this.setData({ retryLocked: true, checkedAfterPending: false });
      })
      .catch((error) => {
        // 核对请求本身失败:结果仍不明,保持锁定。
        this.setData({ error: transportMessage(error), retryLocked: true, checkedAfterPending: false });
      });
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
    // 结果待核实期间不许另起一次写入。
    //
    // 这是设计 25 屏「先刷新、锁住重新提交」的直接含义:上一次发布的结果还不知道,
    // 现在存草稿会发出第二次写入,并把待核对的原编号冲掉——那一次从此无法核对,
    // 而它可能已经写进库了。存草稿在这里不是「更保守的动作」,它是另一笔写。
    if (this.data.failure === 'pending') {
      this.setData({
        error: '上一次操作的结果还没核实。请先点「刷新核对结果」，确认没有写入之后再继续。',
      });
      return undefined;
    }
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
          if (isUnknownFailure(result)) {
            this.setData({
              failure: 'pending', error: userMessage(result), retryLocked: true, checkedAfterPending: false,
            });
            return;
          }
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
