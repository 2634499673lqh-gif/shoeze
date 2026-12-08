"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Chip, Radar, ScoreRing, shoeImage } from "@/components/ui";
import { RADAR_KEYS, type Prefs } from "@/lib/types";
import { sourceTrust } from "@/config/source-trust";

interface Evidence {
  id: string;
  platform: string;
  url: string;
  author: string;
  published_at: string;
  snippet: string;
  dimensions: string[];
  sentiment: string;
  mock: boolean;
  /** 该来源正文含 B 站视频 ASR 机器转写（作者口播，可能有同音错字）。 */
  asr?: boolean;
}

interface Detail {
  shoe: {
    id: string;
    brand: string;
    model: string;
    price_low: number;
    price_high: number;
    status?: string;
    subscores: Record<string, number>;
    score_method?: string;
    evidence_count: number;
    real_evidence_count?: number;
    real_source_count?: number;
    dim_signals?: Record<string, number>;
    signal_dim_count?: number;
    position_tags?: string[];
  };
  evidence: Evidence[];
}

const DIM_LABELS: Record<string, string> = {
  cushion: "缓震",
  containment: "包裹",
  lightweight: "轻量",
  durability: "耐磨",
  breathability: "透气",
  grip: "抓地",
  support: "支撑",
  stability: "稳定",
  bounce: "回弹",
  looks: "颜值",
};

const SENTIMENT: Record<string, { label: string; cls: string }> = {
  positive: { label: "好评", cls: "border-accent/40 text-accent" },
  neutral: { label: "中性", cls: "border-line text-fog" },
  negative: { label: "差评", cls: "border-ember/40 text-ember" },
};

export default function ShoeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dimFilter, setDimFilter] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/evidence/${encodeURIComponent(id)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`加载失败 ${r.status}`);
        setData(await r.json());
      })
      .catch((e) => setError(e instanceof Error ? e.message : '未知错误'));
  }, [id]);

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center text-sm text-ember">
        {error} · <Link href="/" className="text-fog underline">返回首页</Link>
      </div>
    );
  }
  if (!data) {
    return <div className="grid min-h-screen place-items-center text-sm text-fog">加载中…</div>;
  }

  const { shoe, evidence } = data;
  const dims = Object.entries(shoe.subscores).sort((a, b) => b[1] - a[1]);
  const dimSignals = shoe.dim_signals ?? {};
  const signalDimCount = shoe.signal_dim_count ?? Object.values(dimSignals).filter((n) => n > 0).length;
  const radar = RADAR_KEYS.map((k: keyof Prefs) => shoe.subscores[k] ?? 5);
  const shown = dimFilter
    ? evidence.filter((e) => e.dimensions.includes(dimFilter))
    : evidence;
  const avg =
    dims.length > 0
      ? Math.round((dims.reduce((a, [, v]) => a + v, 0) / dims.length) * 10)
      : 0;

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-accent/5 to-transparent" />
      <header className="relative mx-auto flex max-w-5xl items-center justify-between px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-sm font-black text-ink">SZ</div>
          <div className="text-sm font-semibold tracking-wide">
            ShoeZe <span className="font-normal text-fog">· 证据溯源</span>
          </div>
        </Link>
        <Link href="/results?live=1" className="rounded-full border border-line px-3 py-1 text-[11px] text-fog transition hover:border-fog/40 hover:text-snow">
          ← 返回结果
        </Link>
      </header>

      <main className="relative mx-auto max-w-5xl px-6 pb-24">
        <div className="rounded-2xl border border-line bg-panel/80 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-black tracking-tight">{shoe.model}</h1>
              <div className="mt-1 text-sm text-fog">
                {shoe.brand} · <span className="font-mono text-snow/80">¥{shoe.price_low}–{shoe.price_high}</span>
              </div>
              <div className="mt-1 text-[10px] text-fog/60">
                {shoe.status === 'price_calibrated'
                  ? '价格已按 2026-12 电商/识货快照校准（逐款依据见 docs/price-check.md）'
                  : '价格为编辑估计（未逐款校准），可能高于当前市场价，仅供选购参考'}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Chip tone="accent">
                  {shoe.real_source_count ?? 0} 个真实来源 / {shoe.real_evidence_count ?? 0} 条证据
                  {evidence.some((e) => e.mock)
                    ? ` · 含 Mock 共 ${shoe.evidence_count} 条`
                    : ""}
                </Chip>
                {shoe.status === 'price_calibrated' ? (
                  <Chip tone="ghost">价格已校准</Chip>
                ) : (
                  <Chip tone="ghost">价格编辑估计</Chip>
                )}
                {shoe.position_tags && shoe.position_tags.length > 0 && (
                  <Chip>系列定位 · {shoe.position_tags.join('/')}</Chip>
                )}
                {shoe.score_method === 'llm' ? (
                  signalDimCount > 0 ? (
                    <Chip tone="accent">LLM 逐维评分 · {signalDimCount}/10 维有据</Chip>
                  ) : (
                    <Chip>证据不足 · 通用权重分</Chip>
                  )
                ) : (
                  <Chip>规则评分</Chip>
                )}
                {evidence.some((e) => !e.mock) ? (
                  <>
                    {(['B站·专栏', 'B站', '虎扑', 'B站·评论'] as const).map((p) => {
                      const n = evidence.filter((e) => !e.mock && e.platform === p).length;
                      return n ? (
                        <Chip key={p}>
                          {p === 'B站·专栏' ? '博主专栏' : p === 'B站' ? '视频测评' : p === '虎扑' ? '虎扑长帖' : '评论热评'} {n}
                        </Chip>
                      ) : null;
                    })}
                    {evidence.some((e) => e.asr) && (
                      <Chip>ASR 转写 {evidence.filter((e) => e.asr).length}</Chip>
                    )}
                    {evidence.some((e) => e.mock) && <Chip>Mock {evidence.filter((e) => e.mock).length}</Chip>}
                  </>
                ) : (
                  <Chip>Mock 管线 · 待真实测评替换</Chip>
                )}
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="hidden md:block">
                <img src={shoeImage(shoe.id).src} alt={`${shoe.brand} ${shoe.model} · ${shoeImage(shoe.id).caption}`} className="h-24 w-32 rounded-lg border border-line object-cover" />
                <div className="mt-1 text-center text-[9px] text-fog/60">{shoeImage(shoe.id).caption}</div>
              </div>
              <Radar values={radar} />
              <ScoreRing value={avg} />
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line/70 pt-4 sm:grid-cols-5">
            {dims.map(([k, v]) => {
              const sources = dimSignals[k] ?? 0;
              const noData = sources === 0 && Math.abs(v - 5) < 0.05;
              return (
                <button
                  key={k}
                  onClick={() => setDimFilter(dimFilter === DIM_LABELS[k] ? null : DIM_LABELS[k])}
                  title={
                    sources > 0
                      ? `${sources} 条真实证据提及该维度`
                      : noData
                        ? "暂无该维度真实证据，按中性 5.0 处理"
                        : "该维度分缺少真实维度证据（可能来自 Mock/规则）"
                  }
                  className={`text-left transition ${dimFilter && dimFilter !== DIM_LABELS[k] ? 'opacity-40' : ''}`}
                >
                  <div className="flex items-center justify-between text-[11px] text-fog">
                    <span>
                      {DIM_LABELS[k] ?? k}
                      <span className="ml-1 text-[9px] text-fog/50">
                        {sources > 0 ? `${sources} 源` : noData ? "暂无" : "无维源"}
                      </span>
                    </span>
                    <span className={`font-mono ${noData ? 'text-fog/40' : 'text-snow/80'}`}>
                      {noData ? "—" : v.toFixed(1)}
                    </span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line">
                    <div
                      className={`h-full rounded-full ${noData ? 'bg-line' : 'bg-accent/80'}`}
                      style={{ width: `${noData ? 0 : v * 10}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[10px] text-fog/60">
            点击维度可筛选下方证据 ·{' '}
            {shoe.score_method === 'llm'
              ? 'LLM 逐条逐维抽取（-2~2）× 来源置信度 × 作者去重，按样本量向 5 收缩 · 专栏 1.0 / 视频 0.8 / 虎扑 0.7；没有任何真实来源的维度按中性 5.0 并标注「暂无」，不代表实测。'
              : '综合评判 = 5 + 5×Σ(来源权重×情感)/Σ权重 · 专栏 1.0 / 视频 0.8 / 虎扑 0.7 / 热评 0.4；无来源维度标注「暂无」。'}
          </p>
        </div>

        <div className="mt-8 flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            证据清单 <span className="font-mono text-fog">{shown.length}</span>
            {dimFilter && <span className="ml-2 text-accent">· {dimFilter}</span>}
          </h2>
          {dimFilter && (
            <button onClick={() => setDimFilter(null)} className="text-[11px] text-fog underline underline-offset-4 hover:text-snow">
              清除筛选
            </button>
          )}
        </div>

        <div className="mt-4 space-y-3">
          {shown.map((e) => {
            const s = SENTIMENT[e.sentiment] ?? SENTIMENT.neutral;
            return (
              <div key={e.id} className="rounded-xl border border-line bg-panel/70 p-4">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className={`rounded-full border px-2.5 py-0.5 ${s.cls}`}>{s.label}</span>
                  <span className="text-fog">{e.platform}</span>
                  {!e.mock && (
                    <span className="rounded-full border border-accent/25 px-1.5 py-0.5 font-mono text-[9px] text-accent/70">
                      w={sourceTrust(e.platform, e.author).toFixed(2)}
                    </span>
                  )}
                  {e.asr && (
                    <span
                      title="该来源正文含视频 ASR 机器转写（作者口播），可能有同音错字"
                      className="rounded-full border border-accent/25 px-1.5 py-0.5 font-mono text-[9px] text-accent/70"
                    >
                      ASR 转写
                    </span>
                  )}
                  {e.author && (
                    <span className="text-fog/80">
                      · {e.platform === 'B站·评论' ? `视频作者 ${e.author} 的评论区` : e.author}
                    </span>
                  )}
                  <span className="text-fog/60">· {e.published_at}</span>
                  {e.dimensions.map((d) => (
                    <Chip key={d}>{d}</Chip>
                  ))}
                  {e.mock && (
                    <span className="ml-auto rounded-full border border-ember/30 px-2 py-0.5 text-[10px] text-ember/80">MOCK</span>
                  )}
                </div>
                <p className="mt-2 text-sm leading-relaxed text-snow/80">{e.snippet}</p>
                {e.mock ? (
                  <div className="mt-1.5 font-mono text-[10px] text-fog/50">{e.url}</div>
                ) : (
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-block font-mono text-[10px] text-fog/60 underline underline-offset-2 hover:text-accent"
                  >
                    原文链接 ↗
                  </a>
                )}
              </div>
            );
          })}
        </div>

        <p className="mt-8 text-center text-[10px] text-fog/50">
          标「ASR 转写」的来源正文含视频口播的机器转写，可能有同音错字；真实证据来自 B 站视频/专栏/热评与虎扑公开帖子（链接可访问）；MOCK 条目为管线占位（mock:// 不可访问）。维度标注「暂无」表示没有真实来源提及该维度，按中性 5.0 处理，不是实测得分。
        </p>
      </main>
    </div>
  );
}