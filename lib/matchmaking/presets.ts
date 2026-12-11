import type { Preset, Weights } from './types';

/** Preset weights (docs/ARCHITECTURE.md §5.3). */
export const PRESETS: Record<Exclude<Preset, 'custom'>, Weights> = {
  fair: { wait: 10, balance: 1, spread: 0.5, partner: 1, opponent: 0.5, sitout: 3 },
  balanced: { wait: 4, balance: 6, spread: 4, partner: 1, opponent: 0.5, sitout: 3 },
  social: { wait: 4, balance: 1, spread: 1, partner: 6, opponent: 3, sitout: 3 },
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
    for (const k of Object.keys(out) as (keyof Weights)[]) {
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
