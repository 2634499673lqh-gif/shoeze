/** M5 运行护栏：IP 限流 + 每日请求封顶 + 结果缓存降级（内存实现，单实例够用）。 */

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const DAILY_CAP = 5000;
const CACHE_TTL_MS = 10 * 60_000;

const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; payload: unknown }>();
let day = '';
let dayCount = 0;

function today(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export type GuardResult =
  | { ok: true; cached?: unknown }
  | { ok: false; status: number; reason: string };

export function guard(ip: string, cacheKey: string, now: number = Date.now()): GuardResult {
  const d = today(now);
  if (d !== day) {
    day = d;
    dayCount = 0;
  }
  const cached = cache.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return { ok: true, cached: cached.payload };
  }
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= MAX_PER_WINDOW) {
    hits.set(ip, arr);
    return { ok: false, status: 429, reason: '请求过于频繁，请稍后再试（30 次/分钟）' };
  }
  if (dayCount >= DAILY_CAP) {
    return { ok: false, status: 503, reason: '今日免费额度已用完，明天再来（缓存结果仍可访问）' };
  }
  arr.push(now);
  hits.set(ip, arr);
  dayCount++;
  return { ok: true };
}

export function putCache(key: string, payload: unknown, now: number = Date.now()): void {
  cache.set(key, { at: now, payload });
  if (cache.size > 500) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    cache.delete(oldest[0]);
  }
}

/** 测试用 */
export function resetGuard(): void {
  hits.clear();
  cache.clear();
  day = '';
  dayCount = 0;
}