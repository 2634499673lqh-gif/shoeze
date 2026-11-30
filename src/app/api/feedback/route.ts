import { NextRequest, NextResponse } from 'next/server';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json()) as { verdict?: string; reason?: string; shoeIds?: string[] };
  if (body.verdict !== 'up' && body.verdict !== 'down') {
    return NextResponse.json({ error: 'verdict 必须为 up/down' }, { status: 400 });
  }
  const record = {
    at: new Date().toISOString(),
    verdict: body.verdict,
    reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : '',
    shoeIds: Array.isArray(body.shoeIds) ? body.shoeIds.slice(0, 10) : [],
  };
  const dir = path.join(process.cwd(), 'data');
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, 'feedback.jsonl'), JSON.stringify(record) + '\n');
  return NextResponse.json({ ok: true });
}