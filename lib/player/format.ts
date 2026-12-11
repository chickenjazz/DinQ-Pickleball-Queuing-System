import { formatGamesUntilPlay } from "@/lib/matchmaking";

/** "m:ss" for countdowns and timers; negative values clamp to 0:00. */
export function formatClock(totalMs: number): string {
  const total = Math.max(0, Math.floor(totalMs / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  return `${minutes}:${ss}`;
}

/** Whole minutes elapsed since an ISO time, e.g. "8m". */
export function formatElapsedMinutes(sinceIso: string | null, now: number): string {
  if (!sinceIso) return "";
  const minutes = Math.max(0, Math.floor((now - new Date(sinceIso).getTime()) / 60_000));
  return `${minutes}m`;
}

/**
 * ETA as games and minutes: "~1.5 games · ~25 min" (DESIGN §1.1). `games` is
 * estimateGamesUntilPlay's value (0 = a free court takes you now), labelled by
 * formatGamesUntilPlay.
 */
export function formatEta(minutes: number | null, games: number | null = null): string {
  if (minutes === null && games === null) return formatGamesUntilPlay(null);
  if (games === 0 || (minutes !== null && minutes <= 1)) return "Next game · up any minute";
  const parts: string[] = [];
  if (games !== null) parts.push(formatGamesUntilPlay(games));
  if (minutes !== null) parts.push(`~${minutes} min`);
  return parts.join(" · ");
}

/** Join names with "+" for a team: "You + Ben". */
export function teamLabel(names: string[]): string {
  return names.length ? names.join(" + ") : "—";
}

/** Turn a Postgres/PostgREST error message into something a player can act on. */
export function friendlyError(message: string | undefined | null): string {
  const m = (message ?? "").toLowerCase();
  if (m.includes("invalid or expired join token")) return "This QR code has expired. Ask the organizer for the current code.";
  if (m.includes("not open for joining")) return "This session has ended.";
  if (m.includes("removed from this session")) return "The organizer removed you from this session.";
  if (m.includes("too many claim attempts")) return "Too many tries. Wait a minute and try again.";
  if (m.includes("display name")) return "Pick a name of 1–24 characters.";
  if (m.includes("rating")) return "Pick your level.";
  if (m.includes("not waiting for check-in")) return "That call has already ended.";
  if (m.includes("player has left")) return "You've left this session. Scan the QR code to rejoin.";
  if (m.includes("not authenticated")) return "We couldn't set up this phone. Check your connection and try again.";
  if (m.includes("failed to fetch") || m.includes("network")) return "No connection. Check your signal and try again.";
  return message?.trim() || "Something went wrong. Try again.";
}
