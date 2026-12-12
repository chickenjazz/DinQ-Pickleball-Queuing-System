import type { History, PairKey, PastMatch, PlayerId } from './types';

export function pairKey(a: PlayerId, b: PlayerId): PairKey {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function emptyHistory(): History {
  return { partners: new Map(), opponents: new Map(), lastPartner: new Map() };
}

function bump(m: Map<PairKey, number>, k: PairKey): void {
  m.set(k, (m.get(k) ?? 0) + 1);
}

/** Mutates `h` to include one more match. */
export function addMatchToHistory(h: History, m: PastMatch): History {
  bump(h.partners, pairKey(m.teamA[0], m.teamA[1]));
  bump(h.partners, pairKey(m.teamB[0], m.teamB[1]));
  for (const a of m.teamA) for (const b of m.teamB) bump(h.opponents, pairKey(a, b));
  const last = (h.lastPartner ??= new Map());
  for (const [x, y] of [m.teamA, m.teamB]) {
    last.set(x, y);
    last.set(y, x);
  }
  return h;
}

export function buildHistory(matches: readonly PastMatch[]): History {
  const h = emptyHistory();
  for (const m of matches) addMatchToHistory(h, m);
  return h;
}

export function partnerCount(h: History | undefined, a: PlayerId, b: PlayerId): number {
  return h?.partners.get(pairKey(a, b)) ?? 0;
}

export function opponentCount(h: History | undefined, a: PlayerId, b: PlayerId): number {
  return h?.opponents.get(pairKey(a, b)) ?? 0;
}

/** True when a and b were partners in the most recent game of either. */
export function wereLastPartners(h: History | undefined, a: PlayerId, b: PlayerId): boolean {
  return h?.lastPartner?.get(a) === b || h?.lastPartner?.get(b) === a;
}
