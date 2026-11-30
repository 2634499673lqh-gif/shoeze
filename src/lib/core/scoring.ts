import { DIMS, effectiveWeights, type Dim, type PrefDim } from '@/config/weights';

export type Subscores = Partial<Record<Dim, number>>; // 0–10

export interface ScoreResult {
  total: number; // 0–100
  dims: { dim: Dim; weight: number; subscore: number; contribution: number }[];
}

/** 纯函数确定性评分：同输入必同输出，不依赖 LLM/网络。 */
export function scoreShoe(
  profile: {
    court?: string;
    position?: string;
    weight?: number;
    prefs?: Partial<Record<PrefDim, number>>;
  },
  subscores: Subscores
): ScoreResult {
  const w = effectiveWeights(profile);
  let sumW = 0;
  let sumWS = 0;
  const dims: ScoreResult['dims'] = [];
  for (const d of DIMS) {
    const s = clamp(subscores[d] ?? 0);
    sumW += w[d];
    sumWS += w[d] * s;
    dims.push({ dim: d, weight: w[d], subscore: s, contribution: w[d] * s });
  }
  const total = sumW > 0 ? round1((sumWS / (sumW * 10)) * 100) : 0;
  return { total, dims };
}

function clamp(x: number): number {
  return Math.max(0, Math.min(10, x));
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}