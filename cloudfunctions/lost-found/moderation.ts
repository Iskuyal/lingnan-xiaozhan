/**
 * 失物招领 · UGC 内容安全（Track A1）。
 *
 * 帖子标题/描述/关闭原因与认领关系/核验回答都要过微信 `security.msgSecCheck`。
 * 云调用必须由**小程序端**触发；没有票据时接口返回 -501001，那属于「这次调用方式不对」，
 * 不是「内容干净」——所以这里一律 fail-closed：
 *
 * | 情形 | 返回 | 说明 |
 * | --- | --- | --- |
 * | errcode 0 且 suggest=pass | 放行，`checked: true` | 真的检过且干净 |
 * | 87014 / suggest=risky | `content_rejected` | 违规，不是失败 |
 * | suggest=review | `content_rejected` | 需人工复审按拒绝处理（fail-closed 默认） |
 * | 接口不可用 / 无权限 / 其它 errcode | `internal` | 拒绝写入，让用户重试或改内容 |
 * | 超时 | `model_unavailable` | 可重试 |
 * | 空文本 | 放行，`checked: false` | 没有可检内容，**不冒充已检** |
 *
 * `detail` 只写 errcode/errmsg 与接口形态，不回显用户原文——那会把敏感串抄进日志与响应。
 */

/** 微信内容安全云调用接口（只声明用到的那一个方法，便于注入桩）。 */
export interface WechatSecurityApi {
  msgSecCheck(params: Record<string, unknown>): Promise<unknown>;
}

/** 检测结论；`checked` 表达「这次是否真的执行过检测」，与 `ok` 是两件事。 */
export interface ModerationResult {
  ok: boolean;
  failureClass: '' | 'content_rejected' | 'model_unavailable' | 'internal';
  /** 真的执行过检测（空文本、无检测能力、超时一律为 false）。 */
  checked: boolean;
  /** 排查细节；不含用户原文。 */
  detail: string;
  /** 可直接展示给学生的原因；ok 时为空串。 */
  message: string;
}

/** 默认单次检测超时：微信云调用通常 <1s，6s 与 ai 云函数的微信侧默认值同口径。 */
export const DEFAULT_MODERATION_TIMEOUT_MS = 6000;

/** `security.msgSecCheck` v2 的 scene：1 资料（与 ai 云函数默认一致）。 */
const DEFAULT_SCENE = 1;

export interface ModerationOptions {
  timeoutMs?: number;
  /** v2 形态需要的 openid；为空时退回 v1 形态（控制台/无上下文调用）。 */
  openid?: string;
  scene?: number;
}

function pass(checked: boolean, detail: string): ModerationResult {
  return { ok: true, failureClass: '', checked, detail, message: '' };
}

function reject(detail: string): ModerationResult {
  return {
    ok: false,
    failureClass: 'content_rejected',
    checked: true,
    detail,
    message: '这段内容没有通过内容安全检测，请修改后再发布',
  };
}

function unavailable(failureClass: 'model_unavailable' | 'internal', detail: string): ModerationResult {
  return {
    ok: false,
    failureClass,
    checked: false,
    detail,
    message: failureClass === 'model_unavailable'
      ? '内容安全检测超时，请稍后重试；已填写的内容不会丢失'
      : '内容安全检测暂时不可用，这次内容没有保存，请稍后重试',
  };
}

/** 带硬超时的检测调用：永不 resolve 的 promise 也必须收敛成可识别失败。 */
async function withTimeout<T>(call: Promise<T>, timeoutMs: number): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
  });
  try {
    const settled = await Promise.race([call.then((value) => ({ timedOut: false as const, value })), timeout]);
    return settled;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 从响应/异常里取 errcode 与 errmsg；两种字段名都认。 */
function fieldsOf(raw: unknown): { errCode: number; errMsg: string } {
  if (raw === null || raw === undefined || typeof raw !== 'object') return { errCode: -1, errMsg: '' };
  const source = raw as { errCode?: unknown; errcode?: unknown; errMsg?: unknown; errmsg?: unknown; message?: unknown };
  const code = source.errCode ?? source.errcode;
  const message = source.errMsg ?? source.errmsg ?? source.message;
  return {
    errCode: typeof code === 'number' && Number.isFinite(code) ? code : -1,
    errMsg: typeof message === 'string' ? message.slice(0, 120) : '',
  };
}

/** 判定一次 `msgSecCheck` 响应：errcode 与 suggest 缺一不可（v1 与 v2 两种形态都认）。 */
function judge(raw: unknown): ModerationResult {
  const { errCode, errMsg } = fieldsOf(raw);
  const payload = raw !== null && typeof raw === 'object' ? (raw as { result?: unknown }).result : undefined;
  const result = payload !== null && payload !== undefined && typeof payload === 'object'
    ? (payload as { suggest?: unknown })
    : {};
  const suggest = typeof result.suggest === 'string' ? result.suggest : '';
  const detail = `errcode=${errCode}${errMsg === '' ? '' : `｜errmsg=${errMsg}`}${suggest === '' ? '' : `｜suggest=${suggest}`}`;
  if (errCode === 87014) return reject(detail);
  if (errCode !== 0) return unavailable('internal', `${detail}｜内容安全接口不可用`);
  if (suggest === 'risky') return reject(detail);
  if (suggest === 'review') return reject(`${detail}｜review 按拒绝处理`);
  return pass(true, detail);
}

/**
 * 检测一段用户文本。
 *
 * `api` 为 `undefined` 表示云函数没拿到 `cloud.openapi.security`（SDK 版本或函数
 * `config.json` 的 openapi 声明有问题）——那是配置缺口，按 `internal` 拒绝，
 * 绝不因为「没有检测能力」就放行。
 */
export async function checkUserText(
  api: WechatSecurityApi | undefined,
  text: string,
  options: ModerationOptions = {},
): Promise<ModerationResult> {
  const content = typeof text === 'string' ? text : '';
  if (content.trim() === '') return pass(false, '没有需要检测的文字');
  if (api === undefined || typeof api.msgSecCheck !== 'function') {
    return unavailable('internal', '云函数未拿到 cloud.openapi.security（检查 wx-server-sdk 版本与函数 config.json 的 openapi 声明）');
  }
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_MODERATION_TIMEOUT_MS;
  const openid = typeof options.openid === 'string' ? options.openid : '';
  const scene = typeof options.scene === 'number' ? options.scene : DEFAULT_SCENE;
  const params: Record<string, unknown> = openid === ''
    ? { content }
    : { content, version: 2, scene, openid };
  let settled: { timedOut: true } | { timedOut: false; value: unknown };
  try {
    settled = await withTimeout(api.msgSecCheck(params), timeoutMs);
  } catch (error) {
    // 违规在 v1 形态下以异常返回（87014），必须按判定处理而不是当成服务故障。
    const judged = judge(error);
    if (judged.failureClass === 'content_rejected') return judged;
    const { errCode, errMsg } = fieldsOf(error);
    return unavailable('internal', `errcode=${errCode}${errMsg === '' ? '' : `｜errmsg=${errMsg}`}｜内容安全调用失败`);
  }
  if (settled.timedOut === true) {
    return unavailable('model_unavailable', `内容安全检测在 ${timeoutMs}ms 内没有返回`);
  }
  return judge(settled.value);
}

/**
 * 依次检测多段文本；任一段不过即整体不过。
 *
 * 逐段检测而不是拼接：`msgSecCheck` 有内容长度上限，且拼接后无法回答「是哪一段违规」，
 * 用户改起来会更盲目。
 */
export async function checkUserTexts(
  api: WechatSecurityApi | undefined,
  texts: string[],
  options: ModerationOptions = {},
): Promise<ModerationResult> {
  let checkedAny = false;
  let lastDetail = '';
  for (const text of texts) {
    const result = await checkUserText(api, text, options);
    if (!result.ok) return result;
    checkedAny = checkedAny || result.checked;
    if (result.detail !== '') lastDetail = result.detail;
  }
  return pass(checkedAny, lastDetail);
}

/**
 * 内容安全门禁：调用方把它当「先决条件」用，不通过就直接返回业务失败。
 *
 * **两种「没有检测」必须分开**（这是本模块唯一容易用错的地方）：
 * - `gate` 是 `undefined`：调用方**根本没配置**内容安全闸门。只有数据层单元测试会这样调，
 *   它们验的是状态机与幂等，不验内容安全；放行是为了让那些用例不必逐个搭桩。
 * - `gate` 存在但 `gate.api` 是 `undefined`：闸门配置了、但云函数拿不到云调用接口
 *   （SDK 版本或 `config.json` 的 openapi 声明有问题）。**这是生产路径的真实故障**，
 *   必须 fail-closed 拒绝写入。
 *
 * 云函数入口（`index.ts` 的 `moderationGate()`）**永远返回一个 gate 对象**，
 * 所以生产路径不可能落到第一种情形。
 */
export interface ModerationGate {
  /** 微信云调用接口；`undefined` 表示云函数没有检测能力（一律拒绝）。 */
  api?: WechatSecurityApi;
  timeoutMs?: number;
}

/** 检测一组文本，返回不通过时的分类与文案；通过时返回 null。 */
export async function gateTexts(
  gate: ModerationGate | undefined,
  openid: string,
  texts: string[],
): Promise<ModerationResult | null> {
  // 调用方没有配置闸门（仅数据层单测）：不做内容安全，也不假装检过。
  if (gate === undefined) return null;
  const result = await checkUserTexts(gate.api, texts, { openid, timeoutMs: gate.timeoutMs });
  return result.ok ? null : result;
}
