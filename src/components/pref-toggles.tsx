"use client";

import { PREF_LABELS, type Prefs } from "@/lib/types";

/**
 * 偏好开关：勾选 = 特别在意（权重 ×1.5），不勾选 = 按位置/场地的通用权重。
 * 值沿用引擎的 0–5 语义：选中写 5，取消写 0。
 */
export function PrefToggles({
  value,
  onChange,
  disabled = false,
}: {
  value: Partial<Record<keyof Prefs, number>>;
  onChange: (next: Partial<Record<keyof Prefs, number>>) => void;
  disabled?: boolean;
}) {
  const keys = Object.keys(PREF_LABELS) as (keyof Prefs)[];
  return (
    <div className="flex flex-wrap gap-2">
      {keys.map((k) => {
        const on = (value[k] ?? 0) > 0;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange({ ...value, [k]: on ? 0 : 5 })}
            className={`rounded-full border px-3 py-1.5 text-xs transition disabled:opacity-50 ${
              on
                ? "border-accent/60 bg-accent/15 text-accent"
                : "border-line bg-panel2 text-fog hover:border-fog/40 hover:text-snow"
            }`}
          >
            {on ? "✓ " : ""}
            {PREF_LABELS[k]}
          </button>
        );
      })}
    </div>
  );
}
