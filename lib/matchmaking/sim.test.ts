import { describe, expect, it } from 'vitest';
import { simulate, theoreticalMinWait, type SimConfig, type SimMetrics } from './sim';

/**
 * Dense Philippine open play (PRD §10): 8, 10, 12 players per court on 2, 4, 6
 * courts, 2 h, 15-min games (sd 2), with churn. CI runs seeds 1–3 to keep the
 * suite fast; set SIM_SEEDS=10 for the full acceptance run used in reports.
 * Known residual at 10 seeds: Fair 12×6 seed 10 ends at spread 2 (see todo).
 */
const SEEDS = Array.from({ length: Number(process.env.SIM_SEEDS ?? 3) }, (_, i) => i + 1);
const CHURN = { lateFrac: 0.15, breakFrac: 0.1, leaveFrac: 0.05 };
const GAME_MIN = 15;

type NumKey = { [K in keyof SimMetrics]: SimMetrics[K] extends number ? K : never }[keyof SimMetrics];

function run(cfg: Omit<SimConfig, 'seed' | 'churn'>): SimMetrics[] {
  return SEEDS.map((seed) => simulate({ ...cfg, seed, churn: CHURN }));
}
const mean = (ms: SimMetrics[], k: NumKey) => ms.reduce((s, m) => s + m[k], 0) / ms.length;

describe('simulator basics', () => {
  it('is deterministic for a seed', () => {
    const cfg: SimConfig = { seed: 3, players: 40, courts: 4, preset: 'fair', churn: CHURN, pairs: 2, groupProb: 0.1 };
    expect(simulate(cfg)).toEqual(simulate(cfg));
  });

  it('theoretical minimum wait (PRD §9)', () => {
    expect(theoreticalMinWait(40, 4, 15)).toBeCloseTo(22.5);
    expect(theoreticalMinWait(32, 4, 15)).toBe(15);
    expect(theoreticalMinWait(12, 4, 15)).toBe(0);
  });

  it('16 players on 4 courts: the same four re-split so nobody partners their last-game partner', () => {
    for (const seed of [1, 2, 3]) {
      expect(simulate({ seed, players: 16, courts: 4, preset: 'fair' }).sameAsLastPartnerRate).toBe(0);
    }
  });
});

describe('acceptance at 8–12 players per court (docs/PLAN.md)', () => {
  const fairAt10: Record<number, SimMetrics[]> = {};

  for (const ppc of [8, 10, 12]) {
    for (const courts of [2, 4, 6]) {
      const players = ppc * courts;
      it(`Fair ${ppc}/court × ${courts} courts`, () => {
        const ms = run({ players, courts, preset: 'fair' });
        if (ppc === 10) fairAt10[courts] = ms;
        const minW = theoreticalMinWait(players, courts, GAME_MIN);
        for (const m of ms) {
          expect(m.gamesSpread).toBeLessThanOrEqual(1);
          expect(m.maxConsecutiveSitOuts).toBeLessThanOrEqual(1);
          expect(m.waitP50).toBeLessThanOrEqual(1.2 * minW);
          expect(m.repeatPartnerRate).toBeLessThan(0.25);
        }
      });
    }
  }

  for (const courts of [2, 4, 6]) {
    it(`Balanced 10/court × ${courts}: team gap < 0.3, p95 ≤ 1.3× Fair, never passed over twice`, () => {
      const ms = run({ players: 10 * courts, courts, preset: 'balanced' });
      const fair = fairAt10[courts] ?? run({ players: 10 * courts, courts, preset: 'fair' });
      expect(mean(ms, 'avgTeamGap')).toBeLessThan(0.3);
      expect(mean(ms, 'waitP95')).toBeLessThanOrEqual(1.3 * mean(fair, 'waitP95'));
      for (const m of ms) expect(m.maxConsecutiveSitOuts).toBeLessThanOrEqual(1);
    });

    it(`Social 10/court × ${courts}: repeat-partner < 10%, never passed over twice`, () => {
      const ms = run({ players: 10 * courts, courts, preset: 'social' });
      for (const m of ms) {
        expect(m.repeatPartnerRate).toBeLessThan(0.1);
        expect(m.maxConsecutiveSitOuts).toBeLessThanOrEqual(1);
      }
    });
  }

  it.todo(
    'Fair 12/court × 6, seed 10 (SIM_SEEDS=10): spread 2 (89/90 Fair runs pass) — the strict anchor seats a 3-game player at 116 min while 2-game players miss the 120-min cutoff',
  );
});
