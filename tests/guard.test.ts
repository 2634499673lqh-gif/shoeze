import test from 'node:test';
import assert from 'node:assert/strict';
import { guard, guardStats, putCache, resetGuard, sweepGuardMemory } from '../src/lib/server/guard';

test('限流：同 IP 30 次/分钟后 429', () => {
  resetGuard();
  const t = 1_000_000;
  for (let i = 0; i < 30; i++) {
    assert.equal(guard('ip1', `k${i}`, t + i).ok, true);
  }
  const blocked = guard('ip1', 'kx', t + 40);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, 429);
  // 其他 IP 不受影响
  assert.equal(guard('ip2', 'ky', t + 40).ok, true);
  // 窗口滑过后恢复
  assert.equal(guard('ip1', 'kz', t + 61_000).ok, true);
});

test('缓存命中不消耗限流额度', () => {
  resetGuard();
  const t = 2_000_000;
  putCache('ck', { hello: 1 }, t);
  for (let i = 0; i < 50; i++) {
    const g = guard('ip3', 'ck', t + i);
    assert.equal(g.ok, true);
    if (g.ok) assert.deepEqual(g.cached, { hello: 1 });
  }
});

test('缓存过期后回源', () => {
  resetGuard();
  const t = 3_000_000;
  putCache('ck2', { v: 1 }, t);
  const g = guard('ip4', 'ck2', t + 11 * 60_000);
  assert.equal(g.ok, true);
  if (g.ok) assert.equal(g.cached, undefined);
});

test('每日封顶后 503，跨天重置', () => {
  resetGuard();
  const t = Date.parse('2026-11-30T10:00:00Z');
  // 用不同 IP 绕过限流，打满日额度
  for (let i = 0; i < 5000; i++) {
    assert.equal(guard(`bulk${i}`, `bk${i}`, t + i).ok, true);
  }
  const blocked = guard('fresh', 'fk', t + 6000);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, 503);
  const nextDay = guard('fresh', 'fk', t + 24 * 3600_000);
  assert.equal(nextDay.ok, true);
});

test('内存清理：过期 IP 与过期缓存被移除，活跃 IP 保留', () => {
  resetGuard();
  const t = 5_000_000;
  guard('old', 'a', t);
  guard('active', 'b', t + 30_000);
  assert.equal(guardStats().ips, 2);
  sweepGuardMemory(t + 61_000);
  assert.equal(guardStats().ips, 1); // active 仍在窗口内
  assert.equal(guard('active', 'c', t + 61_000).ok, true);

  putCache('expired', { v: 1 }, t);
  assert.equal(guardStats().cache, 1);
  sweepGuardMemory(t + 11 * 60_000);
  assert.equal(guardStats().cache, 0);
});