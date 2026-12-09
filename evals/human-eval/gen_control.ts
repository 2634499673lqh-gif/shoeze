/** 生成对照组 50 份 Top-10：DeepSeek 直推，不给知识库/证据，只凭模型自身知识。
 *
 * 运行：node --env-file=.env --import tsx evals/human-eval/gen_control.ts
 * 可选：--limit 1 只跑第一条（用于冒烟）；默认跳过 control.json 里已生成的 demandId。
 * 输出：evals/human-eval/control.json；成本累计到 api-cost.json。
 */
import {
  CONTROL_PATH,
  deepseekChat,
  loadKey,
  parseJsonObject,
  readJson,
  writeJson,
  type ListOutput,
  type ShoeOutput,
} from './lib';

const args = process.argv.slice(2);
const limitArg = args.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : Infinity;

interface ControlFile {
  generatedAt: string;
  producer: 'control';
  model: string;
  promptVersion: string;
  count: number;
  outputs: Record<string, ListOutput>;
}

const existing: ControlFile = (() => {
  try {
    return readJson<ControlFile>(CONTROL_PATH);
  } catch {
    return {
      generatedAt: new Date().toISOString(),
      producer: 'control',
      model: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
      promptVersion: 'human-eval-control-v1',
      count: 0,
      outputs: {},
    };
  }
})();

const systemPrompt = `你是资深篮球鞋导购。只依据你已有的产品知识推荐，不使用任何外部知识库、检索结果或引用。
用户会给出一段选鞋需求。请给出 10 双具体的篮球鞋（品牌+型号），按推荐顺序从 1 到 10 排列。
每双鞋写一句不超过 40 字的理由，必须结合用户的位置、场地、体重、预算、打法和脚型。
不要输出价格、来源、链接或分析过程；不要解释你为什么推荐；不要输出 Markdown。
只输出一个 JSON 对象，格式严格为：
{"shoes":[{"name":"品牌 型号","reason":"理由"}, ...]}
必须正好 10 项。`;

function normalizeShoes(raw: unknown): ShoeOutput[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: ShoeOutput[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().replace(/^\d+[.、)]\s*/, '') : '';
    const reason = typeof rec.reason === 'string' ? rec.reason.trim().replace(/^理由[:：]\s*/, '') : '';
    if (!name) continue;
    out.push({ rank: out.length + 1, name: name.slice(0, 60), reason: reason.slice(0, 120), citations: [] });
    if (out.length >= 10) break;
  }
  return out;
}

async function generateOne(text: string): Promise<{ shoes: ShoeOutput[]; note?: string }> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const feedback = attempt === 1
      ? ''
      : '\n上次输出不足 10 双或不是合法 JSON。请严格输出 10 项，且只输出 JSON 对象。';
    const res = await deepseekChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `用户需求：${text}${feedback}` },
      ],
      { temperature: attempt === 1 ? 0.3 : 0.1, maxTokens: 900, stage: 'control' }
    );
    const parsed = parseJsonObject(res.content);
    const shoes = normalizeShoes(parsed?.shoes);
    if (shoes.length === 10) return { shoes };
    if (attempt === 2) {
      return {
        shoes,
        note: `模型未给满 10 双（实际 ${shoes.length} 双）；已保留实际输出，未补造。`,
      };
    }
  }
  return { shoes: [], note: '模型输出无法解析' };
}

async function main() {
  const key = loadKey();
  const controlRows = key.rows.filter((r) => r.group === 'control');
  let processed = 0;
  for (const row of controlRows) {
    if (existing.outputs[row.demandId]) continue;
    if (processed >= limit) break;
    const { shoes, note } = await generateOne(row.text);
    existing.outputs[row.demandId] = {
      demandId: row.demandId,
      text: row.text,
      shoes,
      generatedAt: new Date().toISOString(),
      producer: 'control',
      note,
    };
    existing.count = Object.keys(existing.outputs).length;
    existing.generatedAt = new Date().toISOString();
    writeJson(CONTROL_PATH, existing);
    processed++;
    console.log(`control ${existing.count}/${controlRows.length} ${row.demandId} shoes=${shoes.length}`);
    const cost = readJson<{ cny: number }>(CONTROL_PATH.replace('control.json', 'api-cost.json'));
    if (cost.cny > 0.98) {
      console.warn(`预算接近上限：¥${cost.cny.toFixed(4)}，停止后续调用`);
      break;
    }
  }
  console.log(`wrote ${CONTROL_PATH}; count=${existing.count}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
