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
 * - `lost_found_write_intents`:写入**前**占位,靠 `_id` 唯一性挡住并发重复写,写完全删;
 * - `lost_found_write_receipts`:写入**成功后**落回执,带结果摘要,永不删——这是
 *   「这次操作到底有没有落地」的唯一权威事实。
 *
 * 键用「账号 / 操作类型 / 目标 / 编号」四元组:
 * - 不带账号 → 别人的同一串编号能读到你的回执;
 * - 不带操作类型 → 同一串编号先存草稿再发布会被当成同一次;
 * - 不带目标 → 同一串编号用在两篇不同的帖上会互相顶掉。
 * 三条都在 `lost-found-phase2-write-receipt.test.cjs` 里有用例。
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

async function readDoc(db: Db, collection: string, id: string): Promise<Record<string, unknown> | null> {
  try {
    const doc = await db.collection(collection).doc(id).get();
    return doc.data as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface BeginResult {
  /** `go` = 拿到占位,可以写业务表;`replay` = 已有回执,直接返回摘要;`inflight` = 别人正在写。 */
  state: 'go' | 'replay' | 'inflight';
  receipt: WriteReceipt | null;
  key: string;
}

/**
 * 申请占位。
 *
 * 顺序很关键:**先查回执,再抢占位**。
 * - 有回执 → 这是重放,直接回摘要,绝不重写业务表;
 * - 没回执、抢到占位 → 可以写;
 * - 没回执、抢不到占位 → 有人正在写同一次操作,回 `inflight`。
 *
 * 反过来(先抢占位)会让「已经提交过、回执还在」的重放先去撞占位,拿不到就已写入的事实。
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
  const existing = await readDoc(db, RECEIPTS, key);
  if (existing !== null) {
    return { state: 'replay', receipt: existing as unknown as WriteReceipt, key };
  }
  const { postId, claimId } = normalize(target);
  const intent: WriteIntent = { kind, ownerOpenId, clientToken, postId, claimId, createdAt: ctx.now };
  try {
    await db.collection(INTENTS).add({ data: { ...intent, _id: key } });
  } catch {
    // 抢不到占位:可能是别人正在写,也可能刚好写完了(回执刚落)。再读一次回执能分辨。
    const raced = await readDoc(db, RECEIPTS, key);
    if (raced !== null) return { state: 'replay', receipt: raced as unknown as WriteReceipt, key };
    return { state: 'inflight', receipt: null, key };
  }
  return { state: 'go', receipt: null, key };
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
    // 回执写不进去:占位还在,后续同编号请求会看到 `inflight`。
    // 这比「补写第二条业务数据」安全——业务表已经写成功了,不能让重试再写一次。
    return;
  }
  await releaseIntent(db, key);
}

/** 释放占位。业务表没写成功时调用(成功时应由 commitWrite 一并清)。 */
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
 * 按原操作编号核对结果——服务端唯一可信的「这次写入到底有没有落地」。
 *
 * 三种状态:
 * - `committed`:有回执,带上结果摘要;调用方据此跳转,不许重试;
 * - `absent`:既没有回执也没有占位,确定没写进去;允许用同一编号重试;
 * - `unknown`:占位还在,有人在写(或上次写到一半进程没了)。**不许解锁重试**——
 *   此时重试可能产生第二条。
 *
 * 只返回本人的回执:四元组键里带 `ownerOpenId`,别人的编号算出来是另一把键,
 * 自然落到 `absent`。这一点不靠额外判断,靠键的设计。
 */
export async function checkWrite(db: Db, openid: string, input: CheckWriteInput): Promise<LostFoundResponse> {
  if (!isValidKind(input.kind)) {
    return { ok: false, failureClass: 'invalid_request', message: '操作类型非法', data: {} };
  }
  if (!isValidToken(input.clientToken)) {
    return { ok: false, failureClass: 'invalid_request', message: '操作编号非法', data: {} };
  }
  const target: WriteTarget = {
    postId: typeof input.postId === 'string' ? input.postId : '',
    claimId: typeof input.claimId === 'string' ? input.claimId : '',
  };
  const key = keyOf(input.kind, openid, input.clientToken.trim(), target);

  const receipt = await readDoc(db, RECEIPTS, key);
  if (receipt !== null) {
    return {
      ok: true,
      failureClass: '',
      message: '',
      data: {
        state: 'committed',
        kind: input.kind,
        postId: typeof receipt.postIdResult === 'string' ? receipt.postIdResult : '',
        claimId: typeof receipt.claimIdResult === 'string' ? receipt.claimIdResult : '',
        status: typeof receipt.status === 'string' ? receipt.status : '',
      },
    };
  }
  const intent = await readDoc(db, INTENTS, key);
  if (intent !== null) {
    return { ok: true, failureClass: '', message: '', data: { state: 'unknown', kind: input.kind } };
  }
  return { ok: true, failureClass: '', message: '', data: { state: 'absent', kind: input.kind } };
}
