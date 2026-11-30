import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreShoe } from '../src/lib/core/scoring';
import { DIMS, effectiveWeights } from '../src/config/weights';

const full = Object.fromEntries(DIMS.map((d) => [d, 8])) as Record<string, number>;

test('确定性：同输入同输出', () => {
  const p = { court: '室外', position: '后卫', weight: 72 };
  const a = scoreShoe(p, full);
  const b = scoreShoe(p, full);
  assert.deepEqual(a, b);
});

test('分数范围 0–100', () => {
  const zero = Object.fromEntries(DIMS.map((d) => [d, 0]));
  const ten = Object.fromEntries(DIMS.map((d) => [d, 10]));
  assert.equal(scoreShoe({}, zero).total, 0);
  assert.equal(scoreShoe({}, ten).total, 100);
  assert.equal(scoreShoe({}, full).total, 80);
});

test('室外场耐磨权重上升', () => {
  const indoor = effectiveWeights({ court: '室内' });
  const outdoor = effectiveWeights({ court: '室外' });
  assert.ok(outdoor.durability > indoor.durability);
});

test('大体重(≥90kg)缓震权重加成', () => {
  const light = effectiveWeights({ weight: 70 });
  const heavy = effectiveWeights({ weight: 95 });
  assert.ok(heavy.cushion > light.cushion);
});

test('子分提升 → 总分单调不降', () => {
  const p = { court: '室外', position: '后卫' };
  const low = scoreShoe(p, { ...full, cushion: 5 }).total;
  const high = scoreShoe(p, { ...full, cushion: 9 }).total;
  assert.ok(high > low);
});

test('无偏好也能正常评分', () => {
  const r = scoreShoe({ prefs: {} }, full);
  assert.ok(r.total > 0 && r.total <= 100);
});

test('偏好命中维权重提高', () => {
  const none = effectiveWeights({});
  const pref = effectiveWeights({ prefs: { cushion: 5 } });
  assert.ok(pref.cushion > none.cushion);
  assert.equal(pref.grip, none.grip); // 非偏好维不受影响
});

test('越界子分被截断', () => {
  const r = scoreShoe({}, { cushion: 99, grip: -5 });
  assert.ok(r.total >= 0 && r.total <= 100);
  const cushion = r.dims.find((d) => d.dim === 'cushion')!;
  assert.equal(cushion.subscore, 10);
});