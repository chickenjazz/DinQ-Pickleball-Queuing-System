import type { Preset, Weights } from './types';

/**
 * Preset weights (docs/ARCHITECTURE.md §5.3).
 * Fair was tuned with the simulator (20 players, 4 courts, 2 h, seeds 1–10):
 * partner 1→3, opponent 0.5→1 and a games-played term of 2 cut the
 * repeat-partner rate from 64% to ~17% at +4% wait p95, with no wider
 * games-played spread. Together with the 60 s wait tolerance in the engine
 * this lets a foursome that came off one court be broken up.
 */
export const PRESETS: Record<Exclude<Preset, 'custom'>, Weights> = {
  fair: { wait: 10, balance: 1, spread: 0.5, partner: 3, opponent: 1, sitout: 3, games: 2 },
  balanced: { wait: 4, balance: 6, spread: 4, partner: 1, opponent: 0.5, sitout: 3, games: 0 },
  social: { wait: 4, balance: 1, spread: 1, partner: 6, opponent: 3, sitout: 3, games: 0 },
};

export const DEFAULT_PRESET: Preset = 'fair';

/**
 * Weights for a preset, with optional overrides. 'custom' starts from Fair so
 * a partially-filled slider set still produces sane weights.
 */
export function resolveWeights(preset: Preset = DEFAULT_PRESET, custom?: Partial<Weights>): Weights {
  const base = preset === 'custom' ? PRESETS.fair : PRESETS[preset];
  const out: Weights = { ...base };
  if (custom) {
    for (const k of ['wait', 'balance', 'spread', 'partner', 'opponent', 'sitout', 'games'] as (keyof Weights)[]) {
      const v = custom[k];
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
  }
  return out;
}

export const MIN_WINDOW = 12;
export const MAX_WINDOW = 20;
export const SKILL_WINDOW_BONUS = 4;

/**
 * Candidate window in players, anchor included (ARCHITECTURE §5.2 step 4):
 * max(12, 2 × eligible players ÷ free courts), +4 when skill weights
 * (balance + spread) outweigh wait, capped at 20 overall. The cap applies
 * after the bonus so a solo anchor scores at most C(19,3) × 3 = 2 907 splits.
 */
export function defaultWindowSize(w: Weights, eligiblePlayers = 0, freeCourts = 1): number {
  const perCourt = Math.ceil((2 * eligiblePlayers) / Math.max(1, freeCourts));
  const bonus = w.balance + w.spread > w.wait ? SKILL_WINDOW_BONUS : 0;
  return Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, perCourt) + bonus);
}
