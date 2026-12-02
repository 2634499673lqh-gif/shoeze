import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, positionBoost } from '../src/lib/core/engine';
import { hardRejectReason, type ShoeRow } from '../src/lib/core/filter';
import { DIMS } from '../src/config/weights';

function shoe(id: string, price: number, score: number, brand = '李宁'): ShoeRow {
  return {
    id,
    brand,
    model: id,
    price_low: price,
    price_high: price + 200,
    subscores: Object.fromEntries(DIMS.map((d) => [d, score])),
    evidence_count: 12,
  };
}

const pool = [shoe('a', 500, 9), shoe('b', 900, 8), shoe('c', 1500, 10), shoe('d', 400, 6, '耐克')];

test('硬约束：预算过滤并给出原因', () => {
  const r = recommend({ budgetMax: 1000 }, pool);
  assert.equal(r.candidates, 3);
  assert.ok(r.rejected.some((x) => x.id === 'c' && x.reason.includes('超预算')));
});

test('硬约束：品牌排除', () => {
  assert.ok(hardRejectReason({ excludeBrands: ['耐克'] }, pool[3]));
  assert.equal(hardRejectReason({}, pool[0]), null);
});

test('硬约束：单双排除（excludeIds）', () => {
  assert.equal(hardRejectReason({ excludeIds: ['a'] }, pool[0]), '已被你标记为不合适');
  const r = recommend({ excludeIds: ['a'] }, pool);
  assert.ok(!r.top.some((x) => x.id === 'a'));
  assert.ok(r.rejected.some((x) => x.id === 'a' && x.reason.includes('不合适')));
});

test('Top10 按适配度降序且截断', () => {
  const many = Array.from({ length: 15 }, (_, i) => shoe(`s${i}`, 500, (i % 10) + 1));
  const r = recommend({}, many);
  assert.equal(r.top.length, 10);
  for (let i = 1; i < r.top.length; i++) {
    assert.ok(r.top[i - 1].fit.total >= r.top[i].fit.total);
  }
});

test('确定性：同输入同排序（含平分 tie-break）', () => {
  const tied = [shoe('z', 500, 7), shoe('a', 500, 7)];
  const r1 = recommend({}, tied);
  const r2 = recommend({}, tied);
  assert.deepEqual(r1.top.map((s) => s.id), r2.top.map((s) => s.id));
  assert.deepEqual(r1.top.map((s) => s.id), ['a', 'z']);
});

test('FTS 命中在平分时优先', () => {
  const tied = [shoe('a', 500, 7), shoe('b', 500, 7)];
  const r = recommend({}, tied, { b: 5 });
  assert.equal(r.top[0].id, 'b');
  assert.equal(r.top[0].recallHits, 5);
});

test('全被过滤时返回空 Top 与完整拒绝清单', () => {
  const r = recommend({ budgetMax: 100 }, pool);
  assert.equal(r.top.length, 0);
  assert.equal(r.rejected.length, pool.length);
});

test('位置标签：命中/相关/不匹配/无标签', () => {
  assert.deepEqual(positionBoost({ position: '后卫' }, { position_tags: ['后卫', '锋线'] }), {
    boost: 2,
    match: 'match',
  });
  assert.deepEqual(positionBoost({ position: '后卫' }, { position_tags: ['全位置'] }), {
    boost: 1,
    match: 'related',
  });
  const miss = positionBoost({ position: '后卫' }, { position_tags: ['内线'] });
  assert.equal(miss.match, 'mismatch');
  assert.ok(miss.boost < 0);
  assert.deepEqual(positionBoost({ position: '后卫' }, {}), { boost: 0, match: 'unknown' });
});

test('位置分组：同位置候选足够时不混入异位置鞋款', () => {
  const guards = Array.from({ length: 12 }, (_, i) => ({
    ...shoe(`g${i}`, 500, 7),
    position_tags: ['后卫'],
  }));
  const center = { ...shoe('c', 500, 9.5), position_tags: ['内线'] };
  const r = recommend({ position: '后卫' }, [...guards, center]);
  assert.equal(r.top.length, 10);
  assert.ok(!r.top.some((s) => s.id === 'c'));
});

test('同品牌过多时 Top10 仍保持品牌多样', () => {
  const liNing = Array.from({ length: 12 }, (_, i) => ({
    ...shoe(`l${i}`, 500, 8),
    position_tags: ['后卫'],
  }));
  const nike = Array.from({ length: 12 }, (_, i) => ({
    ...shoe(`n${i}`, 500, 7.5, '耐克'),
    position_tags: ['后卫'],
  }));
  const r = recommend({ position: '后卫' }, [...liNing, ...nike]);
  const brands = new Set(r.top.map((s) => s.brand));
  assert.ok(brands.size >= 2, `expected >=2 brands, got ${[...brands].join(',')}`);
  assert.ok(r.top.some((s) => s.brand === '耐克'));
});