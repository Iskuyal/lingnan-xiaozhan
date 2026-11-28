/**
 * 失物招领 · AI 拍照脱敏起草的临时图（Track A2）。
 *
 * 两件事：给本人一个可上传的云存储路径，以及用完之后把它删掉。
 *
 * 为什么路径由**服务端**生成：`ai` 云函数的 `assertOwnPhotoFile` 只认
 * `lost-found-drafts/{16位hex}/{id}-{hash}.{ext}` 这一种形状，而 `{16位hex}` 必须是
 * 本人 openid 的摘要。客户端若能自己拼，就等于能拼出别人的前缀——那样服务端的
 * 「只读本人图片」判定只剩一层校验。所以形状与 hash 都留在这里。
 *
 * 临时图**不进任何集合**：它只是一次起草会话的中间物，用完即删（见 `discardDraftPhoto`）。
 */
import crypto from 'node:crypto';

/** 失物招领临时起草图的云存储前缀；`ai` 云函数的白名单与这里必须同形。 */
export const DRAFT_ROOT = 'lost-found-drafts';

/** 只接受 png/jpg/jpeg：与 `ai` 的 `ALLOWED_IMAGE_MIME` 和微信 `imgSecCheck` 一致。 */
export const DRAFT_EXTENSIONS = ['.png', '.jpg', '.jpeg'] as const;

/** 与 `ai/access.ts` 的 `photoOwnerPrefix` 同算法（sha256 前 16 位小写 hex）。 */
export function draftOwnerPrefix(openid: string): string {
  return crypto.createHash('sha256').update(openid).digest('hex').slice(0, 16);
}

/** 取扩展名（含点、小写）；没有扩展名时返回空串。 */
function extensionOf(fileName: string): string {
  const matched = /\.[A-Za-z0-9]+$/u.exec(fileName);
  return matched === null ? '' : matched[0].toLowerCase();
}

export interface DraftPathResult {
  ok: boolean;
  cloudPath: string;
  reason: string;
}

/**
 * 生成一个属于本人的临时起草图上传路径（相对路径，配合 `wx.cloud.uploadFile`）。
 *
 * 命名沿用课表截图那套 `<时间戳的36进制>-<8位随机hex>`：时间戳便于排查是哪一次起草，
 * 随机段避免同一毫秒内两次起草撞名。
 */
export function draftCloudPath(openid: string, fileName: string, now: number = Date.now()): DraftPathResult {
  const extension = extensionOf(typeof fileName === 'string' ? fileName : '');
  if (!(DRAFT_EXTENSIONS as readonly string[]).includes(extension)) {
    return { ok: false, cloudPath: '', reason: '只支持 .png 或 .jpg 的物品照片' };
  }
  const name = `${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  return { ok: true, cloudPath: `${DRAFT_ROOT}/${draftOwnerPrefix(openid)}/${name}${extension}`, reason: '' };
}

/**
 * fileID 是否是本人、且形状合法的临时起草图。
 *
 * 与 `ai/access.ts` 的正则逐字一致：两处必须同形，否则会出现「能上传但读不了」
 * 或「能删但不该删」的错配。删除动作只认这一种形状，因此不可能拿这个动作删掉
 * 课表截图或任何持久化对象。
 */
export function isOwnDraftFile(fileID: string, openid: string): boolean {
  const matched = /^cloud:\/\/[^/?#\\\s]+\/lost-found-drafts\/([a-f0-9]{16})\/[a-z0-9]+-[a-f0-9]{8}\.(?:png|jpg|jpeg)$/u.exec(
    typeof fileID === 'string' ? fileID : '',
  );
  return matched !== null && matched[1] === draftOwnerPrefix(openid);
}
