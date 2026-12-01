"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Chip, Radar, ScoreRing, shoeImage } from "@/components/ui";
import { mockProfile, mockShoes, mockTrace } from "@/lib/mock";
import { PREF_LABELS, RADAR_KEYS, type Prefs } from "@/lib/types";

interface LiveDim {
  dim: string;
  weight: number;
  subscore: number;
  contribution: number;
}

interface LiveShoe {
  id: string;
  brand: string;
  model: string;
  priceLow: number;
  priceHigh: number;
  score: number;
  dims: LiveDim[];
  recallHits: number;
  evidenceCount: number;
  reason?: string;
}

interface LivePayload {
  phase: string;
  profile: {
    court?: string;
    position?: string;
    weight?: number;
    budgetMax?: number;
    prefs?: Partial<Prefs>;
    keywords?: string[];
  };
  clarifyCount: number;
  issues: string[];
  reasonSource?: 'llm' | 'template';
  top: LiveShoe[];
  rejectedCount: number;
  candidateCount: number;
  totalShoes: number;
}

interface ShoeView {
  id: string;
  name: string;
  brand: string;
  price: number;
  score: number;
  subscores: Record<keyof Prefs, number>;
  reason: string;
  tags: string[];
  evidenceCount: number;
  evidence: { platform: string; date: string; title: string }[];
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

function liveToView(s: LiveShoe): ShoeView {
  const subscores = Object.fromEntries(
    RADAR_KEYS.map((k) => [k, s.dims.find((d) => d.dim === k)?.subscore ?? 5]),
  ) as Record<keyof Prefs, number>;
  const sorted = [...s.dims].sort((a, b) => b.subscore - a.subscore);
  const strong = sorted.slice(0, 2).map((d) => DIM_LABELS[d.dim] ?? d.dim);
  const weak = sorted[sorted.length - 1];
  return {
    id: s.id,
    name: s.model,
    brand: s.brand,
    price: s.priceLow,
    score: s.score,
    subscores,
    reason: s.reason ?? `适配度 ${s.score}。强项：${strong.join("、")}；相对短板：${DIM_LABELS[weak.dim] ?? weak.dim}（${weak.subscore.toFixed(1)}）。基于 ${s.evidenceCount} 条证据聚合。`,
    tags: strong.map((t) => `${t}突出`),
    evidenceCount: s.evidenceCount,
    evidence: [],
  };
}

export default function ResultsPage() {
  const [selected, setSelected] = useState<string[]>([]);
  const [live, setLive] = useState<LivePayload | null>(null);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);

  async function sendFeedback(verdict: 'up' | 'down') {
    setFeedback(verdict);
    if (verdict === 'up') {
      await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict, shoeIds: shoes.map((s) => s.id) }),
      });
      setFeedbackSent(true);
    }
  }

  async function sendDown() {
    await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verdict: 'down', reason: feedbackNote, shoeIds: shoes.map((s) => s.id) }),
    });
    setFeedbackSent(true);
  }

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("live")) return;
    const raw = sessionStorage.getItem("shooze_live");
    if (raw) {
      try {
        setLive(JSON.parse(raw) as LivePayload);
      } catch {
        // 损坏数据回退 Mock
      }
    }
  }, []);

  const shoes: ShoeView[] = useMemo(
    () =>
      live
        ? live.top.map(liveToView)
        : mockShoes.map((s) => ({
            id: s.id,
            name: s.name,
            brand: s.brand,
            price: s.price,
            score: s.score,
            subscores: s.subscores,
            reason: s.reason,
            tags: s.tags,
            evidenceCount: s.evidence.length,
            evidence: s.evidence,
          })),
    [live],
  );

  const profileChips = useMemo(() => {
    if (live) {
      const p = live.profile;
      return [
        p.court ? `${p.court}场` : null,
        p.position ?? null,
        p.weight ? `${p.weight} kg` : null,
        p.budgetMax ? `预算 ≤ ¥${p.budgetMax}` : null,
        ...(p.keywords ?? []),
      ].filter(Boolean) as string[];
    }
    return [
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
    ];
  }, [live]);

  const prefChips = useMemo(() => {
    const prefs = live ? (live.profile.prefs ?? {}) : mockProfile.prefs;
    return RADAR_KEYS.filter((k) => (prefs[k] ?? 0) >= 3).map(
      (k) => `${PREF_LABELS[k]} ${prefs[k]}/5`,
    );
  }, [live]);

  const toggle = (id: string) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 3),
    );

  const candidates = live ? live.candidateCount : mockTrace.afterHardFilter;
  const steps = [
    { label: "全库", value: `${live ? live.totalShoes : mockTrace.totalShoes} 双` },
    { label: "硬约束后", value: `${candidates} 双` },
    { label: "打分排序", value: `${candidates} 双` },
    { label: "精排", value: `Top ${shoes.length}` },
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
            {live ? "真实引擎 · 多源证据 + LLM 解释" : "分析快照 2026-11 · 示意数据"}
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
              Your Top {shoes.length}
            </div>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              为你筛出的 {shoes.length} 双
            </h1>
            <p className="mt-2 text-sm text-fog">
              基于画像与现役鞋库，按适配度从高到低排序；每一条结论都可回溯到证据。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Chip tone="accent">
              追问 {live ? live.clarifyCount : mockTrace.clarifyRounds} 轮
            </Chip>
            <Chip tone="ghost">
              {live ? `自检 ${live.issues.length === 0 ? "通过" : `${live.issues.length} 问题`}` : "解释引用 27 条证据"}
            </Chip>
            {live && (
              <Chip tone={live.reasonSource === 'llm' ? 'accent' : 'ghost'}>
                {live.reasonSource === 'llm' ? 'LLM 有据解释' : '确定性模板解释'}
              </Chip>
            )}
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
          {!live &&
            mockProfile.style.map((s) => (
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
            单 Agent · LangGraph · 全链路 trace
          </span>
        </div>

        <div className="mt-6 space-y-4">
          {shoes.map((shoe, index) => {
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

                  <div className="hidden shrink-0 md:block">
                    <img
                      src={shoeImage(shoe.id).src}
                      alt={`${shoe.brand} ${shoe.name} · ${shoeImage(shoe.id).caption}`}
                      className="h-[72px] w-24 rounded-lg border border-line object-cover"
                      loading="lazy"
                    />
                    <div className="mt-0.5 text-center text-[9px] text-fog/60">{shoeImage(shoe.id).caption}</div>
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
                      {shoe.evidence.length > 0 ? (
                        shoe.evidence.map((e) => (
                          <span
                            key={`${e.platform}-${e.date}-${e.title}`}
                            title={e.title}
                            className="rounded-full border border-line bg-panel2 px-2.5 py-1 text-fog transition hover:border-accent/40 hover:text-snow"
                          >
                            {e.platform} · {e.date}
                          </span>
                        ))
                      ) : (
                        <span className="rounded-full border border-line bg-panel2 px-2.5 py-1 text-fog">
                          {shoe.evidenceCount} 条 · 详情页溯源待上线
                        </span>
                      )}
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
                    <Link
                      href={`/shoe/${shoe.id}`}
                      className="text-[11px] text-fog/70 underline-offset-4 transition hover:text-accent hover:underline"
                    >
                      详情 · 证据
                    </Link>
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
                反馈会进入评估集，帮助校准权重与追问策略（已入库 data/feedback.jsonl）。
              </div>
            </div>
            <div className="flex gap-2">
              {feedbackSent ? (
                <span className="text-xs text-accent">已记录，感谢反馈 ✓</span>
              ) : (
                <>
                  <button
                    onClick={() => sendFeedback('up')}
                    className="rounded-lg border border-line px-4 py-2 text-xs text-fog transition hover:border-accent/40 hover:text-snow"
                  >
                    靠谱
                  </button>
                  <button
                    onClick={() => sendFeedback('down')}
                    className={`rounded-lg border px-4 py-2 text-xs transition ${feedback === 'down' ? 'border-ember/60 text-ember' : 'border-line text-fog hover:border-ember/40 hover:text-snow'}`}
                  >
                    不靠谱，说说原因
                  </button>
                </>
              )}
            </div>
          </div>
          {feedback === 'down' && !feedbackSent && (
            <div className="mt-4 flex gap-2">
              <input
                value={feedbackNote}
                onChange={(e) => setFeedbackNote(e.target.value)}
                placeholder="哪里不对？例如：推荐的鞋偏重 / 超预算 / 不符合打法"
                className="flex-1 rounded-lg border border-line bg-panel2 px-3 py-2 text-xs text-snow placeholder:text-fog/50 focus:border-ember/50 focus:outline-none"
              />
              <button
                onClick={sendDown}
                className="rounded-lg bg-ember/20 px-4 py-2 text-xs font-semibold text-ember transition hover:bg-ember/30"
              >
                提交
              </button>
            </div>
          )}
        </div>

        <p className="mt-8 text-center text-[10px] leading-relaxed text-fog/50">
          {live
            ? "真实引擎输出 · 子分由 B 站/虎扑多源证据加权聚合，理由由 LLM 引用证据生成；含 Mock 占位的鞋款已标注，仅供参考。"
            : "M0 预览 · 页面数据均为示意。"}
          ShoeZe 2026 · 作品集项目。
        </p>
      </main>

      {selected.length > 0 && (
        <div className="fixed bottom-4 left-1/2 z-20 flex w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 items-center justify-between gap-4 rounded-xl border border-line bg-panel2/95 px-4 py-3 shadow-2xl shadow-black/50 backdrop-blur">
          <div className="text-xs text-fog">
            已选 <span className="font-mono text-snow">{selected.length}</span> / 3
            <span className="ml-2 hidden sm:inline">
              {shoes
                .filter((s) => selected.includes(s.id))
                .map((s) => s.name)
                .join(" · ")}
            </span>
          </div>
          <button
            disabled={selected.length < 2}
            onClick={() => {
              window.location.href = `/compare?ids=${selected.join(',')}`;
            }}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${selected.length >= 2 ? 'bg-accent text-ink hover:brightness-110' : 'cursor-not-allowed bg-accent/20 text-accent/70'}`}
            title={selected.length < 2 ? '至少勾选 2 双' : '生成横评对比'}
          >
            生成对比 →
          </button>
        </div>
      )}
    </div>
  );
}