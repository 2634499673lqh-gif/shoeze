/** 工具调用式问答层（P11）：LLM 规划 → 调用确定性工具 → 基于工具结果回答，全程留 trace。
 *
 * 与 graph.ts 的关系：
 * - graph.ts 是「确定性状态机」：缺字段就追问，够了就过滤→召回→打分→自检，LLM 只改写追问措辞。
 * - 本文件是「工具调用循环」：把同一批确定性能力（检索/证据/对比/覆盖）注册成工具，
 *   由模型决定调用哪一个、调几次，再把工具结果写成回答；模型不直接产出鞋款或分数。
 *
 * 默认 MockToolDriver：零成本、确定性脚本（检索→证据→回答），用于单测与离线评估。
 * 配置 LLM_PROVIDER=deepseek + DEEPSEEK_API_KEY 后使用真实 function calling。
 */
import type { EngineProfile } from '@/lib/core/engine';
import { PREF_DIMS, type PrefDim } from '@/config/weights';
import { PREF_LABELS } from '@/lib/types';
import { evidenceFor, getShoe } from '@/lib/data/db';
import { loadWiki } from '@/lib/data/wiki';
import { recommendFromDb } from '@/lib/data/repo';
import { budgetAllow, budgetRecord } from '@/lib/server/llm-budget';
import { DeepSeekToolDriver } from '@/lib/providers/tool-driver';
import { extractProfile } from './tools';

export type ToolName = 'search_shoes' | 'get_evidence' | 'compare_shoes' | 'get_coverage';

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface PlannerTurn {
  content: string;
  toolCalls: ToolCallRequest[];
}

export type LoopMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCallRequest[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface ToolDriver {
  readonly name: string;
  plan(messages: LoopMessage[], tools: ToolSpec[]): Promise<PlannerTurn>;
}

export interface ToolSpec {
  type: 'function';
  function: {
    name: ToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface TraceStep {
  index: number;
  actor: 'planner' | 'tool' | 'final' | 'error';
  tool?: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  summary: string;
  latencyMs: number;
}

export interface Citation {
  shoeId: string;
  platform: string;
  author: string;
  url: string;
  snippet: string;
}

export interface LoopShoe {
  id: string;
  brand: string;
  model: string;
  priceLow: number;
  priceHigh: number;
  score: number;
  realEvidenceCount: number;
  realSourceCount: number;
  positionMatch: string;
}

export type StopReason = 'final' | 'max_steps' | 'budget' | 'error';

export interface ToolLoopResult {
  mode: 'mock' | 'live';
  answer: string;
  shoes: LoopShoe[];
  citations: Citation[];
  trace: TraceStep[];
  steps: number;
  stoppedReason: StopReason;
}

export interface ToolOutcome {
  ok: boolean;
  summary: string;
  content: string;
  citations: Citation[];
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'search_shoes',
      description:
        '按预算/场地/位置/体重/偏好检索鞋库，返回最多 5 双候选（含价格、适配度、真实证据数）。回答前必须先检索。',
      parameters: {
        type: 'object',
        properties: {
          budgetMax: { type: 'number', description: '预算上限（元），用户没给就不要猜' },
          court: { type: 'string', enum: ['室内', '室外', '混合'], description: '主要场地' },
          position: { type: 'string', enum: ['后卫', '锋线', '内线'], description: '位置' },
          weightKg: { type: 'number', description: '体重（公斤）' },
          prefs: {
            type: 'array',
            items: { type: 'string', enum: [...PREF_DIMS] },
            description: '特别在意的维度（英文 key），最多 4 个',
          },
          query: { type: 'string', description: '额外检索关键词，可省略' },
          limit: { type: 'number', description: '返回数量 1–5，默认 5' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_evidence',
      description:
        '取指定鞋款的真实来源摘录（平台/作者/原文链接；视频证据常为标题，专栏/识货为正文片段）。推荐理由必须引用这里的原文，不得编造。',
      parameters: {
        type: 'object',
        properties: {
          shoeIds: { type: 'array', items: { type: 'string' }, description: '1–4 个鞋 id' },
          perShoe: { type: 'number', description: '每双取几条，1–4，默认 2' },
        },
        required: ['shoeIds'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compare_shoes',
      description: '对比 2–3 双鞋的 10 维子分、价格与证据量，用于回答「A 和 B 怎么选」。',
      parameters: {
        type: 'object',
        properties: {
          shoeIds: { type: 'array', items: { type: 'string' }, description: '2–3 个鞋 id' },
        },
        required: ['shoeIds'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_coverage',
      description: '查看某双鞋 Wiki 页各维度的证据覆盖状态（known/weak/unknown/conflict），判断哪些维度不能下结论。',
      parameters: {
        type: 'object',
        properties: { shoeId: { type: 'string', description: '鞋 id' } },
        required: ['shoeId'],
      },
    },
  },
];

const REQUIRED: { key: 'budgetMax' | 'court' | 'position'; label: string }[] = [
  { key: 'budgetMax', label: '预算' },
  { key: 'court', label: '主要场地（室内/室外/混合）' },
  { key: 'position', label: '位置（后卫/锋线/内线）' },
];

const MAX_TOOL_CALLS_PER_TURN = 4;
const SNIPPET_MAX = 120;

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function asStringArray(v: unknown, max: number): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, max)
    : [];
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = asNumber(v);
  return n === undefined ? fallback : Math.min(max, Math.max(min, Math.round(n)));
}

function cleanSnippet(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX);
}

function isPrefDim(v: string): v is PrefDim {
  return (PREF_DIMS as readonly string[]).includes(v);
}

function normalizeDim(v: string): PrefDim | null {
  if (isPrefDim(v)) return v;
  const hit = Object.entries(PREF_LABELS).find(([, label]) => label === v)?.[0];
  return hit && isPrefDim(hit) ? hit : null;
}

function searchArgsFromProfile(p: Partial<EngineProfile>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  if (typeof p.budgetMax === 'number') args.budgetMax = p.budgetMax;
  if (p.court) args.court = p.court;
  if (p.position) args.position = p.position;
  if (typeof p.weight === 'number') args.weightKg = p.weight;
  if (p.prefs) args.prefs = Object.keys(p.prefs);
  args.limit = 5;
  return args;
}

async function runSearch(args: Record<string, unknown>): Promise<ToolOutcome> {
  const profile: EngineProfile = {};
  const budget = asNumber(args.budgetMax);
  if (budget !== undefined && budget >= 50 && budget <= 50_000) profile.budgetMax = Math.round(budget);
  const court = asString(args.court);
  if (court && ['室内', '室外', '混合'].includes(court)) profile.court = court;
  const position = asString(args.position);
  if (position && ['后卫', '锋线', '内线'].includes(position)) profile.position = position;
  const weight = asNumber(args.weightKg);
  if (weight !== undefined && weight >= 30 && weight <= 200) profile.weight = weight;

  const prefs: Partial<Record<PrefDim, number>> = {};
  for (const raw of asStringArray(args.prefs, 6)) {
    const dim = normalizeDim(raw);
    if (dim) prefs[dim] = 5;
  }
  if (Object.keys(prefs).length > 0) {
    profile.prefs = prefs;
    profile.keywords = Object.keys(prefs).map((d) => PREF_LABELS[d as PrefDim]);
  }

  const query = asString(args.query)?.slice(0, 120);
  const limit = clampInt(args.limit, 1, 5, 5);
  const result = await recommendFromDb(profile, limit, query);
  const shoes = result.top.map((s) => ({
    id: s.id,
    brand: s.brand,
    model: s.model,
    priceLow: s.price_low,
    priceHigh: s.price_high,
    score: Math.round(s.fit.total * 10) / 10,
    positionMatch: s.positionMatch ?? 'unknown',
    realEvidenceCount: s.real_evidence_count ?? 0,
    realSourceCount: s.real_source_count ?? 0,
    signalDimCount: s.signal_dim_count ?? 0,
    dims: s.fit.dims
      .filter((d) => (s.dim_signals?.[d.dim] ?? 0) > 0)
      .map((d) => `${d.dim}:${d.subscore.toFixed(1)}`),
  }));
  const content = JSON.stringify({
    ok: true,
    shoes,
    candidates: result.candidates,
    rejected: result.rejected.length,
    note: shoes.length === 0 ? '没有候选，可提示用户放宽预算/场地' : undefined,
  });
  return {
    ok: true,
    summary: `检索到 ${shoes.length} 双候选（候选 ${result.candidates} / 排除 ${result.rejected.length}）`,
    content,
    citations: [],
  };
}

async function runEvidence(args: Record<string, unknown>): Promise<ToolOutcome> {
  const ids = asStringArray(args.shoeIds, 4);
  if (ids.length === 0) {
    return { ok: false, summary: '缺少 shoeIds', content: JSON.stringify({ ok: false, error: 'shoeIds 必填（1–4 个）' }), citations: [] };
  }
  const perShoe = clampInt(args.perShoe, 1, 4, 2);
  const citations: Citation[] = [];
  const known: unknown[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const shoe = getShoe(id);
    if (!shoe) {
      missing.push(id);
      continue;
    }
    const rows = evidenceFor(id, perShoe * 3).slice(0, perShoe);
    const evidence = rows.map((e) => {
      const snippet = cleanSnippet(e.snippet);
      if (!e.mock) {
        citations.push({
          shoeId: id,
          platform: e.platform,
          author: e.author || '匿名',
          url: e.url,
          snippet,
        });
      }
      return {
        platform: e.platform,
        author: e.author || '匿名',
        url: e.url,
        snippet,
        mock: Boolean(e.mock),
        asr: Boolean(e.asr),
      };
    });
    known.push({ id, brand: shoe.brand, model: shoe.model, evidence });
  }
  if (known.length === 0) {
    return {
      ok: false,
      summary: `未找到鞋款：${missing.join(',')}`,
      content: JSON.stringify({ ok: false, error: '未找到这些鞋 id', missing }),
      citations: [],
    };
  }
  const real = citations.length;
  const content = JSON.stringify({ ok: true, shoes: known, missing, note: 'mock=true 为占位证据，不得当真实测评引用' });
  return {
    ok: true,
    summary: `${known.length} 双 / 真实证据 ${real} 条${missing.length ? `（缺失 ${missing.length}）` : ''}`,
    content,
    citations,
  };
}

async function runCompare(args: Record<string, unknown>): Promise<ToolOutcome> {
  const ids = asStringArray(args.shoeIds, 3);
  if (ids.length < 2) {
    return { ok: false, summary: '对比至少需要 2 双', content: JSON.stringify({ ok: false, error: 'shoeIds 需要 2–3 个' }), citations: [] };
  }
  const shoes: unknown[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const shoe = getShoe(id);
    if (!shoe) {
      missing.push(id);
      continue;
    }
    const dims: Record<string, number> = {};
    for (const d of PREF_DIMS) dims[d] = Math.round((shoe.subscores[d] ?? 5) * 10) / 10;
    shoes.push({
      id,
      brand: shoe.brand,
      model: shoe.model,
      priceLow: shoe.price_low,
      priceHigh: shoe.price_high,
      scoreMethod: shoe.score_method ?? 'rule',
      realEvidenceCount: shoe.real_evidence_count ?? 0,
      realSourceCount: shoe.real_source_count ?? 0,
      dims,
    });
  }
  if (shoes.length < 2) {
    return {
      ok: false,
      summary: `可对比的鞋不足 2 双（缺失 ${missing.join(',')}）`,
      content: JSON.stringify({ ok: false, error: '可对比的鞋不足 2 双', missing }),
      citations: [],
    };
  }
  return {
    ok: true,
    summary: `对比 ${shoes.length} 双${missing.length ? `（缺失 ${missing.length}）` : ''}`,
    content: JSON.stringify({ ok: true, shoes, missing }),
    citations: [],
  };
}

async function runCoverage(args: Record<string, unknown>): Promise<ToolOutcome> {
  const id = asString(args.shoeId);
  if (!id) {
    return { ok: false, summary: '缺少 shoeId', content: JSON.stringify({ ok: false, error: 'shoeId 必填' }), citations: [] };
  }
  const page = loadWiki(id);
  if (!page) {
    return {
      ok: false,
      summary: `${id} 暂无 Wiki 页`,
      content: JSON.stringify({ ok: false, error: '暂无 Wiki 页，不能用覆盖状态下结论', shoeId: id }),
      citations: [],
    };
  }
  const dims = Object.entries(page.dimensions).map(([dim, d]) => ({
    dim,
    coverage: d.coverage ?? 'unknown',
    claims: d.claims.length,
    authors: d.authors ?? 0,
    singleSource: Boolean(d.single_source),
  }));
  return {
    ok: true,
    summary: `覆盖 ${dims.length} 维（known ${dims.filter((d) => d.coverage === 'known').length}）`,
    content: JSON.stringify({ ok: true, shoeId: id, status: page.status, dims }),
    citations: [],
  };
}

/** 执行单个工具：参数做边界校验，异常一律转成 ok=false，不让模型看到堆栈。 */
export async function executeTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  try {
    switch (name) {
      case 'search_shoes':
        return await runSearch(asRecord(args));
      case 'get_evidence':
        return await runEvidence(asRecord(args));
      case 'compare_shoes':
        return await runCompare(asRecord(args));
      case 'get_coverage':
        return await runCoverage(asRecord(args));
      default:
        return {
          ok: false,
          summary: `未知工具 ${name}`,
          content: JSON.stringify({ ok: false, error: `未知工具：${name}` }),
          citations: [],
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      summary: `工具失败：${message.slice(0, 80)}`,
      content: JSON.stringify({ ok: false, error: message.slice(0, 200) }),
      citations: [],
    };
  }
}

interface PayloadShoe {
  id?: string;
  brand?: string;
  model?: string;
  priceLow?: number;
  priceHigh?: number;
  score?: number;
  realEvidenceCount?: number;
  realSourceCount?: number;
  positionMatch?: string;
  evidence?: unknown[];
}

function parsePayload(content: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(content));
  } catch {
    return {};
  }
}

function payloadShoes(payload: Record<string, unknown>): PayloadShoe[] {
  const rows = payload.shoes;
  return Array.isArray(rows) ? (rows.filter((r) => r && typeof r === 'object') as PayloadShoe[]) : [];
}

/** 确定性回答草稿：只在 Mock 驱动或 LLM 失败时使用，保证 demo 不因无 key 而空转。 */
function composeAnswer(searchContent: string, evidenceContent: string | null): string {
  const search = parsePayload(searchContent);
  const shoes = payloadShoes(search);
  if (shoes.length === 0) {
    return '按当前预算和场地条件没有找到合适的鞋。可以适当放宽预算，或改成室内外混合场地再试一次。';
  }
  const evidence = evidenceContent ? payloadShoes(parsePayload(evidenceContent)) : [];
  const parts = shoes.slice(0, 3).map((s, i) => {
    const row = evidence.find((e) => e.id === s.id);
    const list = Array.isArray(row?.evidence) ? row.evidence : [];
    const first = list.find((e) => e && typeof e === 'object' && !(e as { mock?: boolean }).mock) as
      | { snippet?: string }
      | undefined;
    const cite = first?.snippet ? `，来源提到「${cleanSnippet(first.snippet).slice(0, 40)}」` : '';
    return `${i + 1}) ${s.brand ?? ''}${s.model ?? ''}（¥${s.priceLow ?? '?'}–${s.priceHigh ?? '?'}，适配度 ${s.score ?? '?'}${cite}）`;
  });
  return `按你的条件筛选后，优先看这 ${parts.length} 双：${parts.join('；')}。`;
}

function lastSearchContent(messages: LoopMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'tool' && m.name === 'search_shoes') return m.content;
  }
  return null;
}

function lastEvidenceContent(messages: LoopMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'tool' && m.name === 'get_evidence') return m.content;
  }
  return null;
}

/** Mock 规划器：确定性脚本（检索 → 证据 → 回答），用于零成本测试/评估。 */
export class MockToolDriver implements ToolDriver {
  readonly name = 'mock';

  async plan(messages: LoopMessage[]): Promise<PlannerTurn> {
    const toolMessages = messages.filter((m) => m.role === 'tool');
    if (toolMessages.length === 0) {
      const user = messages.find((m) => m.role === 'user')?.content ?? '';
      const profile = extractProfile(user);
      const missing = REQUIRED.find((r) => profile[r.key] === undefined);
      if (missing) {
        return {
          content: `为了更准确地推荐，先确认一下：你的${missing.label}大概是？`,
          toolCalls: [],
        };
      }
      return {
        content: '先按预算、场地和位置检索候选鞋。',
        toolCalls: [{ id: 'call_search', name: 'search_shoes', args: searchArgsFromProfile(profile) }],
      };
    }
    if (toolMessages.length === 1) {
      const payload = parsePayload(toolMessages[0].content);
      const ids = payloadShoes(payload)
        .map((s) => s.id)
        .filter((id): id is string => typeof id === 'string')
        .slice(0, 3);
      if (ids.length === 0) {
        return { content: composeAnswer(toolMessages[0].content, null), toolCalls: [] };
      }
      return {
        content: '再看这几双的真实测评证据。',
        toolCalls: [{ id: 'call_evidence', name: 'get_evidence', args: { shoeIds: ids, perShoe: 2 } }],
      };
    }
    return {
      content: composeAnswer(lastSearchContent(messages) ?? '{}', lastEvidenceContent(messages)),
      toolCalls: [],
    };
  }
}

function defaultDriver(): ToolDriver {
  if (process.env.LLM_PROVIDER === 'deepseek' && (process.env.DEEPSEEK_API_KEY ?? '').trim()) {
    return new DeepSeekToolDriver();
  }
  return new MockToolDriver();
}

const SYSTEM_PROMPT = `你是 ShoeZe 选鞋助手。你可以调用工具：search_shoes（检索候选）、get_evidence（真实测评证据）、compare_shoes（横向对比）、get_coverage（维度证据覆盖）。
硬性规则：
1. 回答前必须先调用 search_shoes；不得凭记忆编造鞋款、价格、分数。
2. 推荐理由必须引用 get_evidence 返回的原文摘录，并注明平台；mock=true 的证据不得当真实测评。
3. 预算/场地/位置缺失时，先追问最关键的 1 个问题，不要猜。
4. 证据不足（coverage=unknown/weak）时直说，不要补全。
5. 中文回答，≤220 字，给出 1–3 双具体型号 + 一句理由 + 一句适用提醒。
只输出面向用户的话，不要输出工具调用过程。`;

export interface ToolLoopOptions {
  driver?: ToolDriver;
  maxSteps?: number;
}

/** 工具调用循环：最多 maxSteps 轮规划，每轮最多 4 个工具调用；超限/失败回退确定性回答。 */
export async function runToolLoop(input: string, opts: ToolLoopOptions = {}): Promise<ToolLoopResult> {
  const driver = opts.driver ?? defaultDriver();
  const mode: 'mock' | 'live' = driver.name === 'mock' ? 'mock' : 'live';
  const maxSteps = Math.min(5, Math.max(1, opts.maxSteps ?? 3));
  const messages: LoopMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: input },
  ];
  const trace: TraceStep[] = [];
  const citations: Citation[] = [];
  let shoes: LoopShoe[] = [];
  let steps = 0;
  let searched = false;

  const fallback = async (reason: StopReason): Promise<ToolLoopResult> => {
    const profile = extractProfile(input);
    const tSearch = performance.now();
    const search = await executeTool('search_shoes', searchArgsFromProfile(profile));
    trace.push({
      index: trace.length,
      actor: 'tool',
      tool: 'search_shoes',
      ok: search.ok,
      summary: `回退检索：${search.summary}`,
      latencyMs: Math.round(performance.now() - tSearch),
    });
    const searchPayload = parsePayload(search.content);
    const ids = payloadShoes(searchPayload)
      .map((s) => s.id)
      .filter((id): id is string => typeof id === 'string')
      .slice(0, 3);
    let evidence: ToolOutcome | null = null;
    if (ids.length) {
      const tEvidence = performance.now();
      evidence = await executeTool('get_evidence', { shoeIds: ids, perShoe: 2 });
      trace.push({
        index: trace.length,
        actor: 'tool',
        tool: 'get_evidence',
        ok: evidence.ok,
        summary: `回退证据：${evidence.summary}`,
        latencyMs: Math.round(performance.now() - tEvidence),
      });
    }
    return {
      mode,
      answer: composeAnswer(search.content, evidence?.content ?? null),
      shoes: mapShoes(searchPayload),
      citations: evidence?.citations ?? [],
      trace,
      steps,
      stoppedReason: reason,
    };
  };

  for (let i = 0; i < maxSteps; i++) {
    if (mode === 'live') {
      if (!budgetAllow()) {
        trace.push({ index: trace.length, actor: 'error', summary: 'LLM 日调用额度用尽，回退确定性回答', latencyMs: 0 });
        return fallback('budget');
      }
      budgetRecord();
    }
    const t0 = performance.now();
    let turn: PlannerTurn;
    try {
      turn = await driver.plan(messages, TOOL_SPECS);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      trace.push({
        index: trace.length,
        actor: 'error',
        summary: `规划失败：${message.slice(0, 100)}`,
        latencyMs: Math.round(performance.now() - t0),
      });
      return fallback('error');
    }
    steps++;
    const planned = (turn.toolCalls ?? []).slice(0, MAX_TOOL_CALLS_PER_TURN);
    trace.push({
      index: trace.length,
      actor: 'planner',
      summary: planned.length
        ? `计划调用 ${planned.map((c) => c.name).join(' + ')}`
        : `给出最终回答（${turn.content.length} 字）`,
      latencyMs: Math.round(performance.now() - t0),
    });
    if (planned.length === 0) {
      // 护栏：字段齐全却一次检索都没做就回答，视为跑飞，回退确定性链路。
      const profile = extractProfile(input);
      const hasRequired = REQUIRED.every((r) => profile[r.key] !== undefined);
      const asksClarify = /(预算|场地|位置).{0,8}[？?]|先确认一下/.test(turn.content);
      if (shoes.length === 0 && !searched && hasRequired && !asksClarify) {
        trace.push({
          index: trace.length,
          actor: 'error',
          summary: '未检索直接回答，回退确定性检索',
          latencyMs: 0,
        });
        return fallback('error');
      }
      trace.push({ index: trace.length, actor: 'final', summary: '输出回答', latencyMs: 0 });
      return {
        mode,
        answer: turn.content.trim() || composeAnswer(lastSearchContent(messages) ?? '{}', lastEvidenceContent(messages)),
        shoes,
        citations,
        trace,
        steps,
        stoppedReason: 'final',
      };
    }
    messages.push({ role: 'assistant', content: turn.content, toolCalls: planned });
    for (const call of planned) {
      const tTool = performance.now();
      const outcome = await executeTool(call.name, asRecord(call.args));
      trace.push({
        index: trace.length,
        actor: 'tool',
        tool: call.name,
        args: call.args,
        ok: outcome.ok,
        summary: outcome.summary,
        latencyMs: Math.round(performance.now() - tTool),
      });
      for (const c of outcome.citations) {
        if (!citations.some((x) => x.url === c.url && x.shoeId === c.shoeId)) citations.push(c);
      }
      if (call.name === 'search_shoes') {
        searched = true;
        if (outcome.ok) {
          const mapped = mapShoes(parsePayload(outcome.content));
          if (mapped.length > 0) shoes = mapped;
        }
      }
      messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: outcome.content });
    }
  }

  trace.push({ index: trace.length, actor: 'error', summary: `达到最大轮数 ${maxSteps}，回退确定性回答`, latencyMs: 0 });
  return fallback('max_steps');
}

function mapShoes(payload: Record<string, unknown>): LoopShoe[] {
  return payloadShoes(payload)
    .filter((s): s is PayloadShoe & { id: string; brand: string; model: string } =>
      typeof s.id === 'string' && typeof s.brand === 'string' && typeof s.model === 'string'
    )
    .map((s) => ({
      id: s.id,
      brand: s.brand,
      model: s.model,
      priceLow: typeof s.priceLow === 'number' ? s.priceLow : 0,
      priceHigh: typeof s.priceHigh === 'number' ? s.priceHigh : 0,
      score: typeof s.score === 'number' ? s.score : 0,
      realEvidenceCount: typeof s.realEvidenceCount === 'number' ? s.realEvidenceCount : 0,
      realSourceCount: typeof s.realSourceCount === 'number' ? s.realSourceCount : 0,
      positionMatch: typeof s.positionMatch === 'string' ? s.positionMatch : 'unknown',
    }));
}
