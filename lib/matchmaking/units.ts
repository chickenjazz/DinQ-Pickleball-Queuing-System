import type { Candidate, PlayerId, Stack, Unit } from './types';

/** Derive active stacks from Candidate.pairId / groupId. */
export function stacksFromCandidates(candidates: readonly Candidate[]): Stack[] {
  const groups = new Map<string, PlayerId[]>();
  const pairs = new Map<string, PlayerId[]>();
  for (const c of candidates) {
    if (c.groupId) push(groups, c.groupId, c.playerId);
    if (c.pairId) push(pairs, c.pairId, c.playerId);
  }
  const out: Stack[] = [];
  for (const [id, memberIds] of groups) out.push({ id, kind: 'group', memberIds });
  for (const [id, memberIds] of pairs) out.push({ id, kind: 'pair', memberIds });
  return out;
}

function push(m: Map<string, PlayerId[]>, k: string, v: PlayerId): void {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}

function compareUnits(a: Unit, b: Unit): number {
  if (a.waitSince !== b.waitSince) return a.waitSince - b.waitSince;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface BuiltUnits {
  /** Every unit, eligible or not, in queue order. */
  all: Unit[];
  /** Eligible units in queue order (longest wait first). */
  eligible: Unit[];
}

/**
 * Build queue units (ARCHITECTURE §5.2 step 2).
 *
 * - Members of an active stack never appear as solos, even when the stack is
 *   ineligible (paused / a member missing). Cancelled stacks are simply not
 *   passed in, so their members fall back to solos at their own waitSince.
 * - A stack's waitSince is max(member.waitSince); members' values are untouched.
 * - A unit is eligible only when every member is present, ready and fits the tag.
 * - A player in both a group and a pair plays inside the group; the pair is
 *   locked onto one team in that group's split and is otherwise held.
 */
export function buildUnits(
  candidates: readonly Candidate[],
  stacks?: readonly Stack[],
  courtTag?: string | null,
): BuiltUnits {
  const byId = new Map<PlayerId, Candidate>();
  for (const c of candidates) byId.set(c.playerId, c);
  const active = (stacks ?? stacksFromCandidates(candidates))
    .filter((s) => s.memberIds.length > 0)
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const fits = (id: PlayerId): boolean => {
    const c = byId.get(id);
    if (!c) return false; // on court, left, or unknown
    if ((c.status ?? 'ready') !== 'ready') return false;
    return c.courtTagOk ? c.courtTagOk(courtTag) : true;
  };
  const waitOf = (ids: PlayerId[]): number => {
    let w = -Infinity;
    for (const id of ids) {
      const c = byId.get(id);
      if (c && c.waitSince > w) w = c.waitSince;
    }
    return w === -Infinity ? Number.MAX_SAFE_INTEGER : w;
  };

  const held = new Set<PlayerId>();
  const inGroup = new Set<PlayerId>();
  const units: Unit[] = [];
  const pairs = active.filter((s) => s.kind === 'pair');

  for (const s of active) {
    if (s.kind !== 'group') continue;
    if (s.memberIds.some((m) => inGroup.has(m))) continue; // malformed overlap: first wins
    const memberIds = s.memberIds.slice().sort();
    memberIds.forEach((m) => {
      held.add(m);
      inGroup.add(m);
    });
    const lockedPairs = pairs
      .filter((p) => p.memberIds.length === 2 && p.memberIds.every((m) => memberIds.includes(m)))
      .map((p) => p.memberIds.slice().sort() as [PlayerId, PlayerId]);
    units.push({
      id: `group:${s.id}`,
      kind: 'group',
      memberIds,
      waitSince: waitOf(memberIds),
      eligible: memberIds.length === 4 && memberIds.every(fits),
      lockedPairs,
    });
  }

  for (const s of pairs) {
    if (s.memberIds.some((m) => held.has(m) && !inGroup.has(m))) continue; // already in another pair
    const memberIds = s.memberIds.slice().sort();
    const nested = memberIds.some((m) => inGroup.has(m));
    memberIds.forEach((m) => held.add(m));
    if (nested) continue; // plays (and is locked) inside its group
    units.push({
      id: `pair:${s.id}`,
      kind: 'pair',
      memberIds,
      waitSince: waitOf(memberIds),
      eligible: memberIds.length === 2 && memberIds.every(fits),
      lockedPairs: memberIds.length === 2 ? [memberIds as [PlayerId, PlayerId]] : [],
    });
  }

  for (const c of candidates) {
    if (held.has(c.playerId)) continue;
    units.push({
      id: c.playerId,
      kind: 'solo',
      memberIds: [c.playerId],
      waitSince: c.waitSince,
      eligible: fits(c.playerId),
      lockedPairs: [],
    });
  }

  units.sort(compareUnits);
  return { all: units, eligible: units.filter((u) => u.eligible) };
}
