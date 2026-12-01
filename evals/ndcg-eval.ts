/**M4 NDCG@10：LLM 评判 Top10 与画像的相关性，计算排序质量。需 DeepSeek key。
 *
 * 运行：node --env-file=.env --import tsx evals/ndcg-eval.ts
 * 抽样 10 画像，每个一次批量相关性评判（0–3 分），NDCG@10 = DCG/IDCG。
 * 超预算鞋强制 rel=0（硬约束）；相关性结合维度子分与真实证据。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { recommendFromDb } from '../src/lib/data/repo';
import { evidenceFor } from '../src/lib/data/db';
import { extractProfile } from '../src/lib/agent/tools';
import { getProvider } from '../src/lib/providers/llm';
import type { EngineProfile, RankedShoe } from '../src/lib/core/engine';

const root = path.resolve(__dirname, '..');
const profiles = JSON.parse(readFileSync(path.join(root, 'evals/profiles.json'), 'utf-8')).profiles as {
  id: string;
  kind: string;
  text: string;
}[];

const DIM: Record<string, string> = {
  cushion: '缓震', containment: '包裹', lightweight: '轻量', durability: '耐磨',
  breathability: '透气', grip: '抓地', support: '支撑', stability: '稳定', bounce: '回弹', looks: '颜值',
};

function dcg(rels: number[]): number {
  return rels.reduce((s, r, i) => s + (2 ** r - 1) / Math.log2(i + 2), 0);
}

function shoeBlock(s: RankedShoe, budget?: number): string {
  const strong = [...s.fit.dims].sort((a, b) => b.subscore - a.subscore).slice(0, 4)
    .map((d) => `${DIM[d.dim] ?? d.dim}${d.subscore.toFixed(1)}`).join('/');
  const ev = evidenceFor(s.id, 8).filter((e) => !e.mock).slice(0, 2)
    .map((e) => e.snippet.replace(/\s+/g, ' ').slice(0, 70)).join('；');
  const over = budget !== undefined && s.price_low > budget ? '【超预算】' : '';
  return `id=${s.id} ${s.brand}${s.model} ¥${s.price_low}-${s.price_high}${over} 强项:${strong} 证据:${ev || '无'}`;
}

async function judge(profile: EngineProfile, top: RankedShoe[], text: string): Promise<Record<string, number>> {
  const provider = getProvider();
  const prompt = `用户需求：${text}
预算上限：${profile.budgetMax ?? '不限'}元。
对下面每双鞋按「与该用户需求的匹配度」打 0–3 分（3=非常契合，2=较契合，1=一般，0=不契合/超预算）。
综合考虑：预算约束、场地/位置适配、维度强项、真实证据口碑。超预算鞋必须 0 分。
只输出 JSON，键为 id，值为 0–3 整数。

${top.map((s) => shoeBlock(s, profile.budgetMax)).join('\n')}`;
  const raw = await provider.chat(
    [{ role: 'system', content: '你是篮球鞋推荐相关性评审，客观严格，只输出 JSON。' }, { role: 'user', content: prompt }],
    { temperature: 0, maxTokens: 400 }
  );
  const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}') as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const s of top) {
    let v = Number(parsed[s.id]);
    if (!Number.isFinite(v)) v = 1;
    v = Math.max(0, Math.min(3, Math.round(v)));
    if (profile.budgetMax !== undefined && s.price_low > profile.budgetMax) v = 0;
    out[s.id] = v;
  }
  return out;
}

async function main() {
  if (process.env.LLM_PROVIDER !== 'deepseek') {
    console.error('需 LLM_PROVIDER=deepseek（node --env-file=.env）');
    process.exit(1);
  }
  const sample = [...profiles.filter((p) => p.kind === 'typical').slice(0, 6), ...profiles.filter((p) => p.kind === 'extreme').slice(0, 4)];
  const rows: string[] = [];
  let sum = 0;
  for (const c of sample) {
    const profile = extractProfile(c.text) as EngineProfile;
    const rec = await recommendFromDb(profile, 10, c.text);
    const rel = await judge(profile, rec.top, c.text);
    const rels = rec.top.map((s) => rel[s.id]);
    const ideal = [...rels].sort((a, b) => b - a);
    const ndcg = dcg(ideal) > 0 ? dcg(rels) / dcg(ideal) : 1;
    sum += ndcg;
    rows.push(`| ${c.id} | ${c.kind} | ${ndcg.toFixed(3)} | ${rels.join(',')} |`);
    console.log(`${c.id}: NDCG@10=${ndcg.toFixed(3)} rels=[${rels.join(',')}]`);
  }
  const mean = sum / sample.length;
  const report = `# ShoeZe NDCG@10 评估报告（M4 · LLM 相关性评判）

- 日期：2026-12-01 · Provider：DeepSeek-chat · 抽样 ${sample.length} 画像（6 典型 + 4 极端）
- 方法：LLM 对 Top10 逐鞋打 0–3 相关性分（超预算强制 0），NDCG@10 = DCG/IDCG
- 成本：${sample.length} 次批量评判调用

## 指标

| 指标 | 结果 |
| --- | --- |
| 平均 NDCG@10 | **${mean.toFixed(3)}** |

## 明细

| 画像 | 类型 | NDCG@10 | Top10 相关性序列 |
| --- | --- | --- | --- |
${rows.join('\n')}

> NDCG@10 衡量「最契合的鞋是否排在前面」。1.0 为理想排序；硬约束（预算）违规已被强制降为 0 分。
`;
  writeFileSync(path.join(root, 'evals/ndcg-report.md'), report);
  console.log(`\n平均 NDCG@10 = ${mean.toFixed(3)} → evals/ndcg-report.md`);
}

main();