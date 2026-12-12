/** Self-rating levels for the join form and "Edit my level" (internal mode, 0.5 steps). */
export const SELF_RATING_MIN = 2.0;
export const SELF_RATING_MAX = 5.0;
export const SELF_RATING_STEP = 0.5;
export const DEFAULT_SELF_RATING = 3.0;

export const DUPR_MIN = 2.0;
export const DUPR_MAX = 8.0;

const LEVEL_DESCRIPTIONS: Record<string, string> = {
  "2.0": "New to pickleball, learning the rules",
  "2.5": "Can keep a short rally going",
  "3.0": "Rallies well, learning to dink and drop",
  "3.5": "Consistent dinks, can sustain rallies",
  "4.0": "Solid third shots, plays with a plan",
  "4.5": "Strong and consistent, few unforced errors",
  "5.0": "Tournament level, wins with strategy",
};

export function levelDescription(rating: number): string {
  return LEVEL_DESCRIPTIONS[snapSelfRating(rating).toFixed(1)] ?? "";
}

/** Clamp to 2.0–5.0 and round to the nearest 0.5. */
export function snapSelfRating(rating: number): number {
  if (!Number.isFinite(rating)) return DEFAULT_SELF_RATING;
  const snapped = Math.round(rating / SELF_RATING_STEP) * SELF_RATING_STEP;
  return Math.min(SELF_RATING_MAX, Math.max(SELF_RATING_MIN, snapped));
}

/** Parse a DUPR rating typed by the player: 2.000–8.000, up to 3 decimals. Null if invalid. */
export function parseDupr(input: string): number | null {
  const trimmed = input.trim().replace(",", ".");
  if (!/^\d(\.\d{0,3})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < DUPR_MIN || value > DUPR_MAX) return null;
  return value;
}
