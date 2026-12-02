/**M4 NDCG@10：LLM 评判 Top10 与画像的相关性，计算排序质量。需 DeepSeek key。
 *
 * 运行：node --env-file=.env --import tsx evals/ndcg-eval.ts
 * 样本：30 个开发画像（典型/极端/冲突）+ 10 个 held-out 画像。
 * 评判：只喂需求、价格、系列定位与真实证据摘要，不喂引擎子分，降低“自己评自己”的偏差。
 * 缺失判定按 0 分处理；同时报告相关性分布、预算上沿超限率与品牌集中度。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { recommendFromDb } from '../src/lib/data/repo';
import { evidenceFor } from '../src/lib/data/db';
import { extractProfile } from '../src/lib/agent/tools';
import { getProvider } from '../src/lib/providers/llm';
import type { EngineProfile, RankedShoe } from '../src/lib/core/engine';

const root = path.resolve(__dirname, '..');
const data = JSON.parse(readFileSync(path.join(root, 'evals/profiles.json'), 'utf-8')) as {
  profiles: { id: string; kind: string; text: string }[];
};
const heldout = JSON.parse(readFileSync(path.join(root, 'evals/heldout.json'), 'utf-8')) as {
  profiles: { id: string; kind: string; text: string }[];
};
const profiles = [...data.profiles, ...heldout.profiles];

function dcg(rels: number[]): number {
  return rels.reduce((s, r, i) => s + (2 ** r - 1) / Math.log2(i + 2), 0);
}

function needsText(p: EngineProfile): string {
  const parts: string[] = [];
  if (p.court) parts.push(`场地=${p.court}`);
  if (p.position) parts.push(`位置=${p.position}`);
  if (typeof p.weight === 'number') parts.push(`体重=${p.weight}kg`);
  if (typeof p.height === 'number') parts.push(`身高=${p.height}cm`);
  if (p.width) parts.push(`脚宽=${p.width}`);
  if (p.arch) parts.push(`足弓=${p.arch}`);
  if (p.highInstep) parts.push('高脚背');
  if (p.style?.length) parts.push(`打法=${p.style.join('/')}`);
  const prefs = Object.entries(p.prefs ?? {})
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .map(([k, v]) => `${k}:${v}`);
  if (prefs.length) parts.push(`偏好=${prefs.join(',')}`);
  return parts.join(' · ') || '无结构化字段';
}

function shoeBlock(s: RankedShoe): string {
  const tags = s.position_tags?.length ? ` 系列定位:${s.position_tags.join('/')}` : '';
  const ev = evidenceFor(s.id, 8)
    .filter((e) => !e.mock)
    .slice(0, 3)
    .map((e) => e.snippet.replace(/\s+/g, ' ').slice(0, 90));
  const evText = ev.length ? `证据:${ev.join('；')}` : '证据:无真实证据';
  return `id=${s.id} ${s.brand}${s.model} ¥${s.price_low}-${s.price_high}${tags} ${evText}`;
}

async function judge(
  profile: EngineProfile,
  top: RankedShoe[],
  text: string
): Promise<{ rels: Record<string, number>; missing: number }> {
  const provider = getProvider();
  const prompt = `用户需求原文：${text}
结构化需求：${needsText(profile)}
预算上限：${profile.budgetMax ?? '不限'} 元。

下面每双鞋给出：型号、价格区间、系列级位置定位（编辑标签，非官方数据）、真实证据摘要（可能为空）。
按「与该用户需求的匹配度」打 0–3 分：
3=非常契合：位置/场地/打法/偏好有直接支持，真实证据无明显冲突；
2=较契合：主要需求大体满足，但有可接受的短板或证据有限；
1=一般：只能算备选，存在明显不匹配；
0=不契合：位置/场地明显不符、与需求冲突、价格明显超预算，或没有任何相关证据且维度未知。
不要臆测未提供的性能；没有证据就按证据不足处理。只输出 JSON，键为 id，值为 0–3 整数。

${top.map(shoeBlock).join('\n')}`;
  const raw = await provider.chat(
    [
      { role: 'system', content: '你是篮球鞋推荐相关性评审，客观严格，只输出 JSON。' },
      { role: 'user', content: prompt },
    ],
    { temperature: 0, maxTokens: 600 }
  );
  const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}') as Record<string, unknown>;
  const rels: Record<string, number> = {};
  let missing = 0;
  for (const s of top) {
    const rawV = parsed[s.id];
    const v = Number(rawV);
    if (!Number.isFinite(v)) {
      missing++;
      rels[s.id] = 0;
    } else {
      rels[s.id] = Math.max(0, Math.min(3, Math.round(v)));
    }
  }
  return { rels, missing };
}

async function main() {
  if (process.env.LLM_PROVIDER !== 'deepseek') {
    console.error('需 LLM_PROVIDER=deepseek（node --env-file=.env）');
    process.exit(1);
  }
  const rows: string[] = [];
  const byKind: Record<string, { n: number; ndcg: number; rel: number }> = {};
  const relCounts = [0, 0, 0, 0];
  let sumNdcg = 0;
  let sumRel = 0;
  let relTotal = 0;
  let missingTotal = 0;
  let priceHighOver = 0;
  let slots = 0;
  const unique = new Set<string>();
  let brandSlots = 0;

  for (const c of profiles) {
    const profile = extractProfile(c.text) as EngineProfile;
    const budget = profile.budgetMax;
    const rec = await recommendFromDb(profile, 10, c.text);
    const { rels, missing } = await judge(profile, rec.top, c.text);
    const rel = rec.top.map((s) => rels[s.id] ?? 0);
    const ideal = [...rel].sort((a, b) => b - a);
    const idcg = dcg(ideal);
    const ndcg = idcg > 0 ? dcg(rel) / idcg : 0;
    const meanRel = rel.length ? rel.reduce((a, b) => a + b, 0) / rel.length : 0;
    sumNdcg += ndcg;
    sumRel += rel.reduce((a, b) => a + b, 0);
    relTotal += rel.length;
    missingTotal += missing;
    for (const r of rel) relCounts[r]++;
    const brandCount = new Set(rec.top.map((x) => x.brand)).size;
    brandSlots += brandCount;
    for (const s of rec.top) {
      unique.add(s.id);
      slots++;
      if (budget !== undefined && s.price_high > budget) priceHighOver++;
    }
    byKind[c.kind] ??= { n: 0, ndcg: 0, rel: 0 };
    byKind[c.kind].n++;
    byKind[c.kind].ndcg += ndcg;
    byKind[c.kind].rel += meanRel;
    rows.push(
      `| ${c.id} | ${c.kind} | ${ndcg.toFixed(3)} | ${meanRel.toFixed(2)} | ${rel.join(',')} |${missing ? ` 缺失${missing}` : ''}${budget !== undefined && rec.top.some((s) => s.price_high > budget) ? ' 价格上沿超预算' : ''} |`
    );
    console.log(`${c.id} (${c.kind}): NDCG@10=${ndcg.toFixed(3)} meanRel=${meanRel.toFixed(2)} rels=[${rel.join(',')}]`);
  }

  const n = profiles.length;
  const meanNdcg = sumNdcg / n;
  const meanRel = relTotal ? sumRel / relTotal : 0;
  const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '0.0%');
  const date = new Date().toISOString().slice(0, 10);
  const report = `# ShoeZe NDCG@10 评估报告（M4 · LLM 相关性评判）

- 日期：${date} · Provider：DeepSeek-chat
- 样本：${n} 画像（10 典型 + 10 极端 + 10 冲突 + 10 held-out）
- 方法：LLM 只依据需求、价格、系列定位与真实证据摘要打 0–3 相关性分；不喂引擎子分。缺失判定按 0 分。
- 成本：${n} 次批量评判调用（Top10 合并单次请求）

## 指标

| 指标 | 结果 | 说明 |
| --- | --- | --- |
| 平均 NDCG@10 | **${meanNdcg.toFixed(3)}** | 1.0 为理想排序；全 0 相关时记 0 |
| 平均相关性 | ${meanRel.toFixed(2)} / 3 | ${relTotal} 个 Top10 条目的绝对相关性 |
| 相关性分布 | 3: ${relCounts[3]}（${pct(relCounts[3], relTotal)}）· 2: ${relCounts[2]}（${pct(relCounts[2], relTotal)}）· 1: ${relCounts[1]}（${pct(relCounts[1], relTotal)}）· 0: ${relCounts[0]}（${pct(relCounts[0], relTotal)}） | 0/1 占比高说明“有候选但不够契合” |
| 缺失判定 | ${missingTotal} 条 | 评委未返回合法 0–3 整数，按 0 分处理 |
| 预算上沿超限率 | ${pct(priceHighOver, slots)}（${priceHighOver}/${slots}） | price_high > budget；预算语义待后续处理，本报告只如实统计 |
| Top10 覆盖鞋款 | ${unique.size}/150 | ${n} 个画像去重后进过 Top10 的鞋 |
| Top10 品牌多样性 | 平均 ${(brandSlots / n).toFixed(1)} 个品牌/画像 | 同画像 Top10 内品牌数 |

## 分组 NDCG

${Object.entries(byKind)
  .map(([k, v]) => `- ${k}: NDCG ${(v.ndcg / v.n).toFixed(3)} · 平均相关性 ${(v.rel / v.n).toFixed(2)}（${v.n} 个画像）`)
  .join('\n')}

## 明细

| 画像 | 类型 | NDCG@10 | 平均相关性 | Top10 相关性序列 | 备注 |
| --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

> NDCG@10 衡量「最契合的鞋是否排在前面」。LLM 评委仍不是人工盲评；0/1 分占比与 held-out 分组用于判断泛化，不应当作绝对准确率。
`;
  writeFileSync(path.join(root, 'evals/ndcg-report.md'), report);
  console.log(`\n平均 NDCG@10 = ${meanNdcg.toFixed(3)} · 平均相关性 = ${meanRel.toFixed(2)} → evals/ndcg-report.md`);
}

main();
