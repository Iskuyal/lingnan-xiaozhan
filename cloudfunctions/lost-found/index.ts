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
import { AccessGate, createGate, guard } from './access';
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

function failInternal(error: unknown): LostFoundResponse {
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, failureClass: 'internal', message: `服务开小差了(${message.slice(0, 120)})`, data: {} };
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

  // 受控闸门在 switch 之前:未授权时任何 action(含深链直达)都走同一条拒绝路径,
  // 不区分「这个 action 存在不存在」,因此也拿不到帖子数量或标题。
  //
  // `__gate` 只给测试与本地演练注入用:不用 `instanceof Object` 判断——测试在另一个
  // realm 里构造对象,跨 realm 的 instanceof 恒为 false,闸门会被静默忽略。
  const injected = (event as Record<string, unknown>).__gate;
  const gate = typeof injected === 'object' && injected !== null && 'allowlist' in (injected as object)
    ? (injected as AccessGate)
    : gateFromEnv();

  try {
    switch (action) {
      case 'createPost':
        return await guard(gate, openid, () => posts.createPost(
          db, openid, (event.input ?? {}) as never, { now },
          (event.status === 'draft' ? 'draft' : 'open'),
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '' },
        ));
      case 'updatePost':
        return await guard(gate, openid, () => posts.updatePost(db, openid, String(event.postId ?? ''), (event.input ?? {}) as never, { now }));
      case 'closePost':
        return await guard(gate, openid, () => posts.closePost(db, openid, String(event.postId ?? ''), String(event.reason ?? ''), { now }));
      case 'getPost':
        return await guard(gate, openid, () => posts.getPost(db, openid, String(event.postId ?? '')));
      case 'getMyPosts':
        return await guard(gate, openid, () => posts.getMyPosts(db, openid));
      case 'listPosts':
        return await guard(gate, openid, () => posts.listPosts(db, (event.input ?? {}) as never));
      case 'submitClaim':
        return await guard(gate, openid, () => claims.submitClaim(
          db, openid, String(event.postId ?? ''), (event.input ?? {}) as never, { now },
          { clientToken: typeof event.clientToken === 'string' ? event.clientToken : '' },
        ));
      case 'reviewClaim':
        return await guard(gate, openid, () => claims.reviewClaim(db, openid, String(event.claimId ?? ''), String(event.toStatus ?? ''), String(event.note ?? ''), { now }));
      case 'cancelClaim':
        return await guard(gate, openid, () => claims.cancelClaim(db, openid, String(event.claimId ?? ''), { now }));
      case 'listClaimsForPost':
        return await guard(gate, openid, () => claims.listClaimsForPost(db, openid, String(event.postId ?? '')));
      case 'getMyClaims':
        return await guard(gate, openid, () => claims.getMyClaims(db, openid));
      case 'confirmHandover':
        return await guard(gate, openid, () => claims.confirmHandover(db, openid, String(event.postId ?? ''), String(event.claimId ?? ''), { now }));
      case 'listMatches':
        return await guard(gate, openid, () => matches.listMatches(db, String(event.postId ?? ''), { now }, openid));
      case 'feedbackMatch':
        return await guard(gate, openid, () => matches.feedbackMatch(db, String(event.matchId ?? ''), (event.feedback ?? '') as never, { now }, openid));
      case 'reportPost': {
        return await guard(gate, openid, async () => {
          const postId = String(event.postId ?? '');
          await record(db, { actorOpenId: openid, action: 'reportPost', postId, summary: String(event.summary ?? '').slice(0, 200) });
          return { ok: true, failureClass: '' as const, message: '', data: { postId } };
        });
      }
      case 'deletePost':
        return await guard(gate, openid, () => posts.deletePost(db, openid, String(event.postId ?? ''), { now }));
      default:
        return { ok: false, failureClass: 'invalid_request', message: `未知动作:${action}`, data: {} };
    }
  } catch (error) {
    return failInternal(error);
  }
}
