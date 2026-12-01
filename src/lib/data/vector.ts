/**真实向量召回：bge-small-zh-v1.5（与 scripts/embed.mjs 同一模型/精度）。
 *
 * 查询嵌入（带 bge 中文检索指令前缀）→ 与预计算鞋向量余弦相似 → 伪命中数。
 * 模型懒加载单例；失败时静默降级为仅 FTS 召回（不阻断推荐）。
 */
import path from 'node:path';
import { loadVectors } from './db';

const MODEL = 'Xenova/bge-small-zh-v1.5';
const QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：';
const MIN_SIM = 0.52; // 实测短语查询 top 相似度 0.53–0.60，阈值过高会漏召回

type Extractor = (
  text: string,
  opts: { pooling: 'mean'; normalize: true }
) => Promise<{ data: Float32Array }>;

let extractorPromise: Promise<Extractor> | null = null;
let vectors: { id: string; vec: number[] }[] | null = null;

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

/** 语义召回：返回 shoe_id → 伪命中数（1–5，随相似度递增），与 FTS 命中可加。 */
export async function vectorRecall(query: string): Promise<Record<string, number>> {
  if (!query.trim()) return {};
  try {
    const extractor = await getExtractor();
    const out = await extractor(QUERY_PREFIX + query.slice(0, 400), { pooling: 'mean', normalize: true });
    if (!vectors) vectors = loadVectors();
    const hits: Record<string, number> = {};
    for (const { id, vec } of vectors) {
      let sim = 0;
      for (let i = 0; i < vec.length; i++) sim += vec[i] * out.data[i];
      if (sim >= MIN_SIM) hits[id] = Math.max(1, Math.round((sim - 0.45) * 10));
    }
    return hits;
  } catch {
    return {}; // 模型不可用时降级：仅 FTS
  }
}