/**真实向量预计算：bge-small-zh-v1.5（Xenova ONNX 移植，fp32）。
 *
 * 每双鞋的文档 = 品牌 + 型号 + 真实证据摘要（优先专栏/视频，不足用 Mock）。
 * 向量写入 SQLite embeddings 表；运行时用同一模型嵌入查询 → 余弦召回。
 * 模型经 hf-mirror 下载，缓存到 data/models（不入库）。
 */
import { env, pipeline } from '@xenova/transformers';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
env.remoteHost = 'https://hf-mirror.com';
env.cacheDir = path.join(ROOT, 'data', 'models');
env.allowLocalModels = false;

const MODEL = 'Xenova/bge-small-zh-v1.5';

function readJsonl(p) {
  return fs.existsSync(p)
    ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
}

function shoeDoc(shoe, evidence) {
  const evs = evidence.filter((e) => e.shoe_id === shoe.id);
  const real = evs.filter((e) => !e.mock);
  const pool = real.length >= 5 ? real : evs;
  const rank = { 'B站·专栏': 0, 'B站': 1, '识货': 2, '虎扑': 3, '媒体': 4, 'B站·评论': 5 };
  pool.sort((a, b) => (rank[a.platform] ?? 3) - (rank[b.platform] ?? 3));
  const snippets = pool.slice(0, 6).map((e) => e.snippet).join(' ');
  return `${shoe.brand} ${shoe.model} 篮球鞋 ${snippets}`.slice(0, 1200);
}

const db = new Database(path.join(ROOT, 'data', 'shooze.db'));
const shoes = db.prepare('SELECT id, brand, model FROM shoes').all();
const evidence = ['evidence.real.jsonl', 'evidence.articles.jsonl', 'evidence.hupu.jsonl', 'evidence.shihuo.jsonl', 'evidence.comments.jsonl', 'evidence.mock.jsonl']
  .flatMap((f) => readJsonl(path.join(ROOT, 'data', f)));

console.log(`loading ${MODEL} via ${env.remoteHost} …`);
const extractor = await pipeline('feature-extraction', MODEL, { quantized: false });

const update = db.prepare('UPDATE embeddings SET model = ?, vector = ? WHERE shoe_id = ?');
let n = 0;
for (const shoe of shoes) {
  const out = await extractor(shoeDoc(shoe, evidence), { pooling: 'mean', normalize: true });
  update.run(MODEL, JSON.stringify(Array.from(out.data)), shoe.id);
  n += 1;
  if (n % 20 === 0) console.log(`[${n}/${shoes.length}] embedded`);
}

fs.writeFileSync(
  path.join(ROOT, 'data', 'embeddings.meta.json'),
  JSON.stringify({ model: MODEL, dim: 512, count: n, quantized: false, built_at: new Date().toISOString() }, null, 2)
);
db.close();
console.log(`embedded ${n} shoes → embeddings table`);