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

/** Everything the live console reads for one session. */
export interface ConsoleData {
  session: SessionRow;
  courts: CourtRow[];
  sessionCourts: SessionCourtRow[];
  /** Matches in status called / in_progress. */
  matches: MatchRow[];
  matchPlayers: MatchPlayerRow[];
  roster: RosterRow[];
  stacks: Pick<StackRow, "id" | "kind" | "status">[];
  stackMembers: Pick<StackMemberRow, "stack_id" | "player_id">[];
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
