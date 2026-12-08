/** 评估用纯函数：NDCG 与裁判分数归一化。
 *
 * 独立成文件是为了能被单测覆盖：裁判漏项必须按 0 分（不是默认 1 分），
 * 否则缺失项会被当成“一般相关”，系统性抬高 NDCG。
 */

/** 折扣累积增益；2^rel - 1 放大高相关项。 */
export function dcg(rels: number[]): number {
  return rels.reduce((s, r, i) => s + (2 ** r - 1) / Math.log2(i + 2), 0);
}

/** NDCG@K：与同长度理想排序（相关性降序）相比；全 0 时记 0。 */
export function ndcgAtK(rels: number[]): number {
  const ideal = [...rels].sort((a, b) => b - a);
  const idcg = dcg(ideal);
  return idcg > 0 ? dcg(rels) / idcg : 0;
}

export interface NormalizedRels {
  rels: Record<string, number>;
  /** 未返回合法 0–3 分数的鞋 id（按 0 分计入，但不冒充评委判断）。 */
  missing: string[];
}

/** 裁判 JSON → 每双鞋 0–3 分。缺失/非法值按 0，绝不默认成 1 或更高。 */
export function normalizeJudgeRels(
  parsed: Record<string, unknown>,
  ids: string[]
): NormalizedRels {
  const rels: Record<string, number> = {};
  const missing: string[] = [];
  for (const id of ids) {
    const raw = parsed[id];
    const validType = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
    const v = Number(raw);
    if (!validType || !Number.isFinite(v)) {
      missing.push(id);
      rels[id] = 0;
      continue;
    }
    rels[id] = Math.max(0, Math.min(3, Math.round(v)));
  }
  return { rels, missing };
}
