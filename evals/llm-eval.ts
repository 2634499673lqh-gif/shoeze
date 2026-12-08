/**M4 LLM 指标：解释有据率（grounded reason）。需 DeepSeek key，低成本抽样。
 *
 * 运行：node --env-file=.env --import tsx evals/llm-eval.ts
 * 抽样 10 个典型画像，各一次批量解释调用（≈¥0.03），校验理由是否引用真实来源原文。
 * 有据判定：理由与 DB 证据摘要或长评/ASR 原文共享 ≥3 字片段；无真实证据时须客观声明仅凭维度。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { recommendFromDb } from '../src/lib/data/repo';
import { explainTop } from '../src/lib/agent/explain';
import { evidenceFor } from '../src/lib/data/db';
import { extractProfile } from '../src/lib/agent/tools';
import type { EngineProfile } from '../src/lib/core/engine';

const root = path.resolve(__dirname, '..');
const profiles = JSON.parse(readFileSync(path.join(root, 'evals/profiles.json'), 'utf-8')).profiles as {
  id: string;
  kind: string;
  text: string;
}[];

function trigrams(s: string): Set<string> {
  const clean = s.replace(/[^\u4e00-\u9fff]/g, '');
  const out = new Set<string>();
  for (let i = 0; i + 3 <= clean.length; i++) out.add(clean.slice(i, i + 3));
  return out;
}

/** 解释层可用的真实原文：视频简介+热评、专栏、虎扑/识货正文、ASR 转写。
 *
 * DB evidence.snippet 往往只是标题/摘要；Wiki 引文来自长评/ASR 正文。
 * 只查 snippet 会把「确实引用了原文」的理由误判为无据，故按鞋汇总原文。
 */
function loadSourceText(): Map<string, string> {
  const byShoe = new Map<string, string>();
  const files = ['review-texts.jsonl', 'shihuo-notes.jsonl', 'asr-transcripts.jsonl'];
  for (const name of files) {
    const p = path.join(root, 'data', name);
    let raw = '';
    try {
      raw = readFileSync(p, 'utf-8');
    } catch {
      continue;
    }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      const rec = JSON.parse(line) as {
        shoe_id?: string;
        desc?: string;
        text?: string;
        comments?: { text?: string }[];
      };
      if (!rec.shoe_id) continue;
      const parts = [rec.desc ?? '', rec.text ?? '', ...(rec.comments ?? []).map((c) => c.text ?? '')];
      const text = parts.filter(Boolean).join('\n');
      if (!text) continue;
      byShoe.set(rec.shoe_id, `${byShoe.get(rec.shoe_id) ?? ''}\n${text}`);
    }
  }
  return byShoe;
}

const SOURCE_TEXT = loadSourceText();

async function main() {
  if (process.env.LLM_PROVIDER !== 'deepseek') {
    console.error('需 LLM_PROVIDER=deepseek（node --env-file=.env）');
    process.exit(1);
  }
  const sample = profiles.filter((p) => p.kind === 'typical');
  let grounded = 0;
  let total = 0;
  let honestNoEv = 0;
  const rows: string[] = [];

  for (const c of sample) {
    const profile = extractProfile(c.text) as EngineProfile;
    const rec = await recommendFromDb(profile, 10, c.text);
    const { reasons, source } = await explainTop(profile, rec.top);
    for (const s of rec.top) {
      const reason = reasons[s.id] ?? '';
      const real = evidenceFor(s.id, 12).filter((e) => !e.mock);
      total++;
      if (real.length === 0) {
        const honest = /无.*证据|仅凭|维度|暂无|\d+(\.\d+)?\s*分|均\s*\d|10\.0/.test(reason);
        if (honest) {
          honestNoEv++;
          grounded++;
        }
        rows.push(`| ${c.id} | ${s.model} | 无真实证据 | ${honest ? '客观声明✓' : '未声明✗'} | ${reason.slice(0, 40)} |`);
      } else {
        const sourceText = SOURCE_TEXT.get(s.id) ?? '';
        const evGrams = new Set([
          ...real.flatMap((e) => [...trigrams(e.snippet)]),
          ...trigrams(sourceText),
        ]);
        const hit = [...trigrams(reason)].some((g) => evGrams.has(g));
        if (hit) grounded++;
        rows.push(`| ${c.id} | ${s.model} | ${real.length} 条 | ${hit ? '引用原文✓' : '未引用✗'} | ${reason.slice(0, 40)} |`);
      }
    }
    console.log(`${c.id}: source=${source} top=${rec.top.length}`);
  }

  const pct = ((grounded / total) * 100).toFixed(1);
  const report = `# ShoeZe LLM 评估报告（M4 · 解释有据率）

- 日期：${new Date().toISOString().slice(0, 10)} · Provider：DeepSeek-chat · 抽样 ${sample.length} 典型画像
- 成本：${sample.length} 次批量解释调用（Top10 合并单次请求）
- 判定：理由与 DB 证据摘要或长评/ASR 原文共享 ≥3 字片段；无真实证据时须客观声明。自动代理，不是人工盲评。

## 指标

| 指标 | 结果 | 说明 |
| --- | --- | --- |
| 解释有据率 | ${pct}%（${grounded}/${total}） | 理由引用真实来源原文（DB 摘要/长评/ASR），或无证据时客观声明 |
| 无证据客观声明 | ${honestNoEv} 条 | 无真实证据鞋款不编造，仅凭维度描述 |

## 明细

| 画像 | 鞋款 | 真实证据 | 判定 | 理由摘要 |
| --- | --- | --- | --- | --- |
${rows.join('\n')}
`;
  writeFileSync(path.join(root, 'evals/llm-report.md'), report);
  console.log(`\n解释有据率 ${pct}%（${grounded}/${total}）→ evals/llm-report.md`);
}

main();