/** 启动兜底：build_db 后忘跑 embed.mjs 时提醒（严格模式直接拒绝启动）。
 *
 * 默认只 warn，避免本地 demo 因模型/向量尚未生成而起不来；
 * 公网部署建议设 SHOOZE_STRICT_DATA=1，把静默退化变成启动失败。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const strict = process.env.SHOOZE_STRICT_DATA === '1';
  try {
    const { embeddingStats } = await import('./lib/data/db');
    const { withVector, total } = embeddingStats();
    if (total > 0 && withVector < total) {
      const msg = `[data] 向量覆盖 ${withVector}/${total}，缺失鞋款只能靠 FTS；请运行 npm run data:build`;
      if (strict) throw new Error(msg);
      console.warn(msg);
    }
  } catch (err) {
    const msg = `[data] 数据自检失败：${err instanceof Error ? err.message : String(err)}`;
    if (strict) throw err;
    console.warn(msg);
  }
}
