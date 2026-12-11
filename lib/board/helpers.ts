import type { BoardCourt, BoardMatch, BoardMatchPlayer, BoardQueueEntry, BoardTeam } from "./types";

/**
 * Elapsed time as m:ss under an hour, h:mm:ss above. Negative or invalid input → "0:00".
 */
export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** Elapsed time since an ISO timestamp, relative to `now` (ms epoch). */
export function elapsedSince(iso: string | null | undefined, now: number): string {
  if (!iso) return "0:00";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "0:00";
  return formatElapsed(now - t);
}

/** Seconds left until an ISO deadline (never negative). */
export function secondsUntil(iso: string | null | undefined, now: number): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.ceil((t - now) / 1000));
}

/** Timer to show on a court: time since start when playing, since the call when calling. */
export function courtTimer(match: BoardMatch | null, now: number): string | null {
  if (!match) return null;
  return elapsedSince(match.status === "in_progress" ? match.started_at ?? match.called_at : match.called_at, now);
}

/**
 * A queue "unit": a solo player, or a run of stack members that queue together.
 * The board only exposes `in_stack` (no stack id), but all members of an active
 * stack share the stack's unit wait as `waiting_since`, so consecutive stack
 * members with the same `waiting_since` are one unit.
 */
export interface QueueUnit {
  members: BoardQueueEntry[];
  isStack: boolean;
}

export function queueUnits(queue: readonly BoardQueueEntry[]): QueueUnit[] {
  const sorted = [...queue].sort((a, b) => a.position - b.position);
  const units: QueueUnit[] = [];
  for (const entry of sorted) {
    const last = units[units.length - 1];
    if (
      entry.in_stack &&
      last?.isStack &&
      last.members.length < 4 &&
      last.members[0].waiting_since === entry.waiting_since
    ) {
      last.members.push(entry);
    } else {
      units.push({ members: [entry], isStack: entry.in_stack });
    }
  }
  return units;
}

/**
 * "Up next": the next `count` foursomes from the queue, taking units in queue order and
 * never splitting a stack. First fit: a unit that doesn't fit the current foursome is
 * placed in the next one that has room. Only complete foursomes are returned.
 */
export function upNextGroups(queue: readonly BoardQueueEntry[], count = 2): BoardQueueEntry[][] {
  const groups: BoardQueueEntry[][] = Array.from({ length: count }, () => []);
  for (const unit of queueUnits(queue)) {
    const target = groups.find((g) => g.length + unit.members.length <= 4);
    if (!target) {
      if (groups.every((g) => g.length === 4)) break;
      continue;
    }
    target.push(...unit.members);
  }
  return groups.filter((g) => g.length === 4);
}

/**
 * Players of one team, walk-ins first when the court is calling (so phoneless players
 * can read their own call), otherwise in the order the RPC gave.
 */
export function teamPlayers(match: BoardMatch, team: BoardTeam): BoardMatchPlayer[] {
  const players = match.players.filter((p) => p.team === team);
  if (match.status !== "called") return players;
  return walkInsFirst(players);
}

/** Stable sort: walk-ins first, original order otherwise preserved. */
export function walkInsFirst<T extends { is_walk_in: boolean }>(players: readonly T[]): T[] {
  return players
    .map((p, i) => ({ p, i }))
    .sort((a, b) => Number(b.p.is_walk_in) - Number(a.p.is_walk_in) || a.i - b.i)
    .map(({ p }) => p);
}

/**
 * Every player on a calling court, walk-ins first across both teams, for the TV callout.
 */
export function callingNames(match: BoardMatch): BoardMatchPlayer[] {
  return walkInsFirst(match.players);
}

export function isCalling(court: BoardCourt): boolean {
  return court.match?.status === "called";
}

/** Courts that are calling players, those with a walk-in first, then in court order. */
export function callingCourts(courts: readonly BoardCourt[]): BoardCourt[] {
  return courts
    .filter(isCalling)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(!!b.c.match?.has_walk_in) - Number(!!a.c.match?.has_walk_in) || a.i - b.i)
    .map(({ c }) => c);
}

/** Case- and accent-insensitive name filter for watch mode. */
export function filterByName<T extends { display_name: string }>(items: readonly T[], query: string): T[] {
  const q = normalize(query.trim());
  if (!q) return [...items];
  return items.filter((i) => normalize(i.display_name).includes(q));
}

function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Join URL for watch mode's footer, or null when no token is known. */
export function joinHref(token: string | null | undefined, claim = false): string | null {
  const t = token?.trim();
  if (!t) return null;
  const base = `/j/${encodeURIComponent(t)}`;
  return claim ? `${base}?claim=1` : base;
}
