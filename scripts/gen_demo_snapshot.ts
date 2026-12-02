/** 生成 /results 无会话时的离线快照：真实引擎 + 示例画像 + 模板解释，产物入库 src/lib/demo-snapshot.json。
 * 运行：npm run snapshot（LLM_PROVIDER=mock，零成本，确定性输出）。
 * 数据库或评分逻辑变化后重新生成，保持首页/快照/真实结果数字一致。
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { mockProfile } from '../src/lib/mock';
import { recommendFromDb } from '../src/lib/data/repo';
import { explainTop } from '../src/lib/agent/explain';
import type { EngineProfile } from '../src/lib/core/engine';

async function main() {
  const profile: EngineProfile = {
    court: mockProfile.court === '都打' ? '混合' : mockProfile.court,
    position: mockProfile.position,
    weight: mockProfile.weight,
    height: mockProfile.height,
    width: mockProfile.width,
    arch: mockProfile.arch,
    highInstep: mockProfile.highInstep,
    style: mockProfile.style,
    budgetMax: mockProfile.budgetMax,
    prefs: mockProfile.prefs,
    keywords: ['缓震', '耐磨', '包裹'],
  };
  const result = await recommendFromDb(profile, 10, '后卫 室外 缓震 耐磨 宽脚');
  const explain = await explainTop(profile, result.top);

  const payload = {
    phase: 'done',
    profile,
    clarifyCount: 1,
    issues: [] as string[],
    reasonSource: explain.source,
    top: result.top.map((s) => ({
      id: s.id,
      brand: s.brand,
      model: s.model,
      priceLow: s.price_low,
      priceHigh: s.price_high,
      score: s.fit.total,
      dims: s.fit.dims,
      recallHits: s.recallHits,
      evidenceCount: s.evidence_count,
      realEvidenceCount: s.real_evidence_count ?? 0,
      realSourceCount: s.real_source_count ?? 0,
      signalDimCount: s.signal_dim_count ?? 0,
      dimSignals: s.dim_signals ?? {},
      positionTags: s.position_tags ?? [],
      positionMatch: s.positionMatch ?? 'unknown',
      positionBoost: s.positionBoost ?? 0,
      reason: explain.reasons[s.id],
    })),
    rejectedCount: result.rejected.length,
    candidateCount: result.candidates,
    totalShoes: result.candidates + result.rejected.length,
  };

  const out = path.resolve(__dirname, '../src/lib/demo-snapshot.json');
  writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(
    `wrote ${out}\n  total=${payload.totalShoes} candidates=${payload.candidateCount} top=${payload.top.length} explain=${payload.reasonSource}\n  top1=${payload.top[0]?.brand} ${payload.top[0]?.model}`,
  );
}

main();
