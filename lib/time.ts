/**
 * Epoch milliseconds of a Postgres timestamptz string, keeping its microseconds
 * as the fractional part. Date.parse drops everything below 1 ms, so two players
 * who joined in the same millisecond would tie in the browser and be ordered by
 * id, while queue_head(), public_session_board and the TV order them by the full
 * microsecond value. Queue order must agree on every screen, so sort with this.
 * Doubles at today's epoch resolve ~0.25 µs, so distinct microseconds stay distinct.
 */
export function epochMs(iso: string): number {
  const base = Date.parse(iso);
  if (Number.isNaN(base)) return base;
  const frac = /:\d{2}\.(\d+)/.exec(iso)?.[1];
  if (!frac || frac.length <= 3) return base;
  return base + Number(`0.${frac.slice(3)}`);
}
