/**LLM 预算护栏：每日调用封顶 + 结果缓存，确保 10 元额度可控。
 *
 * DeepSeek-chat 约 ¥1/百万输入 token、¥2/百万输出 token。
 * 解释层单次批量 Top10 ≈ 1.5k 入 / 0.6k 出 ≈ ¥0.003/次。
 * 日封顶 300 次 ≈ ¥0.9/天，叠加缓存复用，实际远低于此。
 */

const DAILY_CALL_CAP = Number(process.env.LLM_DAILY_CALL_CAP ?? 300);
const CACHE_TTL_MS = 30 * 60_000;

let day = new Date().toISOString().slice(0, 10);
let callsToday = 0;
const cache = new Map<string, { at: number; value: string }>();

export function budgetAllow(now = Date.now()): boolean {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    callsToday = 0;
  }
  return callsToday < DAILY_CALL_CAP;
}

export function budgetRecord(): void {
  callsToday += 1;
}

export function budgetStats() {
  return { day, callsToday, cap: DAILY_CALL_CAP };
}

export function cacheGet(key: string, now = Date.now()): string | null {
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value;
  return null;
}

export function cachePut(key: string, value: string, now = Date.now()): void {
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: now, value });
}