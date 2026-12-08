import { scoreShoe, type ScoreResult } from './scoring';
import { hardRejectReason, type HardFilterInput, type ShoeRow } from './filter';
import type { PrefDim } from '@/config/weights';

export interface EngineProfile extends HardFilterInput {
  court?: string;
  position?: string;
  weight?: number;
  prefs?: Partial<Record<PrefDim, number>>;
  keywords?: string[]; // 来自自然语言/打法的召回关键词
  // 画像软信息：参与语义召回与解释，不直接改评分权重
  age?: number;
  gender?: string;
  height?: number;
  sizeEU?: number;
  width?: string;
  arch?: string;
  highInstep?: boolean;
  freq?: string;
  style?: string[];
}

export interface RankedShoe extends ShoeRow {
  fit: ScoreResult;
  recallHits: number; // FTS 命中证据数（0 = 仅靠过滤入围）
  /** 位置适配加成（系列级标签，作用于排序，不改展示分）。 */
  positionBoost?: number;
  /** 与画像位置的标签关系：match / related / mismatch / unknown。 */
  positionMatch?: 'match' | 'related' | 'mismatch' | 'unknown';
}

export interface RecommendResult {
  top: RankedShoe[];
  rejected: { id: string; reason: string }[];
  candidates: number;
  /** 本次召回命中（FTS+向量，鞋 id → 命中数），用于评估/调试，不参与展示。 */
  recallHits?: Record<string, number>;
}

/** 系列级位置标签的排序加成：命中 +2，未命中 -0.8，不改变 fit.total。 */
export const POSITION_MATCH_BOOST = 2;
export const POSITION_MISMATCH_PENALTY = 0.8;
/** 位置分组：不匹配鞋款在同类足够时整体后置（软约束，不删除候选）。 */
export const POSITION_GROUP_PENALTY = 10;

export function positionBoost(
  profile: Pick<EngineProfile, 'position'>,
  shoe: Pick<ShoeRow, 'position_tags'>
): { boost: number; match: RankedShoe['positionMatch'] } {
  const tags = shoe.position_tags ?? [];
  if (!profile.position || tags.length === 0) return { boost: 0, match: 'unknown' };
  if (tags.includes(profile.position)) return { boost: POSITION_MATCH_BOOST, match: 'match' };
  if (tags.includes('全位置')) return { boost: POSITION_MATCH_BOOST / 2, match: 'related' };
  return { boost: -POSITION_MISMATCH_PENALTY, match: 'mismatch' };
}

/** 同品牌过多时的轻量降权：第 2 双开始惩罚，避免 Top10 被单一品牌占满。 */
export function brandPenalty(selectedSameBrand: number): number {
  if (selectedSameBrand <= 0) return 0;
  if (selectedSameBrand === 1) return 0.6;
  if (selectedSameBrand === 2) return 1.8;
  if (selectedSameBrand === 3) return 4;
  if (selectedSameBrand === 4) return 8;
  return 12;
}

/**
 * 确定性推荐主流程：硬约束过滤 → 召回/位置加权 → scoreShoe → 多样化 Top10。
 * 纯函数：shoes 与 ftsHits 由数据层注入，便于测试与替换召回实现。
 */
export function recommend(
  profile: EngineProfile,
  shoes: ShoeRow[],
  ftsHits: Record<string, number> = {},
  limit = 10
): RecommendResult {
  const rejected: RecommendResult['rejected'] = [];
  const candidates: RankedShoe[] = [];
  for (const shoe of shoes) {
    const reason = hardRejectReason(profile, shoe);
    if (reason) {
      rejected.push({ id: shoe.id, reason });
      continue;
    }
    const fit = scoreShoe(profile, shoe.subscores);
    const pb = positionBoost(profile, shoe);
    candidates.push({
      ...shoe,
      fit,
      recallHits: ftsHits[shoe.id] ?? 0,
      positionBoost: pb.boost,
      positionMatch: pb.match,
    });
  }
  // 排序：适配度 + 小幅召回相关性加权（最多 +1.2）+ 位置适配加成
  // 召回/位置只做「同分附近的重排」，不改变展示的 fit.total；
  // 位置不匹配的鞋款额外后置 10 分，保证同类足够时 Top10 不混入异位置鞋款。
  const rankScore = (s: RankedShoe) =>
    s.fit.total +
    Math.min(1.2, s.recallHits * 0.12) +
    (s.positionBoost ?? 0) +
    (s.positionMatch === 'mismatch' ? -POSITION_GROUP_PENALTY : 0);
  const compare = (a: RankedShoe, b: RankedShoe) =>
    rankScore(b) - rankScore(a) ||
    b.fit.total - a.fit.total ||
    b.recallHits - a.recallHits ||
    a.id.localeCompare(b.id);
  candidates.sort(compare);

  // 位置分组：同位置/全位置标签优先；同类不足 limit 时，才用异位置鞋补位。
  const primary = candidates.filter((s) => s.positionMatch !== 'mismatch');
  const fallback = candidates.filter((s) => s.positionMatch === 'mismatch');
  const selected: RankedShoe[] = [];
  const brandCount = new Map<string, number>();
  const selectFrom = (pool: RankedShoe[], take: number) => {
    const rest = [...pool];
    while (selected.length < limit && take > 0 && rest.length > 0) {
      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < rest.length; i++) {
        const c = rest[i];
        const score = rankScore(c) - brandPenalty(brandCount.get(c.brand) ?? 0);
        if (score > bestScore || (score === bestScore && compare(c, rest[bestIdx]) < 0)) {
          bestScore = score;
          bestIdx = i;
        }
      }
      const [picked] = rest.splice(bestIdx, 1);
      selected.push(picked);
      brandCount.set(picked.brand, (brandCount.get(picked.brand) ?? 0) + 1);
      take--;
    }
  };
  selectFrom(primary, limit);
  if (selected.length < limit) selectFrom(fallback, limit - selected.length);
  selected.sort(compare);
  return { top: selected, rejected, candidates: candidates.length, recallHits: ftsHits };
}