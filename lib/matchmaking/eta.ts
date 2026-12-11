/**
 * Estimated wait in minutes for a player with `playersAhead` ready players in
 * front of them (0 = head of the queue).
 *
 * Model: each freed court takes 4 players, and courts free at a combined rate
 * of activeCourts / avgGame. With courts mid-game at random phases the first
 * court frees after ~half a game slot, so a player needs
 * k = floor(playersAhead / 4) + 1 court frees, ≈ (k − 0.5) slots.
 * Returns null when no court is active (no estimate possible).
 */
export function estimateWaitMinutes(playersAhead: number, activeCourts: number, avgGameSeconds: number): number | null {
  if (activeCourts <= 0 || avgGameSeconds <= 0) return null;
  const ahead = Math.max(0, Math.floor(playersAhead));
  const freesNeeded = Math.floor(ahead / 4) + 1;
  const slotSeconds = avgGameSeconds / activeCourts;
  return Math.max(0, Math.round(((freesNeeded - 0.5) * slotSeconds) / 60));
}
