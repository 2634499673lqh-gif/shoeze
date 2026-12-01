import { NextRequest, NextResponse } from 'next/server';
import { runAgent } from '@/lib/agent/graph';
import { explainTop } from '@/lib/agent/explain';
import { guard, putCache } from '@/lib/server/guard';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { input?: string; prev?: { profile?: object; clarifyCount?: number } };
  if (!body.input || typeof body.input !== 'string' || body.input.length > 500) {
    return NextResponse.json({ error: 'input 必填且不超过 500 字' }, { status: 400 });
  }
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const cacheKey = JSON.stringify([body.input, body.prev?.profile ?? {}, body.prev?.clarifyCount ?? 0]);
  const g = guard(ip, cacheKey);
  if (!g.ok) {
    return NextResponse.json({ error: g.reason }, { status: g.status });
  }
  if (g.cached) {
    return NextResponse.json(g.cached, { headers: { 'x-cache': 'HIT' } });
  }
  const state = await runAgent(body.input, body.prev);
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
      reason: explain.reasons[s.id],
    })),
    rejectedCount: state.result?.rejected.length ?? 0,
    candidateCount: state.result?.candidates ?? 0,
    totalShoes: (state.result?.candidates ?? 0) + (state.result?.rejected.length ?? 0),
  };
  putCache(cacheKey, payload);
  return NextResponse.json(payload);
}