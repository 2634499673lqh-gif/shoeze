/** 生成系统组 50 份 Top-10：确定性推荐 + Wiki 解释/证据引用（0 API）。
 *
 * 运行：LLM_PROVIDER=mock EXPLAIN_MODE=wiki npx tsx evals/human-eval/gen_system.ts
 * 输出：evals/human-eval/system.json
 *
 * 说明：解释层固定用 EXPLAIN_MODE=wiki（现有确定性 Wiki 解释），
 * 不调用查询期 LLM，确保系统组 0 API，并把差异集中在「知识库/证据」上。
 */
import { writeJson, loadKey, loadDemands, SYSTEM_PATH, type ShoeOutput, type Citation, type Demand, type KeyRow } from './lib';
import { extractProfile } from '../../src/lib/agent/tools';
import { recommendFromDb } from '../../src/lib/data/repo';
import { explainTop } from '../../src/lib/agent/explain';
import { loadWiki, type WikiPage, type WikiClaim } from '../../src/lib/data/wiki';

process.env.EXPLAIN_MODE = 'wiki';
process.env.LLM_PROVIDER = 'mock';

const key = loadKey();
const demandById = new Map<string, Demand>(loadDemands().map((d) => [d.id, d]));

function normalize(s: string): string {
  return s.replace(/[\s，。；、！？：""''「」『』（）()]/g, '');
}

function quotedFragments(reason: string): string[] {
  return [...reason.matchAll(/「([^」]{4,})」/g)].map((m) => m[1]).filter((s) => normalize(s).length >= 4);
}

function findClaim(page: WikiPage, fragment: string): WikiClaim | null {
  const nf = normalize(fragment);
  if (nf.length < 4) return null;
  for (const dim of Object.values(page.dimensions)) {
    for (const c of [...(dim.claims ?? []), ...(dim.raw_evidence ?? [])]) {
      const nq = normalize(c.quote ?? '');
      if (nq.length < 6) continue;
      if (nq.includes(nf) || (nf.length >= 6 && nf.includes(nq))) return c;
    }
  }
  return null;
}

function citationsFor(shoeId: string, reason: string): Citation[] {
  const page = loadWiki(shoeId);
  if (!page) return [];
  const fragments = quotedFragments(reason);
  const out: Citation[] = [];
  const seen = new Set<string>();
  for (const frag of fragments) {
    const claim = findClaim(page, frag);
    if (!claim) continue;
    const src = page.sources.find((s) => s.id === claim.source_id);
    if (!src?.url) continue;
    const key = `${src.url}|${frag}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ quote: frag, url: src.url, platform: src.platform, sourceId: claim.source_id });
    if (out.length >= 2) break;
  }
  return out;
}

async function main() {
  const systemRows = key.rows.filter((r) => r.group === 'system');
  const outputs: Record<string, unknown> = {};
  let citationShoes = 0;
  let totalShoes = 0;
  let noSourceShoes = 0;

  for (const [i, row] of systemRows.entries()) {
    const demand = demandById.get(row.demandId);
    if (!demand) throw new Error(`缺少需求 ${row.demandId}`);
    const profile = extractProfile(row.text) as Parameters<typeof recommendFromDb>[0];
    const rec = await recommendFromDb(profile, 10, row.text);
    const explained = await explainTop(profile, rec.top);
    const shoes: ShoeOutput[] = rec.top.map((s, idx) => {
      const reason = explained.reasons[s.id] ?? '';
      const citations = citationsFor(s.id, reason);
      totalShoes++;
      if (citations.length > 0) citationShoes++;
      else noSourceShoes++;
      return {
        rank: idx + 1,
        id: s.id,
        name: `${s.brand}${s.model}`,
        reason,
        citations,
      };
    });
    outputs[row.demandId] = {
      demandId: row.demandId,
      text: row.text,
      shoes,
      generatedAt: new Date().toISOString(),
      producer: 'system',
      note: explained.source === 'wiki' ? '确定性 Wiki 解释（0 查询期 API）' : `解释来源：${explained.source}`,
    };
    if ((i + 1) % 10 === 0) console.log(`system ${i + 1}/${systemRows.length}`);
  }

  writeJson(SYSTEM_PATH, {
    generatedAt: new Date().toISOString(),
    mode: 'wiki',
    provider: 'mock',
    count: systemRows.length,
    stats: { totalShoes, citationShoes, noSourceShoes },
    outputs,
  });
  console.log(`wrote ${SYSTEM_PATH}`);
  console.log(`shoes=${totalShoes} withCitation=${citationShoes} noSource=${noSourceShoes}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
