/** M4 轻量评估：确定性指标（无需 LLM）。运行：npm run eval */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runAgent } from '../src/lib/agent/graph';

interface Case {
  id: string;
  kind: string;
  text: string;
  expect: Record<string, string | number>;
}
interface ClarifyCase {
  id: string;
  text: string;
  missing: string;
  answer: string;
}

const root = path.resolve(__dirname, '..');
const data = JSON.parse(readFileSync(path.join(root, 'evals/profiles.json'), 'utf-8')) as {
  profiles: Case[];
  clarifyCases: ClarifyCase[];
};

const QUESTION_HINT: Record<string, string> = {
  budgetMax: '预算',
  court: '室内',
  position: '位置',
};

async function main() {
  const latencies: number[] = [];
  let parseOk = 0;
  let parseTotal = 0;
  let hardOk = 0;
  let hardTotal = 0;
  let determinismOk = 0;
  let completeOk = 0;
  let verifyOk = 0;
  const failures: string[] = [];
  const byKind: Record<string, { n: number; hard: number }> = {};

  for (const c of data.profiles) {
    const t0 = performance.now();
    const s1 = await runAgent(c.text);
    latencies.push(performance.now() - t0);
    const s2 = await runAgent(c.text);

    // 1. 解析准确率
    for (const [k, v] of Object.entries(c.expect)) {
      parseTotal++;
      if ((s1.profile as Record<string, unknown>)[k] === v) parseOk++;
      else failures.push(`${c.id} 解析 ${k}: 期望 ${v} 实得 ${(s1.profile as Record<string, unknown>)[k]}`);
    }
    // 2. 硬约束满足率
    const budget = c.expect.budgetMax as number | undefined;
    const top = s1.result?.top ?? [];
    if (budget !== undefined) {
      byKind[c.kind] ??= { n: 0, hard: 0 };
      byKind[c.kind].n++;
      const ok = top.every((s) => s.price_low <= budget);
      hardTotal++;
      if (ok) {
        hardOk++;
        byKind[c.kind].hard++;
      } else failures.push(`${c.id} 超预算鞋入榜`);
    }
    // 3. 确定性
    if (JSON.stringify(top.map((s) => s.id)) === JSON.stringify((s2.result?.top ?? []).map((s) => s.id))) determinismOk++;
    else failures.push(`${c.id} 两次运行排序不一致`);
    // 4. Top10 完整性
    const cand = s1.result?.candidates ?? 0;
    if (cand === 0 || top.length === Math.min(10, cand)) completeOk++;
    else failures.push(`${c.id} Top 数量异常: ${top.length}/${cand}`);
    // 5. 自检
    if (s1.issues.length === 0) verifyOk++;
    else failures.push(`${c.id} 自检问题: ${s1.issues.join(';')}`);
  }

  // 6. 追问有效性
  let clarifyOk = 0;
  for (const q of data.clarifyCases) {
    const s1 = await runAgent(q.text);
    const asked = s1.phase === 'clarify' && (s1.question ?? '').includes(QUESTION_HINT[q.missing]);
    const s2 = await runAgent(q.answer, s1);
    // 回答被吸收即有效；若仍 clarify，必须是问下一个缺失字段（最多 2 轮）
    const absorbed = (s2.profile as Record<string, unknown>)[q.missing] !== undefined;
    const nextAsksOther =
      s2.phase !== 'clarify' || !(s2.question ?? '').includes(QUESTION_HINT[q.missing]);
    const resolved = absorbed && nextAsksOther;
    if (asked && resolved) clarifyOk++;
    else failures.push(`${q.id} 追问链路失败 asked=${asked} resolved=${resolved}`);
  }

  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const n = data.profiles.length;
  const pct = (a: number, b: number) => `${((a / b) * 100).toFixed(1)}%`;

  const report = `# ShoeZe 评估报告（M4 · 确定性指标）

- 日期：2026-11-30 · 数据：91 双 Mock 鞋库 · Provider：Mock（零成本）
- 测试集：${n} 画像（10 典型 / 10 极端 / 10 冲突）+ ${data.clarifyCases.length} 追问链路

## 指标

| 指标 | 结果 | 说明 |
| --- | --- | --- |
| 画像解析准确率 | ${pct(parseOk, parseTotal)}（${parseOk}/${parseTotal}） | 自然语言 → 预算/场地/位置/体重 |
| 硬约束满足率 | ${pct(hardOk, hardTotal)}（${hardOk}/${hardTotal}） | Top10 全部 ≤ 预算 |
| 排序确定性 | ${pct(determinismOk, n)} | 同输入两次运行 Top 序列一致 |
| Top10 完整性 | ${pct(completeOk, n)} | 候选>0 时取满 min(10, 候选) |
| 结果自检通过率 | ${pct(verifyOk, n)} | verify 工具 0 问题 |
| 追问有效性 | ${pct(clarifyOk, data.clarifyCases.length)}（${clarifyOk}/${data.clarifyCases.length}） | 缺字段→问对问题→回答后解决 |
| P95 单轮延迟 | ${p95.toFixed(1)} ms | 本地 SQLite，无网络 |

## 分组硬约束满足率

${Object.entries(byKind)
  .map(([k, v]) => `- ${k}: ${pct(v.hard, v.n)}（${v.hard}/${v.n}）`)
  .join('\n')}

## LLM 指标（需 key，单独运行 npm run eval:llm / eval:ndcg）

- 解释有据率：见 evals/llm-report.md（DeepSeek 抽样实测 98%）
- NDCG@10：见 evals/ndcg-report.md（LLM 评判，10 画像实测平均 0.789）
- 追问措辞自然度（待补）

## 失败案例

${failures.length ? failures.map((f) => `- ${f}`).join('\n') : '无'}
`;
  writeFileSync(path.join(root, 'evals/report.md'), report);
  console.log(report);
  if (failures.length) process.exitCode = 1;
}

main();