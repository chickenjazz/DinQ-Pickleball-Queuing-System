"use client";

import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";

import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import {
  PRESET_LABELS,
  TAG_CHIPS,
  WEIGHT_KEYS,
  WEIGHT_LABELS,
  WEIGHT_MAX,
  WEIGHT_MIN,
  type WeightKey,
} from "@/lib/admin/setup";
import type { MatchingPreset } from "@/lib/admin/types";
import type { Weights } from "@/lib/matchmaking";
import { cn } from "@/lib/utils";

/** Shared organizer form controls (setup page + live Settings sheet). */

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">{title}</h2>
      {hint ? <p className="-mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}

export function Segmented({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit rounded-full border bg-card p-1">
      {options.map((o) => (
        <button
          type="button"
          role="radio"
          aria-checked={value === o.value}
          key={o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-10 rounded-full px-5 font-semibold disabled:opacity-60",
            value === o.value ? "bg-court text-line" : "text-muted-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-12 items-center gap-3 text-left disabled:opacity-50"
    >
      <span
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 rounded-full transition-colors",
          checked ? "bg-court" : "bg-border",
        )}
      >
        <span
          className={cn(
            "absolute top-1 size-5 rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </span>
      <span className="flex flex-col">
        <span className="text-base">{label}</span>
        {hint ? <span className="text-sm text-muted-foreground">{hint}</span> : null}
      </span>
    </button>
  );
}

/** Fair / Balanced / Social / Custom cards. */
export function PresetPicker({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: MatchingPreset;
  onChange: (p: MatchingPreset) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={cn("grid gap-2", compact ? "grid-cols-2" : "sm:grid-cols-4")} role="radiogroup" aria-label="Matching preset">
      {(Object.keys(PRESET_LABELS) as MatchingPreset[]).map((p) => (
        <button
          type="button"
          role="radio"
          aria-checked={value === p}
          key={p}
          disabled={disabled}
          onClick={() => onChange(p)}
          className={cn(
            "rounded-xl border-2 p-3 text-left disabled:opacity-60",
            value === p ? "border-court bg-court/10" : "border-border bg-card",
            p === "custom" && value !== p && "border-dashed",
          )}
        >
          <span className="block text-lg font-semibold">{PRESET_LABELS[p].label}</span>
          {!compact ? <span className="block text-sm text-muted-foreground">{PRESET_LABELS[p].hint}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Custom preset sliders, 0–10 in 0.5 steps (DESIGN §4.1). */
export function WeightsEditor({
  weights,
  onChange,
  onCommit,
  disabled,
}: {
  weights: Weights;
  onChange: (key: WeightKey, value: number) => void;
  /** Called when a drag ends (the live sheet saves here, not on every step). */
  onCommit?: (key: WeightKey, value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-x-6 gap-y-4 rounded-xl border bg-card p-4 sm:grid-cols-2" data-testid="weights-editor">
      {WEIGHT_KEYS.map((k) => (
        <div key={k} className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-semibold">{WEIGHT_LABELS[k].label}</span>
            <span className="text-lg font-bold tabular" data-testid={`weight-${k}`}>
              {weights[k].toFixed(1)}
            </span>
          </div>
          <Slider
            aria-label={WEIGHT_LABELS[k].label}
            min={WEIGHT_MIN}
            max={WEIGHT_MAX}
            step={0.5}
            disabled={disabled}
            value={[weights[k]]}
            onValueChange={(v) => onChange(k, v[0] ?? 0)}
            onValueCommit={(v) => onCommit?.(k, v[0] ?? 0)}
          />
          <span className="text-sm text-muted-foreground">{WEIGHT_LABELS[k].hint}</span>
        </div>
      ))}
    </div>
  );
}

/** Free-text court tag with quick chips ("Beginner", "Intermediate", "Competitive 4.0+"). */
export function CourtTagInput({
  label,
  value,
  onChange,
  onCommit,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Called on blur / chip tap / clear (the live sheet saves here). */
  onCommit?: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="w-20 shrink-0 font-medium">{label}</span>
        <Input
          aria-label={`${label} tag`}
          placeholder="Tag (optional)"
          value={value}
          maxLength={32}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => onCommit?.(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCommit?.((e.target as HTMLInputElement).value);
            }
          }}
          className="h-10"
        />
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${label} tag suggestions`}>
        {TAG_CHIPS.map((t) => {
          const on = value.trim().toLowerCase() === t.toLowerCase();
          return (
            <button
              type="button"
              key={t}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => {
                const next = on ? "" : t;
                onChange(next);
                onCommit?.(next);
              }}
              className={cn(
                "h-8 rounded-full border px-3 text-sm font-medium disabled:opacity-60",
                on ? "border-court bg-court text-line" : "bg-background",
              )}
            >
              {t}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Two big score steppers (0–30), used by End match and Set score. */
export function ScoreSteppers({
  a,
  b,
  onChange,
  labelA = "Team A",
  labelB = "Team B",
}: {
  a: number;
  b: number;
  onChange: (a: number, b: number) => void;
  labelA?: string;
  labelB?: string;
}) {
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
      <Stepper label={labelA} value={a} onChange={(v) => onChange(v, b)} />
      <span className="text-2xl font-bold text-muted-foreground">–</span>
      <Stepper label={labelB} value={b} onChange={(v) => onChange(a, v)} />
    </div>
  );
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(30, v)));
  return (
    <div className="flex flex-col items-center gap-2" role="group" aria-label={`${label} score`}>
      <span className="max-w-full truncate text-sm font-semibold text-muted-foreground">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => set(value - 1)}
          disabled={value <= 0}
          aria-label={`${label} minus one`}
          className="grid size-12 place-items-center rounded-full border text-xl disabled:opacity-40"
        >
          <Minus className="size-5" />
        </button>
        <output className="w-14 text-center text-4xl font-bold tabular" aria-label={`${label} score value`}>
          {value}
        </output>
        <button
          type="button"
          onClick={() => set(value + 1)}
          disabled={value >= 30}
          aria-label={`${label} plus one`}
          className="grid size-12 place-items-center rounded-full border text-xl disabled:opacity-40"
        >
          <Plus className="size-5" />
        </button>
      </div>
    </div>
  );
}
