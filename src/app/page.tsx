"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { type Prefs } from "@/lib/types";
import { PrefToggles } from "@/components/pref-toggles";
import demoSnapshot from "@/lib/demo-snapshot.json";

type Tab = "form" | "text";
type Step = "form" | "clarify";

interface FormState {
  age: string;
  gender: string;
  height: string;
  weight: string;
  sizeEU: string;
  width: string;
  arch: string;
  highInstep: boolean;
  court: string;
  freq: string;
  position: string;
  budgetMax: number;
  style: string[];
  prefs: Prefs;
}

const initialForm: FormState = {
  age: "24",
  gender: "男",
  height: "178",
  weight: "72",
  sizeEU: "42",
  width: "宽",
  arch: "正常",
  highInstep: true,
  court: "室外",
  freq: "每周 2–3 次",
  position: "后卫",
  budgetMax: 800,
  style: ["突破", "投射"],
  prefs: {
    cushion: 5,
    containment: 0,
    lightweight: 0,
    durability: 5,
    breathability: 0,
    grip: 0,
    support: 0,
    stability: 0,
    bounce: 0,
    looks: 0,
  },
};

const inputCls =
  "w-full rounded-lg border border-line bg-panel2 px-3 py-2 text-sm text-snow placeholder:text-fog/50 focus:border-accent/60 focus:outline-none";

function ChoiceRow({
  options,
  value,
  onChange,
  multi = false,
}: {
  options: string[];
  value: string | string[];
  onChange: (v: string | string[]) => void;
  multi?: boolean;
}) {
  const active = (o: string) =>
    Array.isArray(value) ? value.includes(o) : value === o;
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => {
            if (multi) {
              const arr = Array.isArray(value) ? value : [];
              onChange(
                arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o],
              );
            } else {
              onChange(o);
            }
          }}
          className={`rounded-full border px-3 py-1.5 text-xs transition ${
            active(o)
              ? "border-accent/60 bg-accent/15 text-accent"
              : "border-line bg-panel2 text-fog hover:border-fog/40 hover:text-snow"
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

const EXAMPLES = [
  "24 岁，178/72，42 码宽脚，室外水泥地，后卫，突破多，预算 800 以内，缓震要够",
  "大学生打内线，130 斤，想要轻一点、透气，预算 500 左右",
  "窄脚射手，室内木地板，耐磨无所谓，包裹和缓震优先",
];

export default function HomePage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("form");
  const [step, setStep] = useState<Step>("form");
  const [form, setForm] = useState<FormState>(initialForm);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [agentPrev, setAgentPrev] = useState<{ profile?: object; clarifyCount?: number }>({});

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function callAgent(input: string, prev: { profile?: object; clarifyCount?: number }) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, prev }),
      });
      if (!res.ok) throw new Error(res.status === 401 ? '未授权：请先访问 /unlock 解锁' : `请求失败 ${res.status}`);
      const data = await res.json();
      if (data.phase === "clarify") {
        setQuestion(data.question);
        setAgentPrev({ profile: data.profile, clarifyCount: data.clarifyCount });
        setAnswer("");
        setStep("clarify");
      } else {
        sessionStorage.setItem("shooze_live", JSON.stringify(data));
        router.push("/results?live=1");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "未知错误");
    } finally {
      setLoading(false);
    }
  }

  const submitForm = () => {
    const profile = {
      age: Number(form.age) || undefined,
      gender: form.gender,
      height: Number(form.height) || undefined,
      weight: Number(form.weight) || undefined,
      sizeEU: Number(form.sizeEU) || undefined,
      width: form.width,
      arch: form.arch,
      highInstep: form.highInstep,
      court: form.court === "都打" ? "混合" : form.court,
      freq: form.freq,
      position: form.position,
      style: form.style,
      budgetMax: form.budgetMax,
      prefs: form.prefs,
    };
    callAgent("表单画像已填写", { profile });
  };

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="pointer-events-none absolute inset-0 grid-bg" />
      <div className="pointer-events-none absolute -top-48 left-1/2 h-[560px] w-[880px] -translate-x-1/2 rounded-full bg-accent/5 blur-3xl" />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-sm font-black text-ink">
            SZ
          </div>
          <div>
            <div className="text-sm font-semibold tracking-wide">
              ShoeZe <span className="font-normal text-fog">· 鞋择</span>
            </div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-fog">
              Basketball Shoe Agent
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden rounded-full border border-line bg-panel2 px-3 py-1 text-[11px] text-fog sm:inline">
            M3 · 真实引擎预览
          </span>
          <span className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-[11px] text-accent">
            作品集项目
          </span>
        </div>
      </header>

      <main className="relative mx-auto grid max-w-6xl gap-10 px-6 pb-24 pt-6 lg:grid-cols-[1.02fr_1fr] lg:gap-14">
        <section className="pt-4">
          <div className="text-[11px] uppercase tracking-[0.3em] text-accent">
            Stop guessing · 12 维画像
          </div>
          <h1 className="mt-4 text-4xl font-black leading-[1.15] tracking-tight sm:text-5xl">
            球鞋不用猜，
            <br />
            让 Agent 说清
            <span className="text-accent">为什么</span>。
          </h1>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-fog">
            填写 12 维画像或说一句话，ShoeZe 从现役鞋库里筛出 Top 10，
            每一双都带适配度拆解与可溯源的评测证据——不是给你 100 篇测评，
            而是帮你做决定。
          </p>

          <div className="mt-8 grid max-w-md grid-cols-3 divide-x divide-line">
            {[
              ["12", "维画像"],
              ["150", "双现役鞋库"],
              ["10", "条推荐 · 带证据"],
            ].map(([num, label]) => (
              <div key={label} className="px-4 first:pl-0 last:pr-0">
                <div className="font-mono text-2xl font-bold text-snow">{num}</div>
                <div className="mt-1 text-[11px] text-fog">{label}</div>
              </div>
            ))}
          </div>

          <div className="mt-8 overflow-hidden rounded-xl border border-line">
            {/* AI 插画主视觉（非实物图），见 data/assets.manifest.json */}
            <div className="relative">
              <img src="/images/hero.png" alt="ShoeZe 主视觉 · AI 插画" className="h-44 w-full object-cover opacity-90" />
              <span className="absolute bottom-2 right-2 rounded-full border border-white/20 bg-black/55 px-2 py-0.5 text-[9px] tracking-wide text-white/80">
                AI 插画 · 非实物
              </span>
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-line bg-panel/60 p-4 font-mono text-[11px] leading-6 text-fog">
            <div className="mb-2 text-[10px] uppercase tracking-[0.25em] text-fog/70">
              agent trace · 示意
            </div>
            <div>
              <span className="text-accent">▸ extract_profile</span> 缺失 2
              项 · 置信度 0.86
            </div>
            <div>
              <span className="text-accent">▸ clarify</span> 进攻方式？
              （高影响字段）
            </div>
            <div>
              <span className="text-accent">▸ recall</span> {demoSnapshot.totalShoes} → 硬约束{" "}
              {demoSnapshot.candidateCount} → 精排 Top 10
            </div>
            <div>
              <span className="text-accent">▸ score + rerank</span> 示例画像离线快照 ·
              模板解释
            </div>
          </div>
        </section>

        <section>
          <div className="rounded-2xl border border-line bg-panel/80 p-6 shadow-2xl shadow-black/40 backdrop-blur">
            {step === "form" ? (
              <>
                <div className="mb-5 flex rounded-lg border border-line bg-panel2 p-1 text-xs">
                  {(
                    [
                      ["form", "表单模式"],
                      ["text", "一句话描述"],
                    ] as [Tab, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setTab(key)}
                      className={`flex-1 rounded-md px-3 py-2 transition ${
                        tab === key
                          ? "bg-accent/15 font-semibold text-accent"
                          : "text-fog hover:text-snow"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {tab === "form" ? (
                  <div className="space-y-5">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">年龄</label>
                        <input
                          className={inputCls}
                          value={form.age}
                          onChange={(e) => set("age", e.target.value)}
                          inputMode="numeric"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">性别</label>
                        <select
                          className={inputCls}
                          value={form.gender}
                          onChange={(e) => set("gender", e.target.value)}
                        >
                          {["男", "女", "不限"].map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">身高 / cm</label>
                        <input
                          className={inputCls}
                          value={form.height}
                          onChange={(e) => set("height", e.target.value)}
                          inputMode="numeric"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">体重 / kg</label>
                        <input
                          className={inputCls}
                          value={form.weight}
                          onChange={(e) => set("weight", e.target.value)}
                          inputMode="numeric"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">鞋码 / EU</label>
                        <input
                          className={inputCls}
                          value={form.sizeEU}
                          onChange={(e) => set("sizeEU", e.target.value)}
                          inputMode="numeric"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-fog">每周频次</label>
                        <select
                          className={inputCls}
                          value={form.freq}
                          onChange={(e) => set("freq", e.target.value)}
                        >
                          {["每周 1 次", "每周 2–3 次", "每周 4 次以上"].map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 text-[11px] text-fog">脚型</div>
                      <div className="space-y-2">
                        <ChoiceRow
                          options={["窄", "标准", "宽"]}
                          value={form.width}
                          onChange={(v) => set("width", v as string)}
                        />
                        <div className="flex items-center gap-2">
                          <ChoiceRow
                            options={["扁平", "正常", "高足弓"]}
                            value={form.arch}
                            onChange={(v) => set("arch", v as string)}
                          />
                          <button
                            type="button"
                            onClick={() => set("highInstep", !form.highInstep)}
                            className={`rounded-full border px-3 py-1.5 text-xs transition ${
                              form.highInstep
                                ? "border-accent/60 bg-accent/15 text-accent"
                                : "border-line bg-panel2 text-fog hover:text-snow"
                            }`}
                          >
                            高脚背
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 text-[11px] text-fog">场地 / 打法</div>
                      <div className="space-y-2">
                        <ChoiceRow
                          options={["室内", "室外", "都打"]}
                          value={form.court}
                          onChange={(v) => set("court", v as string)}
                        />
                        <ChoiceRow
                          options={["后卫", "锋线", "内线"]}
                          value={form.position}
                          onChange={(v) => set("position", v as string)}
                        />
                        <ChoiceRow
                          options={["突破", "投射", "背身", "防守蓝领"]}
                          value={form.style}
                          multi
                          onChange={(v) => set("style", v as string[])}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 flex items-center justify-between text-[11px] text-fog">
                        <span>预算上限</span>
                        <span className="font-mono text-snow">¥{form.budgetMax}</span>
                      </div>
                      <input
                        type="range"
                        min={300}
                        max={2000}
                        step={50}
                        value={form.budgetMax}
                        onChange={(e) => set("budgetMax", Number(e.target.value))}
                      />
                    </div>

                    <div>
                      <div className="mb-2 flex items-center justify-between text-[11px] text-fog">
                        <span>特别在意的方面（可多选）</span>
                        <span className="text-fog/60">不勾选 = 通用权重</span>
                      </div>
                      <PrefToggles
                        value={form.prefs}
                        onChange={(next) => set("prefs", { ...form.prefs, ...next })}
                      />
                      <p className="mt-2 text-[10px] leading-relaxed text-fog/60">
                        勾选后该维度权重 ×1.5；建议选 1–3 项，选太多会互相稀释。
                      </p>
                    </div>

                    <button
                      onClick={submitForm}
                      disabled={loading}
                      className="h-12 w-full rounded-xl bg-accent text-sm font-bold text-ink transition hover:brightness-110 disabled:opacity-50"
                    >
                      {loading ? "Agent 分析中…" : "生成我的 Top 10 →"}
                    </button>
                    {error && <p className="text-center text-[11px] text-ember">{error}</p>}
                    <p className="text-center text-[10px] text-fog/70">
                      真实引擎 · 150 双鞋库 · 真实证据 + Mock 均标注
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <textarea
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="用一句话描述你的需求，例如：24 岁 178/72，42 码宽脚，室外打球，后卫突破多，预算 800 以内，缓震优先……"
                      className={`${inputCls} h-40 resize-none leading-relaxed`}
                    />
                    <div>
                      <div className="mb-2 text-[11px] text-fog">
                        试试这些示例
                      </div>
                      <div className="space-y-2">
                        {EXAMPLES.map((ex) => (
                          <button
                            key={ex}
                            onClick={() => setText(ex)}
                            className="block w-full rounded-lg border border-line bg-panel2 px-3 py-2 text-left text-[11px] leading-relaxed text-fog transition hover:border-accent/40 hover:text-snow"
                          >
                            {ex}
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      onClick={() => callAgent(text, {})}
                      disabled={loading || !text.trim()}
                      className="h-12 w-full rounded-xl bg-accent text-sm font-bold text-ink transition hover:brightness-110 disabled:opacity-50"
                    >
                      {loading ? "Agent 理解中…" : "让 Agent 理解 →"}
                    </button>
                    {error && <p className="text-center text-[11px] text-ember">{error}</p>}
                    <p className="text-center text-[10px] text-fog/70">
                      真实引擎 · 150 双鞋库 · 真实证据 + Mock 均标注
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent text-[10px] font-black text-ink">
                    SZ
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-line bg-panel2 p-4 text-sm leading-relaxed text-snow/90">
                    {question}
                    <span className="mt-2 block text-[11px] text-fog">
                      Agent 追问 {agentPrev.clarifyCount ?? 1}/2 · 回答后继续
                    </span>
                  </div>
                </div>

                <div className="space-y-2 pl-11">
                  <input
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && answer.trim() && !loading) callAgent(answer, agentPrev);
                    }}
                    placeholder="输入回答，例如：预算 800 以内 / 室外 / 后卫"
                    className={inputCls}
                  />
                  <button
                    onClick={() => callAgent(answer, agentPrev)}
                    disabled={loading || !answer.trim()}
                    className="h-11 w-full rounded-xl bg-accent text-sm font-bold text-ink transition hover:brightness-110 disabled:opacity-50"
                  >
                    {loading ? "Agent 分析中…" : "回答并继续 →"}
                  </button>
                  {error && <p className="text-[11px] text-ember">{error}</p>}
                  <button
                    onClick={() => callAgent("跳过追问", { ...agentPrev, clarifyCount: 2 })}
                    disabled={loading}
                    className="text-[11px] text-fog underline underline-offset-4 hover:text-snow"
                  >
                    跳过追问，直接看 Top 10
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 text-center text-[10px] text-fog/60">
            ShoeZe 2026 · 作品集项目 · 推荐仅供选购参考
          </div>
        </section>
      </main>
    </div>
  );
}
