/**LLM 解释层：为 Top10 批量生成「有据理由」，单次请求 + 缓存 + 预算封顶。
 *
 * 确定性骨架已给出分数/维度；LLM 只负责把证据转成一句自然语言理由，
 * 且必须引用证据中的具体说法（grounded）。无 key / 超预算 / 解析失败 → 回退确定性模板。
 */
import { createHash } from 'node:crypto';
import type { RankedShoe } from '@/lib/core/engine';
import type { EngineProfile } from '@/lib/core/engine';
import { evidenceFor } from '@/lib/data/db';
import { loadWiki, type WikiClaim, type WikiPage } from '@/lib/data/wiki';
import { getProvider } from '@/lib/providers/llm';
import { budgetAllow, budgetRecord, cacheGet, cachePut } from '@/lib/server/llm-budget';

const DIM_LABELS: Record<string, string> = {
  cushion: '缓震', containment: '包裹', lightweight: '轻量', durability: '耐磨',
  breathability: '透气', grip: '抓地', support: '支撑', stability: '稳定',
  bounce: '回弹', looks: '颜值',
};

export interface ExplainResult {
  reasons: Record<string, string>;
  source: 'llm' | 'wiki' | 'wiki-llm' | 'hybrid' | 'template';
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

/** 批量解释（RAG 路径）：一次 LLM 调用覆盖全部 Top，返回 id→理由。 */
async function explainRag(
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

  const prompt = `用户画像：${profileBrief(profile)}。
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

type ExplainMode = 'rag' | 'wiki' | 'wiki-llm' | 'hybrid';

function explainMode(): ExplainMode {
  const v = (process.env.EXPLAIN_MODE ?? 'hybrid').toLowerCase();
  if (v === 'rag' || v === 'wiki' || v === 'wiki-llm') return v;
  return 'hybrid';
}

function profileBrief(profile: EngineProfile): string {
  return `预算${profile.budgetMax ?? '不限'}元，${profile.court ?? ''}场，${profile.position ?? ''}${profile.weight ? `，${profile.weight}kg` : ''}${profile.width ? `，${profile.width}脚` : ''}${profile.arch && profile.arch !== '正常' ? `，${profile.arch}足弓` : ''}${profile.style?.length ? `，打法${profile.style.join('/')}` : ''}`;
}

function usableClaims(page: WikiPage, dim: string): WikiClaim[] {
  const claims = page.dimensions[dim]?.claims ?? [];
  return claims.filter((c) => c.quote.replace(/\s+/g, '').length >= 6);
}

function pickClaim(claims: WikiClaim[], want: 'pro' | 'con'): WikiClaim | null {
  return claims.find((c) => c.polarity === want) ?? null;
}

/** 按画像相关性排序的有据维度。 */
function focusDims(s: RankedShoe): RankedShoe['fit']['dims'] {
  const signals = s.dim_signals ?? {};
  return s.fit.dims
    .filter((d) => (signals[d.dim] ?? 0) > 0)
    .sort((a, b) => b.weight * Math.abs(b.subscore - 5) - a.weight * Math.abs(a.subscore - 5));
}

/** 截到 30 字以内，并尽量停在标点处，避免把句子拦腰截断。 */
function shortQuote(q: string): string {
  const clean = q.replace(/\s+/g, '');
  if (clean.length <= 30) return clean;
  const head = clean.slice(0, 30);
  const cut = Math.max(
    head.lastIndexOf('，'),
    head.lastIndexOf('。'),
    head.lastIndexOf('；'),
    head.lastIndexOf('、'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？')
  );
  return cut >= 12 ? head.slice(0, cut) : head;
}

/** 查询期 Wiki 解释：只从已核验 claim 中挑选与画像维度/分数方向一致的引文，无 LLM。 */
function wikiReason(s: RankedShoe, page: WikiPage): string | null {
  const focus = focusDims(s);
  if (focus.length === 0) return null; // 没有维度级真实信号，交给确定性模板

  const conflictDims = new Set((page.controversies ?? []).map((c) => c.dim));
  const points: string[] = [];
  const caveats: string[] = [];
  let conflict = false;

  for (const d of focus) {
    const claims = usableClaims(page, d.dim);
    if (claims.length === 0) continue;
    const label = DIM_LABELS[d.dim] ?? d.dim;
    const want: 'pro' | 'con' | null =
      d.subscore >= 5.5 ? 'pro' : d.subscore <= 4.5 ? 'con' : null;
    if (!want) continue;
    const match = pickClaim(claims, want);
    if (match) {
      points.push(`${label}${want === 'pro' ? '' : '偏弱'}：测评称「${shortQuote(match.quote)}」`);
      if (conflictDims.has(d.dim)) conflict = true;
    } else {
      // 分数方向与 Wiki 证据相反时，不硬拗，明确给出反向证据作为提醒
      const opposite = pickClaim(claims, want === 'pro' ? 'con' : 'pro');
      if (opposite) {
        caveats.push(`${label}有测评提到「${shortQuote(opposite.quote)}」`);
        if (conflictDims.has(d.dim)) conflict = true;
      }
    }
    if (points.length >= 2) break;
  }
  if (points.length === 0 && caveats.length === 0) return null;

  const src = page.corpus?.sources ?? 0;
  const thin = page.status === 'thin' ? '，证据有限' : '';
  let conflictNote = '';
  if (conflict) {
    conflictNote = '（该维度测评存在分歧）';
  } else {
    const focusSet = new Set<string>(focus.map((d) => d.dim));
    const c = (page.controversies ?? []).find((x) => focusSet.has(x.dim));
    if (c) conflictNote = `；${c.topic}测评存在分歧`;
  }
  return `适配度 ${s.fit.total}。${[...points, ...caveats].slice(0, 2).join('；')}${conflictNote}。Wiki 汇总 ${src} 个真实来源${thin}。`;
}

/** 有 Wiki 页但没有与画像匹配的可用 claim：明确说证据不足，而不是回到模板硬夸维度分。 */
function wikiFallbackReason(s: RankedShoe, page: WikiPage): string {
  return `适配度 ${s.fit.total}。${page.summary} Wiki 暂无可匹配的维度证据，不编造结论；评分仅作排序参考。`;
}

function normalizeText(s: string): string {
  return s.replace(/[\s，。；、！？：""''「」『』（）()]/g, '');
}

function quotedFragments(reason: string): string[] {
  return [...reason.matchAll(/[「『“"]([^」』”"]{4,})[」』”"]/g)].map((m) => m[1]);
}

/** 查询期 LLM 的引文护栏：理由中每段「」引文都必须能在该页 claim 原文中找到。 */
function quotesGrounded(reason: string, claims: WikiClaim[]): boolean {
  const frags = quotedFragments(reason)
    .map(normalizeText)
    .filter((f) => f.length >= 4);
  if (frags.length === 0) return false;
  const quotes = claims.map((c) => normalizeText(c.quote));
  return frags.every((f) => quotes.some((q) => q.includes(f)));
}

function hasUsableClaims(s: RankedShoe, page: WikiPage): boolean {
  return focusDims(s).some((d) => usableClaims(page, d.dim).length > 0);
}

/** 把 Wiki 页压缩成查询期 LLM 的输入块：只给画像相关维度 + 已核验引文。 */
function wikiBlock(s: RankedShoe, page: WikiPage, index: number): string {
  const lines = [
    `${index + 1}. id=${s.id} ${s.brand}${s.model} 页面:${page.status} 真实来源:${page.corpus?.sources ?? 0}个`,
  ];
  for (const d of focusDims(s).slice(0, 3)) {
    const dim = page.dimensions[d.dim];
    const claims = usableClaims(page, d.dim);
    if (!dim || claims.length === 0) continue;
    const label = DIM_LABELS[d.dim] ?? d.dim;
    const items = claims
      .slice(0, 3)
      .map(
        (c) =>
          `${c.polarity === 'pro' ? '正' : c.polarity === 'con' ? '负' : '中'}：「${shortQuote(c.quote)}」`
      );
    lines.push(`   ${label}（评分${d.subscore.toFixed(1)}，Wiki结论${dim.level}）：${items.join('；')}`);
  }
  return lines.join('\n');
}

/** Wiki + 查询期 LLM：输入是已核验 claim（不是原始 snippet），产出仍需逐字引用。 */
async function explainWikiLlm(
  profile: EngineProfile,
  entries: { s: RankedShoe; page: WikiPage }[]
): Promise<Record<string, string> | null> {
  const provider = getProvider();
  const usable = entries.filter(({ s, page }) => hasUsableClaims(s, page));
  if (provider.name === 'mock' || usable.length === 0) return null;
  if (!budgetAllow()) return null;

  const cacheKey = createHash('sha256')
    .update(
      JSON.stringify([
        profile,
        usable.map(({ s, page }) => [s.id, page.evidence_hash]),
      ])
    )
    .digest('hex');
  const cached = cacheGet(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached) as Record<string, string>;
    } catch {
      /* 缓存损坏则重新生成 */
    }
  }

  const blocks = usable.map(({ s, page }, i) => wikiBlock(s, page, i));
  const prompt = `用户画像：${profileBrief(profile)}。
下面是候选鞋的已核验 Wiki 知识页：每条说法都已通过逐字引文校验，并标注正/负/中性。
请为每双写一句≤55字的推荐理由，像导购向用户解释「为什么这双适合你」。
硬性要求：
1. 只能使用给定说法，不得补充页面未出现的信息；
2. 必须用「」原样引用 1-2 条说法（可截取但必须连续），并点明它对应画像中的哪个需求（如包裹、缓震、耐磨）；
3. 标注「中」的说法只是中性描述，配置名词（中底材料、碳板、TPU）不等于性能好，不能当优点推荐；只有「正/负」说法才能作为理由；
4. 不要因为页面没提预算、体重、场地就写「证据不足」；但页面确实没有画像相关的「正/负」说法时，直接说明证据不足；
5. 不要下「适合某位置/场地」的整体结论，只说明引文对应的维度；
6. 不要输出适配度、分数、来源数量等系统元数据，也不要罗列页面缺什么。
只输出 JSON 对象，键为 id，值为理由字符串，不要额外文字。

${blocks.join('\n')}`;

  try {
    budgetRecord();
    const raw = await provider.chat(
      [
        { role: 'system', content: '你是篮球鞋推荐解释器，只依据已核验的 Wiki 说法说话，输出严格 JSON。' },
        { role: 'user', content: prompt },
      ],
      { temperature: 0.3, maxTokens: 900 }
    );
    const json = raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}';
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const reasons: Record<string, string> = {};
    for (const { s, page } of usable) {
      const v = parsed[s.id];
      const text = typeof v === 'string' && v.trim() ? v.trim().slice(0, 90) : '';
      const claims = Object.values(page.dimensions).flatMap((d) => d.claims);
      // 引文不落地就回退确定性 Wiki 理由，保证线上不会出现“看起来像引文”的编造
      reasons[s.id] =
        text && quotesGrounded(text, claims)
          ? text
          : (wikiReason(s, page) ?? wikiFallbackReason(s, page));
    }
    cachePut(cacheKey, JSON.stringify(reasons));
    return reasons;
  } catch {
    return null;
  }
}

/** 统一入口：EXPLAIN_MODE=rag / wiki / wiki-llm / hybrid（默认）。
 *
 * rag      = 原 RAG：Top3 snippet + 查询期 LLM。
 * wiki     = 只读编译页，不调用查询期 LLM；无页面/无可用 claim 时回退模板。
 * wiki-llm = 已核验 claim + 查询期 LLM（引文护栏）；无页面时回退模板。
 * hybrid   = 有页面的鞋走 wiki-llm，缺页的鞋走原 RAG（只对缺页部分发一次请求）。
 */
export async function explainTop(
  profile: EngineProfile,
  top: RankedShoe[]
): Promise<ExplainResult> {
  const mode = explainMode();
  if (mode === 'rag') return explainRag(profile, top);

  const entries: { s: RankedShoe; page: WikiPage }[] = [];
  const missing: RankedShoe[] = [];
  const reasons: Record<string, string> = {};

  for (const s of top) {
    const page = loadWiki(s.id);
    if (page) {
      entries.push({ s, page });
      // 先铺确定性 Wiki 理由，作为 LLM 失败/引文不落地时的安全底线
      reasons[s.id] = wikiReason(s, page) ?? wikiFallbackReason(s, page);
    } else {
      missing.push(s);
    }
  }

  let source: ExplainResult['source'] = entries.length > 0 ? 'wiki' : 'template';

  if (mode !== 'wiki' && entries.length > 0) {
    const llm = await explainWikiLlm(profile, entries);
    if (llm) {
      Object.assign(reasons, llm);
      source = 'wiki-llm';
    }
  }

  if (mode === 'hybrid' && missing.length > 0) {
    const rag = await explainRag(profile, missing);
    for (const s of missing) reasons[s.id] = rag.reasons[s.id] ?? templateReason(s);
    if (entries.length === 0) {
      source = rag.source;
    } else if (rag.source !== 'template') {
      source = 'hybrid';
    }
  } else {
    for (const s of missing) reasons[s.id] = templateReason(s);
  }

  return { reasons, source };
}