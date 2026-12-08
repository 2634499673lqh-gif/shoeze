import test from 'node:test';
import assert from 'node:assert/strict';
import { dcg, ndcgAtK, normalizeJudgeRels } from '../evals/metrics';

test('裁判缺失/非法分数按 0，不按 1', () => {
  const { rels, missing } = normalizeJudgeRels(
    { a: '', b: 2, c: 4, d: 'x', e: null, f: '3' },
    ['a', 'b', 'c', 'd', 'e', 'f']
  );
  assert.deepEqual(rels, { a: 0, b: 2, c: 3, d: 0, e: 0, f: 3 });
  assert.deepEqual(missing, ['a', 'd', 'e']);
});

test('缺失按 0 分时 NDCG 低于按 1 分（不能抬高排序质量）', () => {
  assert.ok(ndcgAtK([0, 2]) < ndcgAtK([1, 2]));
});

test('理想排序 NDCG=1，逆序小于 1，全 0 记 0', () => {
  assert.equal(ndcgAtK([3, 2, 1, 0]), 1);
  assert.ok(ndcgAtK([0, 1, 2, 3]) < 1);
  assert.equal(ndcgAtK([0, 0, 0]), 0);
  assert.equal(dcg([0, 0]), 0);
});
