"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Radar, shoeImage } from "@/components/ui";
import { RADAR_KEYS, PREF_LABELS, type Prefs } from "@/lib/types";

interface Shoe {
  id: string;
  brand: string;
  model: string;
  price_low: number;
  price_high: number;
  subscores: Record<string, number>;
  evidence_count: number;
  position_tags?: string[];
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

export default function ComparePage() {
  const [shoes, setShoes] = useState<Shoe[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ids = (new URLSearchParams(window.location.search).get('ids') ?? '')
      .split(',')
      .filter(Boolean)
      .slice(0, 3);
    if (ids.length < 2) {
      setError('至少选择 2 双鞋进行对比');
      return;
    }
    Promise.all(
      ids.map(async (id) => {
        const r = await fetch(`/api/evidence/${encodeURIComponent(id)}`);
        if (!r.ok) throw new Error(`${id} 加载失败`);
        return (await r.json()).shoe as Shoe;
      }),
    )
      .then(setShoes)
      .catch((e) => setError(e instanceof Error ? e.message : '未知错误'));
  }, []);

  if (error) {
    return (
      <div className="grid min-h-screen place-items-center text-sm text-ember">
        {error} · <Link href="/results?live=1" className="text-fog underline">返回结果</Link>
      </div>
    );
  }
  if (shoes.length === 0) {
    return <div className="grid min-h-screen place-items-center text-sm text-fog">加载中…</div>;
  }

  const allDims = Object.keys(DIM_LABELS);
  const bestOf = (dim: string) => Math.max(...shoes.map((s) => s.subscores[dim] ?? 0));

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-accent/5 to-transparent" />
      <header className="relative mx-auto flex max-w-5xl items-center justify-between px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-sm font-black text-ink">SZ</div>
          <div className="text-sm font-semibold tracking-wide">
            ShoeZe <span className="font-normal text-fog">· 横评对比</span>
          </div>
        </Link>
        <Link href="/results?live=1" className="rounded-full border border-line px-3 py-1 text-[11px] text-fog transition hover:border-fog/40 hover:text-snow">
          ← 返回结果
        </Link>
      </header>

      <main className="relative mx-auto max-w-5xl px-6 pb-24">
        <h1 className="text-2xl font-black tracking-tight">{shoes.length} 双横评</h1>
        <p className="mt-1 text-sm text-fog">每行高亮为该维度最优 · 子分来自多源证据加权聚合</p>

        <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-panel/80">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className="px-4 py-4 text-left text-[11px] font-normal text-fog">维度</th>
                {shoes.map((s) => (
                  <th key={s.id} className="px-4 py-4 text-left">
                    <img
                      src={shoeImage(s.id).src}
                      alt={`${s.brand} ${s.model} · ${shoeImage(s.id).caption}`}
                      className="mb-2 h-14 w-20 rounded-lg border border-line object-cover"
                      loading="lazy"
                    />
                    <Link href={`/shoe/${s.id}`} className="font-semibold text-snow hover:text-accent">
                      {s.model}
                    </Link>
                    <div className="mt-0.5 text-[11px] font-normal text-fog">
                      {s.brand} · ¥{s.price_low}–{s.price_high}
                    </div>
                    {s.position_tags && s.position_tags.length > 0 && (
                      <div className="mt-1 text-[10px] font-normal text-fog/80">
                        系列定位 · {s.position_tags.join("/")}
                      </div>
                    )}
                    <div className="mt-2"><Radar values={RADAR_KEYS.map((k: keyof Prefs) => s.subscores[k] ?? 5)} /></div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allDims.map((dim) => {
                const best = bestOf(dim);
                return (
                  <tr key={dim} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-2.5 text-[12px] text-fog">{DIM_LABELS[dim]}</td>
                    {shoes.map((s) => {
                      const v = s.subscores[dim] ?? 0;
                      const isBest = v === best && best > 0;
                      return (
                        <td key={s.id} className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className={`w-8 font-mono text-[12px] ${isBest ? 'text-accent font-bold' : 'text-snow/70'}`}>
                              {v.toFixed(1)}
                            </span>
                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
                              <div
                                className={`h-full rounded-full ${isBest ? 'bg-accent' : 'bg-fog/40'}`}
                                style={{ width: `${v * 10}%` }}
                              />
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr>
                <td className="px-4 py-3 text-[12px] text-fog">证据量</td>
                {shoes.map((s) => (
                  <td key={s.id} className="px-4 py-3 font-mono text-[12px] text-snow/70">
                    {s.evidence_count} 条
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        <p className="mt-6 text-center text-[10px] text-fog/50">
          对比基于 B 站/虎扑多源证据加权聚合 · 含 Mock 占位的鞋款已标注 · 鞋图为真实商品/社区图（来源见详情页，非商用），无实物图鞋款用 AI 插画并标注 · {PREF_LABELS.cushion}等 10 维雷达与结果页一致
        </p>
      </main>
    </div>
  );
}