import { NextRequest, NextResponse } from 'next/server';
import { runAgent } from '@/lib/agent/graph';
import { explainTop } from '@/lib/agent/explain';
import { guard, putCache } from '@/lib/server/guard';
import { checkApiAuth } from '@/lib/server/auth';

export const runtime = 'nodejs';

const MAX_BODY = 20_000;
const MAX_PREV = 4_000;

export async function POST(req: NextRequest) {
  const auth = checkApiAuth(req.headers);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason }, { status: auth.status });
  }
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) {
    return NextResponse.json({ error: '请求体过大' }, { status: 413 });
  }
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ error: '无法读取请求体' }, { status: 400 });
  }
  if (raw.length > MAX_BODY) {
    return NextResponse.json({ error: '请求体过大' }, { status: 413 });
  }
  let body: { input?: unknown; prev?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: '请求体必须为对象' }, { status: 400 });
  }
  if (typeof body.input !== 'string' || !body.input || body.input.length > 500) {
    return NextResponse.json({ error: 'input 必填且不超过 500 字' }, { status: 400 });
  }
  if (body.prev !== undefined) {
    const prev = body.prev;
    if (!prev || typeof prev !== 'object' || Array.isArray(prev)) {
      return NextResponse.json({ error: 'prev 必须为对象' }, { status: 400 });
    }
    if (JSON.stringify(prev).length > MAX_PREV) {
      return NextResponse.json({ error: 'prev 过大' }, { status: 400 });
    }
    const p = prev as { profile?: unknown; clarifyCount?: unknown };
    if (p.profile !== undefined && (!p.profile || typeof p.profile !== 'object' || Array.isArray(p.profile))) {
      return NextResponse.json({ error: 'prev.profile 必须为对象' }, { status: 400 });
    }
    if (
      p.clarifyCount !== undefined &&
      (!Number.isInteger(p.clarifyCount) || (p.clarifyCount as number) < 0 || (p.clarifyCount as number) > 10)
    ) {
      return NextResponse.json({ error: 'prev.clarifyCount 必须为 0–10 的整数' }, { status: 400 });
    }
  }
  const input = body.input;
  const prev = body.prev as { profile?: object; clarifyCount?: number } | undefined;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const cacheKey = JSON.stringify([input, prev?.profile ?? {}, prev?.clarifyCount ?? 0]);
  const g = guard(ip, cacheKey);
  if (!g.ok) {
    return NextResponse.json({ error: g.reason }, { status: g.status });
  }
  if (g.cached) {
    return NextResponse.json(g.cached, { headers: { 'x-cache': 'HIT' } });
  }
  const state = await runAgent(input, prev);
  const top = state.result?.top ?? [];
  const explain =
    state.phase === 'done' && top.length
      ? await explainTop(state.profile as Parameters<typeof explainTop>[0], top)
      : { reasons: {} as Record<string, string>, source: 'template' as const };
  const payload = {
    phase: state.phase,
    question: state.question,
    profile: state.profile,
    clarifyCount: state.clarifyCount,
    issues: state.issues,
    reasonSource: explain.source,
    top: top.map((s) => ({
      id: s.id,
      brand: s.brand,
      model: s.model,
      priceLow: s.price_low,
      priceHigh: s.price_high,
      score: s.fit.total,
      dims: s.fit.dims,
      recallHits: s.recallHits,
      evidenceCount: s.evidence_count,
      realEvidenceCount: s.real_evidence_count ?? 0,
      realSourceCount: s.real_source_count ?? 0,
      signalDimCount: s.signal_dim_count ?? 0,
      dimSignals: s.dim_signals ?? {},
      positionTags: s.position_tags ?? [],
      positionMatch: s.positionMatch ?? 'unknown',
      positionBoost: s.positionBoost ?? 0,
      reason: explain.reasons[s.id],
    })),
    rejectedCount: state.result?.rejected.length ?? 0,
    candidateCount: state.result?.candidates ?? 0,
    totalShoes: (state.result?.candidates ?? 0) + (state.result?.rejected.length ?? 0),
  };
  putCache(cacheKey, payload);
  return NextResponse.json(payload);
}