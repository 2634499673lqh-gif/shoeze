import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { embeddingStats, loadShoes, loadVectors } from '../src/lib/data/db';

const db = new Database(path.join(process.cwd(), 'data', 'shooze.db'), { readonly: true });
const VEC_DIM = 512;

test('向量全覆盖：build_db 后忘跑 embed.mjs 必须在这里失败', () => {
  const { withVector, total } = embeddingStats();
  assert.ok(total > 0, 'embeddings 表为空');
  assert.equal(withVector, total, `向量覆盖 ${withVector}/${total}；执行 npm run data:build（或 node scripts/embed.mjs）`);
  const vectors = loadVectors();
  assert.equal(vectors.length, total);
  for (const { id, vec } of vectors) {
    assert.equal(vec.length, VEC_DIM, `${id} 向量维度 ${vec.length}`);
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0));
    assert.ok(norm > 0.98 && norm < 1.02, `${id} 向量未归一化（norm=${norm.toFixed(3)}）`);
  }
});

test('embeddings.meta.json 与 DB 覆盖一致', () => {
  const meta = JSON.parse(
    readFileSync(path.join(process.cwd(), 'data', 'embeddings.meta.json'), 'utf8')
  ) as { count: number; dim: number };
  const { withVector } = embeddingStats();
  assert.equal(meta.count, withVector);
  assert.equal(meta.dim, VEC_DIM);
});

test('证据计数一致：evidence_count / real_* 与 evidence 表逐双对齐', () => {
  const bad = db
    .prepare(
      `SELECT id FROM shoes s WHERE
         s.evidence_count <> (SELECT COUNT(*) FROM evidence e WHERE e.shoe_id = s.id)
      OR s.real_evidence_count <> (SELECT COUNT(*) FROM evidence e WHERE e.shoe_id = s.id AND e.mock = 0)
      OR s.real_source_count <> (SELECT COUNT(DISTINCT e.url) FROM evidence e WHERE e.shoe_id = s.id AND e.mock = 0 AND e.url <> '')`
    )
    .all() as { id: string }[];
  assert.deepEqual(bad, [], `计数不一致：${bad.map((b) => b.id).join(',')}`);
});

test('证据外键与字段完整性：无孤儿、无空 snippet、dimensions 是合法数组', () => {
  const orphan = db
    .prepare('SELECT COUNT(*) AS n FROM evidence e LEFT JOIN shoes s ON s.id = e.shoe_id WHERE s.id IS NULL')
    .get() as { n: number };
  assert.equal(orphan.n, 0);
  const bad = db
    .prepare("SELECT id FROM evidence WHERE snippet = '' OR dimensions = '' LIMIT 5")
    .all() as { id: string }[];
  assert.deepEqual(bad, []);
  const rows = db.prepare('SELECT dimensions FROM evidence').all() as { dimensions: string }[];
  for (const r of rows.slice(0, 500)) {
    const dims = JSON.parse(r.dimensions) as unknown;
    assert.ok(Array.isArray(dims), 'dimensions 必须是 JSON 数组');
  }
});

test('FTS 索引完整且可召回：行数与 evidence 一致，中文查询有命中', () => {
  const ev = db.prepare('SELECT COUNT(*) AS n FROM evidence').get() as { n: number };
  const fts = db.prepare('SELECT COUNT(*) AS n FROM evidence_fts').get() as { n: number };
  assert.equal(fts.n, ev.n, 'FTS 行数与 evidence 不一致，需重建 FTS');
  const hit = db
    .prepare(
      `SELECT COUNT(DISTINCT e.shoe_id) AS n FROM evidence_fts f JOIN evidence e ON e.rowid = f.rowid
       WHERE evidence_fts MATCH ? AND e.mock = 0`
    )
    .get('"篮球鞋"') as { n: number };
  assert.ok(hit.n > 50, `FTS 命中过少：${hit.n}`);
});

test('召回输入不为空：鞋库行数与 seed 对齐', () => {
  const shoes = loadShoes();
  const seed = JSON.parse(
    readFileSync(path.join(process.cwd(), 'data', 'shoes.seed.json'), 'utf8')
  ) as { shoes: { id: string }[] };
  assert.equal(shoes.length, seed.shoes.length);
  assert.ok(shoes.every((s) => s.id && s.model));
});
