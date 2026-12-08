import { NextRequest, NextResponse } from 'next/server';
import { getShoe, evidenceFor } from '@/lib/data/db';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const shoe = getShoe(id);
  if (!shoe) {
    return NextResponse.json({ error: '鞋款不存在' }, { status: 404 });
  }
  const evidence = evidenceFor(id, 50).map((e) => ({
    ...e,
    dimensions: JSON.parse(e.dimensions) as string[],
    mock: Boolean(e.mock),
    asr: Boolean(e.asr),
  }));
  return NextResponse.json({ shoe, evidence });
}