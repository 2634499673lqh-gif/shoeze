"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Chip, Radar, ScoreRing } from "@/components/ui";
import { mockProfile, mockShoes, mockTrace } from "@/lib/mock";
import { PREF_LABELS, RADAR_KEYS, type Prefs } from "@/lib/types";

export default function ResultsPage() {
  const [selected, setSelected] = useState<string[]>([]);

  const profileChips = useMemo(
    () => [
      `${mockProfile.age} 岁`,
      mockProfile.gender,
      `${mockProfile.sizeEU} 码`,
      `${mockProfile.width}脚`,
      mockProfile.arch === "高足弓" ? "高足弓" : `${mockProfile.arch}足弓`,
      mockProfile.highInstep ? "高脚背" : "常规脚背",
      mockProfile.court === "都打" ? "室内外都打" : `${mockProfile.court}场`,
      mockProfile.position,
      mockProfile.freq,
      `预算 ≤ ¥${mockProfile.budgetMax}`,
    ],
    [],
  );

  const prefChips = useMemo(
    () =>
      RADAR_KEYS.filter((k) => mockProfile.prefs[k] >= 3).map(
        (k) => `${PREF_LABELS[k]} ${mockProfile.prefs[k]}/5`,
      ),
    [],
  );

  const toggle = (id: string) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 3),
    );

  const steps = [
    { label: "全库", value: `${mockTrace.totalShoes} 双` },
    { label: "硬约束后", value: `${mockTrace.afterHardFilter} 双` },
    { label: "混合召回", value: `${mockTrace.recalled} 双` },
    { label: "精排", value: "Top 10" },
  ];

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-accent/5 to-transparent" />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-sm font-black text-ink">
            SZ
          </div>
          <div>
            <div className="text-sm font-semibold tracking-wide">
              ShoeZe <span className="font-normal text-fog">· 鞋择</span>
            </div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-fog">
              Recommendation Report
            </div>
          </div>
        </Link>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="rounded-full border border-line bg-panel2 px-3 py-1 text-fog">
            分析快照 2026-11 · 示意数据
          </span>
          <Link
            href="/"
            className="rounded-full border border-line px-3 py-1 text-fog transition hover:border-fog/40 hover:text-snow"
          >
            ← 重新填写
          </Link>
        </div>
      </header>

      <main className="relative mx-auto max-w-6xl px-6 pb-32 pt-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-[0.28em] text-accent">
              Your Top 10
            </div>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              为你筛出的 10 双
            </h1>
            <p className="mt-2 text-sm text-fog">
              基于 12 维画像与现役鞋库，按适配度从高到低排序；每一条结论都可回溯到证据。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Chip tone="accent">追问 {mockTrace.clarifyRounds} 轮</Chip>
            <Chip tone="ghost">解释引用 27 条证据</Chip>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          {profileChips.map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {prefChips.map((c) => (
            <Chip key={c} tone="accent">
              {c}
            </Chip>
          ))}
          {mockProfile.style.map((s) => (
            <Chip key={s} tone="ember">
              {s}
            </Chip>
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel/70 px-4 py-3 text-xs">
          {steps.map((s, i) => (
            <div key={s.label} className="flex items-center gap-3">
              <div>
                <span className="text-fog">{s.label}</span>
                <span className="ml-2 font-mono text-snow">{s.value}</span>
              </div>
              {i < steps.length - 1 && <span className="text-line">──▸</span>}
            </div>
          ))}
          <span className="ml-auto hidden text-[10px] text-fog/70 sm:block">
            单 Agent · 5 工具 · 全链路 trace
          </span>
        </div>

        <div className="mt-6 space-y-4">
          {mockShoes.map((shoe, index) => {
            const radar = RADAR_KEYS.map((k: keyof Prefs) => shoe.subscores[k]);
            const isTop = index === 0;
            return (
              <article
                key={shoe.id}
                className={`relative rounded-2xl border p-5 transition ${
                  isTop
                    ? "border-accent/40 bg-panel/90 shadow-glow"
                    : "border-line bg-panel/70 hover:border-fog/25"
                }`}
              >
                {isTop && (
                  <div className="absolute -top-2.5 left-6 rounded-full bg-accent px-3 py-0.5 text-[10px] font-bold text-ink">
                    最佳匹配
                  </div>
                )}
                <div className="flex gap-4 sm:gap-5">
                  <div className="w-10 shrink-0 pt-1 text-right">
                    <div className="font-mono text-2xl font-black text-fog/40">
                      {String(index + 1).padStart(2, "0")}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-lg font-semibold text-snow">
                          {shoe.name}
                        </h2>
                        <div className="mt-0.5 text-sm text-fog">
                          {shoe.brand} ·{" "}
                          <span className="font-mono text-snow/80">
                            ¥{shoe.price}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 sm:gap-4">
                        <div className="hidden sm:block">
                          <Radar values={radar} />
                        </div>
                        <ScoreRing value={shoe.score} />
                      </div>
                    </div>

                    <p className="mt-3 text-sm leading-relaxed text-snow/75">
                      {shoe.reason}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {shoe.tags.map((t) => (
                        <Chip key={t}>{t}</Chip>
                      ))}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px]">
                      <span className="text-fog/70">证据</span>
                      {shoe.evidence.map((e) => (
                        <span
                          key={`${e.platform}-${e.date}-${e.title}`}
                          title={e.title}
                          className="rounded-full border border-line bg-panel2 px-2.5 py-1 text-fog transition hover:border-accent/40 hover:text-snow"
                        >
                          {e.platform} · {e.date}
                        </span>
                      ))}
                      <span className="text-fog/50">
                        · 全部分布于 5 个维度标签
                      </span>
                    </div>
                  </div>

                  <div className="flex w-20 shrink-0 flex-col items-end justify-between">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-fog transition hover:text-snow">
                      <input
                        type="checkbox"
                        checked={selected.includes(shoe.id)}
                        onChange={() => toggle(shoe.id)}
                        className="h-4 w-4 accent-[#C8F04B]"
                      />
                      对比
                    </label>
                    <span
                      className="cursor-default text-[11px] text-fog/50"
                      title="详情页将在 M1 上线"
                    >
                      详情 · M1
                    </span>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line/70 pt-3 sm:grid-cols-6">
                  {RADAR_KEYS.map((k: keyof Prefs) => (
                    <div key={k}>
                      <div className="flex items-center justify-between text-[10px] text-fog">
                        <span>{PREF_LABELS[k]}</span>
                        <span className="font-mono text-snow/70">
                          {shoe.subscores[k].toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line">
                        <div
                          className="h-full rounded-full bg-accent/80"
                          style={{ width: `${shoe.subscores[k] * 10}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-10 rounded-2xl border border-line bg-panel/70 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold">这次推荐靠谱吗？</div>
              <div className="mt-1 text-xs text-fog">
                反馈会进入评估集，帮助校准权重与追问策略（M3 接入入库）。
              </div>
            </div>
            <div className="flex gap-2">
              <button className="rounded-lg border border-line px-4 py-2 text-xs text-fog transition hover:border-accent/40 hover:text-snow">
                靠谱
              </button>
              <button className="rounded-lg border border-line px-4 py-2 text-xs text-fog transition hover:border-ember/40 hover:text-snow">
                不靠谱，说说原因
              </button>
            </div>
          </div>
        </div>

        <p className="mt-8 text-center text-[10px] leading-relaxed text-fog/50">
          M0 预览 · 页面数据均为示意，不代表真实推荐结论。ShoeZe 2026 ·
          作品集项目。
          图片与评测证据将在 M1 以来源清单方式引入。
        </p>
      </main>

      {selected.length > 0 && (
        <div className="fixed bottom-4 left-1/2 z-20 flex w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 items-center justify-between gap-4 rounded-xl border border-line bg-panel2/95 px-4 py-3 shadow-2xl shadow-black/50 backdrop-blur">
          <div className="text-xs text-fog">
            已选 <span className="font-mono text-snow">{selected.length}</span> / 3
            <span className="ml-2 hidden sm:inline">
              {mockShoes
                .filter((s) => selected.includes(s.id))
                .map((s) => s.name)
                .join(" · ")}
            </span>
          </div>
          <button
            disabled
            className="cursor-not-allowed rounded-lg bg-accent/20 px-4 py-2 text-xs font-semibold text-accent/70"
            title="对比页将在 M3 上线"
          >
            生成对比 · M3
          </button>
        </div>
      )}
    </div>
  );
}
