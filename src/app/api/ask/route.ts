import { NextRequest, NextResponse } from 'next/server';
import { runToolLoop } from '@/lib/agent/tool-loop';
import { guard, putCache } from '@/lib/server/guard';
import { checkApiAuth } from '@/lib/server/auth';

export const runtime = 'nodejs';

const MAX_BODY = 8_000;
const MAX_INPUT = 300;

/** 工具调用式问答：模型规划 → 确定性工具 → 带证据回答 + 可选 trace。 */
export async function POST(req: NextRequest) {
  const auth = checkApiAuth(req.headers);
  if (!auth.ok) return NextResponse.json({ error: auth.reason }, { status: auth.status });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) {
    return NextResponse.json({ error: '请求体过大' }, { status: 413 });
  }
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ error: '无法读取请求体' }, { status: 400 });
  }
  if (raw.length > MAX_BODY) return NextResponse.json({ error: '请求体过大' }, { status: 413 });

  let body: { input?: unknown; trace?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: '请求体必须为对象' }, { status: 400 });
  }
  if (typeof body.input !== 'string' || !body.input.trim() || body.input.length > MAX_INPUT) {
    return NextResponse.json({ error: `input 必填且不超过 ${MAX_INPUT} 字` }, { status: 400 });
  }
  if (body.trace !== undefined && typeof body.trace !== 'boolean') {
    return NextResponse.json({ error: 'trace 必须为布尔值' }, { status: 400 });
  }

  const input = body.input.trim();
  const wantTrace = body.trace === true;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const cacheKey = JSON.stringify(['ask', input, wantTrace]);
  const g = guard(ip, cacheKey);
  if (!g.ok) return NextResponse.json({ error: g.reason }, { status: g.status });
  if (g.cached) return NextResponse.json(g.cached, { headers: { 'x-cache': 'HIT' } });

  const result = await runToolLoop(input, { maxSteps: 3 });
  const payload = {
    mode: result.mode,
    answer: result.answer,
    shoes: result.shoes,
    citations: result.citations,
    steps: result.steps,
    stoppedReason: result.stoppedReason,
    ...(wantTrace ? { trace: result.trace } : {}),
  };
  putCache(cacheKey, payload);
  return NextResponse.json(payload);
}
