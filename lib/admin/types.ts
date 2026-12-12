import type { Database } from "@/lib/supabase/database.types";

type PublicSchema = Database["public"];
type Tables = PublicSchema["Tables"];

export type SessionRow = Tables["sessions"]["Row"];
export type CourtRow = Tables["courts"]["Row"];
export type SessionCourtRow = Tables["session_courts"]["Row"];
export type MatchRow = Tables["matches"]["Row"];
export type MatchPlayerRow = Tables["match_players"]["Row"];
export type StackRow = Tables["stacks"]["Row"];
export type StackMemberRow = Tables["stack_members"]["Row"];
export type AuditRow = Tables["audit_log"]["Row"];
export type VenueRow = Tables["venues"]["Row"];

export type SessionStatus = PublicSchema["Enums"]["session_status"];
export type PlayerStatus = PublicSchema["Enums"]["player_status"];
export type MatchingPreset = PublicSchema["Enums"]["matching_preset"];

/** One row of staff_session_roster(session). */
export type RosterRow = PublicSchema["Functions"]["staff_session_roster"]["Returns"][number];

/**
 * Phase-2 session columns that may not be in the generated types yet
 * (the server worker adds them; we code against the contract).
 */
export type SessionWithP2 = SessionRow & { auto_fill?: boolean | null };

/** One row of staff_stack_requests(session) (phase-2 contract). */
export interface StackRequestRow {
  id: string;
  kind: "group" | "pair";
  members: { name: string; rating: number | null; position: number | null }[];
  playsAtPosition: number | null;
}

/** Everything the live console reads for one session. */
export interface ConsoleData {
  session: SessionWithP2;
  courts: CourtRow[];
  sessionCourts: SessionCourtRow[];
  /**
   * Matches in status called / in_progress / disputed, plus recently completed
   * ones (for the "last score" flash on court cards).
   */
  matches: MatchRow[];
  matchPlayers: MatchPlayerRow[];
  roster: RosterRow[];
  /** Stacks in status pending_approval / active / playing. */
  stacks: Pick<StackRow, "id" | "kind" | "status">[];
  stackMembers: Pick<StackMemberRow, "stack_id" | "player_id">[];
  /**
   * staff_stack_requests(session) rows, or null when that RPC isn't deployed
   * yet: the view then derives requests from the pending stacks.
   */
  stackRequests?: StackRequestRow[] | null;
  /** session_players.court_tag_pref by player id (null = any court). */
  tagPrefs?: Record<string, string | null>;
}

/** Response bodies of the server worker's routes (see the API contract). */
export interface FillResult {
  filled: Array<{
    courtId: string;
    matchId: string;
    teamA: string[];
    teamB: string[];
    explanation: string;
  }>;
  skipped: Array<{ courtId: string; reason: string }>;
}

export interface PreviewPlayer {
  id: string;
  name: string;
  rating: number;
}

export interface FillPreview {
  pick: { teamA: PreviewPlayer[]; teamB: PreviewPlayer[]; explanation: string } | null;
}

export interface QrResult {
  token: string;
  joinUrl: string;
  expiresAt: string;
}
