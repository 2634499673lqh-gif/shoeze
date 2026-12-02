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