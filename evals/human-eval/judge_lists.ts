/** 用 DeepSeek 做「列表级 LLM 裁判」：只给需求 + 10 双鞋名/理由，不看组别与引用，
 * 每双打 0–3 相关性分，供 analyze.py 计算与人工评分的列表级 kappa。
 *
 * 运行：node --env-file=.env --import tsx evals/human-eval/judge_lists.ts
 * 可选：--limit 5（冒烟）；默认跳过 llm-judge.json 里已有的 blindId。
 * 输出：evals/human-eval/llm-judge.json；成本累计到 api-cost.json。
 */
import {
  CONTROL_PATH,
  JUDGE_PATH,
  SYSTEM_PATH,
  deepseekChat,
  loadKey,
  parseJsonObject,
  readJson,
  writeJson,
  type ListOutput,
} from './lib';

const args = process.argv.slice(2);
const limitArg = args.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : Infinity;

interface JudgeFile {
  generatedAt: string;
  model: string;
  promptVersion: string;
  note: string;
  count: number;
  judgments: Record<
    string,
    {
      demandId: string;
      meanRel: number;
      scores: number[];
      missing: number;
      at: string;
    }
  >;
}

function loadOutputs(): Map<string, ListOutput> {
  const m = new Map<string, ListOutput>();
  for (const file of [SYSTEM_PATH, CONTROL_PATH]) {
    const data = readJson<{ outputs: Record<string, ListOutput> }>(file);
    for (const [demandId, out] of Object.entries(data.outputs)) m.set(demandId, out);
  }
  return m;
}

function toScores(raw: unknown, n: number): { scores: number[]; missing: number } {
  const scores: number[] = new Array(n).fill(0);
  let missing = 0;
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.scores)) arr = obj.scores;
    else arr = Object.keys(obj)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => obj[k]);
  }
  for (let i = 0; i < n; i++) {
    let v: unknown = arr[i];
    if (v && typeof v === 'object') v = (v as Record<string, unknown>).score;
    const num = Number(v);
    if (!Number.isFinite(num)) {
      missing++;
      scores[i] = 0;
    } else {
      scores[i] = Math.max(0, Math.min(3, Math.round(num)));
    }
  }
  return { scores, missing };
}

async function judgeOne(text: string, out: ListOutput): Promise<{ scores: number[]; missing: number }> {
  const n = out.shoes.length;
  const list = out.shoes
    .map((s, i) => `${i + 1}. ${s.name}${s.reason ? `：${s.reason}` : ''}`)
    .join('\n');
  const prompt = `用户需求：${text}

下面是 10 双推荐鞋（只给鞋名和理由，未标注来源、组别或系统分数）：
${list}

请按「这双鞋与该用户需求的匹配度」逐双打 0–3 分：
3=非常契合：位置、场地、预算、打法/偏好有直接支持，没有明显冲突；
2=较契合：主要需求大体满足，但有可接受短板；
1=一般：只能算备选，存在明显不匹配；
0=不契合：位置/场地/预算明显不符，或理由与需求无关。
不要臆测未提供的信息；理由没提到的优点不要加分。只输出 JSON：
{"scores":[第1双分数,第2双分数,...,第${n}双分数]}
必须是 ${n} 个 0–3 整数。`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await deepseekChat(
      [
        { role: 'system', content: '你是篮球鞋推荐相关性评审，客观严格，只输出 JSON。' },
        { role: 'user', content: prompt + (attempt === 2 ? '\n上次输出不合法，请严格只输出 JSON。' : '') },
      ],
      { temperature: 0, maxTokens: 220, stage: 'judge' }
    );
    const parsed = parseJsonObject(res.content);
    const { scores, missing } = toScores(parsed?.scores ?? parsed, n);
    if (missing === 0) return { scores, missing };
    if (attempt === 2) return { scores, missing };
  }
  return { scores: new Array(n).fill(0), missing: n };
}

async function main() {
  const key = loadKey();
  const outputs = loadOutputs();
  const existing: JudgeFile = (() => {
    try {
      return readJson<JudgeFile>(JUDGE_PATH);
    } catch {
      return {
        generatedAt: new Date().toISOString(),
        model: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
        promptVersion: 'human-eval-judge-v1',
        note: '列表级 LLM 裁判：只给需求+鞋名/理由，0–3 分；不替代人工盲评。',
        count: 0,
        judgments: {},
      };
    }
  })();

  let processed = 0;
  for (const row of key.rows) {
    if (existing.judgments[row.blindId]) continue;
    if (processed >= limit) break;
    const out = outputs.get(row.demandId);
    if (!out) {
      console.warn(`缺少 ${row.demandId} 的输出，跳过`);
      continue;
    }
    const { scores, missing } = await judgeOne(row.text, out);
    const meanRel = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    existing.judgments[row.blindId] = {
      demandId: row.demandId,
      meanRel: Math.round(meanRel * 1000) / 1000,
      scores,
      missing,
      at: new Date().toISOString(),
    };
    existing.count = Object.keys(existing.judgments).length;
    existing.generatedAt = new Date().toISOString();
    writeJson(JUDGE_PATH, existing);
    processed++;
    console.log(`judge ${existing.count}/100 ${row.blindId} mean=${meanRel.toFixed(2)} missing=${missing}`);
    const cost = readJson<{ cny: number }>(JUDGE_PATH.replace('llm-judge.json', 'api-cost.json'));
    if (cost.cny > 0.98) {
      console.warn(`预算接近上限：¥${cost.cny.toFixed(4)}，停止后续调用`);
      break;
    }
  }
  console.log(`wrote ${JUDGE_PATH}; count=${existing.count}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
