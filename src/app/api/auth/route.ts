/** 浏览器解锁：POST {token} 换取 HttpOnly 会话 Cookie；DELETE 退出。 */
import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  authRequired,
  cookieValueFor,
  hasSession,
} from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  return NextResponse.json({ required: authRequired(), authed: hasSession(req.headers) });
}

export async function POST(req: NextRequest) {
  if (!authRequired()) {
    return NextResponse.json({ ok: true, required: false });
  }
  let token = '';
  try {
    const body = (await req.json()) as { token?: unknown };
    token = typeof body.token === 'string' ? body.token.slice(0, 200) : '';
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const value = cookieValueFor(token);
  if (!value) {
    return NextResponse.json({ error: '访问令牌不正确' }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true, required: true });
  res.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
}
