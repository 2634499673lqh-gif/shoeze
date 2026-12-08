import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  SESSION_COOKIE,
  authRequired,
  checkApiAuth,
  cookieValueFor,
  hasSession,
} from '../src/lib/server/auth';

const ENV = 'SHOOZE_API_TOKEN';
const TOKEN = 'test-token-123';
const DIGEST = createHash('sha256').update(TOKEN).digest('hex');

function withToken<T>(fn: () => T): T {
  const prev = process.env[ENV];
  process.env[ENV] = TOKEN;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[ENV];
    else process.env[ENV] = prev;
  }
}

test('未配置 token：保持本地/单机放行', () => {
  const prev = process.env[ENV];
  delete process.env[ENV];
  try {
    assert.equal(authRequired(), false);
    assert.equal(checkApiAuth(new Headers()).ok, true);
  } finally {
    if (prev !== undefined) process.env[ENV] = prev;
  }
});

test('配置 token 后：无凭证 401，正确 Bearer 通过', () => {
  withToken(() => {
    assert.equal(authRequired(), true);
    const denied = checkApiAuth(new Headers());
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.status, 401);

    const ok = checkApiAuth(new Headers({ authorization: `Bearer ${TOKEN}` }));
    assert.equal(ok.ok, true);
    // scheme 大小写不敏感
    assert.equal(checkApiAuth(new Headers({ authorization: `bearer ${TOKEN}` })).ok, true);
  });
});

test('配置 token 后：错误 Bearer / 长度不同 token 都拒绝', () => {
  withToken(() => {
    assert.equal(checkApiAuth(new Headers({ authorization: 'Bearer wrong' })).ok, false);
    assert.equal(checkApiAuth(new Headers({ authorization: `Bearer ${TOKEN}x` })).ok, false);
    assert.equal(checkApiAuth(new Headers({ authorization: TOKEN })).ok, false);
  });
});

test('Cookie 会话：只接受 sha256(token)，原始 token 不作数', () => {
  withToken(() => {
    assert.equal(checkApiAuth(new Headers({ cookie: `${SESSION_COOKIE}=${DIGEST}` })).ok, true);
    assert.equal(checkApiAuth(new Headers({ cookie: `${SESSION_COOKIE}=${TOKEN}` })).ok, false);
    assert.equal(checkApiAuth(new Headers({ cookie: `other=x; ${SESSION_COOKIE}=${DIGEST}` })).ok, true);
    assert.equal(hasSession(new Headers({ cookie: `${SESSION_COOKIE}=${DIGEST}` })), true);
    assert.equal(hasSession(new Headers()), false);
  });
});

test('解锁：cookieValueFor 仅对正确 token 返回哈希', () => {
  withToken(() => {
    assert.equal(cookieValueFor(TOKEN), DIGEST);
    assert.equal(cookieValueFor(' wrong '), null);
  });
  const prev = process.env[ENV];
  delete process.env[ENV];
  try {
    assert.equal(cookieValueFor(TOKEN), null);
  } finally {
    if (prev !== undefined) process.env[ENV] = prev;
  }
});
