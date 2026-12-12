/**
 * Elo-lite (docs/ARCHITECTURE.md §5.4). Pure functions.
 *
 * Internal Elo: 1000 = 3.0, 400 Elo per rating point. The same linear map
 * seeds from a self-rating (2.0–5.0) or a DUPR rating (2.000–8.000).
 */

export type RatingMode = 'internal' | 'dupr';
export type SeedSource = 'self' | 'dupr';

export const ELO_BASE = 1000;
export const ELO_PER_POINT = 400;

export function seedElo(value: number): number {
  return ELO_BASE + (value - 3.0) * ELO_PER_POINT;
}

/** Elo back to the rating scale, unrounded and unclamped. */
export function eloToScale(elo: number): number {
  return 3.0 + (elo - ELO_BASE) / ELO_PER_POINT;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Rating as displayed for the venue mode: 2.0–5.0 (1 dp) or DUPR scale (2 dp, "Dinq est."). */
export function displayRating(elo: number, mode: RatingMode = 'internal'): number {
  const v = eloToScale(elo);
  if (mode === 'dupr') return Math.round(clamp(v, 2, 8) * 100) / 100;
  return Math.round(clamp(v, 2, 5) * 10) / 10;
}

export function formatRating(elo: number, mode: RatingMode = 'internal'): string {
  return mode === 'dupr' ? `${displayRating(elo, 'dupr').toFixed(2)} Dinq est.` : displayRating(elo).toFixed(1);
}

export function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}

export function marginFactor(pointDiff: number): number {
  return 1 + Math.min(Math.abs(pointDiff), 8) / 16;
}

/** K = 40 for the first 10 games, then 24, then 16 from 30 games. DUPR seeds start at 24. */
export function kFactor(ratedGames: number, seed: SeedSource = 'self'): number {
  if (ratedGames >= 30) return 16;
  if (ratedGames >= 10) return 24;
  return seed === 'dupr' ? 24 : 40;
}

export interface RatedPlayer {
  playerId: string;
  elo: number;
  ratedGames: number;
  seed?: SeedSource;
}

export interface RatedMatch {
  teamA: [RatedPlayer, RatedPlayer];
  teamB: [RatedPlayer, RatedPlayer];
  scoreA: number;
  scoreB: number;
  /** Apply the optional margin factor (default true). */
  useMargin?: boolean;
}

export interface RatingDelta {
  playerId: string;
  before: number;
  delta: number;
  after: number;
}

/** Δ = K · margin · (S − E) for each player; team Elo is the average of its two players. */
export function rateMatch(m: RatedMatch): RatingDelta[] {
  if (m.scoreA === m.scoreB) throw new Error('rateMatch: ties are not rated');
  const ea = (m.teamA[0].elo + m.teamA[1].elo) / 2;
  const eb = (m.teamB[0].elo + m.teamB[1].elo) / 2;
  const expA = expectedScore(ea, eb);
  const sA = m.scoreA > m.scoreB ? 1 : 0;
  const margin = m.useMargin === false ? 1 : marginFactor(m.scoreA - m.scoreB);
  const one = (p: RatedPlayer, s: number, e: number): RatingDelta => {
    const delta = kFactor(p.ratedGames, p.seed) * margin * (s - e);
    return { playerId: p.playerId, before: p.elo, delta, after: p.elo + delta };
  };
  return [
    ...m.teamA.map((p) => one(p, sA, expA)),
    ...m.teamB.map((p) => one(p, 1 - sA, 1 - expA)),
  ];
}

/**
 * Rating the engine uses, on the 2.0–5.0 scale: Elo-lite once a player has 5+
 * rated games, otherwise a linear blend from the seed toward Elo-lite.
 */
export function engineRating(seedValue: number, elo: number | undefined, ratedGames: number): number {
  if (elo === undefined || ratedGames <= 0) return seedValue;
  const live = eloToScale(elo);
  if (ratedGames >= 5) return live;
  const w = ratedGames / 5;
  return (1 - w) * seedValue + w * live;
}
