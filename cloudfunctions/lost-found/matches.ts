/**
 * 失物招领 · 候选召回数据层(LF-3 规则版,LF-4 接 AI 重排)。
 *
 * 规则召回:相反类型 + 类别相同 + 区域相同 + 时间窗重叠,按时间邻近度排 rank。
 * 结果落库并带版本字段(modelVersion 为空 = 未经过 AI 比对),解释部分如实标注。
 */
import { MatchRecord, PostRecord, LostFoundResponse } from './types';
import { isPostActive } from './state';
import { explanationsLeakPrivate } from './security';
import { record } from './audit';
import { fail, fetchAllWhere, ok } from './posts';

const POSTS = 'lost_found_posts';
const MATCHES = 'lost_found_matches';
const PRIVATE = 'lost_found_post_private';

export const RULE_VERSION = 'rules-v1';

interface Db {
  collection(name: string): any;
}

function newId(prefix: string, now: number): string {
  return `${prefix}-${now}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 候选帖公开摘要（仅取白名单公开字段，绝不接触私密核验特征）。 */
function briefOfPost(post: PostRecord): string {
  const title = typeof post.title === 'string' ? post.title.trim() : '';
  const area = typeof post.locationArea === 'string' ? post.locationArea.trim() : '';
  const desc = typeof post.description === 'string' ? post.description.trim() : '';
  const clipped = desc.length > 60 ? `${desc.slice(0, 60)}…` : desc;
  return [title, area, clipped].filter((part) => part !== '').join(' · ');
}

export interface MatchViewRecord extends MatchRecord {
  candidateBrief?: string;
}

function timeRangesOverlap(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return a.start <= b.end && b.start <= a.end;
}

/** 时间邻近度:两个时间窗中点相差的天数(越小越近)。 */
function timeDistance(a: { start: string; end: string }, b: { start: string; end: string }): number {
  const mid = (range: { start: string; end: string }) =>
    (new Date(`${range.start}T00:00:00Z`).getTime() + new Date(`${range.end}T00:00:00Z`).getTime()) / 2;
  return Math.abs(mid(a) - mid(b)) / 86400000;
}

export async function ruleRecall(
  db: Db,
  postId: string,
  ctx: { now: number },
  ownerOpenId?: string,
): Promise<LostFoundResponse> {
  let source: (PostRecord & { _id: string }) | null = null;
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    source = doc.data as PostRecord & { _id: string };
  } catch {
    return fail('not_found', '帖子不存在');
  }
  if (ownerOpenId !== undefined && source.ownerOpenId !== ownerOpenId) return fail('forbidden', '只能查看自己帖子的候选');
  if (source.deleted === true) return fail('not_found', '帖子不存在');
  if (!isPostActive(source.status)) return fail('conflict', '该帖子已不再参与匹配');

  const opposite = source.type === 'lost' ? 'found' : 'lost';
  const activePool = await fetchAllWhere<PostRecord & { _id: string }>(db, POSTS, { deleted: false });
  const candidates = activePool
    .filter((post) => post.postId !== postId)
    .filter((post) => post.type === opposite)
    .filter((post) => isPostActive(post.status))
    .filter((post) => post.category === source.category)
    .filter((post) => post.locationArea === source.locationArea)
    .filter((post) => timeRangesOverlap(source.timeRange, post.timeRange))
    .map((post) => ({
      post,
      distance: timeDistance(source.timeRange, post.timeRange),
    }))
    .sort((a, b) => a.distance - b.distance);

  const selected = candidates.slice(0, 10);
  const records: MatchRecord[] = selected.map((row, index) => ({
    matchId: newId('match', ctx.now + index),
    sourcePostId: postId,
    candidatePostId: row.post.postId,
    ruleVersion: RULE_VERSION,
    modelVersion: '',
    promptVersion: '',
    rank: index + 1,
    similarities: ['类别一致', '地点区域一致', '时间范围相近'],
    conflicts: [],
    uncertainties: ['未经过 AI 图文比对,请自行核对'],
    confidenceBand: 'low',
    needsHumanVerification: true,
    feedback: '',
    expiresAt: ctx.now + 24 * 3600 * 1000,
    createdAt: ctx.now,
  }));

  for (const match of records) {
    await db.collection(MATCHES).add({ data: { ...match, _id: match.matchId } });
  }
  const views: MatchViewRecord[] = records.map((match, index) => ({
    ...match,
    candidateBrief: briefOfPost(selected[index].post),
  }));
  return ok({ matches: views });
}

export async function listMatches(
  db: Db,
  postId: string,
  ctx: { now: number },
  ownerOpenId?: string,
): Promise<LostFoundResponse> {
  let source: PostRecord;
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    source = doc.data as PostRecord;
  } catch {
    return fail('not_found', '帖子不存在');
  }
  if (source.deleted === true) return fail('not_found', '帖子不存在');
  if (ownerOpenId !== undefined && source.ownerOpenId !== ownerOpenId) return fail('forbidden', '只能查看自己帖子的候选');
  // 源帖自己失效时不能继续返回缓存候选:候选缓存按 24 小时失效,而「帖子结案」
  // 是立刻发生的事实。先判一次,避免把一条已完成帖子的旧候选再发一遍。
  if (!isPostActive(source.status)) return fail('conflict', '该帖子已不再参与匹配');

  const result = await db.collection(MATCHES).where({ sourcePostId: postId }).get();
  const rows = await filterLiveCandidates(
    db,
    (result.data as MatchRecord[]).filter((match) => match.expiresAt > ctx.now).sort((a, b) => a.rank - b.rank),
  );
  // 没有有效候选时先跑一次规则召回(幂等——召回结果落库带版本与失效时间)。
  if (rows.length === 0) {
    const recall = await ruleRecall(db, postId, ctx, ownerOpenId);
    if (!recall.ok) return recall;
    return ok({ matches: recall.data.matches as MatchRecord[] });
  }
  return ok({ matches: rows });
}

/**
 * 候选存活判定:落库的候选带 24 小时失效时间,但「及时失效」不能等它过期——
 * 候选帖一旦被结案、关闭或删除,它就不该再出现在别人的候选里。
 *
 * 为什么在这里重查而不只信 `expiresAt`:列表会把结案帖从推荐里拿掉,
 * 候选却有缓存,不重查的话用户能从一个已完成的帖子点进别人的旧帖。
 */
async function filterLiveCandidates(db: Db, rows: MatchRecord[]): Promise<MatchViewRecord[]> {
  if (rows.length === 0) return rows;
  const live: MatchViewRecord[] = [];
  for (const row of rows) {
    try {
      const doc = await db.collection(POSTS).doc(row.candidatePostId).get();
      const post = doc.data as PostRecord;
      if (post.deleted === true) continue;
      if (!isPostActive(post.status)) continue;
      live.push({ ...row, candidateBrief: briefOfPost(post) });
    } catch {
      // 候选帖已被物理删除:同样视为失效。
    }
  }
  return live;
}

export async function feedbackMatch(
  db: Db,
  matchId: string,
  feedback: 'helpful' | 'irrelevant' | 'misleading',
  ctx: { now: number },
  openid: string,
): Promise<LostFoundResponse> {
  if (typeof openid !== 'string' || openid === '') return fail('forbidden', '无法取得用户身份');
  if (feedback !== 'helpful' && feedback !== 'irrelevant' && feedback !== 'misleading') {
    return fail('invalid_request', '反馈类型非法');
  }
  let match: (MatchRecord & { _id: string }) | null = null;
  try {
    const doc = await db.collection(MATCHES).doc(matchId).get();
    match = doc.data as MatchRecord & { _id: string };
  } catch {
    return fail('not_found', '候选不存在');
  }
  // 归属校验:只有候选所属帖子的发布者可以给反馈(领域权限矩阵)。
  try {
    const sourceDoc = await db.collection(POSTS).doc(match.sourcePostId).get();
    const source = sourceDoc.data as PostRecord;
    if (source.ownerOpenId !== openid) return fail('forbidden', '只能反馈自己帖子的候选');
  } catch {
    return fail('not_found', '候选来源帖子不存在');
  }
  await db.collection(MATCHES).doc(matchId).update({ data: { feedback } });
  await record(db, { actorOpenId: openid, action: 'feedbackMatch', postId: match.sourcePostId, summary: '候选反馈:' + feedback });
  return ok({ matchId, feedback });
}

/** 模型给出的一条候选解释（只谈公开字段）。 */
export interface RerankExplanation {
  matchId: string;
  similarities: string[];
  conflicts: string[];
  uncertainties: string[];
  confidenceBand: 'low' | 'medium' | 'high';
}

/** 客户端排版好的重排结果（`ai` 的 chat 返回后被收敛成这样）。 */
export interface RerankInput {
  modelVersion?: unknown;
  promptVersion?: unknown;
  /** 可选的显式排序（matchId 顺序）；缺省时按解释给出的顺序。 */
  rankOrder?: unknown;
  explanations?: unknown;
}

const CONFIDENCE_BANDS: RerankExplanation['confidenceBand'][] = ['low', 'medium', 'high'];
const MAX_EXPLANATION_LINES = 4;
const MAX_LINE_CHARS = 160;

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const rows: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (text === '') continue;
    rows.push(text.slice(0, MAX_LINE_CHARS));
    if (rows.length >= MAX_EXPLANATION_LINES) break;
  }
  return rows;
}

/** 收敛一条解释；`matchId` 缺失即返回 null（那一条没有可落的对象）。 */
function explanationOf(value: unknown): RerankExplanation | null {
  if (value === null || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const matchId = typeof source.matchId === 'string' ? source.matchId.trim() : '';
  if (matchId === '') return null;
  const band = typeof source.confidenceBand === 'string' ? source.confidenceBand : '';
  return {
    matchId,
    similarities: stringsOf(source.similarities),
    conflicts: stringsOf(source.conflicts),
    uncertainties: stringsOf(source.uncertainties),
    confidenceBand: (CONFIDENCE_BANDS as string[]).includes(band) ? band as RerankExplanation['confidenceBand'] : 'low',
  };
}

/** 读发布者的私密核验特征；读不到时返回空串（读失败与「没填」同解，只影响泄漏检查的严格度）。 */
async function privateTraitsOf(db: Db, postId: string): Promise<string> {
  try {
    const doc = await db.collection(PRIVATE).doc(postId).get();
    const value = (doc.data as Record<string, unknown> | undefined)?.verificationTraits;
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/**
 * 把 AI 重排结果落库（Track A3 的可插拔持久化入口）。
 *
 * 为什么由客户端发起、服务端只落库：`lost-found` 云函数内部 `cloud.callFunction({name:'ai'})`
 * 会丢掉小程序侧的云调用票据，内容安全随即返回 -501001。所以模型调用在客户端完成
 * （`ai` 的 chat，feature `lost-found-match`），服务端只做三件事——**鉴权、校验、
 * 零泄漏检查**——然后把结果写回 `lost_found_matches`。
 *
 * 三条降级判据，任一成立即整批退回 `rules-v1`（不写 modelVersion）：
 * 1. 没有 `modelVersion`：不许空着声称「比对过」；
 * 2. 任何一条解释泄漏私密特征原文：泄漏的那次重排不得落库（`explanationsLeakPrivate`）；
 * 3. 没有任何一条解释通过校验（全是未知 matchId）。
 *
 * 未知 matchId 被**逐条丢弃**而不是整批失败：一条脏数据不该让其余候选失去重排机会。
 */
export async function persistMatchRerank(
  db: Db,
  openid: string,
  postId: string,
  input: RerankInput,
  ctx: { now: number },
): Promise<LostFoundResponse> {
  let source: PostRecord | null = null;
  try {
    const doc = await db.collection(POSTS).doc(postId).get();
    source = doc.data as PostRecord;
  } catch {
    return fail('not_found', '帖子不存在');
  }
  if (source === null || source.deleted === true) return fail('not_found', '帖子不存在或已删除');
  if (source.ownerOpenId !== openid) return fail('forbidden', '只能重排自己帖子的候选');
  if (!isPostActive(source.status)) return fail('conflict', '该帖子已不再参与匹配');

  // 本次召回已有的候选：任何不在里面的 matchId 都不许被改写。
  let rows: (MatchRecord & { _id: string })[] = [];
  try {
    const result = await db.collection(MATCHES).where({ sourcePostId: postId }).get();
    rows = result.data as (MatchRecord & { _id: string })[];
  } catch {
    return fail('internal', '暂时无法读取候选，请稍后重试');
  }
  const known = new Map(rows.map((row) => [row.matchId, row]));

  const raw = Array.isArray(input.explanations) ? input.explanations : [];
  const accepted: RerankExplanation[] = [];
  for (const item of raw) {
    const explanation = explanationOf(item);
    if (explanation === null) continue;
    if (!known.has(explanation.matchId)) continue;
    accepted.push(explanation);
  }

  const modelVersion = typeof input.modelVersion === 'string' ? input.modelVersion.trim().slice(0, 60) : '';
  const promptVersion = typeof input.promptVersion === 'string' ? input.promptVersion.trim().slice(0, 60) : '';

  // 零泄漏检查：用**发布者本人**的私密特征做判据（它绝不进模型，只用于事后核对）。
  // 任一条命中就整批降级——只遮那一句会让同一批解释里留下「改写过的事实」，
  // 而用户无法分辨哪句被动过。
  const traits = await privateTraitsOf(db, postId);
  const leaked = accepted.some((explanation) => explanationsLeakPrivate(explanation, traits));

  const degraded = modelVersion === '' || leaked || accepted.length === 0;
  if (degraded) {
    const reason = modelVersion === ''
      ? '缺少 modelVersion，这次结果不标记为 AI 比对'
      : leaked
        ? '候选解释里出现了私密核验特征原文，这次重排已丢弃'
        : '没有任何一条解释对应本次召回';
    await record(db, { actorOpenId: openid, action: 'persistMatchRerank', postId, summary: `降级:${reason}` });
    return ok({ applied: 0, degraded: true, reason });
  }

  // 排序：显式 rankOrder 优先，其余按解释给出的顺序依次后置。
  const order: string[] = [];
  if (Array.isArray(input.rankOrder)) {
    for (const item of input.rankOrder) {
      if (typeof item === 'string' && accepted.some((one) => one.matchId === item) && !order.includes(item)) order.push(item);
    }
  }
  for (const explanation of accepted) {
    if (!order.includes(explanation.matchId)) order.push(explanation.matchId);
  }

  let applied = 0;
  for (const [index, matchId] of order.entries()) {
    const explanation = accepted.find((one) => one.matchId === matchId);
    if (explanation === undefined) continue;
    try {
      await db.collection(MATCHES).doc(matchId).update({
        data: {
          modelVersion,
          promptVersion,
          rank: index + 1,
          similarities: explanation.similarities,
          conflicts: explanation.conflicts,
          uncertainties: explanation.uncertainties,
          confidenceBand: explanation.confidenceBand,
          // AI 只排序与解释：这条标记永远为真，页面据此保留人工核验入口。
          needsHumanVerification: true,
          // 重排只改解释与排序，规则版本保留：降级时页面要能说清「这条来自哪一版召回」。
          rerankedAt: ctx.now,
        },
      });
      applied += 1;
    } catch {
      // 单条写失败不推翻整次重排：其余候选已经落库，页面仍可显示部分 AI 解释。
    }
  }
  await record(db, { actorOpenId: openid, action: 'persistMatchRerank', postId, summary: `AI 重排 ${applied} 条（${modelVersion}）` });
  return ok({ applied, degraded: false, modelVersion, promptVersion });
}
