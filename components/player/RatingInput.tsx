"use client";

import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  levelDescription,
  parseDupr,
  SELF_RATING_MAX,
  SELF_RATING_MIN,
  SELF_RATING_STEP,
} from "@/lib/player/levels";
import type { RatingMode } from "@/lib/player/types";

/** What the player entered. In DUPR mode without a DUPR, selfRating is used. */
export interface RatingValue {
  selfRating: number;
  duprText: string;
  duprId: string;
  noDupr: boolean;
}

/** The rating as join_session / update_my_rating expect it, or an error message. */
export function ratingPayload(
  mode: RatingMode,
  v: RatingValue,
): { selfRating?: number; duprRating?: number } | { error: string } {
  if (mode === "dupr" && !v.noDupr) {
    const dupr = parseDupr(v.duprText);
    if (dupr === null) return { error: "Enter your DUPR rating, 2.000 to 8.000." };
    return { duprRating: dupr };
  }
  return { selfRating: v.selfRating };
}

const sliderClass =
  "py-4 [&_[data-slot=slider-track]]:h-2.5 [&_[data-slot=slider-range]]:bg-court [&_[data-slot=slider-thumb]]:size-8 [&_[data-slot=slider-thumb]]:border-2 [&_[data-slot=slider-thumb]]:border-court [&_[data-slot=slider-thumb]]:shadow-md";

export function RatingInput({
  mode,
  value,
  onChange,
}: {
  mode: RatingMode;
  value: RatingValue;
  onChange: (next: RatingValue) => void;
}) {
  const id = useId();
  const showDupr = mode === "dupr" && !value.noDupr;

  if (showDupr) {
    const invalid = value.duprText.trim() !== "" && parseDupr(value.duprText) === null;
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-dupr`} className="text-base font-semibold">
            Your DUPR rating
          </Label>
          <Input
            id={`${id}-dupr`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 3.742"
            value={value.duprText}
            aria-invalid={invalid || undefined}
            onChange={(e) => onChange({ ...value, duprText: e.target.value })}
            className="h-14 text-2xl font-bold tabular"
          />
          {invalid && <p className="text-sm font-medium text-danger">Use a number from 2.000 to 8.000.</p>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-duprid`} className="text-base font-semibold">
            DUPR ID <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id={`${id}-duprid`}
            autoComplete="off"
            value={value.duprId}
            onChange={(e) => onChange({ ...value, duprId: e.target.value })}
            className="h-12 text-base"
          />
        </div>
        <button
          type="button"
          className="min-h-12 self-start text-base font-semibold text-court underline underline-offset-4 dark:text-ball"
          onClick={() => onChange({ ...value, noDupr: true })}
        >
          I don&apos;t have a DUPR
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <Label id={`${id}-label`} className="text-base font-semibold">
          Your level
        </Label>
        <span className="text-[1.75rem] leading-none font-bold tabular" aria-hidden>
          {value.selfRating.toFixed(1)}
        </span>
      </div>
      <Slider
        aria-labelledby={`${id}-label`}
        min={SELF_RATING_MIN}
        max={SELF_RATING_MAX}
        step={SELF_RATING_STEP}
        value={[value.selfRating]}
        onValueChange={([r]) => onChange({ ...value, selfRating: r })}
        className={sliderClass}
      />
      <p className="min-h-12 text-base font-medium text-foreground" aria-live="polite">
        &ldquo;{levelDescription(value.selfRating)}&rdquo;
      </p>
      {mode === "dupr" && (
        <button
          type="button"
          className="min-h-12 self-start text-base font-semibold text-court underline underline-offset-4 dark:text-ball"
          onClick={() => onChange({ ...value, noDupr: false })}
        >
          I have a DUPR rating
        </button>
      )}
    </div>
  );
}
