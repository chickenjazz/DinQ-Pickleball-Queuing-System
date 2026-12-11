import { describe, expect, it } from 'vitest';
import { pickMatch } from './engine';
import { buildHistory } from './history';
import { mulberry32 } from './sim';
import type { Candidate, EngineInput, MatchPick, Preset, Stack } from './types';
import { buildUnits } from './units';

const MIN = 60_000;
const NOW = 120 * MIN;

/** Candidate who has waited `waitMin` minutes at NOW. */
function c(playerId: string, rating: number, waitMin: number, extra: Partial<Candidate> = {}): Candidate {
  return { playerId, rating, waitSince: NOW - waitMin * MIN, gamesPlayed: 0, sitOutsInARow: 0, ...extra };
}

function players(pick: MatchPick | null): string[] {
  expect(pick).not.toBeNull();
  return [...pick!.teamA, ...pick!.teamB].sort();
}

function sameTeam(pick: MatchPick, a: string, b: string): boolean {
  return (pick.teamA.includes(a) && pick.teamA.includes(b)) || (pick.teamB.includes(a) && pick.teamB.includes(b));
}

function teamGap(pick: MatchPick, pool: Candidate[]): number {
  const r = (id: string) => pool.find((p) => p.playerId === id)!.rating;
  return Math.abs((r(pick.teamA[0]) + r(pick.teamA[1])) / 2 - (r(pick.teamB[0]) + r(pick.teamB[1])) / 2);
}

describe('anchor', () => {
  it('always includes the longest-waiting eligible player (property, 300 random pools × presets)', () => {
    const rng = mulberry32(42);
    const presets: Preset[] = ['fair', 'balanced', 'social'];
    for (let t = 0; t < 300; t++) {
      const n = 4 + Math.floor(rng() * 16);
      const pool: Candidate[] = [];
      for (let i = 0; i < n; i++) {
        pool.push(
          c(`p${i}`, 2 + Math.round(rng() * 6) / 2, Math.floor(rng() * 30), {
            sitOutsInARow: Math.floor(rng() * 2),
          }),
        );
      }
      const history = buildHistory(
        Array.from({ length: 6 }, () => {
          const ids = pool.map((p) => p.playerId).sort(() => rng() - 0.5);
          return { teamA: [ids[0], ids[1]] as [string, string], teamB: [ids[2], ids[3]] as [string, string] };
        }),
      );
      const preset = presets[t % 3];
      const pick = pickMatch({ candidates: pool, history, preset, now: NOW });
      const head = buildUnits(pool).eligible[0];
      expect(players(pick)).toContain(head.memberIds[0]);
      expect(pick!.anchorUnitId).toBe(head.id);
    }
  });

  it('keeps a rating outlier anchor even under Balanced', () => {
    const pool = [
      c('star', 5.0, 30),
      c('a', 3.0, 20),
      c('b', 3.0, 19),
      c('d', 3.0, 18),
      c('e', 3.0, 17),
      c('f', 3.0, 16),
    ];
    const pick = pickMatch({ candidates: pool, preset: 'balanced', now: NOW });
    expect(players(pick)).toContain('star');
    expect(pick!.teamA).toContain('star');
    expect(pick!.explanation).toMatch(/^waited longest: star \(30 min\); teams /);
  });
});

describe('stack of 4 (group)', () => {
  // m1..m4 waited 3/5/7/10 min; solos waited 4..9 min; two late solos 1–2 min.
  const group: Stack = { id: 'G', kind: 'group', memberIds: ['m1', 'm2', 'm3', 'm4'] };
  const pool = (): Candidate[] => [
    c('m1', 3.5, 3),
    c('m2', 3.5, 5),
    c('m3', 3.5, 7),
    c('m4', 3.5, 10),
    c('s4', 3.5, 4),
    c('s5', 3.5, 5.5),
    c('s6', 3.5, 6),
    c('s7', 3.5, 7.5),
    c('s8', 3.5, 8),
    c('s9', 3.5, 9),
    c('late1', 3.5, 1),
    c('late2', 3.5, 2),
  ];

  it('queues at its latest member (3 min) and takes the full court at the head', () => {
    let candidates = pool();
    const units = buildUnits(candidates, [group]);
    const g = units.all.find((u) => u.id === 'group:G')!;
    expect(g.waitSince).toBe(NOW - 3 * MIN);
    // In line after every solo who waited 4–9 min.
    const order = units.eligible.map((u) => u.id);
    expect(order.indexOf('group:G')).toBe(order.indexOf('s4') + 1);

    const picks: string[][] = [];
    for (let i = 0; i < 3; i++) {
      const pick = pickMatch({ candidates, stacks: [group], now: NOW });
      const ids = players(pick);
      picks.push(ids);
      candidates = candidates.filter((p) => !ids.includes(p.playerId));
    }
    // Solos who waited 4–9 min all play before the stack; nothing is held back by it.
    expect(picks[0]).toEqual(['s6', 's7', 's8', 's9']);
    expect(picks[1]).toEqual(['late1', 'late2', 's4', 's5']);
    // The stack reaches the head and plays together.
    expect(picks[2]).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('a group anchor gets the best-balanced split', () => {
    const candidates = [c('a', 2.5, 20, { groupId: 'G' }), c('b', 3.0, 20, { groupId: 'G' }), c('d', 4.0, 20, { groupId: 'G' }), c('e', 4.5, 20, { groupId: 'G' }), c('x', 3.0, 1)];
    const pick = pickMatch({ candidates, now: NOW })!;
    expect(pick.unitIds).toEqual(['group:G']);
    expect(sameTeam(pick, 'a', 'e')).toBe(true);
    expect(pick.explanation).toContain('group stack takes the court');
  });

  it('keeps a pair inside a group on one team', () => {
    const candidates = ['a', 'b', 'd', 'e'].map((id, i) => c(id, [2.5, 4.5, 3.0, 4.0][i], 10));
    const stacks: Stack[] = [
      { id: 'G', kind: 'group', memberIds: ['a', 'b', 'd', 'e'] },
      { id: 'P', kind: 'pair', memberIds: ['b', 'e'] }, // the unbalanced pairing, chosen on purpose
    ];
    const pick = pickMatch({ candidates, stacks, preset: 'balanced', now: NOW })!;
    expect(sameTeam(pick, 'b', 'e')).toBe(true);
  });

  it('cancelled stack: members return at their own original waitSince', () => {
    const candidates = pool();
    // No stacks passed = the stack was cancelled. m4 (10 min) is now the head.
    const pick = pickMatch({ candidates, now: NOW });
    expect(pick!.anchorUnitId).toBe('m4');
    expect(players(pick)).toEqual(['m4', 's7', 's8', 's9']);
    // Same members' records were never modified by the stack.
    expect(candidates.find((p) => p.playerId === 'm4')!.waitSince).toBe(NOW - 10 * MIN);
  });

  it('members of an active stack are never picked as solos', () => {
    const rng = mulberry32(7);
    for (let t = 0; t < 100; t++) {
      const candidates = pool().map((p) => ({ ...p, rating: 2 + Math.round(rng() * 6) / 2 }));
      const pick = pickMatch({ candidates, stacks: [group], preset: (['fair', 'balanced', 'social'] as const)[t % 3], now: NOW })!;
      const ids = players(pick);
      const members = ids.filter((id) => id.startsWith('m'));
      expect(members.length === 0 || members.length === 4).toBe(true);
    }
  });

  it('a stack with a member on break is skipped, and its members stay held', () => {
    const candidates = [
      c('m1', 3.5, 30, { groupId: 'G', status: 'break' }),
      c('m2', 3.5, 30, { groupId: 'G' }),
      c('m3', 3.5, 30, { groupId: 'G' }),
      c('m4', 3.5, 30, { groupId: 'G' }),
      c('s1', 3.5, 5),
      c('s2', 3.5, 4),
      c('s3', 3.5, 3),
      c('s4', 3.5, 2),
    ];
    const pick = pickMatch({ candidates, now: NOW });
    expect(players(pick)).toEqual(['s1', 's2', 's3', 's4']);
    // With only held players left, nobody can play.
    expect(pickMatch({ candidates: candidates.slice(0, 4).concat(c('s5', 3, 1)), now: NOW })).toBeNull();
  });

  it('a stack with a member missing (e.g. still on court) is ineligible', () => {
    const candidates = [c('m1', 3.5, 30), c('m2', 3.5, 30), c('m3', 3.5, 30), ...['s1', 's2', 's3', 's4'].map((id) => c(id, 3.5, 2))];
    const pick = pickMatch({ candidates, stacks: [group], now: NOW });
    expect(players(pick)).toEqual(['s1', 's2', 's3', 's4']);
  });
});

describe('pairs', () => {
  it('a pair is always on the same team (property)', () => {
    const rng = mulberry32(99);
    for (let t = 0; t < 200; t++) {
      const n = 6 + Math.floor(rng() * 10);
      const candidates: Candidate[] = [];
      for (let i = 0; i < n; i++) candidates.push(c(`p${i}`, 2 + Math.round(rng() * 6) / 2, Math.floor(rng() * 30)));
      const stacks: Stack[] = [
        { id: 'A', kind: 'pair', memberIds: ['p0', 'p1'] },
        { id: 'B', kind: 'pair', memberIds: ['p2', 'p3'] },
      ];
      const pick = pickMatch({ candidates, stacks, preset: (['fair', 'balanced', 'social'] as const)[t % 3], now: NOW })!;
      const ids = players(pick);
      for (const [x, y] of [['p0', 'p1'], ['p2', 'p3']]) {
        expect(ids.includes(x)).toBe(ids.includes(y));
        if (ids.includes(x)) expect(sameTeam(pick, x, y)).toBe(true);
      }
    }
  });

  it('pair vs pair', () => {
    const candidates = [c('a', 3, 10, { pairId: 'P' }), c('b', 4, 12, { pairId: 'P' }), c('d', 3.5, 8, { pairId: 'Q' }), c('e', 3.5, 9, { pairId: 'Q' })];
    const pick = pickMatch({ candidates, now: NOW })!;
    expect(pick.unitIds).toEqual(['pair:P', 'pair:Q']);
    expect(pick.teamA).toEqual(['a', 'b']);
    expect(pick.teamB).toEqual(['d', 'e']);
  });

  it('pair anchor + 2 solos, and a pair queues at its latest member', () => {
    const candidates = [c('a', 3, 30, { pairId: 'P' }), c('b', 3, 12, { pairId: 'P' }), c('s1', 3, 20), c('s2', 3, 15), c('s3', 3, 14), c('s4', 3, 1)];
    // Pair waits 12 min (latest member), so s1/s2/s3 are ahead of it.
    const first = pickMatch({ candidates, now: NOW })!;
    expect(first.anchorUnitId).toBe('s1');
    const rest = candidates.filter((p) => !['s1', 's2', 's3'].includes(p.playerId)).concat(c('s5', 3, 2));
    const pick = pickMatch({ candidates: rest, now: NOW })!;
    expect(pick.anchorUnitId).toBe('pair:P');
    expect(pick.teamA).toEqual(['a', 'b']);
    expect(pick.teamB).toEqual(['s4', 's5']);
  });

  it("does not penalise a pair's own partnership as a repeat", () => {
    const history = buildHistory([{ teamA: ['a', 'b'], teamB: ['x', 'y'] }]);
    const candidates = [c('a', 3, 10, { pairId: 'P' }), c('b', 3, 10, { pairId: 'P' }), c('s1', 3, 9), c('s2', 3, 8)];
    const pick = pickMatch({ candidates, history, preset: 'social', now: NOW })!;
    expect(pick.breakdown.repeatPartners).toBe(0);
    expect(pick.explanation).toContain('no repeat partners');
  });
});

describe('null and fallback', () => {
  it('returns null with fewer than 4 eligible players', () => {
    expect(pickMatch({ candidates: [], now: NOW })).toBeNull();
    expect(pickMatch({ candidates: [c('a', 3, 1), c('b', 3, 2), c('d', 3, 3)], now: NOW })).toBeNull();
    expect(pickMatch({ candidates: [c('a', 3, 1), c('b', 3, 2), c('d', 3, 3), c('e', 3, 4, { status: 'break' })], now: NOW })).toBeNull();
  });

  it('returns null when units cannot form a legal court (pair + pair-sized gap)', () => {
    const candidates = [c('a', 3, 5, { pairId: 'P' }), c('b', 3, 5, { pairId: 'P' }), c('s1', 3, 4)];
    expect(pickMatch({ candidates, now: NOW })).toBeNull();
  });

  it('respects court tags', () => {
    const beginnerOnly = (tag: string | null | undefined) => tag === 'beginner';
    const candidates = [c('a', 3, 30, { courtTagOk: beginnerOnly }), c('b', 3, 3), c('d', 3, 2), c('e', 3, 1), c('f', 3, 0)];
    expect(players(pickMatch({ candidates, now: NOW, courtTag: 'open' }))).not.toContain('a');
    expect(players(pickMatch({ candidates, now: NOW, courtTag: 'beginner' }))).toContain('a');
  });

  it('when the head cannot complete a court, the next unit fills it instead of idling', () => {
    const candidates = [c('s1', 3, 20), c('s2', 3, 15), ...['m1', 'm2', 'm3', 'm4'].map((id) => c(id, 3, 10, { groupId: 'G' }))];
    const pick = pickMatch({ candidates, now: NOW })!;
    expect(pick.unitIds).toEqual(['group:G']);
    expect(pick.passedOverIds).toEqual(['s1', 's2']);
    expect(pick.explanation).toMatch(/s1, s2 cannot complete a court yet/);
  });
});

describe('breaking up returning foursomes', () => {
  it('same four only: re-splits so nobody partners their last-game partner', () => {
    // A+B vs C+D is the only perfectly balanced split, and it is exactly last game's.
    const pool = [c('A', 2.5, 5), c('B', 4.5, 5), c('C', 3.5, 5), c('D', 3.5, 5)];
    const history = buildHistory([{ teamA: ['A', 'B'], teamB: ['C', 'D'] }]);
    for (const preset of ['fair', 'balanced', 'social'] as const) {
      const pick = pickMatch({ candidates: pool, history, preset, now: NOW })!;
      expect(sameTeam(pick, 'A', 'B')).toBe(false);
      expect(sameTeam(pick, 'C', 'D')).toBe(false);
    }
    // Without a last game on record, Balanced takes the balanced split.
    const fresh = pickMatch({ candidates: pool, preset: 'balanced', now: NOW })!;
    expect(sameTeam(fresh, 'A', 'B')).toBe(true);
  });

  it('same four only: rotates through all three splits over three games', () => {
    const pool = [c('A', 3, 5), c('B', 3, 5), c('C', 3, 5), c('D', 3, 5)];
    const past: { teamA: [string, string]; teamB: [string, string] }[] = [];
    const seen = new Set<string>();
    for (let g = 0; g < 3; g++) {
      const pick = pickMatch({ candidates: pool, history: buildHistory(past), now: NOW })!;
      seen.add([pick.teamA.join('+'), pick.teamB.join('+')].sort().join(' v '));
      past.push({ teamA: pick.teamA, teamB: pick.teamB });
    }
    expect(seen.size).toBe(3);
  });

  it('a deliberate pair keeps its partnership even though it was last game\'s', () => {
    const pool = [c('A', 3, 5, { pairId: 'P' }), c('B', 3, 5, { pairId: 'P' }), c('C', 3, 5), c('D', 3, 5)];
    const history = buildHistory([{ teamA: ['A', 'B'], teamB: ['C', 'D'] }]);
    const pick = pickMatch({ candidates: pool, history, now: NOW })!;
    expect(sameTeam(pick, 'A', 'B')).toBe(true); // pair stays; C+D cannot avoid each other
  });

  it('waits within the tolerance count as equal, so variety breaks up a stale foursome', () => {
    // W1–W4 came off court 50 s ago together (and have played together all session);
    // R1–R4 just came off another court. The anchor is still strictly W1.
    const SEC = 1000;
    const pool = [
      c('W1', 3.5, 50 / 60),
      ...['W2', 'W3', 'W4'].map((id) => c(id, 3.5, 50 / 60)),
      ...['R1', 'R2', 'R3', 'R4'].map((id) => ({ ...c(id, 3.5, 0), waitSince: NOW - 5 * SEC })),
    ];
    const history = buildHistory([
      { teamA: ['W1', 'W2'], teamB: ['W3', 'W4'] },
      { teamA: ['W1', 'W3'], teamB: ['W2', 'W4'] },
      { teamA: ['R1', 'R2'], teamB: ['R3', 'R4'] },
    ]);
    const strict = pickMatch({ candidates: pool, history, now: NOW, waitToleranceMs: 0 })!;
    expect(players(strict)).toEqual(['W1', 'W2', 'W3', 'W4']);

    const pick = pickMatch({ candidates: pool, history, now: NOW })!; // default 60 s
    const ids = players(pick);
    expect(ids).toContain('W1');
    expect(ids.filter((id) => id.startsWith('W')).length).toBeLessThan(4);
    expect(pick.breakdown.repeatPartners).toBe(0);
    // Waiters left behind are reported so their sit-out credit pulls them in next.
    expect(pick.passedOverIds.length).toBeGreaterThan(0);
    expect(pick.passedOverIds.every((id) => id.startsWith('W'))).toBe(true);
  });

  it('does not treat waits beyond the tolerance as equal', () => {
    const pool = [...['W1', 'W2', 'W3', 'W4'].map((id) => c(id, 3.5, 3)), ...['R1', 'R2', 'R3', 'R4'].map((id) => c(id, 3.5, 0))];
    const history = buildHistory([{ teamA: ['W1', 'W2'], teamB: ['W3', 'W4'] }]);
    expect(players(pickMatch({ candidates: pool, history, now: NOW }))).toEqual(['W1', 'W2', 'W3', 'W4']);
  });

  it('prefers players with fewer games when waits are equal (Fair games term)', () => {
    const pool = [c('A', 3, 5), c('B', 3, 5, { gamesPlayed: 3 }), c('C', 3, 5, { gamesPlayed: 3 }), c('D', 3, 5), c('E', 3, 5), c('F', 3, 5, { gamesPlayed: 3 })];
    const ids = players(pickMatch({ candidates: pool, now: NOW }));
    expect(ids.filter((id) => ['A', 'D', 'E'].includes(id)).length).toBe(3);
  });
});

describe('never passed over twice in a row', () => {
  it('someone passed over last fill is picked before anyone who waited less (all presets)', () => {
    // O (3.0) waited longer than the 4.5s but was passed over last time; Balanced
    // would otherwise keep building an all-4.5 court around A.
    const pool = [c('A', 4.5, 20), c('O', 2.0, 19, { sitOutsInARow: 1 }), c('C', 4.5, 18), c('D', 4.5, 17), c('E', 4.5, 16)];
    for (const preset of ['fair', 'balanced', 'social'] as const) {
      expect(players(pickMatch({ candidates: pool, preset, now: NOW }))).toContain('O');
    }
    // With the rule off, Balanced leaves O out again.
    expect(players(pickMatch({ candidates: pool, preset: 'balanced', now: NOW, strictSitOuts: false }))).not.toContain('O');
  });

  it('being skipped for someone with fewer games does not count as passed over', () => {
    // B has 3 games, D–E none; Fair's games term prefers D/E over B despite B's slightly longer wait.
    const pool = [c('A', 3, 20), c('B', 3, 10, { gamesPlayed: 3 }), c('C', 3, 9.5), c('D', 3, 9.5), c('E', 3, 9.5)];
    const pick = pickMatch({ candidates: pool, now: NOW })!;
    expect(players(pick)).toEqual(['A', 'C', 'D', 'E']);
    expect(pick.passedOverIds).toEqual([]);
    // Equal games: B is genuinely passed over.
    const even = pool.map((p) => ({ ...p, gamesPlayed: 0, rating: p.playerId === 'B' ? 5 : 3 }));
    const pick2 = pickMatch({ candidates: even, preset: 'balanced', now: NOW })!;
    expect(players(pick2)).not.toContain('B');
    expect(pick2.passedOverIds).toEqual(['B']);
  });

  it('falls back to the best option when every court would pass someone over again', () => {
    // Solo anchor A needs 3 more: two owed pairs P and R can't both fit, and
    // whichever is left out waited longer than the solo that fills the 4th slot.
    const pool = [
      c('A', 3, 30),
      c('P1', 3, 20, { pairId: 'P', sitOutsInARow: 1 }),
      c('P2', 3, 20, { pairId: 'P', sitOutsInARow: 1 }),
      c('R1', 3, 19, { pairId: 'R', sitOutsInARow: 1 }),
      c('R2', 3, 19, { pairId: 'R', sitOutsInARow: 1 }),
      c('S1', 3, 5),
    ];
    const pick = pickMatch({ candidates: pool, now: NOW })!;
    expect(players(pick)).toEqual(['A', 'P1', 'P2', 'S1']); // longest-waiting pair wins
    expect(pick.passedOverIds).toEqual(['R1', 'R2']);
  });
});

describe('window and bounds (dense open play)', () => {
  function densePool(n: number, seed: number): Candidate[] {
    const rng = mulberry32(seed);
    return Array.from({ length: n }, (_, i) =>
      c(`p${String(i).padStart(2, '0')}`, 2 + Math.round(rng() * 6) / 2, Math.floor(rng() * 40), {
        gamesPlayed: Math.floor(rng() * 4),
        sitOutsInARow: rng() < 0.1 ? 1 : 0,
      }),
    );
  }

  it('uses the 20-player cap on a 50-player pool and stays under 5k options and 5 ms', () => {
    const pool = densePool(50, 3);
    const ids = pool.map((p) => p.playerId);
    const rng = mulberry32(4);
    const history = buildHistory(
      Array.from({ length: 80 }, () => {
        const s = ids.slice().sort(() => rng() - 0.5);
        return { teamA: [s[0], s[1]] as [string, string], teamB: [s[2], s[3]] as [string, string] };
      }),
    );
    for (const preset of ['fair', 'balanced', 'social'] as const) {
      const input: EngineInput = { candidates: pool, history, preset, now: NOW, freeCourts: 1 };
      const pick = pickMatch(input)!;
      expect(pick.windowPlayers).toBe(20);
      expect(pick.optionsEvaluated).toBeLessThan(5000);
      for (let i = 0; i < 5; i++) pickMatch(input); // warm up
      const times: number[] = [];
      for (let i = 0; i < 31; i++) {
        const t = performance.now();
        pickMatch(input);
        times.push(performance.now() - t);
      }
      times.sort((a, b) => a - b);
      expect(times[15]).toBeLessThan(5); // median
    }
  });

  it('sizes the window from eligible players ÷ free courts', () => {
    const pool = densePool(14, 9);
    // 2 × 14 ÷ 2 = 14 players.
    expect(pickMatch({ candidates: pool, now: NOW, freeCourts: 2 })!.windowPlayers).toBe(14);
    // 2 × 14 ÷ 1 = 28 → 14 available.
    expect(pickMatch({ candidates: pool, now: NOW, freeCourts: 1 })!.windowPlayers).toBe(14);
    expect(pickMatch({ candidates: densePool(40, 9), now: NOW, freeCourts: 4 })!.windowPlayers).toBe(20);
    expect(pickMatch({ candidates: densePool(40, 9), now: NOW, windowSize: 8 })!.windowPlayers).toBe(8);
  });
});

describe('determinism', () => {
  it('same input → same output, regardless of candidate order', () => {
    const rng = mulberry32(5);
    const pool: Candidate[] = [];
    for (let i = 0; i < 14; i++) pool.push(c(`p${String(i).padStart(2, '0')}`, 2 + Math.round(rng() * 6) / 2, i % 4)); // many ties
    const history = buildHistory([{ teamA: ['p00', 'p01'], teamB: ['p02', 'p03'] }]);
    const input: EngineInput = { candidates: pool, history, preset: 'balanced', now: NOW };
    const a = pickMatch(input);
    const b = pickMatch(input);
    expect(b).toEqual(a);
    for (let t = 0; t < 10; t++) {
      const shuffled = pool.slice().sort(() => rng() - 0.5);
      expect(pickMatch({ ...input, candidates: shuffled })).toEqual(a);
    }
  });

  it('total ties break to the smallest sorted id string', () => {
    const pool = ['e', 'd', 'b', 'a', 'f'].map((id) => c(id, 3, 10));
    expect(players(pickMatch({ candidates: pool, now: NOW }))).toEqual(['a', 'b', 'd', 'e']);
  });
});

describe('presets move outcomes in the expected direction', () => {
  it('Balanced lowers the team gap vs Fair', () => {
    const pool = [c('A', 2.5, 20), c('B', 3.0, 19), c('C', 3.5, 18), c('D', 5.0, 17), c('E', 3.0, 10), c('F', 3.0, 9)];
    const fair = pickMatch({ candidates: pool, preset: 'fair', now: NOW })!;
    const bal = pickMatch({ candidates: pool, preset: 'balanced', now: NOW })!;
    expect(players(fair)).toEqual(['A', 'B', 'C', 'D']); // Fair takes the four longest waiters
    expect(teamGap(bal, pool)).toBeLessThan(teamGap(fair, pool));
    expect(players(bal)).toContain('A');
  });

  it('Social avoids a repeat partner that Fair accepts', () => {
    const pool = [c('A', 3, 20), c('B', 3, 19), c('C', 3, 18), c('D', 3, 17), c('E', 3, 6), c('F', 3, 5)];
    // A has already partnered each of B, C, D (against outsiders X/Y), so every
    // split of the four longest waiters repeats a partnership.
    const history = buildHistory([
      { teamA: ['A', 'B'], teamB: ['X', 'Y'] },
      { teamA: ['A', 'C'], teamB: ['X', 'Y'] },
      { teamA: ['A', 'D'], teamB: ['X', 'Y'] },
    ]);
    const fair = pickMatch({ candidates: pool, history, preset: 'fair', now: NOW })!;
    const social = pickMatch({ candidates: pool, history, preset: 'social', now: NOW })!;
    expect(fair.breakdown.repeatPartners).toBeGreaterThan(0);
    expect(social.breakdown.repeatPartners).toBe(0);
    expect(players(social)).toContain('A');
  });

  it('sit-outs pull a passed-over player in', () => {
    const pool = [c('A', 3, 20), c('B', 3, 10), c('C', 3, 9), c('D', 3, 8), c('E', 3, 7, { sitOutsInARow: 1 })];
    const pick = pickMatch({ candidates: pool, now: NOW })!;
    expect(players(pick)).toContain('E');
    expect(pick.explanation).toContain('sit-out');
  });

  it('reports passed-over players for the sit-out counter', () => {
    // Balanced skips the 3.0s waiting longer in favour of a closer-rated court.
    const pool = [c('A', 4.5, 20), c('B', 2.0, 19), c('C', 4.5, 18), c('D', 4.5, 17), c('E', 4.5, 16)];
    const pick = pickMatch({ candidates: pool, preset: 'balanced', now: NOW })!;
    expect(players(pick)).toEqual(['A', 'C', 'D', 'E']);
    expect(pick.passedOverIds).toEqual(['B']);
  });

  it('custom weights override the preset', () => {
    const pool = [c('A', 2.5, 20), c('B', 3.0, 19), c('C', 3.5, 18), c('D', 5.0, 17), c('E', 3.0, 10), c('F', 3.0, 9)];
    const pick = pickMatch({ candidates: pool, preset: 'custom', weights: { wait: 0, balance: 10, spread: 10 }, now: NOW })!;
    expect(players(pick)).not.toContain('D');
  });
});
