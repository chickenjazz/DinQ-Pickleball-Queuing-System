import { pickMatch } from './engine';
import { addMatchToHistory, emptyHistory, pairKey, wereLastPartners } from './history';
import type { Candidate, Preset, Stack, Weights } from './types';

/** mulberry32: small, fast, seedable PRNG returning [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface SimConfig {
  seed?: number;
  players: number;
  courts: number;
  /** Session length; no new games start after this. Default 120. */
  durationMin?: number;
  preset?: Preset;
  weights?: Partial<Weights>;
  windowSize?: number;
  /** Passed through to the engine (default 60 s). */
  waitToleranceMs?: number;
  /** Game length ~ Normal(mean, sd) clamped to [min, max] minutes. Default 12/2/7/20. */
  gameMin?: { mean: number; sd: number; min: number; max: number };
  /** Arrivals spread uniformly over [0, arrivalWindowMin]. Default 0 (all at start). */
  arrivalWindowMin?: number;
  /** Chance a player takes a break after a game. Default 0. */
  breakProb?: number;
  /** Break length uniform in [lo, hi] minutes. Default [5, 15]. */
  breakMin?: [number, number];
  /** Chance a player leaves after a game. Default 0. */
  leaveProb?: number;
  /** Number of persistent pairs formed from the first 2·pairs players. Default 0. */
  pairs?: number;
  /** Chance the four solos of a finished game re-queue as a group stack. Default 0. */
  groupProb?: number;
  /** Explicit ratings (2.0–5.0); otherwise Normal(3.5, 0.6) rounded to 0.5. */
  ratings?: number[];
}

export interface SimMetrics {
  games: number;
  waitP50: number;
  waitP95: number;
  /** max − min games among players present for the full session. */
  gamesSpread: number;
  gamesMin: number;
  gamesMax: number;
  /** Share of non-deliberate partnerships that repeat an earlier one. */
  repeatPartnerRate: number;
  /** Share of non-deliberate partnerships that repeat the player's previous game's partner. */
  sameAsLastPartnerRate: number;
  avgTeamGap: number;
  maxConsecutiveSitOuts: number;
  fullSessionPlayers: number;
}

interface SimPlayer {
  id: string;
  rating: number;
  status: 'absent' | 'ready' | 'playing' | 'break' | 'left';
  waitSince: number;
  games: number;
  sitOuts: number;
  arrival: number;
  breakStart: number;
  breakUntil: number;
  fullSession: boolean;
}

const MIN = 60_000;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

export function simulate(cfg: SimConfig): SimMetrics {
  const rng = mulberry32(cfg.seed ?? 1);
  const duration = (cfg.durationMin ?? 120) * MIN;
  const g = cfg.gameMin ?? { mean: 12, sd: 2, min: 7, max: 20 };
  const [bLo, bHi] = cfg.breakMin ?? [5, 15];
  const pad = String(cfg.players).length;

  const players: SimPlayer[] = [];
  for (let i = 0; i < cfg.players; i++) {
    const rating =
      cfg.ratings?.[i] ?? Math.min(5, Math.max(2, Math.round((3.5 + 0.6 * normal(rng)) * 2) / 2));
    const arrival = cfg.arrivalWindowMin ? Math.floor(rng() * cfg.arrivalWindowMin * MIN) : 0;
    players.push({
      id: `p${String(i + 1).padStart(pad, '0')}`,
      rating,
      status: 'absent',
      waitSince: arrival,
      games: 0,
      sitOuts: 0,
      arrival,
      breakStart: 0,
      breakUntil: 0,
      fullSession: arrival === 0,
    });
  }
  const byId = new Map(players.map((p) => [p.id, p]));

  const stacks: Stack[] = [];
  const pairKeys = new Set<string>();
  for (let i = 0; i < (cfg.pairs ?? 0) && 2 * i + 1 < players.length; i++) {
    const ids = [players[2 * i].id, players[2 * i + 1].id];
    stacks.push({ id: `pair${i + 1}`, kind: 'pair', memberIds: ids });
    pairKeys.add(pairKey(ids[0], ids[1]));
  }
  let groupSeq = 0;

  const courts: { endsAt: number; ids: string[]; groupId?: string }[] = Array.from({ length: cfg.courts }, () => ({
    endsAt: -1,
    ids: [],
  }));
  const history = emptyHistory();
  const waits: number[] = [];
  let partnerships = 0;
  let repeats = 0;
  let sameAsLast = 0;
  let gapSum = 0;
  let games = 0;
  let maxSitOuts = 0;

  const dropFromStacks = (id: string) => {
    for (let i = stacks.length - 1; i >= 0; i--) if (stacks[i].memberIds.includes(id)) stacks.splice(i, 1);
  };

  let now = 0;
  for (;;) {
    // Advance state at `now`: arrivals, break returns, game ends.
    for (const p of players) {
      if (p.status === 'absent' && p.arrival <= now) {
        p.status = 'ready';
        p.waitSince = p.arrival;
      }
      if (p.status === 'break' && p.breakUntil <= now) {
        p.status = 'ready';
        p.waitSince += p.breakUntil - p.breakStart; // wait-credit freeze
      }
    }
    for (const c of courts) {
      if (c.endsAt < 0 || c.endsAt > now) continue;
      const ended = c.endsAt;
      if (c.groupId) {
        const gi = stacks.findIndex((s) => s.id === c.groupId);
        if (gi >= 0) stacks.splice(gi, 1); // group dissolves after one game
      }
      const solos = c.ids.filter((id) => !stacks.some((s) => s.memberIds.includes(id)));
      for (const id of c.ids) {
        const p = byId.get(id)!;
        p.waitSince = ended;
        p.status = 'ready';
        if (rng() < (cfg.leaveProb ?? 0)) {
          p.status = 'left';
          p.fullSession = false;
          dropFromStacks(id);
        } else if (rng() < (cfg.breakProb ?? 0)) {
          p.status = 'break';
          p.fullSession = false;
          p.breakStart = ended;
          p.breakUntil = ended + (bLo + rng() * (bHi - bLo)) * MIN;
        }
      }
      if (!c.groupId && solos.length === 4 && rng() < (cfg.groupProb ?? 0)) {
        stacks.push({ id: `group${++groupSeq}`, kind: 'group', memberIds: solos.slice() });
      }
      c.endsAt = -1;
      c.ids = [];
      c.groupId = undefined;
    }

    // Fill free courts.
    if (now < duration) {
      for (const c of courts) {
        if (c.endsAt >= 0) continue;
        const candidates: Candidate[] = players
          .filter((p) => p.status === 'ready' || p.status === 'break')
          .map((p) => ({
            playerId: p.id,
            rating: p.rating,
            waitSince: p.waitSince,
            gamesPlayed: p.games,
            sitOutsInARow: p.sitOuts,
            status: p.status === 'ready' ? 'ready' : 'break',
          }));
        const pick = pickMatch({
          candidates,
          stacks,
          history,
          preset: cfg.preset,
          weights: cfg.weights,
          windowSize: cfg.windowSize,
          waitToleranceMs: cfg.waitToleranceMs,
          now,
        });
        if (!pick) break;
        const ids = [...pick.teamA, ...pick.teamB];
        for (const id of ids) {
          const p = byId.get(id)!;
          waits.push((now - p.waitSince) / MIN);
          p.status = 'playing';
          p.games++;
          p.sitOuts = 0;
        }
        for (const id of pick.passedOverIds) {
          const p = byId.get(id)!;
          p.sitOuts++;
          if (p.sitOuts > maxSitOuts) maxSitOuts = p.sitOuts;
        }
        const r = (id: string) => byId.get(id)!.rating;
        gapSum += Math.abs((r(pick.teamA[0]) + r(pick.teamA[1])) / 2 - (r(pick.teamB[0]) + r(pick.teamB[1])) / 2);
        for (const [x, y] of [pick.teamA, pick.teamB]) {
          if (pairKeys.has(pairKey(x, y))) continue;
          partnerships++;
          if ((history.partners.get(pairKey(x, y)) ?? 0) > 0) repeats++;
          if (wereLastPartners(history, x, y)) sameAsLast++;
        }
        addMatchToHistory(history, { teamA: pick.teamA, teamB: pick.teamB });
        games++;
        const len = Math.min(g.max, Math.max(g.min, g.mean + g.sd * normal(rng)));
        c.endsAt = now + Math.round(len * MIN);
        c.ids = ids;
        const groupUnit = pick.unitIds.find((u) => u.startsWith('group:'));
        c.groupId = groupUnit?.slice('group:'.length);
      }
    }

    // Next event.
    let next = Infinity;
    for (const c of courts) if (c.endsAt >= 0) next = Math.min(next, c.endsAt);
    if (now < duration) {
      for (const p of players) {
        if (p.status === 'absent') next = Math.min(next, p.arrival);
        if (p.status === 'break') next = Math.min(next, p.breakUntil);
      }
    }
    if (next === Infinity) break;
    now = Math.max(now, next);
  }

  const full = players.filter((p) => p.fullSession);
  const counts = full.map((p) => p.games);
  const sortedWaits = waits.slice().sort((a, b) => a - b);
  return {
    games,
    waitP50: percentile(sortedWaits, 0.5),
    waitP95: percentile(sortedWaits, 0.95),
    gamesSpread: counts.length ? Math.max(...counts) - Math.min(...counts) : 0,
    gamesMin: counts.length ? Math.min(...counts) : 0,
    gamesMax: counts.length ? Math.max(...counts) : 0,
    repeatPartnerRate: partnerships ? repeats / partnerships : 0,
    sameAsLastPartnerRate: partnerships ? sameAsLast / partnerships : 0,
    avgTeamGap: games ? gapSum / games : 0,
    maxConsecutiveSitOuts: maxSitOuts,
    fullSessionPlayers: full.length,
  };
}
