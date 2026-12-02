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

/** 确定性回退：只用有真实证据的维度说强项/短板；全中性时明确写「证据不足」。 */
function templateReason(s: RankedShoe): string {
  const signals = s.dim_signals;
  const withData = signals ? s.fit.dims.filter((d) => (signals[d.dim] ?? 0) > 0) : s.fit.dims;
  const real = s.real_evidence_count ?? s.evidence_count;
  const sources = s.real_source_count ?? real;
  if (withData.length === 0) {
    return `适配度 ${s.fit.total}。当前没有可用的维度级真实信号（真实来源 ${sources} 个 / 证据 ${real} 条，含 Mock 共 ${s.evidence_count} 条），维度按中性 5.0 处理，排序主要由位置/场地通用权重决定。`;
  }
  const sorted = [...withData].sort((a, b) => b.subscore - a.subscore);
  const strong = sorted.filter((d) => d.subscore >= 5.5).slice(0, 2);
  const weak = sorted[sorted.length - 1];
  const strongText = strong.length
    ? `强项：${strong.map((d) => DIM_LABELS[d.dim] ?? d.dim).join('、')}`
    : '有据维度均接近中性';
  const weakText =
    weak.subscore <= 4.5
      ? `；相对短板：${DIM_LABELS[weak.dim] ?? weak.dim}（${weak.subscore.toFixed(1)}）`
      : '';
  return `适配度 ${s.fit.total}。${strongText}${weakText}。基于 ${sources} 个真实来源 / ${real} 条证据（含 Mock 共 ${s.evidence_count} 条，覆盖 ${withData.length}/10 维）。`;
}

function realSnippets(shoeId: string): string[] {
  return evidenceFor(shoeId, 12)
    .filter((e) => !e.mock)
    .slice(0, 3)
    .map((e) => e.snippet.replace(/\s+/g, ' ').slice(0, 90));
}

function trigrams(s: string): Set<string> {
  const clean = s.replace(/[^\u4e00-\u9fff]/g, '');
  const out = new Set<string>();
  for (let i = 0; i + 3 <= clean.length; i++) out.add(clean.slice(i, i + 3));
  return out;
}

/** 理由是否真的引用了证据：至少共享一个连续 3 字中文片段。 */
function citesEvidence(reason: string, snippets: string[]): boolean {
  const ev = new Set(snippets.flatMap((s) => [...trigrams(s)]));
  return [...trigrams(reason)].some((g) => ev.has(g));
}

/** 引用式回退：直接摘录真实证据，保证不编造。 */
function quotedReason(s: RankedShoe): string | null {
  const snippets = realSnippets(s.id);
  if (snippets.length === 0) return null;
  const signals = s.dim_signals;
  const withData = (signals ? s.fit.dims.filter((d) => (signals[d.dim] ?? 0) > 0) : s.fit.dims)
    .sort((a, b) => b.subscore - a.subscore)
    .slice(0, 2)
    .map((d) => `${DIM_LABELS[d.dim] ?? d.dim}${d.subscore.toFixed(1)}`)
    .join('/');
  const quote = snippets[0].slice(0, 48);
  return `测评提到「${quote}」；有据维度：${withData || '暂无'}。`;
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
    const signals = s.dim_signals;
    const withData = (signals ? s.fit.dims.filter((d) => (signals[d.dim] ?? 0) > 0) : s.fit.dims)
      .sort((a, b) => b.subscore - a.subscore)
      .slice(0, 3)
      .map((d) => `${DIM_LABELS[d.dim] ?? d.dim}${d.subscore.toFixed(1)}`)
      .join('/');
    const ev = realSnippets(s.id);
    return `${i + 1}. id=${s.id} ${s.brand}${s.model} 有据维度:${withData || '（无）'} 真实来源:${s.real_source_count ?? 0}个/${s.real_evidence_count ?? 0}条\n证据:${ev.length ? ev.join('；') : '（暂无真实证据，仅凭维度分）'}`;
  });

  const prompt = `用户画像：预算${profile.budgetMax ?? '不限'}元，${profile.court ?? ''}场，${profile.position ?? ''}${profile.weight ? `，${profile.weight}kg` : ''}${profile.width ? `，${profile.width}脚` : ''}${profile.arch && profile.arch !== '正常' ? `，${profile.arch}足弓` : ''}${profile.style?.length ? `，打法${profile.style.join('/')}` : ''}。
下面是候选鞋及其真实测评证据。请为每双写一句≤55字的推荐理由。
硬性要求：有真实证据时，理由必须包含证据原文中至少一个连续 3 字片段（如「一代神鞋」「外场之王」「鞋楦改回宽脚」），并以「测评称/证据提到」开头；不得编造证据未提及的内容。无证据时只写「无真实证据」并客观描述有据维度，不要评价没有证据的维度。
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
      const raw = typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : '';
      const snippets = realSnippets(s.id);
      if (snippets.length === 0) {
        reasons[s.id] = templateReason(s);
      } else if (raw && citesEvidence(raw, snippets)) {
        reasons[s.id] = raw;
      } else {
        reasons[s.id] = quotedReason(s) ?? templateReason(s);
      }
    }
    cachePut(cacheKey, JSON.stringify(reasons));
    return { reasons, source: 'llm' };
  } catch {
    return fallback();
  }
}