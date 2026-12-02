/**真实向量召回：bge-small-zh-v1.5（与 scripts/embed.mjs 同一模型/精度）。
 *
 * 查询嵌入（带 bge 中文检索指令前缀）→ 与预计算鞋向量余弦相似 → 伪命中数。
 * 模型懒加载单例；失败时静默降级为仅 FTS 召回（不阻断推荐）。
 */
import path from 'node:path';
import { embeddingStats, loadVectors } from './db';

const MODEL = 'Xenova/bge-small-zh-v1.5';
const QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：';
// 绝对下限 + 相对窗口：口语查询 top 相似度约 0.46–0.62，固定 0.52 会整类漏召回；
// 相对窗口只保留与 top 接近的前 25 双，避免泛化查询把大半鞋库都算命中。
const MIN_TOP_SIM = 0.44;
const RELATIVE_WINDOW = 0.12;
const MAX_HITS = 25;

type Extractor = (
  text: string,
  opts: { pooling: 'mean'; normalize: true }
) => Promise<{ data: Float32Array }>;

let extractorPromise: Promise<Extractor> | null = null;
let vectors: { id: string; vec: number[] }[] | null = null;
let warnedCoverage = false;

function getExtractor(): Promise<Extractor> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { env, pipeline } = await import('@xenova/transformers');
      env.remoteHost = 'https://hf-mirror.com';
      env.cacheDir = path.join(process.cwd(), 'data', 'models');
      env.allowLocalModels = false;
      return (await pipeline('feature-extraction', MODEL, { quantized: false })) as unknown as Extractor;
    })();
  }
  return extractorPromise;
}

/** 语义召回：返回 shoe_id → 伪命中数（1–4，随相对相似度递增），与 FTS 命中可加。 */
export async function vectorRecall(query: string): Promise<Record<string, number>> {
  if (!query.trim()) return {};
  try {
    const extractor = await getExtractor();
    const out = await extractor(QUERY_PREFIX + query.slice(0, 400), { pooling: 'mean', normalize: true });
    if (!vectors) {
      vectors = loadVectors();
      const { withVector, total } = embeddingStats();
      if (withVector < total && !warnedCoverage) {
        warnedCoverage = true;
        console.warn(
          `[vector] 向量覆盖 ${withVector}/${total}，缺失鞋款仅靠 FTS；请运行 npm run db:build 重新生成`
        );
      }
    }
    if (vectors.length === 0) return {};
    const scored = vectors.map(({ id, vec }) => {
      let sim = 0;
      for (let i = 0; i < vec.length; i++) sim += vec[i] * out.data[i];
      return { id, sim };
    });
    scored.sort((a, b) => b.sim - a.sim);
    const topSim = scored[0].sim;
    if (topSim < MIN_TOP_SIM) return {};
    const floor = Math.max(MIN_TOP_SIM, topSim - RELATIVE_WINDOW);
    const hits: Record<string, number> = {};
    for (const { id, sim } of scored.filter((s) => s.sim >= floor).slice(0, MAX_HITS)) {
      const t = (sim - floor) / Math.max(1e-6, topSim - floor);
      hits[id] = 1 + Math.round(t * 3); // 1–4
    }
    return hits;
  } catch {
    return {}; // 模型不可用时降级：仅 FTS
  }
}