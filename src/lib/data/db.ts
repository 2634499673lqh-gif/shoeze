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
    .prepare('SELECT id, brand, model, price_low, price_high, subscores, score_method, evidence_count FROM shoes')
    .all() as (Omit<ShoeRow, 'subscores'> & { subscores: string })[];
  return rows.map((r) => ({ ...r, subscores: JSON.parse(r.subscores) as Subscores }));
}

/** FTS5 trigram 召回：关键词命中证据数按鞋聚合。 */
export function ftsRecall(keywords: string[]): Record<string, number> {
  const hits: Record<string, number> = {};
  const stmt = getDb().prepare(
    `SELECT e.shoe_id AS shoe_id, COUNT(*) AS n
     FROM evidence_fts f JOIN evidence e ON e.rowid = f.rowid
     WHERE evidence_fts MATCH ? GROUP BY e.shoe_id`
  );
  for (const kw of keywords) {
    const q = kw.trim();
    if (q.length < 3) continue; // trigram 分词最短 3 字符
    try {
      const rows = stmt.all(`"${q.replaceAll('"', '')}"`) as { shoe_id: string; n: number }[];
      for (const r of rows) hits[r.shoe_id] = (hits[r.shoe_id] ?? 0) + r.n;
    } catch {
      // 非法 MATCH 语法（如纯符号）忽略该关键词
    }
  }
  return hits;
}

/** 预计算鞋向量（bge-small-zh，归一化）。 */
export function loadVectors(): { id: string; vec: number[] }[] {
  const rows = getDb()
    .prepare('SELECT shoe_id, vector FROM embeddings WHERE vector IS NOT NULL')
    .all() as { shoe_id: string; vector: string }[];
  return rows.map((r) => ({ id: r.shoe_id, vec: JSON.parse(r.vector) as number[] }));
}

export function getShoe(id: string): ShoeRow | null {
  const r = getDb()
    .prepare('SELECT id, brand, model, price_low, price_high, status, subscores, score_method, evidence_count FROM shoes WHERE id = ?')
    .get(id) as (Omit<ShoeRow, 'subscores'> & { subscores: string }) | undefined;
  return r ? { ...r, subscores: JSON.parse(r.subscores) as Subscores } : null;
}

export function evidenceFor(shoeId: string, limit = 30) {
  return getDb()
    .prepare(
      `SELECT id, platform, url, published_at, snippet, dimensions, sentiment, mock FROM evidence WHERE shoe_id = ?
       ORDER BY mock ASC, CASE platform WHEN 'B站·专栏' THEN 0 WHEN 'B站' THEN 1 WHEN '虎扑' THEN 2 WHEN 'B站·评论' THEN 3 ELSE 4 END, id LIMIT ?`
    )
    .all(shoeId, limit) as {
    id: string;
    platform: string;
    url: string;
    published_at: string;
    snippet: string;
    dimensions: string;
    sentiment: string;
    mock: number;
  }[];
}