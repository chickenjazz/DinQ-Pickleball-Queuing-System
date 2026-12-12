/**
 * Shape of the JSON returned by `public_session_board(session)`
 * (supabase/migrations/20261211000500_board_and_leaderboard.sql).
 *
 * Display-safe: display names, the walk-in flag, court assignments and queue order only.
 * No player ids or ratings.
 */

export type BoardSessionStatus = "draft" | "live" | "paused" | "ended";
export type BoardMatchStatus = "called" | "in_progress";
export type BoardTeam = "A" | "B";

export interface BoardSession {
  id: string;
  name: string;
  venue_name: string;
  status: BoardSessionStatus;
  checkin_seconds: number;
  avg_game_seconds: number;
  tv_rotate_leaderboard: boolean;
  leaderboard_visibility: LeaderboardVisibility;
  stacks_enabled: boolean;
}

export interface BoardMatchPlayer {
  display_name: string;
  is_walk_in: boolean;
  team: BoardTeam;
  checked_in: boolean;
}

export interface BoardMatch {
  match_id: string;
  status: BoardMatchStatus;
  called_at: string;
  started_at: string | null;
  checkin_deadline: string;
  has_walk_in: boolean;
  /** Ordered by team, then walk-ins first, then name. */
  players: BoardMatchPlayer[];
}

export interface BoardCourt {
  court_id: string;
  label: string;
  sort_order: number;
  tag: string | null;
  match: BoardMatch | null;
}

export interface BoardQueueEntry {
  position: number;
  display_name: string;
  is_walk_in: boolean;
  in_stack: boolean;
  /**
   * Opaque id shared by every member of one active stack (md5 of the stack id), null for
   * solo players. Optional so an older board payload still parses.
   */
  stack_key?: string | null;
  /** 2 = pair, 4 = group of 4; null for solo players. */
  stack_size?: 2 | 4 | null;
  /** For stack members this is the stack's unit wait (shared by all members). */
  waiting_since: string;
}

export type LeaderboardVisibility = "on" | "off" | "staff";

/** Display settings (phase 2). Older payloads only carry them on `session`. */
export interface BoardSettings {
  leaderboardVisibility: LeaderboardVisibility;
  tvRotateLeaderboard: boolean;
  autoFill?: boolean;
  stacksEnabled?: boolean;
}

export interface Board {
  session: BoardSession;
  settings?: BoardSettings;
  courts: BoardCourt[];
  queue: BoardQueueEntry[];
  on_break_count: number;
  generated_at: string;
}
