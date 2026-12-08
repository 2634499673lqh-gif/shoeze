import { NextRequest, NextResponse } from 'next/server';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { checkApiAuth } from '@/lib/server/auth';

export const runtime = 'nodejs';

const MAX_BODY = 16_000;
const MAX_PATCH = 1_200;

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
  let body: {
    verdict?: unknown;
    reason?: unknown;
    shoeIds?: unknown;
    adjustment?: { type?: unknown; shoeId?: unknown; profilePatch?: unknown };
  };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: '请求体必须为对象' }, { status: 400 });
  }
  if (body.verdict !== 'up' && body.verdict !== 'down' && body.verdict !== 'adjust') {
    return NextResponse.json({ error: 'verdict 必须为 up/down/adjust' }, { status: 400 });
  }
  const shoeIds = Array.isArray(body.shoeIds)
    ? body.shoeIds.filter((v): v is string => typeof v === 'string').slice(0, 10).map((v) => v.slice(0, 64))
    : [];
  const adjustment = body.adjustment;
  let profilePatch: unknown;
  if (adjustment && typeof adjustment === 'object' && !Array.isArray(adjustment)) {
    const patch = adjustment.profilePatch;
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      // 落盘前限长：防止任意大对象撑爆日志（正常画像 patch < 500 字节）。
      if (JSON.stringify(patch).length <= MAX_PATCH) profilePatch = patch;
    }
  }
  const record = {
    at: new Date().toISOString(),
    verdict: body.verdict,
    reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : '',
    shoeIds,
    adjustment:
      adjustment && typeof adjustment === 'object' && !Array.isArray(adjustment)
        ? {
            type: typeof adjustment.type === 'string' ? adjustment.type.slice(0, 40) : '',
            shoeId: typeof adjustment.shoeId === 'string' ? adjustment.shoeId.slice(0, 64) : '',
            profilePatch,
          }
        : undefined,
  };
  try {
    const dir = path.join(process.cwd(), 'data');
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, 'feedback.jsonl'), JSON.stringify(record) + '\n');
  } catch {
    return NextResponse.json({ error: '反馈暂存不可用，请稍后再试' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
