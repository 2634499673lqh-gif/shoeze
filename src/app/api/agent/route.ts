import { NextRequest, NextResponse } from 'next/server';
import { runAgent } from '@/lib/agent/graph';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { input?: string; prev?: { profile?: object; clarifyCount?: number } };
  if (!body.input || typeof body.input !== 'string' || body.input.length > 500) {
    return NextResponse.json({ error: 'input 必填且不超过 500 字' }, { status: 400 });
  }
  const state = await runAgent(body.input, body.prev);
  return NextResponse.json({
    phase: state.phase,
    question: state.question,
    profile: state.profile,
    clarifyCount: state.clarifyCount,
    issues: state.issues,
    top: state.result?.top.map((s) => ({
      id: s.id,
      brand: s.brand,
      model: s.model,
      priceLow: s.price_low,
      priceHigh: s.price_high,
      score: s.fit.total,
      dims: s.fit.dims,
      recallHits: s.recallHits,
      evidenceCount: s.evidence_count,
    })) ?? [],
    rejectedCount: state.result?.rejected.length ?? 0,
  });
}