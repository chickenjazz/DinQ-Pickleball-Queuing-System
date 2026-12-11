/**
 * Queue ETAs.
 *
 * Model: each freed court takes 4 players, and the active courts free at a
 * combined rate of activeCourts per game length. With courts mid-game at
 * random phases the first one frees after about half a slot, so a player with
 * `playersAhead` people in front needs k = floor(playersAhead / 4) + 1 court
 * frees, ≈ (k − 0.5) / activeCourts game lengths. Courts that are free right
 * now take the first 4 × freeCourts players immediately.
 */

/**
 * Estimated wait in games (game lengths) for a player with `playersAhead`
 * ready players in front of them (0 = head of the queue). Rounded to 0.1.
 * Returns 0 when a free court will take them now, null when nothing is
 * running and no court is free.
 */
export function estimateGamesUntilPlay(playersAhead: number, activeCourts: number, freeCourts = 0): number | null {
  let ahead = Math.max(0, Math.floor(playersAhead));
  const free = Math.max(0, Math.floor(freeCourts));
  if (ahead < 4 * free) return 0;
  ahead -= 4 * free;
  if (activeCourts <= 0) return null;
  const freesNeeded = Math.floor(ahead / 4) + 1;
  return Math.round(((freesNeeded - 0.5) / activeCourts) * 10) / 10;
}

/** Estimated wait in minutes: games until play × average game length. */
export function estimateWaitMinutes(
  playersAhead: number,
  activeCourts: number,
  avgGameSeconds: number,
  freeCourts = 0,
): number | null {
  if (avgGameSeconds <= 0) return null;
  const ahead = Math.max(0, Math.floor(playersAhead)) - 4 * Math.max(0, Math.floor(freeCourts));
  if (ahead < 0) return 0;
  if (activeCourts <= 0) return null;
  // Unrounded games, so minutes are not quantised to 0.1 game.
  const games = (Math.floor(ahead / 4) + 0.5) / activeCourts;
  return Math.max(0, Math.round((games * avgGameSeconds) / 60));
}

/** Short label for the queue view, e.g. "Next game", "~1.5 games". */
export function formatGamesUntilPlay(games: number | null): string {
  if (games === null) return 'Waiting for courts';
  if (games === 0) return 'Next game';
  return `~${games} game${games === 1 ? '' : 's'}`;
}
