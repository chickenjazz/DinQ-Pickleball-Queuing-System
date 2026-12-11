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
  /** Lazily built by optionKey(). */
  key?: string;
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
  const eligiblePlayers = eligible.reduce((s, u) => s + u.memberIds.length, 0);
  const n = input.windowSize ?? defaultWindowSize(weights, eligiblePlayers, input.freeCourts ?? 1);
  ctx.strictSitOuts = input.strictSitOuts ?? true;

  // The head of the queue is the anchor. If it cannot complete a legal court
  // (e.g. a solo with only a group of 4 behind it), the next unit in queue
  // order anchors instead, so a court never idles while a legal fill exists.
  let best: Option | null = null;
  let window: Unit[] = [];
  let anchorIdx = 0;
  let optionsEvaluated = 0;
  for (; anchorIdx < eligible.length && !best; anchorIdx++) {
    let options: number;
    ({ best, window, options } = fillFrom(eligible, anchorIdx, n, ctx));
    optionsEvaluated += options;
  }
  if (!best) return null;
  anchorIdx--;
  const anchor = eligible[anchorIdx];
  const skipped = eligible.slice(0, anchorIdx);

  const picked = new Set(best.units.flatMap((u) => u.memberIds));
  const gamesOf = (u: Unit) => unitGames(u, byId);
  const passedOverIds = [...skipped, ...window]
    .filter(
      (u) =>
        !best!.units.includes(u) &&
        best!.units.some((v) => v.waitSince > u.waitSince && gamesOf(v) >= gamesOf(u)),
    )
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
    windowPlayers: window.reduce((s, u) => s + u.memberIds.length, anchor.memberIds.length),
    optionsEvaluated,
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
  /** Hard rule: never pass over someone who was already passed over last time. */
  strictSitOuts?: boolean;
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

/** A unit's games played: its busiest member's count. */
function unitGames(u: Unit, byId: Map<PlayerId, Candidate>): number {
  let g = 0;
  for (const id of u.memberIds) g = Math.max(g, byId.get(id)!.gamesPlayed);
  return g;
}

/**
 * Passed over = left out while someone who waited less AND has played at least
 * as many games was picked. Being skipped for a player with fewer games is the
 * games-played fairness term doing its job, not a sit-out.
 *
 * Enumerate and score every legal option for one anchor (§5.2 steps 4–6).
 *
 * Hot loop: players in anchor + window are indexed 0..P-1 and partner,
 * opponent, last-partner and locked-pair lookups go through P×P matrices
 * built once, so scoring an option allocates nothing unless it is a new best.
 *
 * Two filters apply before scoring:
 * - re-split: among one foursome's splits, those where nobody partners their
 *   previous game's partner are used whenever any exist (deliberate pairs exempt);
 * - strict sit-outs: an option that would pass over a window player already
 *   passed over last time (sitOutsInARow ≥ 1) loses to any option that does not.
 */
function fillFrom(
  eligible: Unit[],
  anchorIdx: number,
  n: number,
  ctx: Ctx,
): { best: Option | null; window: Unit[]; options: number } {
  const anchor = eligible[anchorIdx];
  const window: Unit[] = [];
  if (anchor.kind !== 'group') {
    let players = anchor.memberIds.length;
    for (let i = anchorIdx + 1; i < eligible.length; i++) {
      const u = eligible[i];
      if (u.kind === 'group') continue;
      if (players + u.memberIds.length > n) break;
      window.push(u);
      players += u.memberIds.length;
    }
  }
  const pool = [anchor, ...window];
  const U = pool.length;
  const { byId, history, weights: w, now, maxWait, effWait, minGames } = ctx;

  // Index players.
  const ids: PlayerId[] = [];
  const unitMembers: number[][] = pool.map((u) => u.memberIds.map((id) => ids.push(id) - 1));
  const P = ids.length;
  const rating = new Float64Array(P);
  for (let i = 0; i < P; i++) rating[i] = byId.get(ids[i])!.rating;
  const partnerM = new Float64Array(P * P);
  const oppM = new Float64Array(P * P);
  const lastM = new Uint8Array(P * P);
  const lockM = new Uint8Array(P * P);
  if (history) {
    for (let i = 0; i < P; i++) {
      for (let j = i + 1; j < P; j++) {
        const pc = partnerCount(history, ids[i], ids[j]);
        const oc = opponentCount(history, ids[i], ids[j]);
        partnerM[i * P + j] = partnerM[j * P + i] = pc;
        oppM[i * P + j] = oppM[j * P + i] = oc;
        if (history.lastPartner && wereLastPartners(history, ids[i], ids[j])) lastM[i * P + j] = lastM[j * P + i] = 1;
      }
    }
  }
  const index = new Map(ids.map((id, i) => [id, i]));
  for (const u of pool) {
    for (const [x, y] of u.lockedPairs) {
      const i = index.get(x)!;
      const j = index.get(y)!;
      lockM[i * P + j] = lockM[j * P + i] = 1;
    }
  }

  // Per-unit score inputs.
  const uBase = new Float64Array(U); // wait + sit-out − games terms
  const uWait = new Float64Array(U);
  const uSince = new Float64Array(U);
  const uOwed = new Uint8Array(U);
  const uSize = new Uint8Array(U);
  const uGames = new Float64Array(U);
  const uWaitNorm = new Float64Array(U);
  const uSit = new Float64Array(U);
  const uExtra = new Float64Array(U);
  pool.forEach((u, k) => {
    const waited = Math.max(0, now - u.waitSince);
    const effWaited = Math.max(0, now - (effWait.get(u.id) ?? u.waitSince));
    const norm = maxWait > 0 ? Math.min(1, effWaited / maxWait) : 0;
    let sit = 0;
    let extra = 0;
    let owed = false;
    for (const id of u.memberIds) {
      const c = byId.get(id)!;
      sit += c.sitOutsInARow;
      extra += c.gamesPlayed - minGames;
      if (c.sitOutsInARow >= 1) owed = true;
    }
    uWaitNorm[k] = norm * u.memberIds.length;
    uSit[k] = sit;
    uExtra[k] = extra;
    uBase[k] = w.wait * uWaitNorm[k] + w.sitout * sit - w.games * extra;
    uWait[k] = waited * u.memberIds.length;
    uSince[k] = u.waitSince;
    uOwed[k] = k > 0 && ctx.strictSitOuts && owed ? 1 : 0;
    uSize[k] = u.memberIds.length;
    uGames[k] = unitGames(u, byId);
  });

  let best: Option | null = null;
  let bestLegal: Option | null = null;
  let options = 0;
  const chosen: number[] = [0];
  const m = [0, 0, 0, 0];
  // Candidate splits of one foursome: [a0, a1, b0, b1] as member positions.
  const SPLITS = [
    [0, 1, 2, 3],
    [0, 2, 1, 3],
    [0, 3, 1, 2],
  ];
  const valid: number[] = [];

  const consider = (
    slot: Option | null,
    score: number,
    totalWait: number,
    make: () => Option,
  ): Option | null => {
    if (slot) {
      if (score < slot.score - EPS) return slot;
      if (score <= slot.score + EPS) {
        if (totalWait < slot.totalWait) return slot;
        if (totalWait === slot.totalWait) {
          const o = make();
          return optionKey(o) < optionKey(slot) ? o : slot;
        }
      }
    }
    return make();
  };

  const scoreFoursome = () => {
    let k = 0;
    let base = 0;
    let totalWait = 0;
    let latest = -Infinity;
    for (const u of chosen) {
      base += uBase[u];
      totalWait += uWait[u];
      if (uSince[u] > latest) latest = uSince[u];
      for (const i of unitMembers[u]) m[k++] = i;
    }
    let legal = true;
    for (let u = 1; u < U && legal; u++) {
      if (!uOwed[u] || uSince[u] >= latest || chosen.includes(u)) continue;
      for (const v of chosen) {
        if (uSince[v] > uSince[u] && uGames[v] >= uGames[u]) {
          legal = false;
          break;
        }
      }
    }
    const r0 = rating[m[0]];
    const r1 = rating[m[1]];
    const r2 = rating[m[2]];
    const r3 = rating[m[3]];
    const spread = Math.max(r0, r1, r2, r3) - Math.min(r0, r1, r2, r3);

    // Legal splits (locked pairs together), preferring fresh ones.
    valid.length = 0;
    let anyFresh = false;
    for (let s = 0; s < 3; s++) {
      const [a0, a1, b0, b1] = SPLITS[s].map((x) => m[x]);
      if (
        lockM[a0 * P + b0] || lockM[a0 * P + b1] || lockM[a1 * P + b0] || lockM[a1 * P + b1]
      ) continue;
      const fresh =
        !(lastM[a0 * P + a1] && !lockM[a0 * P + a1]) && !(lastM[b0 * P + b1] && !lockM[b0 * P + b1]);
      if (fresh && !anyFresh) {
        anyFresh = true;
        valid.length = 0;
      }
      if (fresh || !anyFresh) valid.push(s);
    }

    for (const s of valid) {
      const [a0, a1, b0, b1] = SPLITS[s].map((x) => m[x]);
      const teamGap = Math.abs((rating[a0] + rating[a1]) / 2 - (rating[b0] + rating[b1]) / 2);
      const repeatPartners =
        (lockM[a0 * P + a1] ? 0 : partnerM[a0 * P + a1]) + (lockM[b0 * P + b1] ? 0 : partnerM[b0 * P + b1]);
      const repeatOpponents = oppM[a0 * P + b0] + oppM[a0 * P + b1] + oppM[a1 * P + b0] + oppM[a1 * P + b1];
      const score =
        base -
        w.balance * teamGap -
        w.spread * spread -
        w.partner * repeatPartners -
        w.opponent * repeatOpponents;
      options++;
      const make = (): Option => {
        let waitNorm = 0;
        let sitOuts = 0;
        let extraGames = 0;
        for (const u of chosen) {
          waitNorm += uWaitNorm[u];
          sitOuts += uSit[u];
          extraGames += uExtra[u];
        }
        return {
          units: chosen.map((u) => pool[u]),
          teamA: [ids[a0], ids[a1]].sort() as [PlayerId, PlayerId],
          teamB: [ids[b0], ids[b1]].sort() as [PlayerId, PlayerId],
          score,
          totalWait,
          breakdown: { waitNorm, teamGap, spread, repeatPartners, repeatOpponents, sitOuts, extraGames },
        };
      };
      best = consider(best, score, totalWait, make);
      if (legal) bestLegal = consider(bestLegal, score, totalWait, make);
    }
  };

  const recurse = (start: number, need: number) => {
    if (need === 0) {
      scoreFoursome();
      return;
    }
    for (let u = start; u < U; u++) {
      if (uSize[u] > need) continue;
      chosen.push(u);
      recurse(u + 1, need - uSize[u]);
      chosen.pop();
    }
  };
  if (anchor.memberIds.length <= 4) recurse(1, 4 - anchor.memberIds.length);

  return { best: bestLegal ?? best, window, options };
}

/** Deterministic final tie-break key: sorted player ids, then the team holding the smallest id. */
function optionKey(o: Option): string {
  if (o.key === undefined) {
    const ids = [...o.teamA, ...o.teamB].sort();
    const firstTeam = o.teamA.includes(ids[0]) ? o.teamA : o.teamB;
    o.key = `${ids.join(',')}|${firstTeam.join(',')}`;
  }
  return o.key;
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
