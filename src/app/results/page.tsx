"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Chip, Radar, ScoreRing, shoeImage } from "@/components/ui";
import { PrefToggles } from "@/components/pref-toggles";
import demoSnapshot from "@/lib/demo-snapshot.json";
import { mockProfile } from "@/lib/mock";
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
  realEvidenceCount?: number;
  realSourceCount?: number;
  signalDimCount?: number;
  dimSignals?: Record<string, number>;
  positionTags?: string[];
  positionMatch?: 'match' | 'related' | 'mismatch' | 'unknown';
  positionBoost?: number;
  reason?: string;
}

interface LivePayload {
  phase: string;
  profile: {
    court?: string;
    position?: string;
    weight?: number;
    height?: number;
    width?: string;
    arch?: string;
    highInstep?: boolean;
    style?: string[];
    budgetMax?: number;
    prefs?: Partial<Prefs>;
    keywords?: string[];
    excludeBrands?: string[];
    excludeIds?: string[];
  };
  clarifyCount: number;
  issues: string[];
  reasonSource?: 'llm' | 'wiki' | 'wiki-llm' | 'hybrid' | 'template';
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
  priceHigh: number;
  score: number;
  subscores: Record<keyof Prefs, number>;
  reason: string;
  tags: string[];
  evidenceCount: number;
  realEvidenceCount: number;
  realSourceCount: number;
  /** null = 旧快照没有逐维信号信息，按「有数据」展示，避免误标暂无。 */
  dimSignals: Record<string, number> | null;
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

type ShoeFix = { key: string; label: string; dim?: keyof Prefs };

const SHOE_FIXES: ShoeFix[] = [
  { key: "expensive", label: "太贵" },
  { key: "heavy", label: "太重", dim: "lightweight" },
  { key: "cushion", label: "不够缓震", dim: "cushion" },
  { key: "containment", label: "包裹不好", dim: "containment" },
  { key: "looks", label: "颜值不喜欢", dim: "looks" },
  { key: "exclude", label: "换一双" },
];

function liveToView(s: LiveShoe): ShoeView {
  const subscores = Object.fromEntries(
    RADAR_KEYS.map((k) => [k, s.dims.find((d) => d.dim === k)?.subscore ?? 5]),
  ) as Record<keyof Prefs, number>;
  const dimSignals = s.dimSignals ?? null;
  const withData = dimSignals ? s.dims.filter((d) => (dimSignals[d.dim] ?? 0) > 0) : s.dims;
  const sorted = [...withData].sort((a, b) => b.subscore - a.subscore);
  const strong = sorted.filter((d) => d.subscore >= 5.5).slice(0, 2).map((d) => DIM_LABELS[d.dim] ?? d.dim);
  const weak = sorted[sorted.length - 1];
  const real = s.realEvidenceCount ?? s.evidenceCount;
  const sources = s.realSourceCount ?? real;
  const positionTags = s.positionTags ?? [];
  const positionLabel =
    s.positionMatch === 'match'
      ? '位置匹配'
      : s.positionMatch === 'related'
        ? '全位置'
        : s.positionMatch === 'mismatch'
          ? '非同位置'
          : '';
  const positionChip =
    positionTags.length > 0
      ? `定位 ${positionTags.join('/')}${positionLabel ? ` · ${positionLabel}` : ''}`
      : '';
  const fallbackReason =
    withData.length === 0
      ? `适配度 ${s.score}。当前没有可用的维度级真实信号（真实来源 ${sources} 个 / 证据 ${real} 条，含 Mock 共 ${s.evidenceCount} 条），维度按中性 5.0 处理，排序主要由位置/场地通用权重决定。`
      : `适配度 ${s.score}。${strong.length ? `强项：${strong.join("、")}` : "有据维度均接近中性"}${
          weak && weak.subscore <= 4.5
            ? `；相对短板：${DIM_LABELS[weak.dim] ?? weak.dim}（${weak.subscore.toFixed(1)}）`
            : ""
        }。基于 ${sources} 个真实来源 / ${real} 条证据（含 Mock 共 ${s.evidenceCount} 条，覆盖 ${withData.length}/10 维）。`;
  return {
    id: s.id,
    name: s.model,
    brand: s.brand,
    price: s.priceLow,
    priceHigh: s.priceHigh,
    score: s.score,
    subscores,
    reason: s.reason ?? fallbackReason,
    tags: [
      ...(strong.length ? strong.map((t) => `${t}突出`) : ["通用权重排序"]),
      ...(positionChip ? [positionChip] : []),
    ],
    evidenceCount: s.evidenceCount,
    realEvidenceCount: real,
    realSourceCount: sources,
    dimSignals,
    evidence: [],
  };
}

export default function ResultsPage() {
  const [selected, setSelected] = useState<string[]>([]);
  const [live, setLive] = useState<LivePayload | null>(null);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [draft, setDraft] = useState<LivePayload["profile"] | null>(null);
  const [rerunning, setRerunning] = useState(false);
  const [adjustNote, setAdjustNote] = useState<string | null>(null);
  const [wrongOpen, setWrongOpen] = useState<string | null>(null);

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
    () => (live ? live.top : (demoSnapshot as unknown as LivePayload).top).map(liveToView),
    [live],
  );
  /** 无会话时的离线快照：真实引擎 + 示例画像 + 模板解释（npm run snapshot 生成） */
  const view = (live ?? demoSnapshot) as unknown as LivePayload;

  /** 带着调整后的画像重跑同一条 Agent 链路（确定性骨架 + LLM 解释），原地刷新结果。 */
  async function rerun(profile: LivePayload["profile"], note: string, logAdjust = false) {
    setRerunning(true);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: "按调整后的画像重新推荐",
          prev: { profile, clarifyCount: 0 },
        }),
      });
      const data = (await res.json()) as LivePayload & { error?: string };
      if (!res.ok) throw new Error(data.error ?? (res.status === 401 ? '未授权：请先访问 /unlock 解锁' : `重排失败 ${res.status}`));
      if (data.phase !== "done" || !data.top?.length) {
        throw new Error("没有匹配结果，试着放宽预算或减少勾选");
      }
      const before = shoes[0]?.name;
      sessionStorage.setItem("shooze_live", JSON.stringify(data));
      setLive(data);
      setSelected([]);
      setAdjustOpen(false);
      setWrongOpen(null);
      setAdjustNote(`${note}；Top1 ${before ?? "—"} → ${data.top[0].model}，已重新排序。`);
      if (logAdjust) {
        void fetch("/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            verdict: "adjust",
            reason: note,
            adjustment: { type: "profile", profilePatch: profile },
          }),
        });
      }
    } catch (e) {
      setAdjustNote(e instanceof Error ? e.message : "调整失败，请重试");
    } finally {
      setRerunning(false);
    }
  }

  function openAdjust() {
    setDraft({
      ...view.profile,
      prefs: { ...(view.profile.prefs ?? {}) },
      excludeIds: [...(view.profile.excludeIds ?? [])],
    });
    setAdjustOpen(true);
  }

  function applyDraft() {
    if (!draft) return;
    rerun(
      {
        ...draft,
        budgetMax: Math.max(300, Math.min(2000, draft.budgetMax ?? 800)),
        prefs: { ...(draft.prefs ?? {}) },
      },
      "已按调整后的需求重新排序",
      true
    );
  }

  /** 单双「不合适」→ 修改画像（加权重/降预算/排除）并立刻重排。 */
  function fixShoe(shoe: ShoeView, fix: ShoeFix) {
    const p = view.profile;
    const prefs = { ...(p.prefs ?? {}) };
    if (fix.dim) prefs[fix.dim] = 5;
    let budgetMax = p.budgetMax;
    if (fix.key === "expensive") {
      const target = Math.max(300, Math.floor((shoe.priceHigh - 50) / 50) * 50);
      budgetMax = Math.min(p.budgetMax ?? target, target);
    }
    const excludeIds = Array.from(new Set([...(p.excludeIds ?? []), shoe.id]));
    const patch = { budgetMax, prefs, excludeIds };
    void fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        verdict: "down",
        reason: `单双反馈：${fix.label}（${shoe.name}）`,
        shoeIds: [shoe.id],
        adjustment: { type: fix.key, shoeId: shoe.id, profilePatch: patch },
      }),
    });
    const note =
      fix.key === "expensive"
        ? `已排除「${shoe.name}」，预算上限降至 ¥${budgetMax}`
        : fix.dim
          ? `已排除「${shoe.name}」，并把「${PREF_LABELS[fix.dim]}」设为重点`
          : `已排除「${shoe.name}」`;
    rerun({ ...p, ...patch }, note);
  }

  const profileChips = useMemo(() => {
    if (live) {
      const p = live.profile;
      return [
        p.court === "混合" ? "室内外都打" : p.court ? `${p.court}场` : null,
        p.position ?? null,
        p.height ? `${p.height} cm` : null,
        p.weight ? `${p.weight} kg` : null,
        p.width && p.width !== "标准" ? `${p.width}脚` : null,
        p.arch && p.arch !== "正常" ? (p.arch === "扁平" ? "扁平足" : "高足弓") : null,
        p.highInstep ? "高脚背" : null,
        ...(p.style ?? []),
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
    const prefs = view.profile.prefs ?? {};
    return RADAR_KEYS.filter((k) => (prefs[k] ?? 0) >= 3).map(
      (k) => `重点 · ${PREF_LABELS[k]}`,
    );
  }, [view]);

  const toggle = (id: string) =>
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 3),
    );

  const candidates = view.candidateCount;
  const steps = [
    { label: "全库", value: `${view.totalShoes} 双` },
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
            {live ? "真实引擎 · 多源证据 + LLM 解释" : "示例画像 · 离线快照 2026-12 · 真实引擎"}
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
              追问 {view.clarifyCount} 轮
            </Chip>
            <Chip tone="ghost">
              {live
                ? `自检 ${live.issues.length === 0 ? "通过" : `${live.issues.length} 问题`}`
                : `离线快照 · 模板解释`}
            </Chip>
            <Chip tone={view.reasonSource === 'template' ? 'ghost' : 'accent'}>
              {view.reasonSource === 'llm'
                ? 'LLM 有据解释'
                : view.reasonSource === 'wiki-llm'
                  ? 'Wiki 知识页 + LLM 解释'
                  : view.reasonSource === 'wiki'
                    ? 'Wiki 知识页解释'
                    : view.reasonSource === 'hybrid'
                      ? 'Wiki + RAG 混合解释'
                      : '确定性模板解释'}
            </Chip>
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

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={() => (adjustOpen ? setAdjustOpen(false) : openAdjust())}
            className="rounded-full border border-accent/40 bg-accent/10 px-4 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent/20"
          >
            {adjustOpen ? "收起调整" : "✎ 调整需求 · 重新推荐"}
          </button>
          {!!view.profile.excludeIds?.length && (
            <span className="text-[11px] text-fog">
              已排除 {view.profile.excludeIds.length} 双
            </span>
          )}
          <span className="text-[11px] text-fog/60">
            觉得哪双不合适，可在卡片底部直接说原因
          </span>
        </div>

        {adjustNote && (
          <div className="mt-3 rounded-lg border border-accent/30 bg-accent/5 px-4 py-2.5 text-xs text-snow/85">
            {adjustNote}
          </div>
        )}

        {adjustOpen && draft && (
          <div className="mt-3 rounded-2xl border border-line bg-panel/90 p-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between text-[11px] text-fog">
                  <span>预算上限</span>
                  <span className="font-mono text-snow">¥{draft.budgetMax ?? 800}</span>
                </div>
                <input
                  type="range"
                  min={300}
                  max={2000}
                  step={50}
                  value={draft.budgetMax ?? 800}
                  onChange={(e) => setDraft({ ...draft, budgetMax: Number(e.target.value) })}
                  className="w-full accent-[#C8F04B]"
                />
              </div>
              <div>
                <div className="mb-2 text-[11px] text-fog">场地</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { value: "室内", label: "室内场" },
                    { value: "室外", label: "室外场" },
                    { value: "混合", label: "室内外都打" },
                  ].map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setDraft({ ...draft, court: value })}
                      className={`rounded-full border px-3 py-1.5 text-xs transition ${
                        (draft.court ?? "混合") === value
                          ? "border-accent/60 bg-accent/15 text-accent"
                          : "border-line bg-panel2 text-fog hover:border-fog/40 hover:text-snow"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 text-[11px] text-fog">位置</div>
                <div className="flex flex-wrap gap-2">
                  {["后卫", "锋线", "内线"].map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => setDraft({ ...draft, position: pos })}
                      className={`rounded-full border px-3 py-1.5 text-xs transition ${
                        draft.position === pos
                          ? "border-accent/60 bg-accent/15 text-accent"
                          : "border-line bg-panel2 text-fog hover:border-fog/40 hover:text-snow"
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-2 text-[11px] text-fog">特别在意的方面（可多选）</div>
                <PrefToggles
                  value={draft.prefs ?? {}}
                  onChange={(next) =>
                    setDraft({ ...draft, prefs: { ...(draft.prefs ?? {}), ...next } })
                  }
                  disabled={rerunning}
                />
              </div>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                onClick={applyDraft}
                disabled={rerunning}
                className="rounded-lg bg-accent px-5 py-2 text-xs font-semibold text-ink transition hover:brightness-110 disabled:opacity-60"
              >
                {rerunning ? "重排中…" : "按新需求重新推荐"}
              </button>
              <button
                onClick={() => setAdjustOpen(false)}
                disabled={rerunning}
                className="rounded-lg border border-line px-4 py-2 text-xs text-fog transition hover:border-fog/40 hover:text-snow"
              >
                取消
              </button>
              {!!draft.excludeIds?.length && (
                <button
                  onClick={() => setDraft({ ...draft, excludeIds: [] })}
                  disabled={rerunning}
                  className="text-xs text-fog/70 underline-offset-4 transition hover:text-snow hover:underline"
                >
                  恢复已排除的 {draft.excludeIds.length} 双
                </button>
              )}
              <span className="text-[11px] text-fog/60">
                调整会重跑同一条 Agent 链路，并记录到反馈集
              </span>
            </div>
          </div>
        )}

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
                          真实来源 {shoe.realSourceCount} 个 · 证据 {shoe.realEvidenceCount} 条 · 含 Mock 共 {shoe.evidenceCount} 条 · 详情页查看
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

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line/70 pt-3 sm:grid-cols-5">
                  {RADAR_KEYS.map((k: keyof Prefs) => {
                    const hasData = shoe.dimSignals === null || (shoe.dimSignals[k] ?? 0) > 0;
                    return (
                      <div key={k} title={hasData ? undefined : "该维度暂无真实证据，按中性 5.0 处理"}>
                        <div className="flex items-center justify-between text-[10px] text-fog">
                          <span>{PREF_LABELS[k]}</span>
                          <span className={`font-mono ${hasData ? "text-snow/70" : "text-fog/40"}`}>
                            {hasData ? shoe.subscores[k].toFixed(1) : "暂无"}
                          </span>
                        </div>
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line">
                          <div
                            className={`h-full rounded-full ${hasData ? "bg-accent/80" : "bg-line"}`}
                            style={{ width: `${hasData ? shoe.subscores[k] * 10 : 0}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3">
                  <button
                    onClick={() => setWrongOpen(wrongOpen === shoe.id ? null : shoe.id)}
                    className="text-[11px] text-fog/70 underline-offset-4 transition hover:text-ember hover:underline"
                  >
                    {wrongOpen === shoe.id ? "收起反馈" : "不推荐这双？说个原因"}
                  </button>
                  {wrongOpen === shoe.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line/70 bg-panel2/60 px-3 py-2">
                      <span className="text-[11px] text-fog/70">哪里不合适：</span>
                      {SHOE_FIXES.map((f) => (
                        <button
                          key={f.key}
                          type="button"
                          disabled={rerunning}
                          onClick={() => fixShoe(shoe, f)}
                          className="rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-fog transition hover:border-ember/50 hover:text-snow disabled:opacity-50"
                        >
                          {f.label}
                        </button>
                      ))}
                      <span className="w-full text-[10px] text-fog/50 sm:w-auto">
                        点选后自动调整画像并重新排序
                      </span>
                    </div>
                  )}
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
                整体反馈会进入评估集；如果只是某一双不合适，用卡片下方的「不推荐这双？」即可让系统调整画像并重排。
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
            : "离线快照 · 由真实引擎基于示例画像生成（模板解释、未调用 LLM）；点击首页重新填写可获得实时推荐。"}
          {" "}价格区间为校准/编辑整理值，随市场波动，详情页逐款标注来源。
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