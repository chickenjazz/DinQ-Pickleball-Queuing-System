import { opponentCount, pairKey, partnerCount, wereLastPartners } from './history';
import { defaultWindowSize, resolveWeights } from './presets';
import type {
  Candidate,
  EngineInput,
  History,
  MatchPick,
  PlayerId,
  ScoreBreakdown,
  Unit,
  Weights,
} from './types';
import { buildUnits } from './units';

const EPS = 1e-9;
export const DEFAULT_WAIT_TOLERANCE_MS = 60_000;

interface Option {
  units: Unit[];
  teamA: [PlayerId, PlayerId];
  teamB: [PlayerId, PlayerId];
  score: number;
  totalWait: number;
  key: string;
  breakdown: ScoreBreakdown;
}

/**
 * Fill one court (docs/ARCHITECTURE.md §5.2). Pure and deterministic.
 * Returns null when no legal foursome can be formed from eligible units.
 */
export function pickMatch(input: EngineInput): MatchPick | null {
  const weights = resolveWeights(input.preset ?? 'fair', input.weights);
  const { eligible } = buildUnits(input.candidates, input.stacks, input.courtTag);
  if (eligible.length === 0) return null;

  const byId = new Map<PlayerId, Candidate>();
  for (const c of input.candidates) byId.set(c.playerId, c);

  // waitNorm is relative to the pool's longest wait (the head of the queue).
  const maxWait = Math.max(0, input.now - eligible[0].waitSince);
  let minGames = Infinity;
  for (const u of eligible) for (const id of u.memberIds) minGames = Math.min(minGames, byId.get(id)!.gamesPlayed);
  const effWait = clusterWaits(eligible, input.waitToleranceMs ?? DEFAULT_WAIT_TOLERANCE_MS);
  const ctx: Ctx = { byId, history: input.history, weights, now: input.now, maxWait, effWait, minGames };
  const n = input.windowSize ?? defaultWindowSize(weights);

  // The head of the queue is the anchor. If it cannot complete a legal court
  // (e.g. a solo with only a group of 4 behind it), the next unit in queue
  // order anchors instead, so a court never idles while a legal fill exists.
  let best: Option | null = null;
  let window: Unit[] = [];
  let anchorIdx = 0;
  for (; anchorIdx < eligible.length && !best; anchorIdx++) {
    ({ best, window } = fillFrom(eligible, anchorIdx, n, ctx));
  }
  if (!best) return null;
  anchorIdx--;
  const anchor = eligible[anchorIdx];
  const skipped = eligible.slice(0, anchorIdx);

  const picked = new Set(best.units.flatMap((u) => u.memberIds));
  const latestPicked = Math.max(...best.units.map((u) => u.waitSince));
  const passedOverIds = [...skipped, ...window]
    .filter((u) => !best!.units.includes(u) && u.waitSince < latestPicked)
    .flatMap((u) => u.memberIds)
    .filter((id) => !picked.has(id))
    .sort();

  // Present the anchor's team as team A.
  let { teamA, teamB } = best;
  if (!teamA.includes(anchor.memberIds[0])) [teamA, teamB] = [teamB, teamA];

  return {
    teamA,
    teamB,
    unitIds: best.units.map((u) => u.id),
    score: best.score,
    explanation: explain(anchor, skipped, teamA, teamB, best, ctx),
    anchorUnitId: anchor.id,
    breakdown: best.breakdown,
    passedOverIds,
  };
}

interface Ctx {
  byId: Map<PlayerId, Candidate>;
  history?: History;
  weights: Weights;
  now: number;
  maxWait: number;
  /** Unit id → waitSince used by the wait term (after tolerance clustering). */
  effWait: Map<string, number>;
  /** Fewest games played among eligible players. */
  minGames: number;
}

/**
 * Waits within `tol` ms of a cluster's earliest member count as that earliest
 * wait, so e.g. a foursome that left one court together is interchangeable in
 * the wait term. Clusters start at a unit and never chain past `tol`.
 */
function clusterWaits(sorted: Unit[], tol: number): Map<string, number> {
  const out = new Map<string, number>();
  let start = -Infinity;
  for (const u of sorted) {
    if (u.waitSince - start > tol) start = u.waitSince;
    out.set(u.id, start);
  }
  return out;
}

/** Splits that keep nobody with their previous game's partner, if any exist. */
function freshSplits(
  all: [[PlayerId, PlayerId], [PlayerId, PlayerId]][],
  locked: [PlayerId, PlayerId][],
  history: History | undefined,
): [[PlayerId, PlayerId], [PlayerId, PlayerId]][] {
  if (!history?.lastPartner) return all;
  const deliberate = new Set(locked.map(([x, y]) => pairKey(x, y)));
  const fresh = all.filter((teams) =>
    teams.every(([x, y]) => deliberate.has(pairKey(x, y)) || !wereLastPartners(history, x, y)),
  );
  return fresh.length ? fresh : all;
}

function fillFrom(eligible: Unit[], anchorIdx: number, n: number, ctx: Ctx): { best: Option | null; window: Unit[] } {
  const anchor = eligible[anchorIdx];
  let best: Option | null = null;
  const window: Unit[] = [];
  if (anchor.kind === 'group') {
    for (const split of freshSplits(splits(anchor.memberIds, anchor.lockedPairs), anchor.lockedPairs, ctx.history)) {
      best = better(best, evaluate([anchor], split[0], split[1], ctx));
    }
    return { best, window };
  }
  let players = anchor.memberIds.length;
  for (const u of eligible.slice(anchorIdx + 1)) {
    if (u.kind === 'group') continue;
    if (players + u.memberIds.length > n) break;
    window.push(u);
    players += u.memberIds.length;
  }
  for (const combo of combos(window, 4 - anchor.memberIds.length)) {
    const units = [anchor, ...combo];
    const members = units.flatMap((u) => u.memberIds);
    const locked = units.flatMap((u) => u.lockedPairs);
    for (const split of freshSplits(splits(members, locked), locked, ctx.history)) {
      best = better(best, evaluate(units, split[0], split[1], ctx));
    }
  }
  return { best, window };
}

function* combos(window: Unit[], need: number, start = 0): Generator<Unit[]> {
  if (need === 0) {
    yield [];
    return;
  }
  for (let i = start; i < window.length; i++) {
    const size = window[i].memberIds.length;
    if (size > need) continue;
    for (const rest of combos(window, need - size, i + 1)) yield [window[i], ...rest];
  }
}

/** All 2v2 splits of 4 players that keep every locked pair on one team. */
function splits(
  members: PlayerId[],
  locked: [PlayerId, PlayerId][],
): [[PlayerId, PlayerId], [PlayerId, PlayerId]][] {
  const out: [[PlayerId, PlayerId], [PlayerId, PlayerId]][] = [];
  if (members.length !== 4) return out;
  const [p0, ...rest] = members;
  for (let i = 0; i < 3; i++) {
    const a = [p0, rest[i]].sort() as [PlayerId, PlayerId];
    const b = rest.filter((_, j) => j !== i).sort() as [PlayerId, PlayerId];
    const ok = locked.every(([x, y]) => (a.includes(x) && a.includes(y)) || (b.includes(x) && b.includes(y)));
    if (ok) out.push([a, b]);
  }
  return out;
}

function evaluate(units: Unit[], teamA: [PlayerId, PlayerId], teamB: [PlayerId, PlayerId], ctx: Ctx): Option {
  const { byId, history, weights: w, now, maxWait, effWait, minGames } = ctx;
  const rating = (id: PlayerId) => byId.get(id)!.rating;

  let waitNorm = 0;
  let totalWait = 0;
  let sitOuts = 0;
  let extraGames = 0;
  for (const u of units) {
    const waited = Math.max(0, now - u.waitSince);
    const effWaited = Math.max(0, now - (effWait.get(u.id) ?? u.waitSince));
    for (const id of u.memberIds) {
      waitNorm += maxWait > 0 ? Math.min(1, effWaited / maxWait) : 0;
      totalWait += waited;
      sitOuts += byId.get(id)!.sitOutsInARow;
      extraGames += byId.get(id)!.gamesPlayed - minGames;
    }
  }

  const avgA = (rating(teamA[0]) + rating(teamA[1])) / 2;
  const avgB = (rating(teamB[0]) + rating(teamB[1])) / 2;
  const all = [...teamA, ...teamB].map(rating);
  const teamGap = Math.abs(avgA - avgB);
  const spread = Math.max(...all) - Math.min(...all);

  const deliberate = new Set(units.flatMap((u) => u.lockedPairs).map(([x, y]) => pairKey(x, y)));
  let repeatPartners = 0;
  for (const [x, y] of [teamA, teamB]) {
    if (!deliberate.has(pairKey(x, y))) repeatPartners += partnerCount(history, x, y);
  }
  let repeatOpponents = 0;
  for (const a of teamA) for (const b of teamB) repeatOpponents += opponentCount(history, a, b);

  const score =
    w.wait * waitNorm -
    w.balance * teamGap -
    w.spread * spread -
    w.partner * repeatPartners -
    w.opponent * repeatOpponents +
    w.sitout * sitOuts -
    w.games * extraGames;

  const ids = [...teamA, ...teamB].sort();
  const firstTeam = teamA.includes(ids[0]) ? teamA : teamB;
  return {
    units,
    teamA,
    teamB,
    score,
    totalWait,
    key: `${ids.join(',')}|${firstTeam.join(',')}`,
    breakdown: { waitNorm, teamGap, spread, repeatPartners, repeatOpponents, sitOuts, extraGames },
  };
}

/** Higher score, then higher total wait, then smallest sorted player-id string. */
function better(cur: Option | null, next: Option): Option {
  if (!cur) return next;
  if (next.score > cur.score + EPS) return next;
  if (next.score < cur.score - EPS) return cur;
  if (next.totalWait !== cur.totalWait) return next.totalWait > cur.totalWait ? next : cur;
  return next.key < cur.key ? next : cur;
}

function label(ctx: Ctx, id: PlayerId): string {
  return ctx.byId.get(id)?.name ?? id;
}

function unitLabel(ctx: Ctx, u: Unit): string {
  return u.kind === 'solo' ? label(ctx, u.memberIds[0]) : `${u.kind} ${u.memberIds.map((id) => label(ctx, id)).join('+')}`;
}

function explain(anchor: Unit, skipped: Unit[], teamA: PlayerId[], teamB: PlayerId[], o: Option, ctx: Ctx): string {
  const r = (id: PlayerId) => ctx.byId.get(id)!.rating;
  const avg = (t: PlayerId[]) => ((r(t[0]) + r(t[1])) / 2).toFixed(1);
  const mins = Math.round(Math.max(0, ctx.now - anchor.waitSince) / 60000);
  const who = unitLabel(ctx, anchor);
  const parts: string[] = [];
  if (skipped.length) {
    parts.push(`${skipped.map((u) => unitLabel(ctx, u)).join(', ')} cannot complete a court yet`);
  }
  parts.push(
    anchor.kind === 'group' ? `group stack takes the court: ${who} (${mins} min)` : `waited longest: ${who} (${mins} min)`,
    `teams ${avg(teamA)} vs ${avg(teamB)}`,
  );
  const repeats: string[] = [];
  const deliberate = new Set(o.units.flatMap((u) => u.lockedPairs).map(([x, y]) => pairKey(x, y)));
  for (const [x, y] of [teamA, teamB]) {
    if (!deliberate.has(pairKey(x, y)) && partnerCount(ctx.history, x, y) > 0) {
      repeats.push(`${label(ctx, x)}+${label(ctx, y)}`);
    }
  }
  parts.push(repeats.length ? `repeat partners: ${repeats.join(', ')}` : 'no repeat partners');
  if (o.breakdown.sitOuts > 0) parts.push(`pulls in ${o.breakdown.sitOuts} sit-out(s)`);
  return parts.join('; ');
}
