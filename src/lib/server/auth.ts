/** 写接口鉴权（/api/agent、/api/feedback）。
 *
 * 默认关闭：未设置 SHOOZE_API_TOKEN 时一律放行，本地 dev / 单机 demo 无需配置。
 * 设置后两种凭证任一即可：
 *   1) Authorization: Bearer <token>（脚本 / 第三方）
 *   2) Cookie shoeze_session=<sha256(token)>（浏览器经 /api/auth 解锁后自动携带）
 * Cookie 只存哈希，不落原始 token；两种比较都用 timingSafeEqual。
 *
 * 这是 demo 级门禁，不是账号体系：token 由部署者统一持有，泄露后轮换环境变量即可。
 */
import { createHash, timingSafeEqual } from 'node:crypto';

const ENV_TOKEN = 'SHOOZE_API_TOKEN';
export const SESSION_COOKIE = 'shoeze_session';
export const SESSION_MAX_AGE = 12 * 60 * 60;

export type AuthResult = { ok: true } | { ok: false; status: 401; reason: string };

export function authRequired(): boolean {
  return Boolean((process.env[ENV_TOKEN] ?? '').trim());
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function readCookie(header: string | null, name: string): string {
  if (!header) return '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    return part.slice(idx + 1).trim();
  }
  return '';
}

export function checkApiAuth(headers: Headers): AuthResult {
  const token = (process.env[ENV_TOKEN] ?? '').trim();
  if (!token) return { ok: true };
  const auth = (headers.get('authorization') ?? '').trim();
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (bearer && safeEqual(bearer, token)) return { ok: true };
  const cookie = readCookie(headers.get('cookie'), SESSION_COOKIE);
  if (cookie && safeEqual(cookie, digest(token))) return { ok: true };
  return { ok: false, status: 401, reason: '未授权：需要 Bearer token 或先访问 /unlock 解锁' };
}

/** 校验用户提交的 token，返回可写入 Cookie 的会话值；不匹配返回 null。 */
export function cookieValueFor(token: string): string | null {
  const expected = (process.env[ENV_TOKEN] ?? '').trim();
  if (!expected) return null;
  return safeEqual(token.trim(), expected) ? digest(expected) : null;
}

/** 判断当前请求是否已通过 Cookie 会话（用于 /api/auth 的 GET 状态）。 */
export function hasSession(headers: Headers): boolean {
  const expected = (process.env[ENV_TOKEN] ?? '').trim();
  if (!expected) return true;
  const cookie = readCookie(headers.get('cookie'), SESSION_COOKIE);
  return Boolean(cookie) && safeEqual(cookie, digest(expected));
}
