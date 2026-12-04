/**LLM 解释层：为 Top10 批量生成「有据理由」，单次请求 + 缓存 + 预算封顶。
 *
 * 确定性骨架已给出分数/维度；LLM 只负责把证据转成一句自然语言理由，
 * 且必须引用证据中的具体说法（grounded）。无 key / 超预算 / 解析失败 → 回退确定性模板。
 */
import { createHash } from 'node:crypto';
import type { RankedShoe } from '@/lib/core/engine';
import type { EngineProfile } from '@/lib/core/engine';
import { evidenceFor } from '@/lib/data/db';
import { loadWiki, type WikiClaim, type WikiCoverage, type WikiPage } from '@/lib/data/wiki';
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
下面是候选鞋的已核验 Wiki 知识页：每条说法都已通过逐字引文校验，并标注正/负/中性；coverage 表示该维度的证据状态。
请为每双写一句≤55字的推荐理由，像导购向用户解释「为什么这双适合你」。
硬性要求：
1. 只能使用给定说法，不得补充页面未出现的信息；
2. 必须用「」原样引用 1-2 条说法（可截取但必须连续），并点明它对应画像中的哪个需求（如包裹、缓震、耐磨）；
3. 配置名词（中底材料、碳板、TPU、气垫）不等于性能好，不能当优点推荐；标为「中」的说法只是中性描述；
4. coverage=unknown 的维度直接不要提，不要写“来源未明确/暂无证据”，也不要提缺失维度；
5. coverage=weak 或 single_source=1 的维度，必须写“有测评提到”，不得写成“普遍/全面/拉满/最强”；
6. coverage=conflict 的维度必须同时给出正反两方，不得只取一边；
7. 标注“原文补充(未核验)”的句子只能写“另有原文提到”，不能当作已核验结论；
8. 不要下「适合某位置/场地」的整体结论，只说明引文对应的维度；
9. 不要输出适配度、分数、来源数量等系统元数据，也不要罗列页面缺什么；
10. 引文必须包含评价词（好/差/稳/弹/软/硬/耐磨/抓地/包裹/支撑等），不能只引“碳板/TPU/气垫/中底”等配置名词。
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

function isUsable(c: WikiClaim): boolean {
  // 写入期二次核查失败的 claim 不得进入解释，避免把未核验说法当事实。
  if (c.verified === false) return false;
  return c.quote.replace(/\s+/g, '').length >= 6;
}

/** 只取“性能评价”类 claim；配置、购买建议、脚型适配不能当性能优点。 */
function perfClaims(page: WikiPage, dim: string): WikiClaim[] {
  const claims = page.dimensions[dim]?.claims ?? [];
  return claims.filter((c) => (c.kind ?? 'perf') === 'perf' && isUsable(c));
}

/** 编译期从原文补进来的未核验句子；只在缺证据时使用，并明确标注“原文提到”。 */
function rawClaims(page: WikiPage, dim: string): WikiClaim[] {
  return (page.dimensions[dim]?.raw_evidence ?? []).filter(isUsable);
}

function claimCoverage(page: WikiPage, dim: string): WikiCoverage {
  const d = page.dimensions[dim];
  if (!d) return 'unknown';
  if (d.coverage) return d.coverage;
  const claims = perfClaims(page, dim);
  if (claims.length === 0) return 'unknown';
  if (d.level === 'mixed') return 'conflict';
  // 旧页（无编译期 coverage）回退：按独立作者数 + 可信度判断，而不是“来源条数≥2”
  if (typeof d.authors === 'number' && typeof d.trust_weight === 'number') {
    return d.authors >= 2 && d.trust_weight >= 1.4 ? 'known' : 'weak';
  }
  const sources = new Set(claims.map((c) => c.source_id));
  return sources.size >= 2 ? 'known' : 'weak';
}

const HYPE_WORDS = ['拉满', '最强', '顶级', '天花板', '神鞋', '完美', '全面', '无敌', '封神', '绝对', '直接'];

function claimScore(c: WikiClaim): number {
  const q = c.quote.replace(/\s+/g, '');
  let score = 0;
  if ((c.kind ?? 'perf') === 'perf') score += 2;
  if (c.kind === 'raw') score -= 1;
  if (c.kind === 'comment') score -= 2;
  if (q.length >= 12) score += 1;
  if (HYPE_WORDS.some((h) => q.includes(h))) score -= 2;
  const dimHits = Object.values(DIM_LABELS).filter((label) => q.includes(label)).length;
  if (dimHits >= 3) score -= 2;
  return score;
}

/** 引文出处措辞：已核验测评 / 未核验原文 / 评论区弱证据，三者不能混为一谈。 */
function noteFor(c: WikiClaim): string {
  if (c.kind === 'comment' || c.from_comment) return '有评论提到';
  if ((c.kind ?? 'perf') === 'raw') return '另有原文提到';
  return '有测评提到';
}

function pickClaim(claims: WikiClaim[], want: 'pro' | 'con'): WikiClaim | null {
  const rows = claims.filter((c) => c.polarity === want);
  if (rows.length === 0) return null;
  return rows.slice().sort((a, b) => claimScore(b) - claimScore(a))[0];
}

/** 冲突维度：正反各取一条，避免只留一边。 */
function conflictPair(page: WikiPage, dim: string): [WikiClaim, WikiClaim] | null {
  const all = [...perfClaims(page, dim), ...rawClaims(page, dim)];
  const pro = pickClaim(all, 'pro');
  const con = pickClaim(all, 'con');
  return pro && con ? [pro, con] : null;
}

/** 按画像相关性排序的有据维度。 */
function focusDims(s: RankedShoe): RankedShoe['fit']['dims'] {
  const signals = s.dim_signals ?? {};
  return s.fit.dims
    .filter((d) => (signals[d.dim] ?? 0) > 0)
    .sort((a, b) => b.weight * Math.abs(b.subscore - 5) - a.weight * Math.abs(a.subscore - 5));
}

/** 截到 30 字以内，并尽量停在标点处，避免把句子拦腰截断。 */
const QUOTE_HINTS = ['包裹', '缓震', '耐磨', '抓地', '透气', '支撑', '稳定', '回弹', '轻', '重', '软', '弹', '稳', '好', '差', '强', '弱', '舒', '磨', '滑', '崴', '掉跟', '卸力', '足'];

function shortQuote(q: string): string {
  const clean = q.replace(/\s+/g, '').replace(/[，。；]$/g, '');
  if (clean.length <= 40) return clean;
  // 优先保留带评价词的完整分句，避免截在配置名词上
  const parts = clean.split(/(?<=[，。；！？])/);
  for (const part of parts) {
    const p = part.replace(/[，。；]$/g, '');
    if (p.length >= 6 && p.length <= 40 && QUOTE_HINTS.some((h) => p.includes(h))) return p;
  }
  const head = clean.slice(0, 40);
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

  const points: string[] = [];
  const caveats: string[] = [];
  const unknowns: string[] = [];
  let conflict = false;

  for (const d of focus) {
    const label = DIM_LABELS[d.dim] ?? d.dim;
    const coverage = claimCoverage(page, d.dim);

    if (coverage === 'unknown') {
      continue;
    }

    if (coverage === 'conflict') {
      const pair = conflictPair(page, d.dim);
      if (pair) {
        points.push(
          `${label}有分歧：一方称「${shortQuote(pair[0].quote)}」，另一方称「${shortQuote(pair[1].quote)}」`
        );
        conflict = true;
      }
      continue;
    }

    const claims = perfClaims(page, d.dim);
    const raws = rawClaims(page, d.dim);
    const all = [...claims, ...raws];
    const want: 'pro' | 'con' | null =
      d.subscore >= 5.5 ? 'pro' : d.subscore <= 4.5 ? 'con' : null;
    if (!want) continue;

    const match = pickClaim(all, want);
    if (match) {
      points.push(`${label}${want === 'pro' ? '' : '偏弱'}：${noteFor(match)}「${shortQuote(match.quote)}」`);
    } else {
      // 分数方向与 Wiki 证据相反时，不硬拗，明确给出反向证据作为提醒
      const opposite = pickClaim(all, want === 'pro' ? 'con' : 'pro');
      if (opposite) {
        caveats.push(`${label}${noteFor(opposite)}「${shortQuote(opposite.quote)}」`);
      }
    }
    if (points.length >= 2) break;
  }

  if (points.length === 0 && caveats.length === 0) return null;
  return `${[...points, ...caveats].slice(0, 2).join('；')}。`;
}

/** 有 Wiki 页但没有与画像匹配的可用 claim：明确说证据不足，而不是回到模板硬夸维度分。 */
function wikiFallbackReason(_s: RankedShoe, _page: WikiPage): string {
  return '暂无足够实战证据，建议试穿后再判断。';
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
  return focusDims(s).some(
    (d) => perfClaims(page, d.dim).length > 0 || rawClaims(page, d.dim).length > 0
  );
}

/** 把 Wiki 页压缩成查询期 LLM 的输入块：画像相关维度 + 覆盖状态 + 已核验引文。 */
function wikiBlock(s: RankedShoe, page: WikiPage, index: number): string {
  const lines = [
    `${index + 1}. id=${s.id} ${s.brand}${s.model} 页面:${page.status} 真实来源:${page.corpus?.sources ?? 0}个`,
  ];
  for (const d of focusDims(s).slice(0, 3)) {
    const dim = page.dimensions[d.dim];
    const label = DIM_LABELS[d.dim] ?? d.dim;
    const coverage = claimCoverage(page, d.dim);
    if (!dim || coverage === 'unknown') continue;
    const claims = perfClaims(page, d.dim);
    const raws = rawClaims(page, d.dim);
    const items = [
      ...claims.slice(0, 3).map(
        (c) =>
          `${c.polarity === 'pro' ? '正' : c.polarity === 'con' ? '负' : '中'}：「${shortQuote(c.quote)}」`
      ),
      ...raws.slice(0, 1).map((c) => `${c.kind === 'comment' ? '评论补充(未核验·弱证据' : '原文补充(未核验'}·${c.polarity})：「${shortQuote(c.quote)}」`),
    ];
    const flags = [
      `coverage=${coverage}`,
      claims.length === 1 || dim.single_source ? 'single_source=1，必须写“有测评提到”' : '',
      coverage === 'conflict' ? '有分歧，必须写双方' : '',
    ]
      .filter(Boolean)
      .join('，');
    lines.push(`   ${label}（评分${d.subscore.toFixed(1)}，${flags}）：${items.join('；')}`);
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
3. 标注「中」的说法只是中性描述，配置名词（中底材料、碳板、TPU）不等于性能好，不能当优点推荐；只有「正/负」说法才能作为理由；标注「评论补充(未核验·弱证据)」的句子只能写「有评论提到」，不得当作已核验结论；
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
      const claims = Object.values(page.dimensions).flatMap((d) => [
        ...d.claims,
        ...(d.raw_evidence ?? []),
      ]);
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