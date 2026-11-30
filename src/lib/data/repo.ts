import { recommend, type EngineProfile, type RecommendResult } from '@/lib/core/engine';
import { ftsRecall, loadShoes } from '@/lib/data/db';

/** 数据层入口：SQLite 全量鞋库 + FTS 召回 → 确定性推荐。 */
export function recommendFromDb(profile: EngineProfile, limit = 10): RecommendResult {
  const shoes = loadShoes();
  const hits = profile.keywords?.length ? ftsRecall(profile.keywords) : {};
  return recommend(profile, shoes, hits, limit);
}