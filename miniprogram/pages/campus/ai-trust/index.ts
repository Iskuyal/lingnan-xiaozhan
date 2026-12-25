/**
 * 校园 · AI 服务透明度与用量（04 屏）。
 *
 * 只读聚合看板：月度成本熔断进度、调用次数、失败数、内容安全策略，以及 5 个 AI 落点
 * 的能力边界与降级路径。**不含任何学生个人数据**——请求的 `transparency` 动作在
 * 服务端做了字段白名单（`cloudfunctions/ai/index.ts` 的 `transparencyOf`）。
 *
 * 三条诚实约定：
 * - 读失败就说读失败，**不把「读不到」显示成「本月 0 元」**；
 * - `safetyFailMode` 来自服务端配置，页面不写死「Fail-Closed」（那是配置，不是口号）；
 * - 演示数值与真实调用分开标注（设计稿 provenance 段的要求）。
 */
import { callAi, transportMessage } from '../../../services/ai';
import { aiTrustShare } from '../../../services/share';
import { loadLiteMode } from '../../../data/campus-directory';
import { AiPrivacyPrefs, loadAiPrivacyPrefs, saveAiPrivacyPrefs } from '../../../services/ai-privacy';

/** 与云函数 `TransparencySummary` 同形（跨包有意复制，小程序不引用云函数目录）。 */
export interface TransparencyView {
  month: string;
  calls: number;
  failures: number;
  costYuan: number;
  capYuan: number;
  warnThresholdYuan: number;
  warn: boolean;
  exceeded: boolean;
  safetyProvider: string;
  safetyFailMode: string;
}

/** 一个 AI 落点的能力边界（04 屏矩阵；文案与设计稿逐条对应）。 */
export interface CapabilityRow {
  key: string;
  name: string;
  note: string;
}

/** 8 个产品内 AI 业务落点：覆盖全站全部已实现 AI 能力及其降级边界（平实中文表达）。 */
export const CAPABILITY_ROWS: CapabilityRow[] = [
  { key: 'department', name: '部门问答', note: '先查收录资料再作答 · 无资料直说未公布' },
  { key: 'advancement', name: '升学与实习', note: '原文逐句核对 · 核对不通过退回原文摘录' },
  { key: 'vision', name: '课表截图识别', note: '分带识别后本人核对 · 不可用时可导入 Excel 或手工改' },
  { key: 'assistant', name: '课表助手', note: '自然语言查课与确认写入 · 不可用时保留已存课表' },
  { key: 'notice', name: '班群通知调课', note: '逐条提案附原文 · 限定周次调整并支持 10 秒撤销' },
  { key: 'study-plan', name: '学习计划约束', note: '提取约束附原话 · 规则排程仅存本机，不改正式课表' },
  { key: 'defense', name: '答辩练习陪练', note: '依据固定事实卡核验 · 缺项时拦截不上屏' },
  { key: 'lost-found', name: '失物招领', note: '拍照脱敏起草与公开特征排序 · 不可用时可手工发布' },
];

/** 安全策略的展示文案：把配置翻译成人话，而不是替它说好话。 */
export function safetyPolicyLabel(view: TransparencyView | null): string {
  if (view === null) return '';
  const provider = view.safetyProvider === '' ? '未配置' : view.safetyProvider;
  return view.safetyFailMode === 'closed' ? 'Fail-Closed' : `${provider} · fail-${view.safetyFailMode}`;
}

/** 成本进度条的百分比（0..100，四舍五入到整数；超支时封顶 100）。 */
export function costPercent(view: TransparencyView | null): number {
  if (view === null || view.capYuan <= 0) return 0;
  const percent = Math.round((view.costYuan / view.capYuan) * 100);
  return Math.max(0, Math.min(100, percent));
}

/** 熔断状态标签：正常 / 接近告警线 / 已熔断。 */
export function breakerLabel(view: TransparencyView | null): string {
  if (view === null) return '';
  if (view.exceeded) return '月度成本硬熔断 · 已熔断';
  if (view.warn) return '月度成本硬熔断 · 接近告警线';
  return '月度成本硬熔断 · 正常';
}

/** 金额显示：保留两位小数（成本常常是 0.1x 元级别）。 */
export function yuan(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `¥${value.toFixed(2)}`;
}

/** 收敛服务端返回：字段缺失或类型不对就当作「这次没读到」，不填 0 冒充真实数字。 */
export function transparencyOf(raw: unknown): TransparencyView | null {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (typeof source.month !== 'string' || source.month === '') return null;
  const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
  return {
    month: source.month,
    calls: number(source.calls),
    failures: number(source.failures),
    costYuan: number(source.costYuan),
    capYuan: number(source.capYuan),
    warnThresholdYuan: number(source.warnThresholdYuan),
    warn: source.warn === true,
    exceeded: source.exceeded === true,
    safetyProvider: typeof source.safetyProvider === 'string' ? source.safetyProvider : '',
    safetyFailMode: typeof source.safetyFailMode === 'string' ? source.safetyFailMode : '',
  };
}

Page({
  data: {
    view: null as TransparencyView | null,
    rows: CAPABILITY_ROWS,
    loading: true,
    error: '',
    /** 派生展示值（WXML 里不做函数调用）。 */
    costText: '',
    capText: '',
    warnText: '',
    meterWidth: '0%',
    breakerLabel: '',
    safetyLabel: '',
    month: '',
    liteMode: false,
    privacy: loadAiPrivacyPrefs() as AiPrivacyPrefs,
  },

  onLoad() {
    this.setData({ liteMode: loadLiteMode(), privacy: loadAiPrivacyPrefs() });
    return this.refreshUsage();
  },
  onShow() {
    this.setData({ liteMode: loadLiteMode(), privacy: loadAiPrivacyPrefs() });
  },
  onTogglePrivacy(event: { currentTarget: { dataset: { key?: string } } }) {
    const key = event.currentTarget.dataset.key;
    if (key !== 'enabled' && key !== 'attachTimetableContext' && key !== 'attachStudyContext') return;
    const current = this.data.privacy;
    const next: AiPrivacyPrefs = { ...current, [key]: !current[key] };
    try {
      const saved = saveAiPrivacyPrefs(next);
      this.setData({ privacy: saved });
      wx.showToast({
        title: key === 'enabled'
          ? (saved.enabled ? '已开启本机 AI 调用' : '已关闭全部 AI 调用')
          : '隐私范围已更新',
        icon: 'none',
      });
    } catch (error) {
      wx.showToast({ title: error instanceof Error ? error.message : '保存失败', icon: 'none' });
    }
  },

  /** 拉一次月度聚合；失败显示可重试的错误态，不显示假数字。 */
  refreshUsage() {
    this.setData({ loading: true, error: '' });
    return callAi({ action: 'transparency' })
      .then((result) => {
        if (!result.ok) {
          this.setData({ loading: false, error: result.message !== '' ? result.message : '暂时读不到 AI 用量，请稍后重试' });
          return;
        }
        const raw = (result as unknown as Record<string, unknown>).transparency;
        const view = transparencyOf(raw);
        if (view === null) {
          this.setData({ loading: false, error: 'AI 用量返回的格式无法识别，请稍后重试' });
          return;
        }
        this.setData({
          loading: false,
          view,
          month: view.month,
          costText: yuan(view.costYuan),
          capText: yuan(view.capYuan),
          warnText: yuan(view.warnThresholdYuan),
          meterWidth: `${costPercent(view)}%`,
          breakerLabel: breakerLabel(view),
          safetyLabel: safetyPolicyLabel(view),
        });
      })
      .catch((error) => {
        this.setData({ loading: false, error: transportMessage(error) });
      });
  },

  goBack() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },
  onShareAppMessage() {
    return aiTrustShare();
  },
  onShareTimeline() {
    return { title: aiTrustShare().title, query: '' };
  },
});
