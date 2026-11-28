/**
 * 失物招领 · 受控入口。
 *
 * 受控体验默认关闭：只有开关打开、且调用方在受邀名单里，业务动作才执行。
 * 判定放在云函数入口（服务端可信身份），页面直达与深链都走同一条拒绝路径。
 *
 * 为什么单独成模块：这个判定要被 15 个 action 共用，散在 index.ts 的 switch 里
 * 一定会漏；测试也要能单独验证「默认关闭」与「名单归一化」。
 */
import { LostFoundResponse } from './types';
import { fail } from './posts';

export interface AccessGate {
  enabled: boolean;
  allowlist: string[];
}

function asList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const rows: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase();
    if (normalized !== '') rows.push(normalized);
  }
  return rows;
}

/**
 * 开关只认 true / 'true' / '1'。
 *
 * 为什么不用 `Boolean(raw)`：云端环境变量是字符串，`'false'` 会让 `Boolean()` 得到 true，
 * 一个手滑就会把受控体验对所有人打开。
 */
function asEnabled(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return false;
}

export function createGate(config: { enabled?: unknown; allowlist?: unknown }): AccessGate {
  return { enabled: asEnabled(config.enabled), allowlist: asList(config.allowlist) };
}

export function isAllowed(gate: AccessGate, openid: string): boolean {
  if (!gate.enabled) return false;
  if (typeof openid !== 'string') return false;
  const normalized = openid.trim().toLowerCase();
  if (normalized === '') return false;
  return gate.allowlist.includes(normalized);
}

/**
 * 闸门 + 执行。
 *
 * 拒绝时不带任何业务数据、也不回显入参（否则「被拒」本身成了存在性探针）。
 */
export async function guard(
  gate: AccessGate,
  openid: string,
  call: () => Promise<LostFoundResponse>,
): Promise<LostFoundResponse> {
  if (!isAllowed(gate, openid)) return fail('forbidden', '失物招领还在受控体验中，当前账号暂未开放', {});
  return call();
}
