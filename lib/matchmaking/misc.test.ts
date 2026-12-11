import { describe, expect, it } from 'vitest';
import { estimateGamesUntilPlay, estimateWaitMinutes, formatGamesUntilPlay } from './eta';
import { buildHistory, opponentCount, pairKey, partnerCount, wereLastPartners } from './history';
import { PRESETS, defaultWindowSize, resolveWeights } from './presets';
import {
  displayRating,
  engineRating,
  expectedScore,
  formatRating,
  kFactor,
  marginFactor,
  rateMatch,
  seedElo,
} from './rating';
import { buildUnits } from './units';

describe('rating (Elo-lite)', () => {
  it('seeds and maps back', () => {
    expect(seedElo(3.0)).toBe(1000);
    expect(seedElo(4.5)).toBe(1600);
    expect(seedElo(2.0)).toBe(600);
    expect(displayRating(seedElo(3.5))).toBe(3.5);
    expect(displayRating(seedElo(4.237), 'dupr')).toBe(4.24);
    expect(displayRating(seedElo(6.2))).toBe(5.0); // internal scale clamps to 5.0
    expect(displayRating(seedElo(6.2), 'dupr')).toBe(6.2);
    expect(formatRating(seedElo(4.237), 'dupr')).toBe('4.24 Dinq est.');
  });

  it('expected score', () => {
    expect(expectedScore(1000, 1000)).toBeCloseTo(0.5);
    expect(expectedScore(1400, 1000)).toBeCloseTo(0.909, 3);
    expect(expectedScore(1000, 1400) + expectedScore(1400, 1000)).toBeCloseTo(1);
  });

  it('margin factor caps at 8 points', () => {
    expect(marginFactor(2)).toBeCloseTo(1.125);
    expect(marginFactor(8)).toBeCloseTo(1.5);
    expect(marginFactor(11)).toBeCloseTo(1.5);
  });

  it('K schedule 40/24/16, DUPR seeds start at 24', () => {
    expect(kFactor(0)).toBe(40);
    expect(kFactor(9)).toBe(40);
    expect(kFactor(10)).toBe(24);
    expect(kFactor(29)).toBe(24);
    expect(kFactor(30)).toBe(16);
    expect(kFactor(0, 'dupr')).toBe(24);
    expect(kFactor(30, 'dupr')).toBe(16);
  });

  it('rateMatch: winners gain, losers lose, zero-sum at equal K, upsets move more', () => {
    const p = (id: string, elo: number, g = 0) => ({ playerId: id, elo, ratedGames: g });
    const even = rateMatch({ teamA: [p('a', 1000), p('b', 1000)], teamB: [p('c', 1000), p('d', 1000)], scoreA: 11, scoreB: 9 });
    expect(even[0].delta).toBeCloseTo(40 * 1.125 * 0.5);
    expect(even.reduce((s, d) => s + d.delta, 0)).toBeCloseTo(0);
    const upset = rateMatch({ teamA: [p('a', 900), p('b', 900)], teamB: [p('c', 1300), p('d', 1300)], scoreA: 11, scoreB: 9 });
    const fav = rateMatch({ teamA: [p('a', 1300), p('b', 1300)], teamB: [p('c', 900), p('d', 900)], scoreA: 11, scoreB: 9 });
    expect(upset[0].delta).toBeGreaterThan(fav[0].delta);
    expect(upset[2].delta).toBeLessThan(0);
    const noMargin = rateMatch({ teamA: [p('a', 1000), p('b', 1000)], teamB: [p('c', 1000), p('d', 1000)], scoreA: 11, scoreB: 0, useMargin: false });
    expect(noMargin[0].delta).toBeCloseTo(20);
    expect(() => rateMatch({ teamA: [p('a', 1000), p('b', 1000)], teamB: [p('c', 1000), p('d', 1000)], scoreA: 5, scoreB: 5 })).toThrow();
  });

  it('engine rating blends seed → Elo-lite over the first 5 games', () => {
    expect(engineRating(3.5, undefined, 0)).toBe(3.5);
    expect(engineRating(3.5, seedElo(4.5), 0)).toBe(3.5);
    expect(engineRating(3.5, seedElo(4.5), 5)).toBeCloseTo(4.5);
    expect(engineRating(3.5, seedElo(4.5), 2)).toBeCloseTo(3.9);
  });
});

describe('presets', () => {
  it('matches ARCHITECTURE §5.3', () => {
    // Fair partner/opponent/games tuned with the simulator (see presets.ts).
    expect(PRESETS.fair).toEqual({ wait: 10, balance: 1, spread: 0.5, partner: 3, opponent: 1, sitout: 3, games: 2 });
    expect(PRESETS.balanced).toEqual({ wait: 4, balance: 6, spread: 4, partner: 1, opponent: 0.5, sitout: 3, games: 0 });
    expect(PRESETS.social).toEqual({ wait: 4, balance: 1, spread: 1, partner: 6, opponent: 3, sitout: 3, games: 0 });
  });

  it('resolveWeights merges custom values and ignores junk', () => {
    expect(resolveWeights()).toEqual(PRESETS.fair);
    expect(resolveWeights('social', { wait: 7 }).wait).toBe(7);
    expect(resolveWeights('balanced', { balance: Number.NaN }).balance).toBe(6);
    expect(resolveWeights('custom', { partner: 9 })).toEqual({ ...PRESETS.fair, partner: 9 });
  });

  it('window = max(12, 2 × eligible ÷ free courts), +4 for skill presets, capped at 20', () => {
    // Light pools: the 12-player floor (16 with the skill bonus).
    expect(defaultWindowSize(PRESETS.fair)).toBe(12);
    expect(defaultWindowSize(PRESETS.social, 5, 1)).toBe(12);
    expect(defaultWindowSize(PRESETS.balanced, 5, 1)).toBe(16);
    // 2 × 14 ÷ 2 = 14.
    expect(defaultWindowSize(PRESETS.fair, 14, 2)).toBe(14);
    expect(defaultWindowSize(PRESETS.balanced, 14, 2)).toBe(18);
    // Dense Philippine open play (e.g. 24 waiting, 1 free court): capped at 20.
    expect(defaultWindowSize(PRESETS.fair, 24, 1)).toBe(20);
    expect(defaultWindowSize(PRESETS.balanced, 24, 1)).toBe(20);
    expect(defaultWindowSize(PRESETS.fair, 50, 3)).toBe(20); // ceil(33.3) → cap
    expect(defaultWindowSize(PRESETS.fair, 13, 3)).toBe(12); // ceil(8.7) → floor 12
    expect(defaultWindowSize(PRESETS.fair, 30, 0)).toBe(20); // 0 free courts treated as 1
  });
});

describe('history', () => {
  it('counts partners and opponents by sorted pair', () => {
    const h = buildHistory([
      { teamA: ['b', 'a'], teamB: ['c', 'd'] },
      { teamA: ['a', 'b'], teamB: ['d', 'e'] },
    ]);
    expect(pairKey('b', 'a')).toBe('a|b');
    expect(partnerCount(h, 'b', 'a')).toBe(2);
    expect(partnerCount(h, 'c', 'd')).toBe(1);
    expect(opponentCount(h, 'a', 'd')).toBe(2);
    expect(opponentCount(h, 'e', 'b')).toBe(1);
    expect(opponentCount(h, 'a', 'b')).toBe(0);
    // Most recent partners only.
    expect(wereLastPartners(h, 'a', 'b')).toBe(true);
    expect(wereLastPartners(h, 'd', 'e')).toBe(true);
    // c has not played since partnering d, so for c it would repeat their last game.
    expect(wereLastPartners(h, 'c', 'd')).toBe(true);
    expect(wereLastPartners(h, 'a', 'd')).toBe(false);
  });
});

describe('units', () => {
  it('stack waitSince = max(member waitSince), members untouched', () => {
    const cands = [
      { playerId: 'a', rating: 3, waitSince: 100, gamesPlayed: 0, sitOutsInARow: 0, pairId: 'P' },
      { playerId: 'b', rating: 3, waitSince: 500, gamesPlayed: 0, sitOutsInARow: 0, pairId: 'P' },
      { playerId: 'c', rating: 3, waitSince: 300, gamesPlayed: 0, sitOutsInARow: 0 },
    ];
    const { eligible } = buildUnits(cands);
    expect(eligible.map((u) => u.id)).toEqual(['c', 'pair:P']);
    expect(eligible[1].waitSince).toBe(500);
    expect(cands[0].waitSince).toBe(100);
  });
});

describe('eta', () => {
  it('estimates from queue position, courts and game length', () => {
    expect(estimateWaitMinutes(0, 4, 720)).toBe(2); // half a 3-min slot ≈ 1.5 → 2
    expect(estimateWaitMinutes(3, 4, 720)).toBe(2);
    expect(estimateWaitMinutes(4, 4, 720)).toBe(5);
    expect(estimateWaitMinutes(11, 2, 900)).toBe(19);
    expect(estimateWaitMinutes(8, 0, 720)).toBeNull();
    expect(estimateWaitMinutes(8, 4, 720)! > estimateWaitMinutes(4, 4, 720)!).toBe(true);
    // A free court takes the first 4 now.
    expect(estimateWaitMinutes(3, 4, 900, 1)).toBe(0);
    expect(estimateWaitMinutes(4, 4, 900, 1)).toBe(estimateWaitMinutes(0, 4, 900));
  });

  it('estimates games until play', () => {
    // 4 courts: the next freed court (≈ half a slot) takes positions 0–3.
    expect(estimateGamesUntilPlay(0, 4)).toBe(0.1); // 0.5 / 4 = 0.125
    expect(estimateGamesUntilPlay(3, 4)).toBe(0.1);
    expect(estimateGamesUntilPlay(4, 4)).toBe(0.4); // 1.5 / 4
    // 10 players per court on 4 courts: the back of 24 waiting ≈ 1.4 games (PRD §9 minimum 1.5).
    expect(estimateGamesUntilPlay(23, 4)).toBe(1.4);
    // 12 per court: back of 32 waiting ≈ 1.9 games (minimum 2).
    expect(estimateGamesUntilPlay(31, 4)).toBe(1.9);
    expect(estimateGamesUntilPlay(7, 1)).toBe(1.5);
    // Free courts fill first.
    expect(estimateGamesUntilPlay(7, 3, 2)).toBe(0);
    expect(estimateGamesUntilPlay(8, 3, 2)).toBe(0.2);
    expect(estimateGamesUntilPlay(5, 0)).toBeNull();
    expect(estimateGamesUntilPlay(5, 0, 2)).toBe(0);
    // Monotone in position; consistent with minutes.
    for (let p = 0; p < 40; p++) expect(estimateGamesUntilPlay(p + 1, 4)!).toBeGreaterThanOrEqual(estimateGamesUntilPlay(p, 4)!);
    expect(estimateWaitMinutes(23, 4, 900)).toBe(Math.round(((5.5 / 4) * 900) / 60));
  });

  it('formats games until play', () => {
    expect(formatGamesUntilPlay(0)).toBe('Next game');
    expect(formatGamesUntilPlay(1)).toBe('~1 game');
    expect(formatGamesUntilPlay(1.5)).toBe('~1.5 games');
    expect(formatGamesUntilPlay(null)).toBe('Waiting for courts');
  });
});
