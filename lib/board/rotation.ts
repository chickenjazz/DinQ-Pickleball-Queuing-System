import type { BoardSessionStatus, BoardSettings } from "./types";

/** The TV swaps between the court board and "Today's leaders" this often (DESIGN §5). */
export const ROTATE_MS = 30_000;

export type TvView = "courts" | "leaders";

/** Whether the TV should rotate the leaderboard in at all (before looking at calls or data). */
export function rotationEnabled(settings: BoardSettings, status: BoardSessionStatus): boolean {
  return settings.tvRotateLeaderboard && settings.leaderboardVisibility === "on" && status === "live";
}

export interface TvViewInput {
  /** Current time (ms epoch), null before the client clock starts. */
  now: number | null;
  /**
   * Start of the current rotation cycle (ms epoch): set when the board first shows and again
   * whenever a court call ends or a `court_call` arrives, so the courts always get a full
   * 30 s after a call before the leaders come back.
   */
  anchor: number | null;
  settings: BoardSettings;
  status: BoardSessionStatus;
  /** Any court currently CALLING players. */
  anyCalling: boolean;
  /** The leaderboard has at least one confirmed game to show. */
  hasLeaders: boolean;
}

/**
 * Which view the TV shows. Courts for the first 30 s of each cycle, leaders for the next
 * 30 s, and so on; always courts while a court is calling, when rotation is off, when the
 * leaderboard isn't public, or when nobody has a confirmed game yet.
 */
export function tvView({ now, anchor, settings, status, anyCalling, hasLeaders }: TvViewInput): TvView {
  if (now === null || anchor === null) return "courts";
  if (!rotationEnabled(settings, status) || anyCalling || !hasLeaders) return "courts";
  const phase = Math.floor(Math.max(0, now - anchor) / ROTATE_MS) % 2;
  return phase === 1 ? "leaders" : "courts";
}

/** Index of the current 30 s slot since the anchor (used to refresh leaders once per slot). */
export function rotationSlot(now: number | null, anchor: number | null): number {
  if (now === null || anchor === null) return 0;
  return Math.floor(Math.max(0, now - anchor) / ROTATE_MS);
}
