/**LLM Wiki 读取层：编译产物在 data/wiki/{shoe_id}.json，运行时只读，不调用 LLM。
 *
 * 页面由 scripts/wiki_compile.py 在写入期生成并逐条核验引文；
 * 查询期只需按用户画像挑选已核验 claim，因此延迟/成本与 RAG 完全不同。
 */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export type WikiClaimKind = 'perf' | 'config' | 'advice' | 'fit' | 'comment' | 'off_dim' | 'raw';
export type WikiCoverage = 'known' | 'weak' | 'unknown' | 'conflict';

export interface WikiClaim {
  text: string;
  quote: string;
  source_id: string;
  polarity: 'pro' | 'con' | 'neutral';
  kind?: WikiClaimKind;
  /** 来自视频评论区：只能当弱证据展示，不能计入 known。 */
  from_comment?: boolean;
  verified?: boolean;
}

export interface WikiDimension {
  label: string;
  level: 'strong' | 'positive' | 'neutral' | 'mixed' | 'negative' | 'weak' | 'insufficient';
  confidence: number;
  consensus: string;
  evidence_sources: number;
  claims: WikiClaim[];
  coverage?: WikiCoverage;
  source_count?: number;
  /** 独立作者数（同一作者多来源只算一次）与按来源可信度累加的权重；编译期写入。 */
  authors?: number;
  trust_weight?: number;
  single_source?: boolean;
  raw_evidence?: WikiClaim[];
}

export interface WikiControversy {
  dim: string;
  topic: string;
  pro: { quote: string; source_id: string };
  con: { quote: string; source_id: string };
  note: string;
}

export interface WikiPage {
  schema_version: number;
  shoe_id: string;
  brand: string;
  model: string;
  aliases?: string[];
  generated_at: string;
  compiler: { name: string; version: string; prompt_version: string; model: string; mode: string };
  evidence_hash: string;
  corpus: { sources: number; chars: number; rich_sources: number };
  status: 'ok' | 'thin';
  summary: string;
  dimensions: Record<string, WikiDimension>;
  unknown_dimensions?: string[];
  controversies: WikiControversy[];
  fit_notes: { text: string; quote: string; source_id: string }[];
  best_for: string[];
  not_for: string[];
  caveats: string[];
  sources: {
    id: string;
    url: string;
    platform: string;
    /** 作者名与作者 id：编译期写入，用于展示与可信度去重；仅评论聚合来源为空。 */
    author?: string;
    author_id?: string;
    published_at: string;
    title: string;
    chars: number;
    rich: boolean;
    /** 该来源正文含 B 站视频 ASR 转写（作者口播的机器转写，可能有同音错字）。 */
    asr?: boolean;
  }[];
  stats: Record<string, unknown>;
}

const cache = new Map<string, { mtimeMs: number; page: WikiPage | null }>();

export function loadWiki(shoeId: string): WikiPage | null {
  if (!/^[a-z0-9-]+$/.test(shoeId)) return null;
  const file = path.join(process.cwd(), 'data', 'wiki', `${shoeId}.json`);
  let mtimeMs: number;
  try {
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const hit = cache.get(shoeId);
  if (hit && hit.mtimeMs === mtimeMs) return hit.page;
  try {
    const page = JSON.parse(readFileSync(file, 'utf8')) as WikiPage;
    cache.set(shoeId, { mtimeMs, page });
    return page;
  } catch {
    cache.set(shoeId, { mtimeMs, page: null });
    return null;
  }
}
