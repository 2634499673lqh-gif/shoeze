import { scoreShoe, type ScoreResult } from './scoring';
import { hardRejectReason, type HardFilterInput, type ShoeRow } from './filter';
import type { PrefDim } from '@/config/weights';

export interface EngineProfile extends HardFilterInput {
  court?: string;
  position?: string;
  weight?: number;
  prefs?: Partial<Record<PrefDim, number>>;
  keywords?: string[]; // 来自自然语言/打法的召回关键词
}

export interface RankedShoe extends ShoeRow {
  fit: ScoreResult;
  recallHits: number; // FTS 命中证据数（0 = 仅靠过滤入围）
}

export interface RecommendResult {
  top: RankedShoe[];
  rejected: { id: string; reason: string }[];
  candidates: number;
}

/**
 * 确定性推荐主流程：硬约束过滤 → 召回加权 → scoreShoe → Top10。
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
    candidates.push({ ...shoe, fit, recallHits: ftsHits[shoe.id] ?? 0 });
  }
  // 排序：总分降序 → 召回命中降序 → id（保证确定性）
  candidates.sort(
    (a, b) => b.fit.total - a.fit.total || b.recallHits - a.recallHits || a.id.localeCompare(b.id)
  );
  return { top: candidates.slice(0, limit), rejected, candidates: candidates.length };
}