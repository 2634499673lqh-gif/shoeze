import type { Subscores } from './scoring';

export interface ShoeRow {
  id: string;
  brand: string;
  model: string;
  price_low: number;
  price_high: number;
  status?: string;
  subscores: Subscores;
  score_method?: string;
  evidence_count: number;
  /** 真实证据条数（不含 Mock），用于透明展示与理由措辞。 */
  real_evidence_count?: number;
  /** 真实来源数（按 URL 去重；同一条视频下的多条评论只算 1 个来源）。 */
  real_source_count?: number;
  /** 每个维度被多少条真实证据提及；缺失/0 = 该维没有证据，5.0 不代表实测。 */
  dim_signals?: Record<string, number>;
  /** 有真实证据的维度数（0–10）。 */
  signal_dim_count?: number;
  /** 系列级位置定位（后卫/锋线/内线）；编辑整理，非官方尺码数据。 */
  position_tags?: string[];
}

export interface HardFilterInput {
  budgetMax?: number;
  excludeBrands?: string[];
  excludeIds?: string[];
}

/** 硬约束过滤（SPEC §5）：预算内 + 品牌排除。返回 null 表示通过，否则返回拒绝原因。 */
export function hardRejectReason(profile: HardFilterInput, shoe: ShoeRow): string | null {
  if (typeof profile.budgetMax === 'number' && shoe.price_low > profile.budgetMax) {
    return `起售价 ¥${shoe.price_low} 超预算 ¥${profile.budgetMax}`;
  }
  if (profile.excludeBrands?.includes(shoe.brand)) {
    return `品牌 ${shoe.brand} 已被排除`;
  }
  if (profile.excludeIds?.includes(shoe.id)) {
    return '已被你标记为不合适';
  }
  return null;
}