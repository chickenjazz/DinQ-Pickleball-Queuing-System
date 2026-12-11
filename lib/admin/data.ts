import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { nextCourtLabel, sessionColumns, sessionCourtRows, type SessionForm } from "./setup";
import type {
  AuditRow,
  ConsoleData,
  CourtRow,
  PlayerStatus,
  SessionCourtRow,
  SessionRow,
  SessionStatus,
  VenueRow,
} from "./types";

/**
 * Typed data helpers for the organizer console. Everything goes through the
 * signed-in staff user's client, so RLS and the staff checks inside the RPCs
 * stay the only gate.
 */
export type Sb = SupabaseClient<Database>;

function must<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  if (res.data == null) throw new Error("Not found");
  return res.data as NonNullable<T>;
}

// ---------------------------------------------------------------------------
// Staff context
// ---------------------------------------------------------------------------
export type StaffContext =
  | { kind: "signed_out" }
  | { kind: "anonymous" }
  | { kind: "not_staff"; email: string | null }
  | { kind: "staff"; email: string | null; userId: string; venues: (VenueRow & { role: string })[] };

export async function getStaffContext(sb: Sb): Promise<StaffContext> {
  const { data, error } = await sb.auth.getUser();
  const user = data?.user;
  if (error || !user) return { kind: "signed_out" };
  if (user.is_anonymous) return { kind: "anonymous" };
  const rows = must(
    await sb.from("venue_staff").select("role, venue:venues(*)").eq("user_id", user.id),
  ) as unknown as { role: string; venue: VenueRow | null }[];
  const venues = rows
    .filter((r) => r.venue)
    .map((r) => ({ ...(r.venue as VenueRow), role: r.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (venues.length === 0) return { kind: "not_staff", email: user.email ?? null };
  return { kind: "staff", email: user.email ?? null, userId: user.id, venues };
}

export async function createVenue(sb: Sb, name: string): Promise<VenueRow> {
  return must(await sb.rpc("create_venue", { name: name.trim() })) as VenueRow;
}

// ---------------------------------------------------------------------------
// Dashboard + setup
// ---------------------------------------------------------------------------
export async function listSessions(sb: Sb, venueId: string): Promise<SessionRow[]> {
  return must(
    await sb.from("sessions").select("*").eq("venue_id", venueId).order("created_at", { ascending: false }).limit(50),
  );
}

export async function listCourts(sb: Sb, venueId: string): Promise<CourtRow[]> {
  return must(
    await sb.from("courts").select("*").eq("venue_id", venueId).order("sort_order").order("label"),
  );
}

export async function addCourt(sb: Sb, venueId: string, existing: CourtRow[]): Promise<CourtRow> {
  const { label, n } = nextCourtLabel(existing);
  return must(
    await sb.from("courts").insert({ venue_id: venueId, label, sort_order: n }).select("*").single(),
  );
}

export async function loadSessionSetup(sb: Sb, sessionId: string) {
  const session = must(await sb.from("sessions").select("*").eq("id", sessionId).single());
  const [courts, sessionCourts] = await Promise.all([
    listCourts(sb, session.venue_id),
    sb.from("session_courts").select("*").eq("session_id", sessionId).then((r) => must<SessionCourtRow[] | null>(r)),
  ]);
  return { session, courts, sessionCourts };
}

/**
 * Create (sessionId omitted) or update a session from the setup form, write its
 * court list, and optionally take it live. Returns the session id.
 */
export async function saveSession(
  sb: Sb,
  args: { venueId: string; sessionId?: string; form: SessionForm; courts: CourtRow[]; start: boolean },
): Promise<string> {
  const cols = sessionColumns(args.form);
  let id = args.sessionId;
  if (id) {
    must(await sb.from("sessions").update(cols).eq("id", id).select("id").single());
  } else {
    const row = must(
      await sb.from("sessions").insert({ ...cols, venue_id: args.venueId, status: "draft" }).select("id").single(),
    );
    id = row.id;
  }
  const rows = sessionCourtRows(id, args.form, args.courts);
  if (rows.length) {
    must(await sb.from("session_courts").upsert(rows, { onConflict: "session_id,court_id" }).select("court_id"));
  }
  if (args.start) await setSessionStatus(sb, id, "live");
  return id;
}

export async function setSessionStatus(sb: Sb, sessionId: string, status: SessionStatus): Promise<SessionRow> {
  const res = await sb.from("sessions").update({ status }).eq("id", sessionId).select("*").single();
  if (res.error?.message.includes("one_live_session_per_venue")) {
    throw new Error("Another session at this venue is already live. End it first.");
  }
  return must(res);
}

// ---------------------------------------------------------------------------
// Live console
// ---------------------------------------------------------------------------
export async function loadConsole(sb: Sb, sessionId: string): Promise<ConsoleData> {
  const session = must(await sb.from("sessions").select("*").eq("id", sessionId).single());
  const [courts, sessionCourts, matches, roster, stacks] = await Promise.all([
    listCourts(sb, session.venue_id),
    sb.from("session_courts").select("*").eq("session_id", sessionId).then((r) => must<SessionCourtRow[] | null>(r)),
    sb
      .from("matches")
      .select("*")
      .eq("session_id", sessionId)
      .in("status", ["called", "in_progress"])
      .then((r) => must<ConsoleData["matches"] | null>(r)),
    sb.rpc("staff_session_roster", { session: sessionId }).then((r) => must<ConsoleData["roster"] | null>(r)),
    sb
      .from("stacks")
      .select("id, kind, status")
      .eq("session_id", sessionId)
      .in("status", ["active", "playing"])
      .then((r) => must<ConsoleData["stacks"] | null>(r)),
  ]);
  const matchIds = matches.map((m) => m.id);
  const stackIds = stacks.map((s) => s.id);
  const [matchPlayers, stackMembers] = await Promise.all([
    matchIds.length
      ? sb.from("match_players").select("*").in("match_id", matchIds).then((r) => must<ConsoleData["matchPlayers"] | null>(r))
      : Promise.resolve([]),
    stackIds.length
      ? sb
          .from("stack_members")
          .select("stack_id, player_id")
          .in("stack_id", stackIds)
          .then((r) => must<ConsoleData["stackMembers"] | null>(r))
      : Promise.resolve([]),
  ]);
  return { session, courts, sessionCourts, matches, matchPlayers, roster, stacks, stackMembers };
}

export async function loadAudit(sb: Sb, sessionId: string, limit = 500): Promise<AuditRow[]> {
  return must(
    await sb
      .from("audit_log")
      .select("*")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

// ---------------------------------------------------------------------------
// Staff RPCs
// ---------------------------------------------------------------------------
export const staffRpc = {
  endMatch: async (sb: Sb, matchId: string, a?: number, b?: number) =>
    must(await sb.rpc("staff_end_match", a == null || b == null ? { match: matchId } : { match: matchId, a, b })),

  substitute: async (sb: Sb, matchId: string, outPlayer: string, inPlayer?: string, outStatus: PlayerStatus = "break") =>
    must(
      await sb.rpc("staff_substitute", {
        match: matchId,
        out_player: outPlayer,
        out_status: outStatus,
        ...(inPlayer ? { in_player: inPlayer } : {}),
      }),
    ),

  setPlayerStatus: async (sb: Sb, sessionId: string, playerId: string, status: PlayerStatus) =>
    must(await sb.rpc("staff_set_player_status", { session: sessionId, player: playerId, status })),

  undoLast: async (sb: Sb, sessionId: string) => must(await sb.rpc("staff_undo_last", { session: sessionId })),

  addWalkIn: async (sb: Sb, sessionId: string, name: string, rating: number) => {
    const rows = must(await sb.rpc("staff_add_walk_in", { session: sessionId, name: name.trim(), rating }));
    const row = rows[0];
    if (!row) throw new Error("Walk-in was not added");
    return { playerId: row.player_id, claimCode: row.claim_code };
  },

  checkIn: async (sb: Sb, matchId: string, playerId: string) =>
    must(await sb.rpc("staff_check_in", { match: matchId, player: playerId })),

  kick: async (sb: Sb, sessionId: string, playerId: string) =>
    must(await sb.rpc("staff_kick", { session: sessionId, player: playerId })),
};
