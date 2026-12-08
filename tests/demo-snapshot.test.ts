import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const snapshot = JSON.parse(
  readFileSync(path.join(root, 'src/lib/demo-snapshot.json'), 'utf-8'),
) as {
  totalShoes: number;
  candidateCount: number;
  rejectedCount: number;
  top: { id: string; score: number; dims: { dim: string; subscore: number }[] }[];
  profile: Record<string, unknown>;
  reasonSource: string;
};
const seed = JSON.parse(readFileSync(path.join(root, 'data/shoes.seed.json'), 'utf-8')) as {
  count: number;
  shoes: { id: string }[];
};

test('离线快照与鞋库规模一致（防止全库数字陈旧）', () => {
  assert.equal(snapshot.totalShoes, seed.shoes.length);
  assert.equal(snapshot.totalShoes, seed.count);
  assert.equal(snapshot.candidateCount + snapshot.rejectedCount, snapshot.totalShoes);
});

test('离线快照 Top 全部来自真实鞋库且分数合法', () => {
  const ids = new Set(seed.shoes.map((s) => s.id));
  assert.equal(snapshot.top.length, 10);
  for (const s of snapshot.top) {
    assert.ok(ids.has(s.id), `unknown shoe ${s.id}`);
    assert.ok(s.score >= 0 && s.score <= 100, `score out of range ${s.id}`);
    assert.ok(s.dims.length >= 6, `dims missing ${s.id}`);
  }
});

test('离线快照解释不依赖 LLM', () => {
  // template 与 wiki 都是查询期本地解释（wiki 读已编译页面，不调模型）；出现 llm/hybrid 即为违规
  assert.ok(['template', 'wiki'].includes(snapshot.reasonSource), `unexpected ${snapshot.reasonSource}`);
  assert.equal(typeof snapshot.profile.court, 'string');
});
