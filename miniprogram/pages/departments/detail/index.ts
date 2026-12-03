import {
  buildDepartmentDetail,
  NOT_FOUND_COPY,
  NOT_FOUND_TITLE,
  type DepartmentDetailView,
} from '../../../services/departments';
import { callAi, failureRetryable, failureText, transportMessage } from '../../../services/ai';
import { departmentDetailShare, departmentDetailTimeline } from '../../../services/share';
import {
  ChatTurn,
  QA_OFFLINE_NOTE,
  QA_SOURCE_NOTE,
  QaOption,
  WELCOME_TEXT,
  appendTurn,
  conversationOf,
  copyActivitySourceUrl,
  guardTurn,
  markQaDismissed,
  qaChatEvent,
  qaDismissed,
  qaPanelPatch,
  replaceConversation,
  resetConversation,
  safetyNoteFor,
  sourceNoteFor,
  toggledTrustTurn,
  withTrust,
} from '../qa';

interface InputEvent {
  detail: { value?: unknown };
}

interface DatasetEvent {
  currentTarget: { dataset: { text?: string; url?: string; index?: number } };
}

/**
 * 部门详情（Ticket 07：可就该部门继续追问）。
 *
 * 页面顶部是组织信息，紧跟一个问答面板（面板做法移植自 PR #29）：AI 给出这个部门的
 * 追问建议，回答只依据随包提供的已核实资料；模型不可用时如实提示，资料照常展示。
 *
 * 交互仍按 main 的既有约定：进入自动展开一次、可收起、关过之后不再自动弹
 * （与列表页共用同一条持久标记与同一份会话，返回列表后对话不丢）。
 */
Page({
  data: {
    detail: null as DepartmentDetailView | null,
    /** 抬头红色徽记：取组织名首字，与列表页的称呼口径一致。 */
    mark: '',
    notFound: false,
    notFoundTitle: NOT_FOUND_TITLE,
    notFoundCopy: NOT_FOUND_COPY,
    qaOpen: false,
    /** 这个页面的对话固定属于 URL 里的部门（未知部门不显示面板）。 */
    qaDepartmentId: '',
    qaPrompt: WELCOME_TEXT,
    qaMessages: [] as ChatTurn[],
    qaOptions: [] as QaOption[],
    qaSuggestionList: [] as string[],
    qaInput: '',
    qaSending: false,
    qaError: '',
    qaCapWarning: '',
    qaSourceNote: QA_SOURCE_NOTE,
    qaSafetyNote: '',
    qaOfflineNote: QA_OFFLINE_NOTE,
    /** 这次失败还能不能重试：额度用完不给（重试只会再失败一次），其余阶段给。 */
    qaRetryable: false,
  },
  onLoad(query: Record<string, string | undefined> | undefined) {
    const id = query ? query.id : undefined;
    const detail = buildDepartmentDetail(id);
    this.setData({
      detail,
      mark: detail === null ? '' : Array.from(detail.name)[0] ?? '',
      notFound: detail === null,
      qaDepartmentId: detail === null || typeof id !== 'string' ? '' : id,
    });
    if (detail !== null) this.refreshQa();
  },
  /**
   * 进入这台页面自动展开一次（与列表页同一套交互与同一条持久标记：关过就不再弹）；
   * 从别处返回时只把共享会话重新读一遍，不重置——返回后可以接着问。
   */
  onShow() {
    if (this.data.detail === null) return;
    if (this.data.qaOpen) {
      this.refreshQa();
      return;
    }
    if (qaDismissed()) return;
    this.openQa();
  },
  refreshQa() {
    this.setData(qaPanelPatch({ departmentId: this.data.qaDepartmentId }));
  },
  /** 详情页的首屏入口保留上下文，点击后滚到下方的部门问答面板。 */
  scrollToQa() {
    if (!this.data.qaOpen) this.openQa();
    setTimeout(() => wx.pageScrollTo({ selector: '#department-qa-panel', duration: 250 }), 40);
  },
  /** 打开面板。与列表页不同：这里不清空对话（用户要清空可以点「重新开始对话」）。 */
  openQa() {
    if (this.data.qaOpen || this.data.detail === null) return;
    this.setData({
      qaOpen: true,
      qaError: '',
      qaCapWarning: '',
      qaSourceNote: QA_SOURCE_NOTE,
      qaSafetyNote: '',
      qaRetryable: false,
    });
    this.refreshQa();
  },
  closeQa() {
    markQaDismissed();
    this.setData({ qaOpen: false });
  },
  restartConversation() {
    if (this.data.qaDepartmentId === '') return;
    resetConversation(this.data.qaDepartmentId);
    this.refreshQa();
  },
  /** 点追问建议：等价于填进输入框再发送。 */
  askSuggestion(event: DatasetEvent) {
    const text = event.currentTarget.dataset.text;
    if (typeof text !== 'string' || text.length === 0) return;
    this.setData({ qaInput: text });
    return this.sendQuestion();
  },
  onQaInput(event: InputEvent) {
    const raw = event.detail === undefined ? '' : event.detail.value;
    this.setData({ qaInput: typeof raw === 'string' ? raw : '' });
  },
  /** 追问：与列表页同一套（守卫、失败文案、内容安全提示），只是部门固定为当前页。 */
  sendQuestion() {
    const text = this.data.qaInput.trim();
    const departmentId = this.data.qaDepartmentId;
    if (text === '' || this.data.qaSending || departmentId === '') return;
    appendTurn(departmentId, { role: 'user', text });
    const history = conversationOf(departmentId);
    this.setData({ qaMessages: history, qaInput: '', qaSending: true, qaError: '' });
    return callAi(qaChatEvent(history, departmentId))
      .then((result) => {
        if (!result.ok) {
          this.setData({
            qaSending: false,
            qaError: failureText(result),
            qaCapWarning: result.capWarning,
            // 额度用完不给重试入口（设计图 04）：重试只会得到同一句。
            qaRetryable: failureRetryable(result),
          });
          return;
        }
        // 截断标记挂在**这一条**回答上（模板据此挂提示条）；不是页面级状态。
        const turn = withTrust(guardTurn(result.text, departmentId, text, result.citations, result.truncated === true), result);
        // 来源条使用guardTurn已核对的条目，不把原始返回重新填回上屏结果。
        appendTurn(departmentId, turn);
        this.setData({
          qaMessages: conversationOf(departmentId),
          qaSending: false,
          qaError: '',
          qaRetryable: false,
          qaCapWarning: result.capWarning,
          qaSafetyNote: safetyNoteFor(result.safety),
          qaSourceNote: sourceNoteFor(result.safety),
        });
      })
      .catch((error) => {
        this.setData({ qaSending: false, qaError: transportMessage(error), qaRetryable: true });
      });
  },
  /**
   * 重试上一条提问：**复用 sendQuestion**，不另造一套请求。
   *
   * 两个入口都走这里：回答被截断（没写完）与失败（没等到回答）。取对话里最近一条
   * 学生提问填回输入框再发一次——失败时上一条提问留在对话里，正是为了这一步。
   */
  onQaRetry() {
    if (this.data.qaSending) return;
    const messages: ChatTurn[] = this.data.qaMessages;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'user') {
        this.setData({ qaInput: messages[index].text });
        return this.sendQuestion();
      }
    }
    return undefined;
  },
  /** 点检索来源条：复制官网原文链接（交互实现收在 qa.ts，见 qa.wxml）。 */
  copyActivitySource(event: DatasetEvent) {
    copyActivitySourceUrl(event.currentTarget.dataset.url ?? '');
  },
  /** 展开/收起某条回答的可信证据条（03 屏，与部门列表页对齐）。 */
  toggleTrust(event: DatasetEvent) {
    const index = event.currentTarget.dataset.index;
    if (typeof index !== 'number' || this.data.qaDepartmentId === '') return;
    const departmentId = this.data.qaDepartmentId;
    const next = toggledTrustTurn(conversationOf(departmentId), index);
    replaceConversation(departmentId, next);
    this.setData({ qaMessages: conversationOf(departmentId) });
  },
  goBackToList() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/departments/index' });
  },
  copySource() {
    const detail = this.data.detail;
    if (!detail) return;
    wx.setClipboardData({
      data: detail.sourceUrl,
      success: () => wx.showToast({ title: '来源链接已复制', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  onShareAppMessage() {
    return departmentDetailShare(this.data.detail);
  },
  onShareTimeline() {
    return departmentDetailTimeline(this.data.detail);
  },
});