/**最小验证：在真实 DB 上跑 Wiki 解释路径，并对比 RAG。
 *
 * 用法：
 *   node --env-file=.env --import tsx scripts/test_wiki_explain.ts
 */
import { loadShoes } from '@/lib/data/db';
import { positionBoost, type EngineProfile, type RankedShoe } from '@/lib/core/engine';
import { scoreShoe } from '@/lib/core/scoring';
import { explainTop } from '@/lib/agent/explain';
import { loadWiki } from '@/lib/data/wiki';

const PILOTS = ['anta-02', 'anta-14', 'li-ning-28', 'li-ning-21', 'li-ning-02'];

const PROFILES: { name: string; profile: EngineProfile }[] = [
  {
    name: '后卫 / 室内 / 72kg / 突破变向',
    profile: {
      budgetMax: 700,
      court: '室内',
      position: '后卫',
      weight: 72,
      prefs: { containment: 4, lightweight: 3, cushion: 3 },
      keywords: ['包裹', '缓震'],
    },
  },
  {
    name: '锋线 / 室外 / 88kg / 对抗投篮',
    profile: {
      budgetMax: 600,
      court: '室外',
      position: '锋线',
      weight: 88,
      prefs: { support: 4, stability: 4, durability: 4 },
      keywords: ['支撑', '耐磨'],
    },
  },
];

function rankedFor(profile: EngineProfile): RankedShoe[] {
  return loadShoes()
    .filter((s) => PILOTS.includes(s.id))
    .map((s) => {
      const fit = scoreShoe(profile, s.subscores);
      const pb = positionBoost(profile, s);
      return { ...s, fit, recallHits: 0, positionBoost: pb.boost, positionMatch: pb.match };
    })
    .sort((a, b) => b.fit.total - a.fit.total);
}

async function main() {
  for (const { name, profile } of PROFILES) {
    console.log('\n' + '='.repeat(80));
    console.log('画像:', name);
    const top = rankedFor(profile);
    for (const mode of ['wiki', 'wiki-llm', 'hybrid', 'rag'] as const) {
      process.env.EXPLAIN_MODE = mode;
      const started = Date.now();
      const res = await explainTop(profile, top);
      console.log(`\n--- mode=${mode} source=${res.source} ${Date.now() - started}ms ---`);
      for (const s of top) {
        const wiki = loadWiki(s.id);
        console.log(
          `[${s.id}] fit=${s.fit.total} wiki=${wiki ? `${wiki.status}/${wiki.stats.verified_claims}claims` : '-'}`
        );
        console.log('   ', res.reasons[s.id]);
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
