/**LLM 解释层：为 Top10 批量生成「有据理由」，单次请求 + 缓存 + 预算封顶。
 *
 * 确定性骨架已给出分数/维度；LLM 只负责把证据转成一句自然语言理由，
 * 且必须引用证据中的具体说法（grounded）。无 key / 超预算 / 解析失败 → 回退确定性模板。
 */
import { createHash } from 'node:crypto';
import type { RankedShoe } from '@/lib/core/engine';
import type { EngineProfile } from '@/lib/core/engine';
import { evidenceFor } from '@/lib/data/db';
import { getProvider } from '@/lib/providers/llm';
import { budgetAllow, budgetRecord, cacheGet, cachePut } from '@/lib/server/llm-budget';

const DIM_LABELS: Record<string, string> = {
  cushion: '缓震', containment: '包裹', lightweight: '轻量', durability: '耐磨',
  breathability: '透气', grip: '抓地', support: '支撑', stability: '稳定',
  bounce: '回弹', looks: '颜值',
};

export interface ExplainResult {
  reasons: Record<string, string>;
  source: 'llm' | 'template';
}

/** 确定性回退：强项 + 短板 + 证据数（与结果页旧模板一致）。 */
function templateReason(s: RankedShoe): string {
  const sorted = [...s.fit.dims].sort((a, b) => b.subscore - a.subscore);
  const strong = sorted.slice(0, 2).map((d) => DIM_LABELS[d.dim] ?? d.dim);
  const weak = sorted[sorted.length - 1];
  return `适配度 ${s.fit.total}。强项：${strong.join('、')}；相对短板：${DIM_LABELS[weak.dim] ?? weak.dim}（${weak.subscore.toFixed(1)}）。基于 ${s.evidence_count} 条证据聚合。`;
}

function realSnippets(shoeId: string): string[] {
  return evidenceFor(shoeId, 12)
    .filter((e) => !e.mock)
    .slice(0, 3)
    .map((e) => e.snippet.replace(/\s+/g, ' ').slice(0, 90));
}

/** 批量解释：一次 LLM 调用覆盖全部 Top，返回 id→理由。 */
export async function explainTop(
  profile: EngineProfile,
  top: RankedShoe[]
): Promise<ExplainResult> {
  const fallback = () => ({
    reasons: Object.fromEntries(top.map((s) => [s.id, templateReason(s)])),
    source: 'template' as const,
  });

  const provider = getProvider();
  if (provider.name === 'mock' || top.length === 0) return fallback();
  if (!budgetAllow()) return fallback();

  const cacheKey = createHash('sha256')
    .update(JSON.stringify([profile, top.map((s) => s.id)]))
    .digest('hex');
  const cached = cacheGet(cacheKey);
  if (cached) {
    try {
      return { reasons: JSON.parse(cached) as Record<string, string>, source: 'llm' };
    } catch {
      /* 缓存损坏则重新生成 */
    }
  }

  const blocks = top.map((s, i) => {
    const strong = [...s.fit.dims].sort((a, b) => b.subscore - a.subscore).slice(0, 3)
      .map((d) => `${DIM_LABELS[d.dim] ?? d.dim}${d.subscore.toFixed(1)}`).join('/');
    const ev = realSnippets(s.id);
    return `${i + 1}. id=${s.id} ${s.brand}${s.model} 强项:${strong}\n证据:${ev.length ? ev.join('；') : '（暂无真实证据，仅凭维度分）'}`;
  });

  const prompt = `用户画像：预算${profile.budgetMax ?? '不限'}元，${profile.court ?? ''}场，${profile.position ?? ''}${profile.weight ? `，${profile.weight}kg` : ''}。
下面是候选鞋及其真实测评证据。请为每双写一句≤55字的推荐理由，必须引用证据里的具体说法（如"踩屎感""抓地稳"），不得编造证据未提及的内容；无证据则只依据强项维度客观描述。
只输出 JSON 对象，键为 id，值为理由字符串，不要额外文字。

${blocks.join('\n')}`;

  try {
    budgetRecord();
    const raw = await provider.chat(
      [
        { role: 'system', content: '你是篮球鞋推荐解释器，只依据给定证据说话，输出严格 JSON。' },
        { role: 'user', content: prompt },
      ],
      { temperature: 0.3, maxTokens: 900 }
    );
    const json = raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}';
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const reasons: Record<string, string> = {};
    for (const s of top) {
      const v = parsed[s.id];
      reasons[s.id] = typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : templateReason(s);
    }
    cachePut(cacheKey, JSON.stringify(reasons));
    return { reasons, source: 'llm' };
  } catch {
    return fallback();
  }
}