/**
 * 失物招领云函数入口(LF-3 非 AI 基线)。
 *
 * 唯一可信身份来源:cloud.getWXContext() 的 OPENID,不信任前端提交的任何身份字段
 * (框架第 4 节)。所有动作不抛裸异常,失败带分类与文案;数据层见 posts/claims/matches/audit。
 */
import * as cloud from 'wx-server-sdk';
import { LostFoundAction, LostFoundResponse } from './types';
import * as posts from './posts';
import * as claims from './claims';
import * as matches from './matches';
import * as writes from './writes';
import { AccessGate, createGate, guard } from './access';
import { ModerationGate, WechatSecurityApi, createThirdPartyApi } from './moderation';
import { draftCloudPath, isOwnDraftFile } from './drafts';
import { record } from './audit';

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV as unknown as string });

const db = cloud.database() as unknown as { collection(name: string): any };

/**
 * 受控入口配置。
 *
 * 默认关闭:没有配置就是不给任何人开放,宁可打不开也不误开放。
 * - `LOST_FOUND_ENABLED`:只有 true / 'true' / '1' 才算开;
 * - `LOST_FOUND_ALLOWLIST`:逗号分隔的受邀 OPENID 名单。
 * 判定只用服务端从 `getWXContext()` 取到的 OPENID,不信任任何前端字段。
 */
function gateFromEnv(): AccessGate {
  const env = typeof process !== 'undefined' && process.env !== undefined ? process.env : {};
  return createGate({
    enabled: env.LOST_FOUND_ENABLED,
    allowlist: typeof env.LOST_FOUND_ALLOWLIST === 'string' ? env.LOST_FOUND_ALLOWLIST.split(',') : [],
  });
}

/**
 * 测试与本地演练用的闸门。
 *
 * 为什么是模块作用域而不是 event 字段:云函数收到的 `event` 由客户端
 * `callFunction({ data })` 原样送达。闸门若从 event 读,任何客户端只要带一个
 * `__gate: { enabled: true, allowlist: [自己] }` 就能把受控体验对自己打开——
 * 默认关闭形同虚设。放在模块作用域里,客户端送不上来,只有同一个进程内的
 * 测试装载器能设置。
 */
let testGate: AccessGate | null = null;

/** 仅供测试与本地演练使用;传入 null 复原为「只读服务端配置」。 */
export function __setAccessGateForTest(gate: AccessGate | null): void {
  testGate = gate;
}

function currentGate(): AccessGate {
  return testGate ?? gateFromEnv();
}

/**
 * 内容安全闸门：**生产路径永远是「真的去检」**，没有可注入的关闭开关。
 *
 * 为什么不像 access 那样留一个测试注入口：内容安全的失败方向是「放行违规内容」，
 * 一个能被测试改写（并因此在别处被误用）的开关，等于给生产留了一条静默放行的路。
 * 数据层单测直接给 `moderation` 选项注桩，入口这一层只做一件事——把真实云调用接口
 * 取出来交下去；取不到就是 `undefined`，`moderation.ts` 按 fail-closed 拒绝。
 *
 * 云调用必须由小程序端触发：控制台「测试」页/CLI/云函数互调都拿不到票据，
 * `msgSecCheck` 会返回 -501001，此处按 `internal` 拒绝——那是调用方式不对，不是内容干净。
 */
function moderationGate(): ModerationGate {
  const env = typeof process !== 'undefined' && process.env !== undefined ? process.env : {};
  if (env.LOST_FOUND_SAFETY_PROVIDER === 'openai') {
    const rawTimeout = Number(env.LOST_FOUND_SAFETY_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 1000 ? Math.min(rawTimeout, 15000) : 12000;
    const api = createThirdPartyApi({
      baseUrl: env.LOST_FOUND_SAFETY_BASE_URL ?? '',
      apiKey: env.LOST_FOUND_SAFETY_API_KEY ?? '',
      model: env.LOST_FOUND_SAFETY_MODEL ?? '',
      timeoutMs,
    });
    return { api, timeoutMs };
  }
  const openapi = (cloud as unknown as { openapi?: { security?: Partial<WechatSecurityApi> } }).openapi;
  const security = openapi === undefined ? undefined : openapi.security;
  if (security === undefined || typeof security.msgSecCheck !== 'function') return { api: undefined };
  return { api: security as WechatSecurityApi };
}

/**
 * 入口级的兜底异常。
 *
 * 异常逃到这一层时,这次写入**可能已经落库**:数据层是「先写业务表、再补记账」的,
 * 任何一步之后抛错都会留下一个已经生效的业务行。所以写操作一律带
 * `data.state: 'unknown'`,让页面进「结果待核实」并锁住重试,而不是渲染成
 * 「未提交 · 需修改」——后者会让人改完直接重交,正好撞上可能已经写进去的那一次。
 *
 * 只读动作没有这个顾虑(`getPost` / `listPosts` 之类改了也白改),但那几条路
 * 由 `guard` 内各自的 try 兜住,走不到这里;真走到了,页面按「读取失败可重试」
 * 处理即可,`unknown` 对它无害。
 */
function failInternal(error: unknown): LostFoundResponse {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    failureClass: 'internal',
    message: `服务开小差了(${message.slice(0, 120)})`,
    data: { state: 'unknown' },
  };
}

/** 入口签名供测试与部署调用(与 timetable/ai 云函数一致的 main 风格)。 */
export async function main(event: Record<string, unknown> = {}): Promise<LostFoundResponse> {
  const now = Date.now();
  const action = typeof event.action === 'string' ? (event.action as LostFoundAction) : '';
  const context = cloud.getWXContext();
  const openid = typeof context.OPENID === 'string' && context.OPENID !== '' ? context.OPENID : '';

  if (openid === '') {
    return { ok: false, failureClass: 'forbidden', message: '无法取得用户身份', data: {} };
  }

  // 受控闸门在 switch 之前,且未知 action 也要过闸门:未授权时任何 action
  // (含深链直达、含拼错的 action)都走同一条拒绝路径,因此既拿不到帖子数量,
  // 也无法通过「这个 action 报 invalid_request、那个报 forbidden」探测接口面。
  const gate = currentGate();
  const moderation = moderationGate();

  try {
    switch (action) {
      case 'createPost':
        return await guard(gate, openid, () => posts.createPost(
          db, openid, (event.input ?? {}) as never, { now },
          (event.status === 'draft' ? 'draft' : 'open'),
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '', moderation },
        ));
      case 'updatePost':
        return await guard(gate, openid, () => posts.updatePost(
          db, openid, String(event.postId ?? ''), (event.input ?? {}) as never, { now },
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '', moderation },
        ));
      case 'closePost':
        return await guard(gate, openid, () => posts.closePost(
          db, openid, String(event.postId ?? ''), String(event.reason ?? ''), { now }, { moderation },
        ));
      case 'getPost':
        return await guard(gate, openid, () => posts.getPost(db, openid, String(event.postId ?? '')));
      case 'getMyPosts':
        return await guard(gate, openid, () => posts.getMyPosts(db, openid));
      case 'listPosts':
        return await guard(gate, openid, () => posts.listPosts(db, (event.input ?? {}) as never));
      case 'submitClaim':
        return await guard(gate, openid, () => claims.submitClaim(
          db, openid, String(event.postId ?? ''), (event.input ?? {}) as never, { now },
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '', moderation },
        ));
      case 'reviewClaim':
        return await guard(gate, openid, () => claims.reviewClaim(
          db, openid, String(event.claimId ?? ''), String(event.toStatus ?? ''), String(event.note ?? ''), { now },
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '', moderation },
        ));
      case 'cancelClaim':
        return await guard(gate, openid, () => claims.cancelClaim(db, openid, String(event.claimId ?? ''), { now }));
      case 'listClaimsForPost':
        return await guard(gate, openid, () => claims.listClaimsForPost(db, openid, String(event.postId ?? '')));
      case 'getMyClaims':
        return await guard(gate, openid, () => claims.getMyClaims(db, openid));
      case 'listPendingRecoveries':
        return await guard(gate, openid, () => claims.listPendingRecoveries(db, openid));
      case 'confirmHandover':
        return await guard(gate, openid, () => claims.confirmHandover(
          db, openid, String(event.postId ?? ''), String(event.claimId ?? ''), { now },
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '' },
        ));
      case 'checkWrite':
        return await guard(gate, openid, () => writes.checkWrite(db, openid, {
          kind: event.kind,
          clientToken: event.clientToken,
          postId: event.postId,
          claimId: event.claimId,
        }));
      case 'listMatches':
        return await guard(gate, openid, () => matches.listMatches(db, String(event.postId ?? ''), { now }, openid));
      case 'feedbackMatch':
        return await guard(gate, openid, () => matches.feedbackMatch(db, String(event.matchId ?? ''), (event.feedback ?? '') as never, { now }, openid));
      case 'persistMatchRerank':
        return await guard(gate, openid, () => matches.persistMatchRerank(
          db, openid, String(event.postId ?? ''), (event.rerank ?? {}) as never, { now },
        ));
      case 'reportPost': {
        return await guard(gate, openid, async () => {
          const postId = String(event.postId ?? '');
          await record(db, { actorOpenId: openid, action: 'reportPost', postId, summary: String(event.summary ?? '').slice(0, 200) });
          return { ok: true, failureClass: '' as const, message: '', data: { postId } };
        });
      }
      case 'deletePost':
        return await guard(gate, openid, () => posts.deletePost(db, openid, String(event.postId ?? ''), { now }));
      case 'prepareDraftPhoto':
        // 只给路径，不写库：拍照作废、用户放弃起草时都不会留下任何业务数据。
        return await guard(gate, openid, async () => {
          const prepared = draftCloudPath(openid, String(event.fileName ?? ''));
          if (!prepared.ok) return { ok: false, failureClass: 'invalid_request' as const, message: prepared.reason, data: {} };
          return { ok: true, failureClass: '' as const, message: '', data: { cloudPath: prepared.cloudPath } };
        });
      case 'discardDraftPhoto': {
        return await guard(gate, openid, async () => {
          const fileID = typeof event.fileID === 'string' ? event.fileID.trim() : '';
          // 只认本人的 lost-found-drafts 路径：这个动作绝不能成为「删任意云文件」的入口。
          if (!isOwnDraftFile(fileID, openid)) {
            return { ok: false, failureClass: 'invalid_request' as const, message: '只能删除本次起草用的临时图片', data: {} };
          }
          const client = cloud as unknown as { deleteFile?: (options: { fileList: string[] }) => Promise<unknown> };
          if (typeof client.deleteFile !== 'function') {
            // 拿不到删除能力时如实报未知：临时图仍在，调用方可以稍后再删或等后台清理。
            return { ok: false, failureClass: 'internal' as const, message: '暂时无法删除临时图片，请稍后重试', data: { fileID } };
          }
          try {
            await client.deleteFile({ fileList: [fileID] });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return { ok: false, failureClass: 'internal' as const, message: `删除临时图片失败：${message.slice(0, 120)}`, data: { fileID } };
          }
          return { ok: true, failureClass: '' as const, message: '', data: { fileID, deleted: 1 } };
        });
      }
      default:
        // 未知动作同样先过闸门:否则「未受邀」与「动作不存在」的差异本身就是接口面探针。
        return await guard(gate, openid, async () => ({
          ok: false, failureClass: 'invalid_request', message: `未知动作:${action}`, data: {},
        }));
    }
  } catch (error) {
    return failInternal(error);
  }
}
