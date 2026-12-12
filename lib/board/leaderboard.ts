import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/database.types";

import type { Board, BoardSettings } from "./types";

/** Session leaderboard categories of `get_session_leaderboard` (PRD §7.2). */
export type LeaderCategory = "wins" | "win_pct" | "point_diff" | "streak" | "games" | "partners";

/** One row of `get_session_leaderboard` (display names only, no ids). */
export interface LeaderRow {
  rank: number;
  display_name: string;
  is_walk_in: boolean;
  games: number;
  wins: number;
  losses: number;
  win_pct: number | null;
  point_diff: number;
  distinct_partners: number;
  longest_streak: number;
  current_streak: number;
  is_me: boolean;
}

export const CATEGORIES: { id: LeaderCategory; label: string; title: string }[] = [
  { id: "wins", label: "Wins", title: "🏆 Most wins" },
  { id: "win_pct", label: "Win %", title: "📈 Best win %" },
  { id: "point_diff", label: "+/-", title: "➕ Point difference" },
  { id: "streak", label: "Streak", title: "🔥 Hot streak" },
  { id: "games", label: "Games", title: "💪 Iron player" },
  { id: "partners", label: "Partners", title: "🤝 Social butterfly" },
];

/** The three boards the TV rotates in, side by side (DESIGN §5). */
export const TV_CATEGORIES = ["wins", "streak", "games"] as const satisfies readonly LeaderCategory[];

/** Win % needs this many games in a session. */
export const WIN_PCT_MIN_GAMES = 4;

/**
 * Display settings, from the phase-2 `settings` object when the board carries one, otherwise
 * from the session fields that phase 1 already exposed.
 */
export function boardSettings(board: Board): BoardSettings {
  return (
    board.settings ?? {
      leaderboardVisibility: board.session.leaderboard_visibility ?? "off",
      tvRotateLeaderboard: !!board.session.tv_rotate_leaderboard,
    }
  );
}

/** Public screens (TV, watch) show the leaderboard only when it's set to On. */
export function leaderboardPublic(settings: BoardSettings): boolean {
  return settings.leaderboardVisibility === "on";
}

/**
 * Fetch one category through `get_session_leaderboard` (anon-callable; returns no rows when
 * the session's visibility doesn't allow it). Throws on network/RPC errors.
 */
export async function fetchLeaderboard(
  sessionId: string,
  category: LeaderCategory,
  client: SupabaseClient<Database> = createClient(),
): Promise<LeaderRow[]> {
  const { data, error } = await client.rpc("get_session_leaderboard", { session: sessionId, category });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as LeaderRow[]).map((r) => ({ ...r, rank: Number(r.rank) }));
}

/** Rows worth showing for a category: players with nothing to rank on are left out. */
export function rankedRows(rows: readonly LeaderRow[], category: LeaderCategory): LeaderRow[] {
  switch (category) {
    case "wins":
      return rows.filter((r) => r.wins > 0);
    case "streak":
      return rows.filter((r) => r.longest_streak > 0);
    case "games":
      return rows.filter((r) => r.games > 0);
    default:
      return [...rows];
  }
}

/** Top `n` ranked rows of a category. */
export function topRows(rows: readonly LeaderRow[], category: LeaderCategory, n = 5): LeaderRow[] {
  return rankedRows(rows, category).slice(0, n);
}

/** The headline value of a row in its category, e.g. "5–1", "83%", "+18", "4", "7". */
export function leaderValue(row: LeaderRow, category: LeaderCategory): string {
  switch (category) {
    case "wins":
      return `${row.wins}–${row.losses}`;
    case "win_pct":
      return `${Math.round(Number(row.win_pct ?? 0) * 100)}%`;
    case "point_diff":
      return row.point_diff > 0 ? `+${row.point_diff}` : String(row.point_diff);
    case "streak":
      return String(row.longest_streak);
    case "games":
      return String(row.games);
    case "partners":
      return String(row.distinct_partners);
  }
}

/** 🥇🥈🥉 for the top three ranks. */
export function medal(rank: number): string {
  return rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : "";
}
