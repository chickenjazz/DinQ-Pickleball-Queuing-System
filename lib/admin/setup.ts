import { PRESETS, resolveWeights, type Weights } from "@/lib/matchmaking";

import type { CourtRow, MatchingPreset, SessionWithP2 } from "./types";

/** Session setup form (DESIGN §4.1). */
export interface SessionForm {
  name: string;
  /** Court ids switched on for this session. */
  activeCourtIds: string[];
  /** Per-court tag for this session ("" = no tag). */
  courtTags: Record<string, string>;
  preset: MatchingPreset;
  /** Weights saved with the session: the preset's, or the Custom sliders. */
  weights: Weights;
  checkinSeconds: number;
  /** null = break timeout off. */
  breakTimeoutMinutes: number | null;
  stacksEnabled: boolean;
  autoApprovePairs: boolean;
  leaderboardVisibility: "on" | "off" | "staff";
  tvRotateLeaderboard: boolean;
  /** sessions.auto_fill: free courts fill on their own (F16a). */
  autoFill: boolean;
}

export const PRESET_LABELS: Record<MatchingPreset, { label: string; hint: string }> = {
  fair: { label: "Fair", hint: "Longest wait plays next; mixes partners" },
  balanced: { label: "Balanced", hint: "Even teams and similar levels on court" },
  social: { label: "Social", hint: "New partners and opponents every game" },
  custom: { label: "Custom", hint: "Set each weight yourself" },
};

export const WEIGHT_KEYS = ["wait", "balance", "spread", "partner", "opponent", "sitout", "games"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

export const WEIGHT_LABELS: Record<WeightKey, { label: string; hint: string }> = {
  wait: { label: "Wait time", hint: "Longest-waiting players first" },
  balance: { label: "Even teams", hint: "Team averages close together" },
  spread: { label: "Similar levels", hint: "Small skill range on one court" },
  partner: { label: "New partners", hint: "Avoid repeat partners" },
  opponent: { label: "New opponents", hint: "Avoid repeat opponents" },
  sitout: { label: "No double sit-outs", hint: "Nobody passed over twice" },
  games: { label: "Even games played", hint: "Fewer games plays sooner" },
};

export const WEIGHT_MIN = 0;
export const WEIGHT_MAX = 10;

/** Quick chips for court tags (DESIGN §4.1). */
export const TAG_CHIPS = ["Beginner", "Intermediate", "Competitive 4.0+"] as const;

const clampWeight = (v: number) => Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Math.round(v * 2) / 2));

/** Weights for a preset choice: the preset's own, or clamped Custom sliders. */
export function weightsFor(preset: MatchingPreset, custom?: Partial<Weights>): Weights {
  if (preset !== "custom") return { ...PRESETS[preset] };
  const w = resolveWeights("custom", custom);
  return Object.fromEntries(WEIGHT_KEYS.map((k) => [k, clampWeight(w[k])])) as unknown as Weights;
}

/**
 * Switching preset in the form. Picking Custom starts the sliders from the
 * preset that was selected (DESIGN §4.1); picking a named preset resets them.
 */
export function selectPreset(f: SessionForm, preset: MatchingPreset): SessionForm {
  if (preset === f.preset) return f;
  return { ...f, preset, weights: preset === "custom" ? weightsFor("custom", f.weights) : weightsFor(preset) };
}

export function setWeight(f: SessionForm, key: WeightKey, value: number): SessionForm {
  return { ...f, preset: "custom", weights: { ...f.weights, [key]: clampWeight(value) } };
}

export function defaultSessionForm(courts: CourtRow[], now = new Date()): SessionForm {
  const day = now.toLocaleDateString("en-US", { weekday: "long" });
  const active = courts.filter((c) => c.active);
  return {
    name: `${day} Open Play`,
    activeCourtIds: active.map((c) => c.id),
    courtTags: Object.fromEntries(active.map((c) => [c.id, c.default_tag ?? ""])),
    preset: "fair",
    weights: weightsFor("fair"),
    checkinSeconds: 120,
    breakTimeoutMinutes: 45,
    stacksEnabled: true,
    autoApprovePairs: false,
    leaderboardVisibility: "on",
    tvRotateLeaderboard: true,
    autoFill: true,
  };
}

export function formFromSession(
  s: SessionWithP2,
  courts: CourtRow[],
  sessionCourts: { court_id: string; active: boolean; tag: string | null }[],
): SessionForm {
  const sc = new Map(sessionCourts.map((x) => [x.court_id, x]));
  const venueActive = courts.filter((c) => c.active);
  return {
    name: s.name ?? "",
    activeCourtIds: venueActive.filter((c) => sc.get(c.id)?.active ?? sessionCourts.length === 0).map((c) => c.id),
    courtTags: Object.fromEntries(venueActive.map((c) => [c.id, sc.get(c.id)?.tag ?? c.default_tag ?? ""])),
    preset: s.preset,
    weights: weightsFor(s.preset, (s.weights ?? {}) as Partial<Weights>),
    checkinSeconds: s.checkin_seconds,
    breakTimeoutMinutes: s.break_timeout_minutes,
    stacksEnabled: s.stacks_enabled,
    autoApprovePairs: s.auto_approve_pairs,
    leaderboardVisibility: (["on", "off", "staff"] as const).includes(s.leaderboard_visibility as "on")
      ? (s.leaderboard_visibility as SessionForm["leaderboardVisibility"])
      : "on",
    tvRotateLeaderboard: s.tv_rotate_leaderboard,
    autoFill: s.auto_fill ?? true,
  };
}

/** Returns a user-facing problem with the form, or null when it can be saved. */
export function validateSessionForm(f: SessionForm, opts: { starting: boolean }): string | null {
  const name = f.name.trim();
  if (name.length < 1) return "Give the session a name";
  if (name.length > 80) return "Keep the name under 80 characters";
  if (!Number.isInteger(f.checkinSeconds) || f.checkinSeconds < 30 || f.checkinSeconds > 600) {
    return "Check-in time must be between 30 and 600 seconds";
  }
  if (f.breakTimeoutMinutes != null && (f.breakTimeoutMinutes < 1 || f.breakTimeoutMinutes > 240)) {
    return "Break timeout must be between 1 and 240 minutes";
  }
  if (opts.starting && f.activeCourtIds.length === 0) return "Turn on at least one court to start";
  return null;
}

/** Columns written to public.sessions (staff may write them directly under RLS). */
export function sessionColumns(f: SessionForm) {
  return {
    name: f.name.trim(),
    preset: f.preset,
    // Snapshot of the preset's weights (SCHEMA §3), or the Custom sliders.
    weights: { ...weightsFor(f.preset, f.weights) },
    checkin_seconds: f.checkinSeconds,
    break_timeout_minutes: f.breakTimeoutMinutes,
    stacks_enabled: f.stacksEnabled,
    auto_approve_pairs: f.autoApprovePairs,
    leaderboard_visibility: f.leaderboardVisibility,
    tv_rotate_leaderboard: f.tvRotateLeaderboard,
    auto_fill: f.autoFill,
  };
}

/** One session_courts row per venue court, so on/off is explicit for every court. */
export function sessionCourtRows(sessionId: string, f: SessionForm, courts: CourtRow[]) {
  const on = new Set(f.activeCourtIds);
  return courts
    .filter((c) => c.active)
    .map((c) => ({
      session_id: sessionId,
      court_id: c.id,
      active: on.has(c.id),
      tag: (f.courtTags[c.id] ?? "").trim() || null,
    }));
}

/** Next label for an added court: "Court 7" after Court 1–6. */
export function nextCourtLabel(courts: Pick<CourtRow, "label">[]): { label: string; n: number } {
  let max = 0;
  for (const c of courts) {
    const m = /(\d+)\s*$/.exec(c.label);
    if (m) max = Math.max(max, Number(m[1]));
  }
  const n = Math.max(max, courts.length) + 1;
  return { label: `Court ${n}`, n };
}
