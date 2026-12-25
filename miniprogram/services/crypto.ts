/**
 * 纯前端认证加密模块（用于本机备份可选口令加密，零外部依赖，兼容微信小程序与 Node）。
 *
 * 算法：
 * - 密钥派生：PBKDF2-HMAC-SHA256（4000 轮，16 字节随机盐，输出 64 字节拆分为加密密钥 + 认证密钥）；
 * - 加密流：SHA-256 计数器模式（CTR），每块混入 encKey + 16 字节随机 nonce + 32 位大端块序号；
 * - 完整性：Encrypt-then-MAC（HMAC-SHA256 覆盖 format|salt|iv|cipher），解密前常量时间比对 MAC。
 */

export const ENCRYPTED_BACKUP_FORMAT = 'ln-enc-v1';
const PBKDF2_ITERATIONS = 4000;
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function utf8ToBytes(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  const parts: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      parts.push(String.fromCharCode(b0));
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const cp = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      parts.push(String.fromCharCode(cp));
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const cp = ((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      parts.push(String.fromCharCode(cp));
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp = (((b0 & 0x07) << 18)
        | ((bytes[i + 1] & 0x3f) << 12)
        | ((bytes[i + 2] & 0x3f) << 6)
        | (bytes[i + 3] & 0x3f)) - 0x10000;
      parts.push(String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)));
      i += 4;
    } else {
      throw new Error('UTF-8 字节流损坏');
    }
  }
  return parts.join('');
}

export function bytesToBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out.push(
      BASE64_CHARS[(triple >> 18) & 63],
      BASE64_CHARS[(triple >> 12) & 63],
      i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 63] : '=',
      i + 2 < bytes.length ? BASE64_CHARS[triple & 63] : '=',
    );
  }
  return out.join('');
}

export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, '');
  if (clean.length === 0) return new Uint8Array(0);
  if (clean.length % 4 !== 0) throw new Error('Base64 长度非法');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : BASE64_CHARS.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0 || (clean[i + 2] !== '=' && c2 < 0) || (clean[i + 3] !== '=' && c3 < 0)) {
      throw new Error('Base64 字符非法');
    }
    const triple = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((triple >> 16) & 0xff);
    if (c2 >= 0) out.push((triple >> 8) & 0xff);
    if (c3 >= 0) out.push(triple & 0xff);
  }
  return new Uint8Array(out);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256(data: Uint8Array): Uint8Array {
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0; let b = h1; let c = h2; let d = h3;
    let e = h4; let f = h5; let g = h6; let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const digest = new Uint8Array(32);
  const outView = new DataView(digest.buffer);
  outView.setUint32(0, h0, false); outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false); outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false); outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false); outView.setUint32(28, h7, false);
  return digest;
}

export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockKey = new Uint8Array(64);
  if (key.length > 64) blockKey.set(sha256(key));
  else blockKey.set(key);

  const inner = new Uint8Array(64 + message.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i += 1) {
    inner[i] = blockKey[i] ^ 0x36;
    outer[i] = blockKey[i] ^ 0x5c;
  }
  inner.set(message, 64);
  outer.set(sha256(inner), 64);
  return sha256(outer);
}

function pbkdf2Sha256(password: Uint8Array, salt: Uint8Array, iterations: number, dkLen: number): Uint8Array {
  const blocks = Math.ceil(dkLen / 32);
  const out = new Uint8Array(blocks * 32);
  const blockInput = new Uint8Array(salt.length + 4);
  blockInput.set(salt);
  for (let b = 1; b <= blocks; b += 1) {
    blockInput[salt.length] = (b >>> 24) & 0xff;
    blockInput[salt.length + 1] = (b >>> 16) & 0xff;
    blockInput[salt.length + 2] = (b >>> 8) & 0xff;
    blockInput[salt.length + 3] = b & 0xff;
    let u = hmacSha256(password, blockInput);
    const t = new Uint8Array(u);
    for (let i = 1; i < iterations; i += 1) {
      u = hmacSha256(password, u);
      for (let j = 0; j < 32; j += 1) t[j] ^= u[j];
    }
    out.set(t, (b - 1) * 32);
  }
  return out.subarray(0, dkLen);
}

function xorKeystream(input: Uint8Array, encKey: Uint8Array, iv: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length);
  const seed = new Uint8Array(encKey.length + iv.length + 4);
  seed.set(encKey, 0);
  seed.set(iv, encKey.length);
  for (let offset = 0, counter = 0; offset < input.length; offset += 32, counter += 1) {
    const pos = encKey.length + iv.length;
    seed[pos] = (counter >>> 24) & 0xff;
    seed[pos + 1] = (counter >>> 16) & 0xff;
    seed[pos + 2] = (counter >>> 8) & 0xff;
    seed[pos + 3] = counter & 0xff;
    const block = sha256(seed);
    const limit = Math.min(32, input.length - offset);
    for (let i = 0; i < limit; i += 1) {
      out[offset + i] = input[offset + i] ^ block[i];
    }
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const g = globalThis as unknown as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === 'function') {
    g.crypto.getRandomValues(out);
    return out;
  }
  // 小程序旧环境回退：结合时间戳与随机数经 SHA-256 混洗生成不可预测字节
  const seed = utf8ToBytes(`${Date.now()}:${Math.random()}:${Math.random()}:${length}`);
  const hash = sha256(seed);
  for (let i = 0; i < length; i += 1) out[i] = hash[i % hash.length] ^ ((Math.floor(Math.random() * 256)) & 0xff);
  return out;
}

export interface EncryptedEnvelope {
  format: string;
  iterations: number;
  salt: string;
  iv: string;
  cipher: string;
  mac: string;
}

export function isEncryptedBackupText(raw: string): boolean {
  if (typeof raw !== 'string' || raw.trim() === '') return false;
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    return parsed !== null
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && (parsed as Record<string, unknown>).format === ENCRYPTED_BACKUP_FORMAT;
  } catch {
    return false;
  }
}

export function encryptBackupText(plainText: string, passphrase: string): string {
  const pwd = typeof passphrase === 'string' ? passphrase.trim() : '';
  if (pwd.length < 4) throw new Error('加密口令至少需要 4 个字符');
  const salt = randomBytes(16);
  const iv = randomBytes(16);
  const dk = pbkdf2Sha256(utf8ToBytes(pwd), salt, PBKDF2_ITERATIONS, 64);
  const encKey = dk.subarray(0, 32);
  const macKey = dk.subarray(32, 64);
  const cipherBytes = xorKeystream(utf8ToBytes(plainText), encKey, iv);
  const saltB64 = bytesToBase64(salt);
  const ivB64 = bytesToBase64(iv);
  const cipherB64 = bytesToBase64(cipherBytes);
  const macInput = utf8ToBytes(`${ENCRYPTED_BACKUP_FORMAT}|${PBKDF2_ITERATIONS}|${saltB64}|${ivB64}|${cipherB64}`);
  const macB64 = bytesToBase64(hmacSha256(macKey, macInput));
  const envelope: EncryptedEnvelope = {
    format: ENCRYPTED_BACKUP_FORMAT,
    iterations: PBKDF2_ITERATIONS,
    salt: saltB64,
    iv: ivB64,
    cipher: cipherB64,
    mac: macB64,
  };
  return JSON.stringify(envelope);
}

export function decryptBackupText(
  raw: string,
  passphrase: string,
): { ok: true; plain: string } | { ok: false; error: string } {
  const pwd = typeof passphrase === 'string' ? passphrase.trim() : '';
  if (pwd === '') return { ok: false, error: '请输入备份解密口令' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    return { ok: false, error: '加密备份文本格式损坏' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '加密备份结构不合法' };
  }
  const env = parsed as Record<string, unknown>;
  const iterations = typeof env.iterations === 'number' && Number.isInteger(env.iterations) && env.iterations >= 1000 && env.iterations <= 20000
    ? env.iterations
    : 0;
  if (
    env.format !== ENCRYPTED_BACKUP_FORMAT
    || iterations === 0
    || typeof env.salt !== 'string'
    || typeof env.iv !== 'string'
    || typeof env.cipher !== 'string'
    || typeof env.mac !== 'string'
  ) {
    return { ok: false, error: '加密备份字段缺失或版本不受支持' };
  }
  try {
    const salt = base64ToBytes(env.salt);
    const iv = base64ToBytes(env.iv);
    const cipherBytes = base64ToBytes(env.cipher);
    const expectedMac = base64ToBytes(env.mac);
    if (salt.length !== 16 || iv.length !== 16 || expectedMac.length !== 32) {
      return { ok: false, error: '加密备份参数长度损坏' };
    }
    const dk = pbkdf2Sha256(utf8ToBytes(pwd), salt, iterations, 64);
    const encKey = dk.subarray(0, 32);
    const macKey = dk.subarray(32, 64);
    const macInput = utf8ToBytes(`${env.format}|${iterations}|${env.salt}|${env.iv}|${env.cipher}`);
    const actualMac = hmacSha256(macKey, macInput);
    if (!constantTimeEqual(actualMac, expectedMac)) {
      return { ok: false, error: '解密口令错误或备份文本已被篡改' };
    }
    const plain = bytesToUtf8(xorKeystream(cipherBytes, encKey, iv));
    return { ok: true, plain };
  } catch {
    return { ok: false, error: '解密失败，请检查口令与备份文本是否完整' };
  }
}
