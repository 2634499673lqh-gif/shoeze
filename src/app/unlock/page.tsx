'use client';

import { useEffect, useState } from 'react';

/** 部署者设置了 SHOOZE_API_TOKEN 时，浏览器用此页换取 HttpOnly 会话 Cookie。 */
export default function UnlockPage() {
  const [token, setToken] = useState('');
  const [required, setRequired] = useState<boolean | null>(null);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/auth')
      .then((r) => r.json())
      .then((d: { required?: boolean; authed?: boolean }) => {
        setRequired(Boolean(d.required));
        setAuthed(Boolean(d.authed));
      })
      .catch(() => setRequired(null));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; required?: boolean };
      if (!res.ok) throw new Error(data.error ?? `解锁失败 ${res.status}`);
      if (data.required === false) {
        window.location.href = '/';
        return;
      }
      window.location.href = '/';
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="pointer-events-none absolute inset-0 grid-bg" />
      <main className="relative mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="rounded-2xl border border-line bg-panel p-6">
          <div className="text-sm font-semibold">ShoeZe · 解锁</div>
          <p className="mt-2 text-xs leading-relaxed text-fog">
            该部署启用了 API 访问令牌。输入部署者提供的 token 后，本次浏览器会话（12 小时）即可正常使用。
          </p>
          {required === false ? (
            <p className="mt-4 text-sm text-accent">当前未启用令牌，直接返回首页即可。</p>
          ) : (
            <form className="mt-4 space-y-3" onSubmit={submit}>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="SHOOZE_API_TOKEN"
                autoComplete="current-password"
                className="w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={loading || !token.trim()}
                className="w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink disabled:opacity-40"
              >
                {loading ? '校验中…' : '解锁'}
              </button>
            </form>
          )}
          {authed ? <p className="mt-3 text-xs text-accent">当前浏览器已解锁。</p> : null}
          {error ? <p className="mt-3 text-xs text-red-400">{error}</p> : null}
          <a className="mt-4 inline-block text-xs text-fog underline" href="/">
            返回首页
          </a>
        </div>
      </main>
    </div>
  );
}
