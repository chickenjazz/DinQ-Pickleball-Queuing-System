import type { Database } from "@/lib/supabase/database.types";

type Tables = Database["public"]["Tables"];

export type PlayerStatus = Database["public"]["Enums"]["player_status"];
export type SessionStatus = Database["public"]["Enums"]["session_status"];
export type MatchStatus = Database["public"]["Enums"]["match_status"];
export type RatingMode = Database["public"]["Enums"]["rating_mode"];

export type SessionInfo = Pick<
  Tables["sessions"]["Row"],
  "id" | "name" | "status" | "venue_id" | "checkin_seconds" | "avg_game_seconds" | "break_timeout_minutes" | "stacks_enabled"
>;

export type VenueInfo = Pick<Tables["venues"]["Row"], "id" | "name" | "rating_mode">;

/** The caller's own players row, from get_my_player(). */
export type MyPlayer = Pick<
  Tables["players"]["Row"],
  "id" | "display_name" | "self_rating" | "dupr_rating" | "dupr_id" | "is_walk_in"
>;

export type SessionPlayerRow = Pick<
  Tables["session_players"]["Row"],
  | "player_id"
  | "status"
  | "wait_since"
  | "games_played"
  | "break_started_at"
  | "idle_prompted_at"
  | "kicked_at"
  | "left_at"
  | "court_tag_pref"
>;

export type MatchRow = Pick<
  Tables["matches"]["Row"],
  "id" | "court_id" | "status" | "called_at" | "started_at"
>;

export type MatchPlayerRow = Pick<
  Tables["match_players"]["Row"],
  "match_id" | "player_id" | "team" | "checked_in_at"
>;

/** Public columns of other players (column grants allow these). */
export type PlayerName = Pick<Tables["players"]["Row"], "id" | "display_name" | "is_walk_in">;

export type CourtRow = Pick<Tables["courts"]["Row"], "id" | "label" | "sort_order" | "active">;

export type SessionCourtRow = Pick<Tables["session_courts"]["Row"], "court_id" | "active" | "tag">;

export type StackKind = Database["public"]["Enums"]["stack_kind"];
export type StackStatus = Database["public"]["Enums"]["stack_status"];

export type StackRow = Pick<Tables["stacks"]["Row"], "id" | "kind" | "code" | "status" | "created_at" | "ended_at">;

export type StackMemberRow = Pick<Tables["stack_members"]["Row"], "stack_id" | "player_id" | "created_at">;

/** A finished match (completed / disputed / cancelled) the caller played in. */
export type FinishedMatchRow = Pick<
  Tables["matches"]["Row"],
  "id" | "status" | "score_a" | "score_b" | "reported_by" | "confirmed_by" | "ended_at"
> & {
  /** Phase-2 "counts" flag (set for opponent, auto and staff confirmations); absent on older databases. */
  confirmed_at?: string | null;
};

/**
 * One entry of get_my_stacks(session) (phase-2 contract): a stack I'm in that is
 * forming / pending_approval / active.
 */
export interface MyStackRpcEntry {
  id: string;
  kind: StackKind;
  code: string;
  status: StackStatus;
  members: { name: string; ready: boolean; isMe: boolean }[];
  playsAtPosition: number | null;
}

/** Everything /s/[sessionId] needs, as fetched; deriveQueueView turns it into a view. */
export interface PlayerSnapshot {
  session: SessionInfo;
  venue: VenueInfo | null;
  me: MyPlayer | null;
  sessionPlayers: SessionPlayerRow[];
  /** Matches in status called / in_progress. */
  matches: MatchRow[];
  matchPlayers: MatchPlayerRow[];
  players: PlayerName[];
  courts: CourtRow[];
  sessionCourts: SessionCourtRow[];
  /** Stacks of this session in forming / pending_approval / active / playing, plus recently declined ones. */
  stacks: StackRow[];
  stackMembers: StackMemberRow[];
  /** get_my_stacks() result, or null when the RPC is unavailable (falls back to stacks/stackMembers). */
  myStacksRpc: MyStackRpcEntry[] | null;
  /** My finished matches this session (completed / disputed / cancelled). */
  finishedMatches: FinishedMatchRow[];
  /** match_players rows of finishedMatches. */
  finishedMatchPlayers: MatchPlayerRow[];
}
