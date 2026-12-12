import { describe, expect, it } from 'vitest';
import { pickMatch, rankPicks } from './engine';
import { buildHistory } from './history';
import { mulberry32 } from './sim';
import type { Candidate, EngineInput, MatchPick, Preset, Stack } from './types';
import { buildUnits } from './units';

const MIN = 60_000;
const NOW = 120 * MIN;

function c(playerId: string, rating: number, waitMin: number, extra: Partial<Candidate> = {}): Candidate {
  return { playerId, rating, waitSince: NOW - waitMin * MIN, gamesPlayed: 0, sitOutsInARow: 0, ...extra };
}

const four = (p: MatchPick) => [...p.teamA, ...p.teamB].sort().join(',');
const sameTeam = (p: MatchPick, a: string, b: string) =>
  (p.teamA.includes(a) && p.teamA.includes(b)) || (p.teamB.includes(a) && p.teamB.includes(b));

function randomInput(seed: number, preset: Preset): EngineInput {
  const rng = mulberry32(seed);
  const n = 5 + Math.floor(rng() * 14);
  const pool: Candidate[] = [];
  for (let i = 0; i < n; i++) {
    pool.push(c(`p${i}`, 2 + Math.round(rng() * 6) / 2, Math.floor(rng() * 30), { sitOutsInARow: rng() < 0.2 ? 1 : 0 }));
  }
  const history = buildHistory(
    Array.from({ length: 5 }, () => {
      const ids = pool.map((p) => p.playerId).sort(() => rng() - 0.5);
      return { teamA: [ids[0], ids[1]] as [string, string], teamB: [ids[2], ids[3]] as [string, string] };
    }),
  );
  return { candidates: pool, history, preset, now: NOW };
}

describe('rankPicks', () => {
  it('rank 0 is exactly pickMatch (property, 200 random pools × presets)', () => {
    const presets: Preset[] = ['fair', 'balanced', 'social'];
    for (let t = 0; t < 200; t++) {
      const input = randomInput(1000 + t, presets[t % 3]);
      const best = pickMatch(input);
      const ranked = rankPicks(input, 5);
      if (!best) {
        expect(ranked).toEqual([]);
        continue;
      }
      expect(ranked[0].teamA).toEqual(best.teamA);
      expect(ranked[0].teamB).toEqual(best.teamB);
      expect(ranked[0].score).toBeCloseTo(best.score, 9);
      expect(ranked[0].passedOverIds).toEqual(best.passedOverIds);
    }
  });

  it('returns distinct foursomes, best first, all with the same anchor', () => {
    for (let t = 0; t < 100; t++) {
      const input = randomInput(5000 + t, 'balanced');
      const ranked = rankPicks(input, 6);
      if (ranked.length === 0) continue;
      const keys = ranked.map(four);
      expect(new Set(keys).size).toBe(keys.length);
      const head = buildUnits(input.candidates).eligible[0];
      for (let i = 0; i < ranked.length; i++) {
        expect(ranked[i].anchorUnitId).toBe(ranked[0].anchorUnitId);
        expect([...ranked[i].teamA, ...ranked[i].teamB]).toContain(head.memberIds[0]);
        if (i > 0) expect(ranked[i].score).toBeLessThanOrEqual(ranked[i - 1].score + 1e-9);
      }
    }
  });

  it('lists every distinct foursome with the anchor when k is large', () => {
    const pool = [c('a', 3, 30), c('b', 3, 20), c('c', 3, 15), c('d', 3, 10), c('e', 3, 5), c('f', 3, 1)];
    const ranked = rankPicks({ candidates: pool, now: NOW, strictSitOuts: false }, Infinity);
    // a + any 3 of the other 5 = C(5,3) = 10 foursomes.
    expect(ranked).toHaveLength(10);
    expect(ranked.every((p) => [...p.teamA, ...p.teamB].includes('a'))).toBe(true);
    expect(rankPicks({ candidates: pool, now: NOW }, 3)).toHaveLength(3);
  });

  it('never splits a pair and never breaks a group', () => {
    const pool = [
      c('x1', 3, 40), c('x2', 3, 38), // pair
      c('s1', 3.5, 35), c('s2', 2.5, 30), c('s3', 4, 25), c('s4', 3, 20),
      c('g1', 3, 50), c('g2', 3, 50), c('g3', 3, 50), c('g4', 3, 2), // group queues at 2 min
    ];
    const stacks: Stack[] = [
      { id: 'P', kind: 'pair', memberIds: ['x1', 'x2'] },
      { id: 'G', kind: 'group', memberIds: ['g1', 'g2', 'g3', 'g4'] },
    ];
    const ranked = rankPicks({ candidates: pool, stacks, now: NOW, preset: 'balanced' }, Infinity);
    expect(ranked.length).toBeGreaterThan(1);
    for (const p of ranked) {
      const ids = [...p.teamA, ...p.teamB];
      expect(ids).toContain('x1'); // the pair is the anchor
      expect(sameTeam(p, 'x1', 'x2')).toBe(true);
      expect(ids.some((id) => id.startsWith('g'))).toBe(false);
    }
  });

  it('keeps strict sit-outs: no alternative passes over someone already passed over', () => {
    // 'owed' was passed over last fill; every pick that leaves owed out while
    // taking someone who waited less is illegal and must not be offered.
    const pool = [
      c('head', 3, 30),
      c('owed', 3, 25, { sitOutsInARow: 1 }),
      c('n1', 3, 20), c('n2', 3, 15), c('n3', 3, 10), c('n4', 3, 5),
    ];
    const ranked = rankPicks({ candidates: pool, now: NOW }, Infinity);
    expect(ranked.length).toBeGreaterThan(1);
    for (const p of ranked) expect([...p.teamA, ...p.teamB]).toContain('owed');
  });

  it('is deterministic and returns [] for k < 1 or no legal court', () => {
    const input = randomInput(77, 'social');
    expect(rankPicks(input, 4)).toEqual(rankPicks({ ...input, candidates: [...input.candidates].reverse() }, 4));
    expect(rankPicks(input, 0)).toEqual([]);
    expect(rankPicks({ candidates: [c('a', 3, 1), c('b', 3, 1), c('c', 3, 1)], now: NOW }, 3)).toEqual([]);
  });
});
