import { NextRequest, NextResponse } from 'next/server';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    verdict?: string;
    reason?: string;
    shoeIds?: string[];
    adjustment?: { type?: unknown; shoeId?: unknown; profilePatch?: unknown };
  };
  if (body.verdict !== 'up' && body.verdict !== 'down' && body.verdict !== 'adjust') {
    return NextResponse.json({ error: 'verdict 必须为 up/down/adjust' }, { status: 400 });
  }
  const record = {
    at: new Date().toISOString(),
    verdict: body.verdict,
    reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : '',
    shoeIds: Array.isArray(body.shoeIds) ? body.shoeIds.slice(0, 10) : [],
    adjustment: body.adjustment
      ? {
          type: typeof body.adjustment.type === 'string' ? body.adjustment.type.slice(0, 40) : '',
          shoeId: typeof body.adjustment.shoeId === 'string' ? body.adjustment.shoeId.slice(0, 40) : '',
          profilePatch:
            body.adjustment.profilePatch && typeof body.adjustment.profilePatch === 'object'
              ? body.adjustment.profilePatch
              : undefined,
        }
      : undefined,
  };
  const dir = path.join(process.cwd(), 'data');
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, 'feedback.jsonl'), JSON.stringify(record) + '\n');
  return NextResponse.json({ ok: true });
}