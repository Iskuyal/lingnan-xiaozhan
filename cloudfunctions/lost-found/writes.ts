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
const POSTS = 'lost_found_posts';
const CLAIMS = 'lost_found_claims';

/**
 * 占位多久算「没人会再来写」。
 *
 * 一个占位只在一次云函数调用的生命周期内活着(写业务表 → 标占位 → 落回执 → 清占位),
 * 正常是秒级。留 15 分钟给冷启动、重试与时钟漂移,超过就是中断留下的残骸:
 * 它挡不住任何真实的并发写入,却会让这个编号永久停在 `unknown`——用户既不能重试,
 * 也永远核对不出结果。只有过了这个窗口,占位才不再算「写入可能还在飞」。
 */
const STALE_INTENT_MS = 15 * 60 * 1000;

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

/**
 * 占位是不是「中断留下的残骸」。
 *
 * 过期占位不该再算「写入可能还在飞」:它挡不住真实并发(那次调用早已结束),
 * 却会让这个编号永久停在 `unknown`。`now` 允许调用方注入,便于测试与重放同一时刻。
 */
function isStaleIntent(record: Record<string, unknown>, now: number): boolean {
  const createdAt = typeof record.createdAt === 'number' ? record.createdAt : 0;
  return now - createdAt > STALE_INTENT_MS;
}

/** 业务表里查到的结果摘要,与回执同一形状,便于调用方统一处理。 */
interface BusinessHit {
  postId: string;
  claimId: string;
  status: string;
}

/**
 * 按原编号到**业务表**里找这次写入。
 *
 * 为什么必须有这条路:占位与回执都是记账用的辅助集合,而业务表才是「这次操作到底
 * 生效了没有」的最终事实。两个辅助写入都失败时(先标占位失败、再落回执失败),
 * 只剩业务表;只认回执与占位的核对会永远报 `unknown`,同编号重试也永远撞 `inflight`
 * ——用户被锁死在一个既不能重试、也核对不出结果的确认框里。
 *
 * 五种操作各写在自己那张表上,所以按类型分别定位。**每一条分支都必须把操作者也绑定上**:
 * 业务行上的编号是「这一段文字」,它本身不回答「是不是**你**写的这一笔」。只按编号
 * 匹配,会让另一个账号拿同一串编号问出自己的 `committed`——四元组里「操作者」那一维
 * 在业务表这条路上就空了。
 */
async function findBusinessRow(
  db: Db,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
): Promise<{ state: 'found' | 'missing' | 'error'; hit: BusinessHit | null }> {
  const { postId, claimId } = normalize(target);
  if (kind === 'create' || kind === 'update') {
    // 一次发布用 `clientToken`,一次编辑用 `lastWriteToken`:两者是不同字段,
    // 否则后一次编辑会覆盖发布编号,`checkWrite('create')` 就再也查不到自己那一笔。
    // `ownerOpenId` 也在查询条件里:同一串编号被别人用过时,查出来的必须是「没有」。
    let rows: Record<string, unknown>[] = [];
    try {
      const query = kind === 'create' ? { ownerOpenId, clientToken } : { ownerOpenId, lastWriteToken: clientToken };
      const result = await db.collection(POSTS).where(query).get();
      rows = (result.data ?? []) as Record<string, unknown>[];
    } catch {
      return { state: 'error', hit: null };
    }
    const hit = rows.find((row) => {
      if (row.deleted === true) return false;
      if (!ownerMatches(row.ownerOpenId, ownerOpenId)) return false;
      // 两种操作的「是谁写的这一笔」记在不同字段上,不能混用:
      // - `writeKind` 是**创建**时写下的类型,一行帖永远是 `create`;
      // - `lastWriteKind` 是**最后一次改这一行**的类型。
      // 拿前者去判一次编辑,会把已经落库的那一笔判成「不存在」。
      if (kind === 'create') {
        const written = typeof row.writeKind === 'string' ? row.writeKind : 'create';
        if (written !== 'create') return false;
        return true;
      }
      const written = typeof row.lastWriteKind === 'string' ? row.lastWriteKind : '';
      if (written !== 'update') return false;
      if (postId !== '' && row.postId !== postId) return false;
      return true;
    });
    if (hit === undefined) return { state: 'missing', hit: null };
    return {
      state: 'found',
      hit: {
        postId: typeof hit.postId === 'string' ? hit.postId : '',
        claimId: '',
        status: typeof hit.status === 'string' ? hit.status : '',
      },
    };
  }

  if (kind === 'confirm') {
    // 确认是**一方一条记录**:双方各自留自己的编号。
    //
    // 为什么不能只看「最后一次写入是谁」:`lastWriteToken` 只有一个位置,
    // A 确认之后 B 再确认就会把它改写成 B 的编号,A 那一笔从此在业务表上查不到——
    // 而 A 的确认时间戳还在库里,它明明已经生效了。核对会因此把一笔已提交的操作
    // 报成 `unknown`,用户被迫停在「结果未知」上。
    //
    // 更要紧的是**不能把 `lastWriteToken` 当确认证据**:那个字段记的是「最后一次改
    // 这一行的是什么操作」,一次审核也会写它。认它就意味着「帖主审核申请的编号」
    // 能被当成一次确认,把别人的写入算到自己头上。
    if (claimId === '') return { state: 'missing', hit: null };
    const read = await readRecord(db, CLAIMS, claimId);
    if (read.state === 'error') return { state: 'error', hit: null };
    if (read.state === 'missing') return { state: 'missing', hit: null };
    const row = read.value;
    // 目标绑定:帖子对不上就不是这一笔(空串表示「调用方没给帖子」,不参与比对)。
    if (postId !== '' && row.postId !== postId) return { state: 'missing', hit: null };
    // 操作者绑定:按**调用方身份**只看己方字段。
    // - 认领人:一行申请只有一个认领人,`claimantOpenId` 就是操作者,
    //   确认编号只可能记在 `claimantConfirmToken` 上;
    // - 帖主:申请自己不记帖主,归属要回到帖子上核(`ownerOpenId`)。
    // 两个字段互不通用——拿认领人的编号去答帖主的询问,等于把一个人的操作
    // 记到另一个人名下。
    if (row.claimantOpenId === ownerOpenId) {
      if (!tokenEquals(row.claimantConfirmToken, clientToken)) return { state: 'missing', hit: null };
    } else {
      const ownerOfPost = row.ownerOpenId;
      if (typeof ownerOfPost === 'string' && ownerOfPost !== '') {
        if (ownerOfPost !== ownerOpenId) return { state: 'missing', hit: null };
      } else {
        // 申请行上没有帖主字段时回查帖子;查不出来就不能认。
        const postRead = await readRecord(db, POSTS, typeof row.postId === 'string' ? row.postId : '');
        if (postRead.state === 'error') return { state: 'error', hit: null };
        if (postRead.state === 'missing') return { state: 'missing', hit: null };
        if (postRead.value.ownerOpenId !== ownerOpenId) return { state: 'missing', hit: null };
      }
      if (!tokenEquals(row.ownerConfirmToken, clientToken)) return { state: 'missing', hit: null };
    }
    return {
      state: 'found',
      hit: {
        postId: typeof row.postId === 'string' ? row.postId : '',
        claimId: typeof row.claimId === 'string' ? row.claimId : claimId,
        status: typeof row.status === 'string' ? row.status : '',
      },
    };
  }

  let rows: Record<string, unknown>[] = [];
  try {
    // 首次申请与补充都记在申请自己的 `clientToken` 上;审核只改已有申请,
    // 用单独一对字段记「最后一次写这一行的是哪次操作」。
    // 审核那条额外带操作者字段:业务行上的编号不回答「是谁处理的」。
    const query = kind === 'claim'
      ? { claimantOpenId: ownerOpenId, clientToken }
      : { lastWriteToken: clientToken, lastWriteKind: kind, lastWriteActorOpenId: ownerOpenId };
    const result = await db.collection(CLAIMS).where(query).get();
    rows = (result.data ?? []) as Record<string, unknown>[];
  } catch {
    return { state: 'error', hit: null };
  }
  const hit = rows.find((row) => {
    if (kind === 'claim') {
      if (!ownerMatches(row.claimantOpenId, ownerOpenId)) return false;
      if (postId !== '' && row.postId !== postId) return false;
      return true;
    }
    if (!ownerMatches(row.lastWriteActorOpenId, ownerOpenId)) return false;
    if (claimId !== '' && row.claimId !== claimId) return false;
    return true;
  });
  if (hit === undefined) return { state: 'missing', hit: null };
  return {
    state: 'found',
    hit: {
      postId: typeof hit.postId === 'string' ? hit.postId : '',
      claimId: typeof hit.claimId === 'string' ? hit.claimId : '',
      status: typeof hit.status === 'string' ? hit.status : '',
    },
  };
}

/** 业务行上的归属字段必须存在且严格相等——缺字段等于「不知道是谁的」。 */
function ownerMatches(value: unknown, ownerOpenId: string): boolean {
  return typeof value === 'string' && value !== '' && value === ownerOpenId;
}

/** 编号字段必须存在且严格相等——空串与缺字段都不是「这一笔」。 */
function tokenEquals(value: unknown, clientToken: string): boolean {
  return typeof value === 'string' && value !== '' && value === clientToken;
}

/**
 * 放弃这次写入的占位:让它变成「可以被接手」的状态,而不是删掉。
 *
 * 为什么留痕而不是直接删:删掉之后,同编号的下一次尝试既拿不到占位、也读不到回执,
 * 只能落到「从未发生过」——可这次操作确实发生过,只是没写进去。
 * 留痕加上 `certain` 区分两件事:
 *
 * - `certain: true`——业务表**确认没有**这次写入(例如公开行回查确认不存在)。
 *   下次核对据此报 `absent`,同一个编号可以放心重试;
 * - `certain: false`——无法排除「别人已经写完、只是回执没读到」(复查读失败)。
 *   下次核对必须报 `unknown`;重试仍然允许,因为接手前会再查一遍回执与业务表,
 *   两者都空才真的写,绝不会在已有结果上再写一次。
 *
 * 无论哪种,下一笔同编号请求都能接手:否则一次中断就把这个编号永久锁死。
 */
async function abandonIntent(db: Db, key: string, options: { certain: boolean }): Promise<void> {
  try {
    await db.collection(INTENTS).doc(key).update({
      data: { abandoned: true, abandonedCertain: options.certain === true },
    });
  } catch {
    // 标不上不影响本次返回:占位到 `STALE_INTENT_MS` 之后同样会被当成残骸接手。
  }
}

/**
 * 接手一个「已放弃 / 已过期」的占位。
 *
 * 条件更新保证只有一个请求能接手:条件里带上读到的 `createdAt`,别人先改写就命中 0 行。
 * 拿到之后 `createdAt` 刷新到现在,这个占位重新算「正在写」。
 *
 * 为什么可以安全接手:调用点刚刚确认过回执与业务表都没有这一笔。真正还在跑的那次写入
 * 必然持有占位(它没放弃),所以这里能接手只说明持有者已经结束。
 */
async function takeoverIntent(db: Db, key: string, record: Record<string, unknown>, now: number): Promise<boolean> {
  try {
    const updated = await db.collection(INTENTS).where({
      _id: key, createdAt: record.createdAt,
    }).update({ data: { abandoned: false, abandonedCertain: false, createdAt: now } });
    return updated !== undefined && updated.stats !== undefined && updated.stats.updated === 1;
  } catch {
    return false;
  }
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
export interface BeginOptions {
  /**
   * 业务表命中时**不**落回执、也**不**删占位,把收尾交给调用方。
   *
   * 为什么需要它:确认路径的重放不只判定「这一笔确认落过库」,还要判定**结案是
   * 否真的收尾**——帖子可能已被关掉、被别人结案、或双方确认都在而帖子写不进去。
   * 起点在 `beginWrite` 里一命中业务行就 `completeWrite`,于是「重放还没算完」
   * 就已经写下一条永久回执:页面据此认为这次确认已收尾,不再给核对入口,
   * 双方界面一起卡在 readonly。带上这个选项,`confirmHandover` 才有机会先跑完
   * `finishReplay`,只在它返回成功之后补回执、清占位。
   */
  deferCommit?: boolean;
}

export async function beginWrite(
  db: Db,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
  ctx: { now: number },
  options: BeginOptions = {},
): Promise<BeginResult> {
  const key = keyOf(kind, ownerOpenId, clientToken, target);
  const before = await readRecord(db, RECEIPTS, key);
  if (before.state === 'found') {
    // 取回就信它会把别人的回执当成自己的重放:回执内容与本次四元组不符时,
    // 这一笔对本调用方来说**不存在**,继续往下走自己的占位。
    if (recordMatches(before.value, kind, ownerOpenId, clientToken, target)) {
      return { state: 'replay', receipt: before.value as unknown as WriteReceipt, record: before.value, key };
    }
  }
  // 读失败时不能当作「没有回执」直接往下写:那可能在已提交的情况下再写一条。
  // 交给调用方按「结果不明」处理（占位都不占,把判断权留给核对路径）。
  if (before.state === 'error') return { state: 'inflight', receipt: null, record: null, key };

  const taken = await takeIntent(db, kind, ownerOpenId, clientToken, target, ctx.now);
  if (taken.state !== 'go') return { ...taken, key };

  // 抢到占位之后的复查——交错防线。见函数头的第三条。
  const after = await readRecord(db, RECEIPTS, key);
  if (after.state === 'found') {
    if (recordMatches(after.value, kind, ownerOpenId, clientToken, target)) {
      await releaseIntent(db, key);
      return { state: 'replay', receipt: after.value as unknown as WriteReceipt, record: after.value, key };
    }
  }
  // 复查读失败:占位刚拿到手,但无法排除「别人已经写完并落了回执」。
  // 这里必须放弃并报不明——按 `go` 走下去就会在一条已提交的编号上再写一次。
  if (after.state === 'error') {
    await abandonIntent(db, key, { certain: false });
    return { state: 'inflight', receipt: null, record: null, key };
  }

  // 业务表复查:占位与回执都可能缺失,而这一笔可能已经生效
  // (两个持久化写入都失败的那条路,或别人刚写完还没落回执)。
  // 不复查就会在同一条已提交的编号上再写一次。
  const landed = await findBusinessRow(db, kind, ownerOpenId, clientToken, target);
  if (landed.state === 'error') {
    await abandonIntent(db, key, { certain: false });
    return { state: 'inflight', receipt: null, record: null, key };
  }
  if (landed.state === 'found' && landed.hit !== null) {
    // 这一笔已经生效:把占位就地标成已提交再落回执,与 `completeWrite` 同一口径。
    // 直接删占位会让「已提交」少一份证据,只剩业务表一条路可查。
    const { postId, claimId } = normalize(target);
    const summary: Record<string, unknown> = {
      kind, ownerOpenId, clientToken, postId, claimId, createdAt: ctx.now,
      settled: true,
      postIdResult: landed.hit.postId,
      claimIdResult: landed.hit.claimId,
      status: landed.hit.status,
    };
    // 延后收尾:返回摘要让调用方判定,回执与占位都不动（见 `BeginOptions.deferCommit`）。
    if (options.deferCommit === true) {
      return { state: 'replay', receipt: summary as unknown as WriteReceipt, record: summary, key };
    }
    await completeWrite(db, key, summary as unknown as WriteIntent, {
      postId: landed.hit.postId,
      claimId: landed.hit.claimId,
      status: landed.hit.status,
    });
    return { state: 'replay', receipt: summary as unknown as WriteReceipt, record: summary, key };
  }
  return { state: 'go', receipt: null, record: null, key };
}

/**
 * 抢占位。抢不到时按「别人在写 / 别人已写完 / 残骸可接手」三种情况分流。
 *
 * 残骸(已放弃或过期)必须能被接手:否则一次中断就把这个编号永久锁死,
 * 用户既重试不了,也核对不出结果。
 */
async function takeIntent(
  db: Db,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
  now: number,
): Promise<BeginResult> {
  const key = keyOf(kind, ownerOpenId, clientToken, target);
  const { postId, claimId } = normalize(target);
  const intent: WriteIntent = { kind, ownerOpenId, clientToken, postId, claimId, createdAt: now };
  try {
    await db.collection(INTENTS).add({ data: { ...intent, _id: key } });
    return { state: 'go', receipt: null, record: null, key };
  } catch {
    // 抢不到占位:可能是别人正在写,也可能刚好写完了(回执刚落)。再读一次能分辨。
    const raced = await readRecord(db, RECEIPTS, key);
    if (raced.state === 'found' && recordMatches(raced.value, kind, ownerOpenId, clientToken, target)) {
      return { state: 'replay', receipt: raced.value as unknown as WriteReceipt, record: raced.value, key };
    }
    // 占位抢不到、回执又读不到:占位文档本身也可能已被就地标记为已提交。
    const intentNow = await readRecord(db, INTENTS, key);
    if (intentNow.state === 'found') {
      // 同样要复核四元组:占位缺字段、或记的是另一次操作时,不能凭键认成自己的。
      if (recordMatches(intentNow.value, kind, ownerOpenId, clientToken, target)) {
        const settled = settledResultOf(intentNow.value);
        if (settled !== null) {
          return { state: 'replay', receipt: settled, record: intentNow.value, key };
        }
        // 残骸:上一次写到一半就断了。接手它,让这个编号还能再试一次。
        if (intentNow.value.abandoned === true || isStaleIntent(intentNow.value, now)) {
          const owned = await takeoverIntent(db, key, intentNow.value, now);
          if (owned) return { state: 'go', receipt: null, record: null, key };
        }
      }
      // 占位还在、也接手不了:但**业务表**可能已经有这一笔(两个持久化都写失败的那条路)。
      // 业务行存在就说明这次写入确实生效了,按重放回答,不必等占位自己过期。
      const landed = await findBusinessRow(db, kind, ownerOpenId, clientToken, target);
      if (landed.state === 'found' && landed.hit !== null) {
        // **结果摘要按调用方四元组显式构造,不展开 `intentNow.value`。**
        //
        // 那份占位没能通过 `recordMatches`(缺字段、或记的是另一次操作),它的字段
        // 不能进回执:展开它就等于把一份未校验的记录冒充成这次的凭据——缺
        // `ownerOpenId` 的脏行会顺着回执流进调用方,下一轮核对又把它当成自己的。
        // 真正证明这一笔生效的是业务行,摘要也只从业务行取。
        const settled: Record<string, unknown> = {
          kind,
          ownerOpenId,
          clientToken,
          postId: intent.postId,
          claimId: intent.claimId,
          createdAt: now,
          settled: true,
          postIdResult: landed.hit.postId,
          claimIdResult: landed.hit.claimId,
          status: landed.hit.status,
        };
        return { state: 'replay', receipt: settled as unknown as WriteReceipt, record: settled, key };
      }
    }
    return { state: 'inflight', receipt: null, record: null, key };
  }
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

/**
 * 放弃这次写入,但留下「不确定」的痕迹(结果未知,不能当作没写)。
 *
 * 与 `abortWrite` 的区别只在业务表的状态:确认没写才用 `abortWrite`(清掉占位,
 * 编号回到从未用过的样子);无法确认时用这个——占位留着,核对据此报 `unknown`,
 * 同编号重试仍可接手(接手前会再查回执与业务表,两者都空才真的写)。
 */
export async function abandonWrite(db: Db, key: string): Promise<void> {
  await abandonIntent(db, key, { certain: false });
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
 *
 * **缺失字段一律不认**(早期版本对 `undefined` 放行)。理由与业务行同一条口径:
 * 一行缺 `ownerOpenId` 的记录不回答「这是谁写的」,把它当成自己的回执,核对就会报
 * `committed`、重放就会返回别人的结果——一次脏数据直接把两件事同时判错。
 * 必填字段只有四个:操作类型、操作者、编号,以及本次操作对应的目标字段。
 */
function recordMatches(
  record: Record<string, unknown>,
  kind: WriteKind,
  ownerOpenId: string,
  clientToken: string,
  target: WriteTarget,
): boolean {
  const { postId, claimId } = normalize(target);
  if (record.kind !== kind) return false;
  if (!ownerMatches(record.ownerOpenId, ownerOpenId)) return false;
  if (!tokenEquals(record.clientToken, clientToken)) return false;
  // 目标按「发起时能确定的才算」比对,与 `keyOf` 的取值规则保持一致。
  // `postId` / `claimId` 在处理申请与确认时都可能以空串落进记录(发起时还不存在),
  // 所以这里比的是「记录里那个值与本次询问是否相等」,而不是「必须非空」。
  if (kind === 'claim') {
    if (typeof record.postId !== 'string' || record.postId !== postId) return false;
  } else if (kind === 'review') {
    if (typeof record.claimId !== 'string' || record.claimId !== claimId) return false;
  } else if (kind !== 'create') {
    if (typeof record.postId !== 'string' || record.postId !== postId) return false;
    if (typeof record.claimId !== 'string' || record.claimId !== claimId) return false;
  }
  return true;
}

function committedResponse(
  kind: WriteKind,
  receipt: Record<string, unknown>,
  settlement: SettlementSnapshot | null = null,
): LostFoundResponse {
  const data: Record<string, unknown> = {
    state: 'committed',
    kind,
    postId: typeof receipt.postIdResult === 'string' ? receipt.postIdResult : '',
    claimId: typeof receipt.claimIdResult === 'string' ? receipt.claimIdResult : '',
    status: typeof receipt.status === 'string' ? receipt.status : '',
  };
  if (settlement !== null) data.settlement = settlement;
  return { ok: true, failureClass: '', message: '', data };
}

/**
 * 结案快照:确认类 `committed` 时一并带出。
 *
 * 为什么必须有它:**「这一笔确认落过库」与「结案已经收尾」是两件事**。
 *
 * 确认路径是「写自己那半时间戳 → 写帖子 resolved → 写申请 completed → 关同帖其它申请
 * → 释放槽位」五段独立的条件更新。任何一段之后中断,都会留下「两个时间戳都在、申请仍
 * `accepted`、帖子仍 `verifying`」的半结案态。此刻按原编号核对,业务行上本侧的确认编号
 * 是查得到的,于是核对报 `committed`——它回答的只是前一件事。
 *
 * 起点把这个 `committed` 无条件当成「已收尾」:页面据此清掉编号、放开锁、刷新,
 * 而库里申请永远停在 `accepted`、帖子永远停在 `verifying`。结案不会自己落地,
 * 用户也再没有入口把它补完——因为编号被删了。
 *
 * 所以核对必须把结案状态一并读出来交给页面判断。这里只读,不写库。
 */
export interface SettlementSnapshot {
  /** 申请与帖子都读到了,快照可判读;读失败时为 `false`,页面必须按「仍不明」处理。 */
  known: boolean;
  claimStatus: string;
  postStatus: string;
  resolvedClaimId: string;
  /** 双方确认时间是否都已落库（决定这是「半结案」还是「还没到最后一步」）。 */
  bothConfirmed: boolean;
  /**
   * 结案是否真的收尾了。
   *
   * 判据与领域文档的结算不变量同一条:申请 `completed` 且帖子 `resolved` 且
   * `resolvedClaimId` 就是本条。三者缺一都不算——单看帖子会把「帖子先写成
   * resolved、申请还没跟上」当成已收尾,单看申请会把「申请 completed、帖子被退回
   * verifying」当成已收尾。
   */
  closedOut: boolean;
}

function confirmedAtSet(value: unknown): boolean {
  return typeof value === 'number';
}

/**
 * 读结案快照。**只读**:`checkWrite` 是核对路径,不得因为核对就写库。
 *
 * 读失败时返回 `known: false`,而不是「没结案」:一次读抖动被当成「结案没落地」,
 * 页面会以为需要重放;反过来被当成「已收尾」则会删掉编号,把半结案态永久锁死。
 * 两种情况都错,如实报「判不出来」才是唯一安全答案。
 */
async function settlementSnapshotOf(
  db: Db,
  claimId: string,
  postId: string,
): Promise<SettlementSnapshot> {
  const unknown: SettlementSnapshot = {
    known: false,
    claimStatus: '',
    postStatus: '',
    resolvedClaimId: '',
    bothConfirmed: false,
    closedOut: false,
  };
  if (claimId === '') return unknown;
  const claimRead = await readRecord(db, CLAIMS, claimId);
  if (claimRead.state !== 'found') return unknown;
  const claim = claimRead.value;
  const effectivePostId = postId !== ''
    ? postId
    : (typeof claim.postId === 'string' ? claim.postId : '');
  if (effectivePostId === '') return unknown;

  const postRead = await readRecord(db, POSTS, effectivePostId);
  if (postRead.state !== 'found') return unknown;
  const post = postRead.value;

  const claimStatus = typeof claim.status === 'string' ? claim.status : '';
  const postStatus = typeof post.status === 'string' ? post.status : '';
  const resolvedClaimId = typeof post.resolvedClaimId === 'string' ? post.resolvedClaimId : '';
  const bothConfirmed = confirmedAtSet(claim.ownerConfirmedAt) && confirmedAtSet(claim.claimantConfirmedAt);
  const closedOut = claimStatus === 'completed' && postStatus === 'resolved' && resolvedClaimId === claimId;
  return { known: true, claimStatus, postStatus, resolvedClaimId, bothConfirmed, closedOut };
}

function unknownResponse(kind: WriteKind): LostFoundResponse {
  return { ok: true, failureClass: '', message: '', data: { state: 'unknown', kind } };
}

/**
 * 让失败响应也能表达「结果未知」。
 *
 * 为什么需要:写入路径上的「这次还在处理中」「状态已变化，请刷新」都是**结果未知**
 * ——服务端并不知道那一次到底写没写进去。可它们的 `failureClass` 与「写入前就被拒绝」
 * 完全一样（`conflict`）,页面只能靠猜,于是把「未知」渲染成「未提交 · 需修改」,
 * 用户改完直接重交,正好撞上还在跑的那一次。
 *
 * 现在凡是不确定的失败,`data.state` 都显式写 `unknown`;确定的拒绝不写这个字段。
 * 页面据此分流,不需要解析文案。
 */
export function unknownFailure(
  failureClass: LostFoundResponse['failureClass'],
  message: string,
): LostFoundResponse {
  return { ok: false, failureClass, message, data: { state: 'unknown' } };
}/**
 * 按原操作编号核对结果——服务端唯一可信的「这次写入到底有没有落地」。
 *
 * 三种状态:
 * - `committed`:有回执、占位已被就地标记为已提交、或**业务表里查得到这一笔**;
 *   带上结果摘要,调用方据此跳转,不许重试;
 * - `absent`:回执、占位与业务表三方都**明确不存在**,确定没写进去;允许用同一编号重试;
 * - `unknown`:占位还在（写入在飞）、或任何一次读失败。**不许解锁重试**——
 *   此时重试可能产生第二条。
 *
 * 两处是本轮修复的重点:
 *
 * 1. **业务表也是证据**。占位与回执都是记账辅助集合,两个都写失败时只剩业务表;
 *    只认它们会让「其实已经写进去了」永远报 `unknown`,用户被锁死。
 * 2. **absent 必须是稳定结论**。核对不是原子的:读完回执为空之后,那笔写入可能正好
 *    落地并清掉占位——此时占位也读不到,单看两次读就是 `absent`,而它已经提交了。
 *    所以下 `absent` 之前必须**复读一次回执**;复读期间有落地迹象就报 `committed`。
 *
 * `unknown` 与 `absent` 的边界是本轮修复的重点:读失败不是「不存在」。
 *
 * 只返回本人的回执:四元组键里带 `ownerOpenId`,别人的编号算出来是另一把键,
 * 自然落到 `absent`;取回之后还要再比一遍记录的字段（`recordMatches`）。
 */
export async function checkWrite(
  db: Db,
  openid: string,
  input: CheckWriteInput,
  ctx: { now?: number } = {},
): Promise<LostFoundResponse> {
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
  const now = typeof ctx.now === 'number' ? ctx.now : Date.now();

  /**
   * 确认类核对回答 `committed` 时,顺带读出结案快照。
   *
   * 「这一笔确认落过库」与「结案已经收尾」是两件事,共用同一个 `committed` 会让页面
   * 把半结案态当成已完成:清编号、放锁、刷新,结案永不落地（见 `SettlementSnapshot`）。
   * 快照只读,它不改库——收敛仍靠带原编号的 `confirmHandover` 重放。
   */
  const committed = async (record: Record<string, unknown>): Promise<LostFoundResponse> => {
    if (kind !== 'confirm') return committedResponse(kind, record);
    const recordClaimId = typeof record.claimIdResult === 'string' ? record.claimIdResult : '';
    const recordPostId = typeof record.postIdResult === 'string' ? record.postIdResult : '';
    const targetIds = normalize(target);
    const settlement = await settlementSnapshotOf(
      db,
      recordClaimId !== '' ? recordClaimId : targetIds.claimId,
      recordPostId !== '' ? recordPostId : targetIds.postId,
    );
    return committedResponse(kind, record, settlement);
  };

  const receipt = await readRecord(db, RECEIPTS, key);
  if (receipt.state === 'error') return unknownResponse(kind);
  if (receipt.state === 'found') {
    // **记账文档不匹配 ≠ 这一笔没写。**
    //
    // 回执与占位都是记账辅助集合,业务表才是「这次操作到底生效了没有」的最终事实。
    // 起点在这里直接 `absent`:一行缺 `ownerOpenId` 的旧格式回执(或记错键的脏数据)
    // 就会让一笔**已经落库**的写入被报成「确定没写」,页面据此解锁一次重复写入。
    // 这里只把这份文档当成「对本调用方无效」——不认它、也不据此下 `absent` 结论,
    // 继续往下走业务表与后续核对。
    if (recordMatches(receipt.value, kind, openid, clientToken, target)) {
      return await committed(receipt.value);
    }
  }

  const intent = await readRecord(db, INTENTS, key);
  if (intent.state === 'error') return unknownResponse(kind);

  let intentRecord: Record<string, unknown> | null = null;
  if (intent.state === 'found') {
    if (recordMatches(intent.value, kind, openid, clientToken, target)) {
      // 占位已被就地标记为已提交:业务表确实写进去了,只是回执还没落。
      if (settledResultOf(intent.value) !== null) return await committed(intent.value);
      intentRecord = intent.value;
    }
    // 不匹配时同样只是「这份文档不算证据」,不短路——继续查业务表。
  }

  // 业务表:两个记账写入都失败时唯一还能回答「有没有生效」的地方。
  const business = await findBusinessRow(db, kind, openid, clientToken, target);
  if (business.state === 'error') return unknownResponse(kind);
  if (business.state === 'found' && business.hit !== null) {
    return await committed({
      ...(intentRecord ?? {}),
      postIdResult: business.hit.postId,
      claimIdResult: business.hit.claimId,
      status: business.hit.status,
    });
  }

  // 走到这里:回执空、业务表也空。下 `absent` 之前复读一次回执——
  // 这中间可能正好有一笔写入落地并清掉了占位(见文件头第二条)。
  const reconfirm = await readRecord(db, RECEIPTS, key);
  if (reconfirm.state === 'error') return unknownResponse(kind);
  // 不匹配同样不短路:脏回执不是「确定没写」的证据,继续往下走。
  if (reconfirm.state === 'found' && recordMatches(reconfirm.value, kind, openid, clientToken, target)) {
    return await committed(reconfirm.value);
  }
  const intentAgain = await readRecord(db, INTENTS, key);
  if (intentAgain.state === 'error') return unknownResponse(kind);
  if (intentAgain.state === 'found') {
    const againMatches = recordMatches(intentAgain.value, kind, openid, clientToken, target);
    if (againMatches) {
      const settledAgain = settledResultOf(intentAgain.value);
      if (settledAgain !== null) return await committed(intentAgain.value);
      // 已放弃且放弃时确认过业务表没写 → 这才是「确认未提交」。
      if (intentAgain.value.abandoned === true) {
        // 放弃时「无法确认」的那一笔,此刻读已经恢复:再回查一次业务表。
        //
        // 为什么必须回查:`abandonedCertain: false` 记的是**放弃那一刻**的事实
        // （那次读失败了）。如果此后再也不复查,这个编号就永远停在 `unknown`——
        // 用户既不能重试,也核对不出结果,只能等残骸窗口过去。而读恢复之后,
        // 业务表是能给出确定答案的:没有这一笔就该报 `absent` 放行重试。
        if (intentAgain.value.abandonedCertain === true) return absentResponse(kind);
        const lateBusiness = await findBusinessRow(db, kind, openid, clientToken, target);
        if (lateBusiness.state === 'error') return unknownResponse(kind);
        if (lateBusiness.state === 'found' && lateBusiness.hit !== null) {
          return await committed({
            ...intentAgain.value,
            postIdResult: lateBusiness.hit.postId,
            claimIdResult: lateBusiness.hit.claimId,
            status: lateBusiness.hit.status,
          });
        }
        // **这里不能直接下 `absent`。**
        //
        // 业务表此刻为空只说明「这一瞬间查不到」,不说明「这一笔没写」:核对途中
        // 可能正好有一次接手它的写入在提交——回执落下、占位被清,紧接着 T2 又把
        // 业务行上共享的 `lastWriteToken` 覆盖掉。起点在这一步直接返回 `absent`,
        // 跳过了末尾那次回执复读,于是「已提交」被报成「确定没写」,
        // 页面据此解锁一次重复写入。继续走到末尾的复读再下结论。
      } else if (!isStaleIntent(intentAgain.value, now)) {
        // 残骸(过期未清)不再算「写入可能还在飞」:它挡不住真实并发,却会锁死这个编号。
        return unknownResponse(kind);
      }
    }
  }

  // `absent` 必须是**稳定结论**:读完业务表为空之后,那一笔可能正好落地——
  // 而它的两个记账写入都失败时,回执与占位都读不到,只剩业务表能回答。
  // 前面那次业务表回查发生在复读回执之前,所以这里必须再回查一次业务表:
  // 少了这一步,「核对期间落库」会被报成「确定没写」,页面据此解锁一次重复写入。
  const businessAgain = await findBusinessRow(db, kind, openid, clientToken, target);
  if (businessAgain.state === 'error') return unknownResponse(kind);
  if (businessAgain.state === 'found' && businessAgain.hit !== null) {
    return await committed({
      postIdResult: businessAgain.hit.postId,
      claimIdResult: businessAgain.hit.claimId,
      status: businessAgain.hit.status,
    });
  }

  // 最后一道:复读回执。
  //
  // 为什么业务表两次都空还不够:业务行上的编号是**共享的一个位置**。核对期间那一笔
  // 可能已经落库(回执落下、占位清掉),紧接着另一笔更新把 `lastWriteToken` 改写成
  // 自己的——此刻业务表已经查不到原来那一笔,占位也早被清了,只差这最后一次回执读。
  // 少了它,「已提交」会被报成「确定没写」,页面据此解锁一次重复写入。
  const lastReceipt = await readRecord(db, RECEIPTS, key);
  if (lastReceipt.state === 'error') return unknownResponse(kind);
  if (lastReceipt.state === 'found' && recordMatches(lastReceipt.value, kind, openid, clientToken, target)) {
    return await committed(lastReceipt.value);
  }

  return absentResponse(kind);
}

function absentResponse(kind: WriteKind): LostFoundResponse {
  return { ok: true, failureClass: '', message: '', data: { state: 'absent', kind } };
}
