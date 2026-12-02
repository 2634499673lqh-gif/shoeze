// 确定性评分权重配置（SPEC §5）
// total = Σ(w_d * subscore_d) / (Σw_d * 10) * 100

export const DIMS = [
  'cushion',
  'containment',
  'lightweight',
  'durability',
  'breathability',
  'grip',
  'support',
  'stability',
  'bounce',
  'looks',
] as const;

export type Dim = (typeof DIMS)[number];

export const BASE_WEIGHTS: Record<Dim, number> = {
  cushion: 1.0,
  containment: 1.0,
  lightweight: 0.9,
  durability: 0.8,
  breathability: 0.7,
  grip: 1.0,
  support: 0.9,
  stability: 0.9,
  bounce: 0.8,
  looks: 0.6,
};

// 场地修正：室外更看耐磨，透气/轻量略降权
export const COURT_MODIFIER: Record<string, Partial<Record<Dim, number>>> = {
  室外: { durability: 1.5, breathability: 0.85, lightweight: 0.95 },
  室内: {},
  混合: { durability: 1.2 },
};

// 位置修正
export const POSITION_MODIFIER: Record<string, Partial<Record<Dim, number>>> = {
  后卫: { lightweight: 1.3, cushion: 0.9, containment: 1.1 },
  锋线: { cushion: 1.1, containment: 1.05 },
  内线: { cushion: 1.3, containment: 1.15, lightweight: 0.7 },
};

export const HEAVY_WEIGHT_KG = 90;
export const HEAVY_CUSHION_BOOST = 1.3;

// 偏好加成：每命中一维偏好 +? 由调用方按 (0.5 + prefs/5) 归一
export const PREF_DIMS = [
  'cushion',
  'containment',
  'lightweight',
  'durability',
  'breathability',
  'grip',
  'support',
  'stability',
  'bounce',
  'looks',
] as const;

export type PrefDim = (typeof PREF_DIMS)[number];

export function effectiveWeights(profile: {
  court?: string;
  position?: string;
  weight?: number;
  prefs?: Partial<Record<PrefDim, number>>;
}): Record<Dim, number> {
  const w = { ...BASE_WEIGHTS };
  const court = COURT_MODIFIER[profile.court ?? ''] ?? {};
  const pos = POSITION_MODIFIER[profile.position ?? ''] ?? {};
  for (const d of DIMS) {
    w[d] *= court[d] ?? 1;
    w[d] *= pos[d] ?? 1;
  }
  if ((profile.weight ?? 0) >= HEAVY_WEIGHT_KG) {
    w.cushion *= HEAVY_CUSHION_BOOST;
    w.support *= 1.15;
  }
  // 偏好：命中维 × (0.5 + pref/5)，未命中维 × 1
  const prefs = profile.prefs ?? {};
  for (const d of PREF_DIMS) {
    const p = prefs[d];
    if (typeof p === 'number' && p > 0) {
      w[d] *= 0.5 + p / 5;
    }
  }
  return w;
}