/** 工具调用 Demo：默认 Mock（零成本），--live 走 DeepSeek function calling。
 *
 *   npm run demo:ask -- "后卫 室外 预算800 想要耐磨"
 *   npm run demo:ask:live -- "后卫 室外 预算800 想要耐磨"
 *   npm run demo:ask -- "..." --json
 */
import { runToolLoop } from '../src/lib/agent/tool-loop';

const args = process.argv.slice(2);
const json = args.includes('--json');
const live = args.includes('--live');
const query = args.find((a) => !a.startsWith('--')) ?? '后卫 室外水泥地 预算800 想要耐磨和缓震';

if (live) process.env.LLM_PROVIDER = 'deepseek';

async function main() {
  const result = await runToolLoop(query, { maxSteps: 3 });
  if (json) {
    console.log(JSON.stringify({ query, ...result }, null, 2));
    return;
  }
  console.log(`\n问题：${query}`);
  console.log(
    `模式：${result.mode} · 停止原因：${result.stoppedReason} · 规划轮数：${result.steps} · 工具调用：${
      result.trace.filter((t) => t.actor === 'tool').length
    } · 真实引用：${result.citations.length}`
  );
  console.log('\nTrace：');
  for (const t of result.trace) {
    const head = `[${String(t.index).padStart(2, '0')}] ${t.actor.padEnd(7)}`;
    const tool = t.tool ? ` ${t.tool}` : '';
    const ok = t.ok === undefined ? '' : t.ok ? ' ok' : ' FAIL';
    console.log(`${head}${tool}${ok}  ${t.summary}  (${t.latencyMs}ms)`);
  }
  console.log(`\n回答：${result.answer}`);
  if (result.shoes.length) {
    console.log('\nTop：');
    for (const s of result.shoes) {
      console.log(`- ${s.brand}${s.model} ¥${s.priceLow}–${s.priceHigh} · 适配度 ${s.score} · 真实证据 ${s.realEvidenceCount} 条`);
    }
  }
  if (result.citations.length) {
    console.log('\n引用：');
    for (const c of result.citations.slice(0, 5)) {
      console.log(`- [${c.platform}] ${c.author}：${c.snippet.slice(0, 48)}… ${c.url}`);
    }
  }
  console.log('');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
