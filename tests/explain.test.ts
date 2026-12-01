import test from 'node:test';
import assert from 'node:assert/strict';
import { explainTop } from '../src/lib/agent/explain';
import { budgetAllow, budgetRecord, cacheGet, cachePut } from '../src/lib/server/llm-budget';
import type { RankedShoe } from '../src/lib/core/engine';

function shoe(id: string): RankedShoe {
  return {
    id,
    brand: '李宁',
    model: '测试鞋',
    price_low: 500,
    price_high: 700,
    evidence_count: 12,
    subscores: {} as never,
    recallHits: 0,
    fit: {
      total: 80,
      dims: [
        { dim: 'cushion', weight: 1, subscore: 8, contribution: 8 },
        { dim: 'grip', weight: 1, subscore: 7, contribution: 7 },
        { dim: 'looks', weight: 0.6, subscore: 4, contribution: 2.4 },
      ],
    },
  };
}

test('Mock provider → 确定性模板解释，覆盖每双鞋', async () => {
  const top = [shoe('a'), shoe('b')];
  const res = await explainTop({ budgetMax: 800 }, top);
  assert.equal(res.source, 'template');
  assert.equal(Object.keys(res.reasons).length, 2);
  assert.match(res.reasons.a, /适配度 80/);
  assert.match(res.reasons.a, /缓震/);
});

test('空 Top → 模板且无理由', async () => {
  const res = await explainTop({}, []);
  assert.equal(res.source, 'template');
  assert.deepEqual(res.reasons, {});
});

test('预算封顶：达到上限后拒绝，跨天重置', () => {
  const t = Date.parse('2026-12-01T10:00:00Z');
  // 默认上限 300；打满
  for (let i = 0; i < 300; i++) {
    assert.equal(budgetAllow(t + i), true);
    budgetRecord();
  }
  assert.equal(budgetAllow(t + 400), false);
  assert.equal(budgetAllow(t + 24 * 3600_000), true);
});

test('解释缓存：写入后命中，过期回源', () => {
  const t = 5_000_000;
  cachePut('ek', '{"a":"理由"}', t);
  assert.equal(cacheGet('ek', t + 1000), '{"a":"理由"}');
  assert.equal(cacheGet('ek', t + 31 * 60_000), null);
});