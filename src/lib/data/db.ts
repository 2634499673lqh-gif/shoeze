import Database from 'better-sqlite3';
import path from 'node:path';
import type { ShoeRow } from '@/lib/core/filter';
import type { Subscores } from '@/lib/core/scoring';

let db: Database.Database | null = null;

function getDb(): Database.Database {
  if (!db) {
    db = new Database(path.join(process.cwd(), 'data', 'shooze.db'), { readonly: true });
  }
  return db;
}

export function loadShoes(): ShoeRow[] {
  const rows = getDb()
    .prepare(
      'SELECT id, brand, model, price_low, price_high, subscores, score_method, evidence_count, real_evidence_count, real_source_count, dim_signals, position_tags FROM shoes'
    )
    .all() as (Omit<ShoeRow, 'subscores' | 'dim_signals' | 'position_tags'> & {
    subscores: string;
    dim_signals: string;
    position_tags: string;
  })[];
  return rows.map((r) => ({
    ...r,
    subscores: JSON.parse(r.subscores) as Subscores,
    dim_signals: JSON.parse(r.dim_signals || '{}') as Record<string, number>,
    position_tags: JSON.parse(r.position_tags || '[]') as string[],
    signal_dim_count: Object.values(JSON.parse(r.dim_signals || '{}') as Record<string, number>).filter(
      (n) => n > 0
    ).length,
  }));
}

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** 证据召回：返回 shoe_id → 命中的关键词种数（0–len(keywords)）。
 *
 * FTS5 trigram 只索引 ≥3 字片段；中文维度词多为 2 字（缓震/耐磨），
 * 因此 2 字词走 LIKE 扫描，3 字以上先用 FTS、无命中再回退 LIKE。
 * 按「命中关键词种数」聚合，避免长文重复提及某一维度刷高召回分。
 */
export function ftsRecall(keywords: string[]): Record<string, number> {
  const matched: Record<string, Set<string>> = {};
  const ftsStmt = getDb().prepare(
    `SELECT e.shoe_id AS shoe_id
     FROM evidence_fts f JOIN evidence e ON e.rowid = f.rowid
     WHERE evidence_fts MATCH ? AND e.mock = 0 GROUP BY e.shoe_id`
  );
  const likeStmt = getDb().prepare(
    `SELECT shoe_id FROM evidence WHERE mock = 0 AND snippet LIKE ? ESCAPE '\\' GROUP BY shoe_id`
  );
  for (const kw of keywords) {
    const q = kw.trim();
    if (q.length < 2) continue;
    let rows: { shoe_id: string }[] = [];
    if (q.length >= 3) {
      try {
        rows = ftsStmt.all(`"${q.replaceAll('"', '')}"`) as { shoe_id: string }[];
      } catch {
        // 非法 MATCH 语法（如纯符号）走 LIKE 回退
      }
    }
    if (rows.length === 0) {
      rows = likeStmt.all(`%${escapeLike(q)}%`) as { shoe_id: string }[];
    }
    for (const r of rows) {
      (matched[r.shoe_id] ??= new Set()).add(q);
    }
  }
  return Object.fromEntries(Object.entries(matched).map(([id, set]) => [id, set.size]));
}

/** 预计算鞋向量（bge-small-zh，归一化）。 */
export function loadVectors(): { id: string; vec: number[] }[] {
  const rows = getDb()
    .prepare('SELECT shoe_id, vector FROM embeddings WHERE vector IS NOT NULL')
    .all() as { shoe_id: string; vector: string }[];
  return rows.map((r) => ({ id: r.shoe_id, vec: JSON.parse(r.vector) as number[] }));
}

/** 向量覆盖体检：重建 DB 后忘记 embed 会静默退化，运行时据此告警。 */
export function embeddingStats(): { withVector: number; total: number } {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS total, COUNT(vector) AS withVector FROM embeddings')
    .get() as { total: number; withVector: number };
  return { withVector: row.withVector, total: row.total };
}

export function getShoe(id: string): ShoeRow | null {
  const r = getDb()
    .prepare(
      'SELECT id, brand, model, price_low, price_high, status, subscores, score_method, evidence_count, real_evidence_count, real_source_count, dim_signals, position_tags FROM shoes WHERE id = ?'
    )
    .get(id) as
    | (Omit<ShoeRow, 'subscores' | 'dim_signals' | 'position_tags'> & {
        subscores: string;
        dim_signals: string;
        position_tags: string;
      })
    | undefined;
  if (!r) return null;
  const dimSignals = JSON.parse(r.dim_signals || '{}') as Record<string, number>;
  return {
    ...r,
    subscores: JSON.parse(r.subscores) as Subscores,
    dim_signals: dimSignals,
    position_tags: JSON.parse(r.position_tags || '[]') as string[],
    signal_dim_count: Object.values(dimSignals).filter((n) => n > 0).length,
  };
}

export function evidenceFor(shoeId: string, limit = 30) {
  return getDb()
    .prepare(
      `SELECT id, platform, url, author, published_at, snippet, dimensions, sentiment, mock, asr FROM evidence WHERE shoe_id = ?
       ORDER BY mock ASC, CASE platform WHEN 'B站·专栏' THEN 0 WHEN 'B站' THEN 1 WHEN '虎扑' THEN 2 WHEN 'B站·评论' THEN 3 ELSE 4 END, id LIMIT ?`
    )
    .all(shoeId, limit) as {
    id: string;
    platform: string;
    url: string;
    author: string;
    published_at: string;
    snippet: string;
    dimensions: string;
    sentiment: string;
    mock: number;
    /** 该来源正文含视频 ASR 机器转写（可能有同音错字）。 */
    asr: number;
  }[];
}