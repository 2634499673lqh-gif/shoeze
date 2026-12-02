import { recommend, type EngineProfile, type RecommendResult } from '@/lib/core/engine';
import { profileToQuery } from '@/lib/core/query';
import { ftsRecall, loadShoes } from '@/lib/data/db';
import { vectorRecall } from '@/lib/data/vector';

/** 数据层入口：SQLite 全量鞋库 + FTS 召回 + bge 向量召回 → 确定性推荐。 */
export async function recommendFromDb(
  profile: EngineProfile,
  limit = 10,
  query?: string
): Promise<RecommendResult> {
  const shoes = loadShoes();
  const hits = profile.keywords?.length ? ftsRecall(profile.keywords) : {};
  const semanticQuery = query?.trim() || profileToQuery(profile);
  const semantic = await vectorRecall(semanticQuery);
  for (const [id, n] of Object.entries(semantic)) hits[id] = (hits[id] ?? 0) + n;
  return recommend(profile, shoes, hits, limit);
}