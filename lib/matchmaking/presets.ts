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

/** Window size: 12 players, or 16 when skill weights (balance + spread) outweigh wait. */
export function defaultWindowSize(w: Weights): number {
  return w.balance + w.spread > w.wait ? 16 : 12;
}
