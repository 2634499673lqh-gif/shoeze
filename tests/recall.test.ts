import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { extractProfile } from '../src/lib/agent/tools';
import { recommend } from '../src/lib/core/engine';
import { profileToQuery } from '../src/lib/core/query';
import { ftsRecall, loadShoes } from '../src/lib/data/db';
import { DIMS } from '../src/config/weights';

test('FTS 召回：2 字中文维度词不再被跳过', () => {
  const hits = ftsRecall(['缓震', '耐磨']);
  const shoes = Object.keys(hits);
  assert.ok(shoes.length > 50, `expected >50 shoes, got ${shoes.length}`);
  assert.ok(Math.max(...Object.values(hits)) <= 2);
});

test('FTS 召回：同一关键词按鞋去重，长文重复提及不刷分', () => {
  const once = ftsRecall(['缓震']);
  const twice = ftsRecall(['缓震', '缓震']);
  assert.deepEqual(twice, once);
});

test('画像查询：表单模式不再把占位文字送去嵌入', () => {
  const q = profileToQuery({
    court: '室外',
    position: '后卫',
    weight: 72,
    prefs: { cushion: 5, durability: 5 },
    width: '宽',
    style: ['突破'],
  });
  assert.match(q, /后卫/);
  assert.match(q, /室外/);
  assert.match(q, /缓震/);
  assert.match(q, /耐磨/);
  assert.match(q, /宽脚/);
  assert.doesNotMatch(q, /表单画像/);
});

test('自然语言：130 斤按 65kg 解析，178/72 取身高体重', () => {
  assert.equal(extractProfile('大学生打内线，130 斤').weight, 65);
  const p = extractProfile('24 岁，178/72，42 码宽脚');
  assert.equal(p.height, 178);
  assert.equal(p.weight, 72);
  assert.equal(p.sizeEU, 42);
  assert.equal(p.width, '宽');
});

test('自然语言：轻一点 → 轻量偏好；室内外都打 → 混合', () => {
  const p = extractProfile('大学生打内线，130 斤，想要轻一点、透气，预算 500 左右');
  assert.equal(p.court, undefined);
  assert.equal(p.position, '内线');
  assert.equal(p.prefs?.lightweight, 5);
  assert.equal(p.prefs?.breathability, 5);
  const mixed = extractProfile('室内外都打，预算 800 以内');
  assert.equal(mixed.court, '混合');
});

test('自然语言：耐磨无所谓不进入偏好与召回', () => {
  const p = extractProfile('窄脚射手，室内木地板，耐磨无所谓，包裹和缓震优先');
  assert.equal(p.prefs?.durability, undefined);
  assert.equal(p.keywords?.includes('耐磨'), false);
  assert.equal(p.prefs?.containment, 5);
  assert.equal(p.prefs?.cushion, 5);
});

test('召回命中可以重排分数接近的鞋（最多 +1.2）', () => {
  const shoe = (id: string, score: number) => ({
    id,
    brand: '测试',
    model: id,
    price_low: 500,
    price_high: 700,
    subscores: Object.fromEntries(DIMS.map((d) => [d, score])),
    evidence_count: 10,
  });
  const r = recommend({}, [shoe('a', 8), shoe('b', 8.05)], { a: 5 });
  assert.equal(r.top[0].id, 'a');
  assert.equal(r.top[0].fit.total, 80); // 展示分不被召回加成分污染
});

test('鞋库行包含真实证据数与逐维信号', () => {
  const shoes = loadShoes();
  // 鞋库规模随补录变动：与种子文件对齐，而不是写死数字
  const seed = JSON.parse(readFileSync(path.join(process.cwd(), 'data', 'shoes.seed.json'), 'utf8')) as {
    shoes: { id: string }[];
  };
  assert.equal(shoes.length, seed.shoes.length);
  assert.ok(shoes.every((s) => typeof s.real_evidence_count === 'number'));
  assert.ok(shoes.every((s) => typeof s.dim_signals === 'object'));
  assert.ok(shoes.every((s) => Array.isArray(s.position_tags) && s.position_tags.length > 0));
  // signal_dim_count 必须与 dim_signals 里 >0 的维度数一致；
  // 不再假设一定存在「全维度无信号」的鞋（薄页补源 + ASR 转写后 361-09 等也已拿到信号）
  assert.ok(
    shoes.every(
      (s) =>
        Number.isInteger(s.signal_dim_count ?? 0) &&
        (s.signal_dim_count ?? 0) === Object.values(s.dim_signals as Record<string, number>).filter((n) => n > 0).length,
    ),
    'signal_dim_count 应等于有信号的维度数',
  );
});
