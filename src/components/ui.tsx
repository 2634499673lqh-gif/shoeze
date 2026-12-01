import type { ReactNode } from "react";

import { SHOE_PHOTO_SOURCE } from "./shoe-photos";

export function Chip({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: "default" | "accent" | "ember" | "ghost";
}) {
  const tones = {
    default: "border-line bg-panel2 text-snow/80",
    accent: "border-accent/40 bg-accent/10 text-accent",
    ember: "border-ember/40 bg-ember/10 text-ember",
    ghost: "border-transparent bg-white/5 text-fog",
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function ScoreRing({ value, size = 64 }: { value: number; size?: number }) {
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#1C202B"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#C8F04B"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center leading-none">
          <div className="text-base font-bold text-snow">{Math.round(pct)}</div>
          <div className="mt-0.5 text-[9px] uppercase tracking-widest text-fog">fit</div>
        </div>
      </div>
    </div>
  );
}

export function Radar({ values, size = 96 }: { values: number[]; size?: number }) {
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 6;
  const n = values.length;

  const point = (i: number, ratio: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [cx + Math.cos(a) * R * ratio, cy + Math.sin(a) * R * ratio] as const;
  };
  const ring = (ratio: number) =>
    Array.from({ length: n }, (_, i) => point(i, ratio).join(",")).join(" ");
  const shape = values
    .map((v, i) => point(i, Math.max(0.08, Math.min(1, v / 10))).join(","))
    .join(" ");

  return (
    <svg width={size} height={size} aria-hidden className="shrink-0">
      {[0.35, 0.7, 1].map((r) => (
        <polygon key={r} points={ring(r)} fill="none" stroke="#242936" strokeWidth="1" />
      ))}
      {values.map((_, i) => {
        const [x, y] = point(i, 1);
        return (
          <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="#1C202B" strokeWidth="1" />
        );
      })}
      <polygon points={shape} fill="rgba(200,240,75,0.16)" stroke="#C8F04B" strokeWidth="1.5" />
    </svg>
  );
}

/** 品牌示意插画（AI 生成 · 非实物图），按鞋 id 前缀映射，见 data/assets.manifest.json */
export function brandArt(shoeId: string): string {
  return `/images/brands/${shoeId.replace(/-\d+$/, "")}.webp`;
}

/** 真实商品/社区图优先（来源见 shoe-photos.ts），无实物图的鞋款回退 AI 插画并标注 */
export function shoeImage(shoeId: string): { src: string; caption: string; real: boolean } {
  const source = SHOE_PHOTO_SOURCE[shoeId];
  return source
    ? { src: `/images/shoes/${shoeId}.webp`, caption: source, real: true }
    : { src: brandArt(shoeId), caption: "AI 插画 · 非实物", real: false };
}
