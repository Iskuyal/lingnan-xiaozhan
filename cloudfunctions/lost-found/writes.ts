/**
 * 失物招领 · 写入记账（占位 / 回执 / 核对）。
 *
 * 为什么把占位和回执分成两个集合:
 *
 * 1c50463 用一个集合同时当两件事用——写入前防重复的占位、写入后供重放认出的回执。
 * 结果是「其实已经写进去了，只是响应丢了」和「确实没写进去」在库里留下的痕迹完全一样,
 * 回放无从核对;而且业务写失败补偿会删掉占位,把「已提交」的证据一起删了。
 *
 * 现在分工:
 * - `lost_found_write_intents`:写入**前**占位,靠 `_id` 唯一性挡住并发重复写;
 * - `lost_found_write_receipts`:写入**成功后**落回执,带结果摘要,永不删——
 *   这是「这次操作到底有没有落地」的第一份权威事实。
 *
 * 键用「账号 / 操作类型 / 目标 / 编号」四元组:
 * - 不带账号 → 别人的同一串编号能读到你的回执;
 * - 不带操作类型 → 同一串编号先存草稿再发布会被当成同一次;
 * - 不带目标 → 同一串编号用在两篇不同的帖上会互相顶掉。
 * 三条都在 `lost-found-phase2-write-receipt.test.cjs` 里有用例。
 *
 * ── 复审修复（eae28a2 之后）────────────────────────────────────────────────
 *
 * **一、先查回执再抢占位还不够。**
 *
 * 旧顺序对「写完之后的重放」是对的,但对**交错**是错的:
 *
 *   A 查回执（空）→ A 暂停
 *   B 查回执（空）→ B 抢占位 → B 写业务表 → B 落回执 → B 释放占位
 *   A 恢复 → A 抢占位（现在能抢到了）→ A 写业务表 → **第二条帖**
 *
 * 实测就是 `posts=2 receipts=1`。占位能抢到只说明**别人已经释放**,不说明别人没写完。
 * 现在抢到占位后**再查一次回执**,命中就当作重放——第二次读发生在「占位这个互斥量
 * 已经拿在手里」之后,所以它看到的状态不会再被同一个编号的请求改掉。
 *
 * **二、业务表写成功后,先把占位就地标成「已提交」。**
 *
 * 旧实现的两条失败路径都会留下死局:
 * - 业务写成功、还没来得及落回执就断线 → 补偿路径把占位删掉 → 同编号重试再写一条;
 * - 业务已提交、回执写失败 → 占位留成永久 `inflight` → 重试永远冲突、核对永远不明。
 *
 * 现在的顺序是「业务表 → 就地标记占位为已提交（带结果摘要）→ 写回执 → 清占位」。
 * 就地 `update` 的是一个**已经存在**的文档,不撞唯一键,比新建回执更不容易失败;
 * 标记成功之后,即便回执写不进去、即便进程立刻退出,同编号的后续请求也能从占位里
 * 读到「已提交 + 结果摘要」并正常返回。回执退化成可读副本,不再是唯一凭据。
 *
 * **三、核对要分清「明确不存在」与「读失败」。**
 *
 * 旧的 `readDoc` 把任何异常都吞成 `null`,于是一次数据库读失败会被报成
 * 「确定没写进去」,页面据此解锁重试——重试又可能在业务表其实已写入的情况下
 * 再写一条。现在读操作返回三态（`found` / `missing` / `error`）:
 * 只有**两份记录都明确不存在**才算 `absent`;任一读失败一律 `unknown`,保持锁定。
 */
import { LostFoundResponse } from './types';

const INTENTS = 'lost_found_write_intents';
const RECEIPTS = 'lost_found_write_receipts';

/**
 * 操作类型。
 *
 * `create` 覆盖发布与存草稿(两者是同一个 action,靠 body 的 status 区分);
 * `update` 覆盖编辑与草稿发布;`claim` 覆盖首次申请与补充;
 * `review` 覆盖审核;`confirm` 覆盖交接确认。
 */
export type WriteKind = 'create' | 'update' | 'claim' | 'review' | 'confirm';

const KINDS: WriteKind[] = ['create', 'update', 'claim', 'review', 'confirm'];

export interface WriteTarget {
  /** 帖子编号;`create` 时为空(帖子还不存在)。 */
  postId?: string;
  /** 申请编号;只有 `claim` / `review` / `confirm` 用得上。 */
  claimId?: string;
}

export interface WriteIntent {
  kind: WriteKind;
  ownerOpenId: string;
  clientToken: string;
  postId: string;
  claimId: string;
  createdAt: number;
  /**
   * 占位是否已就地标成「已提交」（带结果摘要）。
   *
   * 这个字段让占位同时承担「正在写」与「已写完但回执还没落」两种状态,
   * 是「业务已提交但回执写失败」能恢复的关键——见文件头第二条。
   */
  settled?: boolean;
  postIdResult?: string;
  claimIdResult?: string;
  status?: string;
}

export interface WriteReceipt extends WriteIntent {
  /** 结果摘要:调用方核对时直接拿来用,不必再去列表里猜。 */
  postIdResult?: string;
  claimIdResult?: string;
  status?: string;
}

/**
 * 「已拿到占位、可以写业务表」的凭据。
 *
 * 单独成型而不是在调用点写 `Parameters<typeof commitWrite>[2]`:后者会让 TypeScript
 * 在 `let x: ... | null = null` 之后把变量收窄成 `never`,四个调用点全部编不过。
 */
export interface WriteHandoff {
  key: string;
  intent: WriteIntent;
}

interface Db {
  collection(name: string): any;
}

function hashOf(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

/** 规范化目标:空串表示「不适用」,避免 undefined 参与键计算。 */
function normalize(target: WriteTarget | undefined): { postId: string; claimId: string } {
  const postId = target !== undefined && typeof target.postId === 'string' ? target.postId.trim() : '';
  const claimId = target !== undefined && typeof target.claimId === 'string' ? target.claimId.trim() : '';
  return { postId, claimId };
}

/**
 * 四元组的确定性键。
 *
 * 目标只取**发起时就能确定、且之后不会变**的标识:
 * - `create`:不带目标——帖子还不存在,拿客户端编的 postId 参与键会让同一次发布的重试
 *   被算成不同操作;
 * - `claim`:按帖子定位——首次申请时申请编号正是这次写入的产物,那时还不存在;
 * - `review`:按申请定位——申请号已经唯一确定它属于哪条帖,再带 postId 只会多一个
 *   可能对不上的字段(发起时往往还拿不到它);
 * - `update` / `confirm`:帖子与申请都已存在,两者都进键,同一串编号用在不同目标上
 *   不会互相顶掉。
 */
export function keyOf(kind: WriteKind, ownerOpenId: string, clientToken: string, target: WriteTarget = {}): string {
  const { postId, claimId } = normalize(target);
  let scope = '';
  if (kind === 'claim') scope = postId;
  else if (kind === 'review') scope = claimId;
  else if (kind !== 'create') scope = `${postId}#${claimId}`;
  return `${kind}#${hashOf(`${ownerOpenId}#${scope}`)}#${hashOf(clientToken)}`;
}

export function isValidKind(kind: unknown): kind is WriteKind {
  return typeof kind === 'string' && (KINDS as string[]).includes(kind);
}

export function isValidToken(clientToken: unknown): clientToken is string {
  return typeof clientToken === 'string' && clientToken.trim() !== '';
}

/**
 * 读一份记录,区分三态。
 *
 * 这个区分是本轮修复的核心之一:`missing` 表示「明确不存在」,`error` 表示
 * 「这次读没成功,不知道有没有」。把两者合并成 `null` 会让一次数据库抖动
 * 变成「确定没写过」,进而解锁一次本该被拦住的重复写入。
 */
type ReadOutcome =
  | { state: 'found'; value: Record<string, unknown> }
  | { state: 'missing' }
  | { state: 'error' };

async function readRecord(db: Db, collection: string, id: string): Promise<ReadOutcome> {
  try {
    const doc = await db.collection(collection).doc(id).get();
    const value = doc === null || doc === undefined ? undefined : doc.data;
    if (value === null || value === undefined || typeof value !== 'object') return { state: 'missing' };
    return { state: 'found', value: value as Record<string, unknown> };
  } catch (error) {
    // 云数据库「文档不存在」也走异常,与真正的读失败混在同一个通道里。
    // 只有能认出「不存在」的才当 missing,其余一律 error——宁可让用户多点一次核对,
    // 也不要在信息不足时解锁一次可能重复的写入。
    if (isMissingDocumentError(error)) return { state: 'missing' };
    return { state: 'error' };
  }
}

/**
 * 判断异常是不是「文档不存在」。
 *
 * 云数据库在文档缺失时的报错文本形如 `document.get:fail document does not exist`,
 * `errCode` 为 -1;测试桩沿用同一句式。除此之外的异常（网络、超时、5xx、
 * 权限）都不能当不存在处理。
 */
function isMissingDocumentError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const typed = error as { message?: unknown; errMsg?: unknown; errCode?: unknown };
  const text = `${typeof typed.message === 'string' ? typed.message : ''} ${typeof typed.errMsg === 'string' ? typed.errMsg : ''}`;
  return /does not exist|not exist|不存在|DOCUMENT_NOT_FOUND/i.test(text);
}

/** 把占位文档读成「已提交的结果摘要」——占位被就地标记过才有值。 */
function settledResultOf(record: Record<string, unknown>): WriteReceipt | null {
  if (record.settled !== true) return null;
  return record as unknown as WriteReceipt;
}

export interface BeginResult {
  /** `go` = 拿到占位,可以写业务表;`replay` = 已有回执,直接返回摘要;`inflight` = 别人正在写。 */
  state: 'go' | 'replay' | 'inflight';
  receipt: WriteReceipt | null;
  /** 判定为重放时的原始记录（回执或已标记的占位）,供调用方补写缺失的回执。 */
  record: Record<string, unknown> | null;
  key: string;
}

/**
 * 申请占位。
 *
 * 顺序:**先查回执 → 抢占位 → 抢到后再查一次回执**。
 *
 * - 第一次查命中 → 重放,直接回摘要,绝不重写业务表;
 * - 抢不到占位 → 再查回执（别人可能刚好写完）,仍没有再回 `inflight`;
 * - **抢到占位 → 再查一次回执**:这是复审补的那一步。占位能抢到手只说明有人释放了它
 *   （写完、或失败放弃）,不说明「这个编号没被写过」。交错里 A 会在 B 完整跑完之后
 *   才抢到占位,只有这一次复查能拦住 A 写出第二条。
 */
export async function beginWrite(
  db: Db,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
  ctx: { now: number },
): Promise<BeginResult> {
  const key = keyOf(kind, ownerOpenId, clientToken, target);
  const before = await readRecord(db, RECEIPTS, key);
  if (before.state === 'found') {
    return { state: 'replay', receipt: before.value as unknown as WriteReceipt, record: before.value, key };
  }
  // 读失败时不能当作「没有回执」直接往下写:那可能在已提交的情况下再写一条。
  // 交给调用方按「结果不明」处理（占位都不占,把判断权留给核对路径）。
  if (before.state === 'error') return { state: 'inflight', receipt: null, record: null, key };

  const { postId, claimId } = normalize(target);
  const intent: WriteIntent = { kind, ownerOpenId, clientToken, postId, claimId, createdAt: ctx.now };
  try {
    await db.collection(INTENTS).add({ data: { ...intent, _id: key } });
  } catch {
    // 抢不到占位:可能是别人正在写,也可能刚好写完了(回执刚落)。再读一次能分辨。
    const raced = await readRecord(db, RECEIPTS, key);
    if (raced.state === 'found') {
      return { state: 'replay', receipt: raced.value as unknown as WriteReceipt, record: raced.value, key };
    }
    // 占位抢不到、回执又读不到:占位文档本身也可能已被就地标记为已提交。
    const intentNow = await readRecord(db, INTENTS, key);
    if (intentNow.state === 'found') {
      const settled = settledResultOf(intentNow.value);
      if (settled !== null) {
        return { state: 'replay', receipt: settled, record: intentNow.value, key };
      }
    }
    return { state: 'inflight', receipt: null, record: null, key };
  }

  // 抢到占位之后的复查——交错防线。见函数头的第三条。
  const after = await readRecord(db, RECEIPTS, key);
  if (after.state === 'found') {
    await releaseIntent(db, key);
    return { state: 'replay', receipt: after.value as unknown as WriteReceipt, record: after.value, key };
  }
  return { state: 'go', receipt: null, record: null, key };
}

/**
 * 业务表写成功后的第一步:把占位就地标成「已提交」并带上结果摘要。
 *
 * 必须在落回执之前——它是回执写失败、或进程立刻退出时唯一还能查到的事实。
 * 就地 `update` 已存在的文档不撞唯一键,是这条链路上最不容易失败的一步。
 */
export async function settleIntent(
  db: Db,
  key: string,
  intent: WriteIntent,
  result: { postId?: string; claimId?: string; status?: string },
): Promise<void> {
  const patch: Record<string, unknown> = {
    settled: true,
    postIdResult: typeof result.postId === 'string' ? result.postId : '',
    claimIdResult: typeof result.claimId === 'string' ? result.claimId : '',
    status: typeof result.status === 'string' ? result.status : '',
    settledAt: intent.createdAt,
  };
  try {
    await db.collection(INTENTS).doc(key).update({ data: patch });
  } catch {
    // 标记失败不阻断:回执那条路还在,而且业务表已经写成功了。
    // 真正的兜底是 `commitWrite` 里「回执失败就不清占位」——那样至少不会
    // 把「已提交」的痕迹删掉。
  }
}

/** 落回执并清掉占位。业务表已写成功时调用。 */
export async function commitWrite(
  db: Db,
  key: string,
  intent: WriteIntent,
  result: { postId?: string; claimId?: string; status?: string },
): Promise<void> {
  const receipt: WriteReceipt = {
    ...intent,
    postIdResult: typeof result.postId === 'string' ? result.postId : '',
    claimIdResult: typeof result.claimId === 'string' ? result.claimId : '',
    status: typeof result.status === 'string' ? result.status : '',
  };
  try {
    await db.collection(RECEIPTS).add({ data: { ...receipt, _id: key } });
  } catch {
    // 回执写不进去:占位已经被 `settleIntent` 标成「已提交」,
    // 后续同编号请求会从占位里读到结果摘要并正常返回。
    // 这里**不清占位**——清掉就只剩业务表,而业务表无法回答「是不是同一次操作」。
    return;
  }
  await releaseIntent(db, key);
}

/**
 * 业务已提交后的完整收尾:标记占位 → 落回执 → 清占位。
 *
 * 调用点统一用这个,避免有的路径记得先标记、有的忘了。
 */
export async function completeWrite(
  db: Db,
  key: string,
  intent: WriteIntent,
  result: { postId?: string; claimId?: string; status?: string },
): Promise<void> {
  await settleIntent(db, key, intent, result);
  await commitWrite(db, key, intent, result);
}

/**
 * 重放时补写缺失的回执。
 *
 * 为什么需要:回执那一步失败过（占位被就地标记成已提交,回执没落）,之后所有请求
 * 都靠占位回答,回执永远补不上。补上它,回执才回到「可读副本」该有的位置,
 * 也让「按回执查」这类运维/对账手段重新有意义。
 *
 * 只在明确判定为重放时调用:此时业务表已经写成功,补回执不会造成重复写入。
 * `record` 直接传判定为重放的那份记录本身（回执或已标记的占位）,
 * 这样结果摘要不会被改写成空值。
 */
export async function backfillReceipt(db: Db, key: string, record: Record<string, unknown>): Promise<void> {
  const existing = await readRecord(db, RECEIPTS, key);
  if (existing.state !== 'missing') return;
  try {
    await db.collection(RECEIPTS).add({ data: { ...record, _id: key } });
  } catch {
    // 补不上不影响本次返回:占位仍然回答「已提交」。
  }
}

/** 释放占位。业务表没写成功时调用(成功时应由 completeWrite 一并清)。 */
export async function releaseIntent(db: Db, key: string): Promise<void> {
  try {
    await db.collection(INTENTS).doc(key).remove();
  } catch {
    // 残留占位只会让同编号的下一次尝试报 `inflight`,由后台清理;不改变本次返回。
  }
}

/** 放弃这次写入:既没回执也不留占位(业务表确定没写进去)。 */
export async function abortWrite(db: Db, key: string): Promise<void> {
  await releaseIntent(db, key);
}

export interface CheckWriteInput {
  kind?: unknown;
  clientToken?: unknown;
  postId?: unknown;
  claimId?: unknown;
}

/**
 * 四元组自校验:回执/占位里记的账号、操作类型、目标、编号都必须与本次询问一致。
 *
 * 键是哈希,理论上不该撞;但库里可能存在历史数据、写错键、或人手改过的行。
 * 「凭键取回来就信它」会把别人的回执当成自己的,所以取回后逐字段比对一遍。
 */
function recordMatches(
  record: Record<string, unknown>,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
): boolean {
  const { postId, claimId } = normalize(target);
  if (record.kind !== undefined && record.kind !== kind) return false;
  if (record.ownerOpenId !== undefined && record.ownerOpenId !== ownerOpenId) return false;
  if (record.clientToken !== undefined && record.clientToken !== clientToken) return false;
  // 目标按「发起时能确定的才算」比对,与 `keyOf` 的取值规则保持一致。
  if (kind === 'claim' && record.postId !== undefined && record.postId !== postId) return false;
  if (kind === 'review' && record.claimId !== undefined && record.claimId !== claimId) return false;
  if (kind !== 'create' && kind !== 'claim' && kind !== 'review') {
    if (record.postId !== undefined && record.postId !== postId) return false;
    if (record.claimId !== undefined && record.claimId !== claimId) return false;
  }
  return true;
}

function committedResponse(kind: WriteKind, receipt: Record<string, unknown>): LostFoundResponse {
  return {
    ok: true,
    failureClass: '',
    message: '',
    data: {
      state: 'committed',
      kind,
      postId: typeof receipt.postIdResult === 'string' ? receipt.postIdResult : '',
      claimId: typeof receipt.claimIdResult === 'string' ? receipt.claimIdResult : '',
      status: typeof receipt.status === 'string' ? receipt.status : '',
    },
  };
}

function unknownResponse(kind: WriteKind): LostFoundResponse {
  return { ok: true, failureClass: '', message: '', data: { state: 'unknown', kind } };
}

/**
 * 按原操作编号核对结果——服务端唯一可信的「这次写入到底有没有落地」。
 *
 * 三种状态:
 * - `committed`:有回执（或占位已被就地标记为已提交）,带上结果摘要;调用方据此跳转,
 *   不许重试;
 * - `absent`:回执与占位都**明确**不存在,确定没写进去;允许用同一编号重试;
 * - `unknown`:占位还在（有人在写或上次中断）、或任何一次读失败。**不许解锁重试**——
 *   此时重试可能产生第二条。
 *
 * `unknown` 与 `absent` 的边界是本轮修复的重点:读失败不是「不存在」。
 *
 * 只返回本人的回执:四元组键里带 `ownerOpenId`,别人的编号算出来是另一把键,
 * 自然落到 `absent`;取回之后还要再比一遍记录的字段（`recordMatches`）。
 */
export async function checkWrite(db: Db, openid: string, input: CheckWriteInput): Promise<LostFoundResponse> {
  if (!isValidKind(input.kind)) {
    return { ok: false, failureClass: 'invalid_request', message: '操作类型非法', data: {} };
  }
  if (!isValidToken(input.clientToken)) {
    return { ok: false, failureClass: 'invalid_request', message: '操作编号非法', data: {} };
  }
  const kind = input.kind;
  const clientToken = input.clientToken.trim();
  const target: WriteTarget = {
    postId: typeof input.postId === 'string' ? input.postId : '',
    claimId: typeof input.claimId === 'string' ? input.claimId : '',
  };
  const key = keyOf(kind, openid, clientToken, target);

  const receipt = await readRecord(db, RECEIPTS, key);
  if (receipt.state === 'error') return unknownResponse(kind);
  if (receipt.state === 'found') {
    if (!recordMatches(receipt.value, kind, openid, clientToken, target)) {
      return { ok: true, failureClass: '', message: '', data: { state: 'absent', kind } };
    }
    return committedResponse(kind, receipt.value);
  }

  const intent = await readRecord(db, INTENTS, key);
  if (intent.state === 'error') return unknownResponse(kind);
  if (intent.state === 'found') {
    if (!recordMatches(intent.value, kind, openid, clientToken, target)) {
      return { ok: true, failureClass: '', message: '', data: { state: 'absent', kind } };
    }
    // 占位已被就地标记为已提交:业务表确实写进去了,只是回执还没落。
    const settled = settledResultOf(intent.value);
    if (settled !== null) return committedResponse(kind, intent.value);
    return unknownResponse(kind);
  }

  return { ok: true, failureClass: '', message: '', data: { state: 'absent', kind } };
}
