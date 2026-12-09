/** P11 工具调用评估（零成本）：Mock 驱动跑确定性「检索→证据→回答」闭环。
 *
 * 评估的是「编排与护栏」，不是 LLM 规划质量：
 * - 工具是否真的被调用、参数是否满足硬约束、最终回答是否引用检索结果/证据；
 * - 缺字段是否先追问、非法参数/未知工具是否被拒绝、达到轮数上限是否安全回退。
 * 真实 function calling 质量需另跑：LLM_PROVIDER=deepseek node --env-file=.env --import tsx evals/tool-eval.ts --live
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { executeTool, runToolLoop } from '../src/lib/agent/tool-loop';
import { extractProfile } from '../src/lib/agent/tools';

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
const heldout = JSON.parse(readFileSync(path.join(root, 'evals/heldout.json'), 'utf-8')) as {
  profiles: Case[];
};

const HINT: Record<string, string> = { budgetMax: '预算', court: '场地', position: '位置' };
const live = process.argv.includes('--live');
if (live) {
  process.env.LLM_PROVIDER = 'deepseek';
}

const pct = (a: number, b: number) => `${b ? ((a / b) * 100).toFixed(1) : '0.0'}%`;

async function main() {
  const cases = [...data.profiles, ...heldout.profiles];
  const latencies: number[] = [];
  let traceOk = 0;
  let toolSteps = 0;
  let toolOk = 0;
  let budgetChecked = 0;
  let budgetOk = 0;
  let stepsSum = 0;
  let callSum = 0;
  let shoesRuns = 0;
  let citedRuns = 0;
  let grounded = 0;
  let stoppedFinal = 0;
  let modes = new Set<string>();
  const noCitation: string[] = [];
  const failures: string[] = [];

  for (const c of cases) {
    const t0 = performance.now();
    const r = await runToolLoop(c.text, { maxSteps: 3 });
    latencies.push(performance.now() - t0);
    modes.add(r.mode);
    if (r.trace.length > 0) traceOk++;
    else failures.push(`${c.id} trace 为空`);
    if (r.stoppedReason === 'final') stoppedFinal++;
    stepsSum += r.steps;
    const tools = r.trace.filter((t) => t.actor === 'tool');
    callSum += tools.length;
    toolSteps += tools.length;
    toolOk += tools.filter((t) => t.ok).length;
    if (tools.some((t) => t.ok === false)) failures.push(`${c.id} 存在失败工具调用`);

    const budget = c.expect.budgetMax as number | undefined;
    if (budget !== undefined && r.shoes.length > 0) {
      budgetChecked++;
      if (r.shoes.every((s) => s.priceLow <= budget)) budgetOk++;
      else failures.push(`${c.id} 超预算鞋进入结果`);
    }

    const ok = (() => {
      if (r.shoes.length > 0) {
        shoesRuns++;
        if (r.citations.length > 0) citedRuns++;
        else noCitation.push(c.id);
        return r.answer.includes(r.shoes[0].model) || r.citations.length > 0;
      }
      return (
        r.answer.includes('没有找到') ||
        r.answer.includes('放宽') ||
        r.answer.includes('先确认一下')
      );
    })();
    if (ok) grounded++;
    else failures.push(`${c.id} 回答未锚定工具结果：${r.answer.slice(0, 40)}`);
  }

  // 缺字段：先追问；单字段缺失时把回答拼回原文，应能完成推荐。
  // 工具层本身无多轮状态，多轮追问记忆在 graph.ts 的 prev.profile。
  let clarifyAskOk = 0;
  let clarifyResumeOk = 0;
  let resumeTotal = 0;
  const clarifyFails: string[] = [];
  for (const q of data.clarifyCases) {
    const first = await runToolLoop(q.text, { maxSteps: 3 });
    const asked = first.answer.includes(HINT[q.missing] ?? '');
    if (asked) clarifyAskOk++;
    else clarifyFails.push(`${q.id} 未追问 ${q.missing}：${first.answer.slice(0, 30)}`);
    const merged = `${q.text}，${q.answer}`;
    const p = extractProfile(merged);
    const completable = p.budgetMax !== undefined && p.court !== undefined && p.position !== undefined;
    if (!completable) continue; // 需多轮补齐，不计入单轮恢复率
    resumeTotal++;
    const resumed = await runToolLoop(merged, { maxSteps: 3 });
    const done = resumed.shoes.length > 0 && resumed.stoppedReason === 'final';
    if (done) clarifyResumeOk++;
    else clarifyFails.push(`${q.id} 补齐后未出推荐`);
  }

  // 健壮性：非法参数不应抛异常，且必须 ok=false
  const badEvidence = await executeTool('get_evidence', { shoeIds: ['__no_such__'] });
  const tooFew = await executeTool('compare_shoes', { shoeIds: ['li-ning-01'] });
  const unknown = await executeTool('drop_table', {});
  const robustnessOk = [badEvidence, tooFew, unknown].filter((r) => !r.ok).length;

  // 无结果路径（工具层）：预算低于最便宜鞋款时应返回 0 候选并提示放宽
  const noResult = await executeTool('search_shoes', { budgetMax: 50 });
  const noResultPayload = JSON.parse(noResult.content) as { shoes?: unknown[]; note?: string };
  const noResultOk =
    noResult.ok &&
    Array.isArray(noResultPayload.shoes) &&
    noResultPayload.shoes.length === 0 &&
    /放宽/.test(noResultPayload.note ?? '');

  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const n = cases.length;
  const date = new Date().toISOString().slice(0, 10);
  const driverLabel = live ? 'DeepSeek function calling' : 'MockToolDriver（确定性脚本）';
  const pass =
    toolSteps > 0 &&
    toolOk === toolSteps &&
    budgetOk === budgetChecked &&
    grounded / n >= 0.95 &&
    clarifyAskOk === data.clarifyCases.length &&
    clarifyResumeOk === resumeTotal &&
    resumeTotal > 0 &&
    robustnessOk === 3 &&
    noResultOk;

  const report = `# ShoeZe 工具调用评估（P11）

- 日期：${date} · 驱动：${driverLabel} · 测试集：${n} 画像 + ${data.clarifyCases.length} 追问 + 3 健壮性用例
- 结论：${pass ? '**通过**' : '**未通过**'}（阈值：工具成功率 100% · 预算 100% · 回答锚定 ≥95% · 追问 100%）

## 指标

| 指标 | 结果 | 说明 |
| --- | --- | --- |
| 运行模式 | ${[...modes].join(' / ')} | mock = 零成本脚本；live = 真实 function calling |
| trace 非空 | ${pct(traceOk, n)}（${traceOk}/${n}） | 每次运行都记录 planner/tool/final 步骤 |
| 工具调用成功率 | ${pct(toolOk, toolSteps)}（${toolOk}/${toolSteps}） | 参数校验失败计 ok=false |
| 平均规划轮数 | ${(stepsSum / n).toFixed(2)} | 单次问答最多 3 轮 |
| 平均工具调用数 | ${(callSum / n).toFixed(2)} | 检索 + 证据（+ 对比/覆盖） |
| 硬约束满足率 | ${pct(budgetOk, budgetChecked)}（${budgetOk}/${budgetChecked}） | 返回鞋款 priceLow ≤ 预算 |
| 回答锚定工具结果 | ${pct(grounded, n)}（${grounded}/${n}） | 回答引用检索型号/证据，或无结果时明说 |
| 有结果时带真实引用 | ${pct(citedRuns, shoesRuns)}（${citedRuns}/${shoesRuns}） | 引用真实证据 URL；无真实证据的鞋不硬编 |
| 正常收敛（final） | ${pct(stoppedFinal, n)}（${stoppedFinal}/${n}） | 其余为轮数上限/错误回退 |
| 缺字段先追问 | ${pct(clarifyAskOk, data.clarifyCases.length)}（${clarifyAskOk}/${data.clarifyCases.length}） | 预算/场地/位置缺失 |
| 补齐后出推荐 | ${pct(clarifyResumeOk, resumeTotal)}（${clarifyResumeOk}/${resumeTotal}） | 仅统计单轮可补齐的用例；另 ${data.clarifyCases.length - resumeTotal} 个需多轮 |
| 非法参数/未知工具拦截 | ${robustnessOk}/3 | 缺 id / 对比不足 2 双 / 未知工具 |
| 无结果路径 | ${noResultOk ? '通过' : '失败'} | 预算过低时明确说没有，不硬推 |
| P95 单次延迟 | ${p95.toFixed(1)} ms | 本地 SQLite + 向量召回，无网络 |

## 有结果但无真实引用

${noCitation.length ? noCitation.map((id) => `- ${id}`).join('\n') : '无。'}

> 这些画像命中的鞋款可能只有 Mock 证据（mock:// 占位），按诚实口径不编造引用。

## 失败案例

${failures.length ? failures.map((f) => `- ${f}`).join('\n') : '无'}

## 追问链路失败

${clarifyFails.length ? clarifyFails.map((f) => `- ${f}`).join('\n') : '无'}

## 局限（诚实版）

- Mock 驱动是**确定性脚本**，只验证工具契约、护栏与 trace，不代表 LLM 的规划质量；真实规划需 \`--live\`（会消耗 API，当前批次未默认跑）。
- 工具层是**无状态**的：多轮追问记忆由 \`graph.ts\` 的 \`prev.profile\` 承担；本评估用「原文 + 回答」拼接模拟补齐。
- 引用覆盖率受数据事实限制：部分鞋只有 Mock 证据，评估不会把占位当真实测评。
- 未做人工评估；所有指标均为自动代理。
`;

  writeFileSync(path.join(root, 'evals/tool-report.md'), report);
  console.log(report);
  if (!pass) process.exitCode = 1;
}

main();
