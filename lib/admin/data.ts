import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { nextCourtLabel, sessionColumns, sessionCourtRows, type SessionForm } from "./setup";
import type {
  AuditRow,
  ConsoleData,
  StackRequestRow,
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

/**
 * Calls an RPC the generated types don't know yet (phase-2 contract pieces the
 * server worker is adding). Same error handling as the typed calls.
 */
type AnyRpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
export function rpcAny(sb: Sb, fn: string, args?: Record<string, unknown>) {
  return (sb.rpc as unknown as AnyRpc).call(sb, fn, args);
}

/** PostgREST "function not found" (PGRST202) or "column not found" (PGRST204 / 42703). */
export function isMissing(err: { message: string; code?: string } | null | undefined, what?: string): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const hit =
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "42703" ||
    code === "42883" ||
    /could not find the (function|.* column)|does not exist/i.test(err.message);
  return hit && (!what || err.message.includes(what));
}

/** Only checks the error (the RPC may return void). */
function ok(res: { data: unknown; error: { message: string } | null }): unknown {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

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
/**
 * Writes session columns, dropping auto_fill if the DB doesn't have it yet
 * (phase-2 migration pending). Returns whether auto_fill was dropped.
 */
async function updateSessionRow(sb: Sb, id: string, cols: Record<string, unknown>): Promise<{ autoFillDropped: boolean }> {
  const res = await sb.from("sessions").update(cols as never).eq("id", id).select("id").single();
  if (res.error && "auto_fill" in cols && isMissing(res.error, "auto_fill")) {
    const rest = { ...cols };
    delete rest.auto_fill;
    must(await sb.from("sessions").update(rest as never).eq("id", id).select("id").single());
    return { autoFillDropped: true };
  }
  must(res);
  return { autoFillDropped: false };
}

/** Live settings change from the console's Settings sheet (applies immediately). */
export async function updateSessionSettings(sb: Sb, sessionId: string, cols: Record<string, unknown>) {
  return updateSessionRow(sb, sessionId, cols);
}

/** Set one court's tag for this session (null / "" clears it). */
export async function setCourtTag(sb: Sb, sessionId: string, courtId: string, tag: string | null) {
  must(
    await sb
      .from("session_courts")
      .upsert({ session_id: sessionId, court_id: courtId, tag: tag?.trim() || null }, { onConflict: "session_id,court_id" })
      .select("court_id"),
  );
}

export async function saveSession(
  sb: Sb,
  args: { venueId: string; sessionId?: string; form: SessionForm; courts: CourtRow[]; start: boolean },
): Promise<string> {
  const cols = sessionColumns(args.form);
  let id = args.sessionId;
  if (id) {
    await updateSessionRow(sb, id, cols);
  } else {
    let res = await sb
      .from("sessions")
      .insert({ ...cols, venue_id: args.venueId, status: "draft" } as never)
      .select("id")
      .single();
    if (res.error && isMissing(res.error, "auto_fill")) {
      const rest: Record<string, unknown> = { ...cols };
      delete rest.auto_fill;
      res = await sb
        .from("sessions")
        .insert({ ...rest, venue_id: args.venueId, status: "draft" } as never)
        .select("id")
        .single();
    }
    id = must(res).id;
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
/** How far back the console loads completed matches (last-score flash). */
const RECENT_MATCH_MS = 10 * 60_000;

/** staff_stack_requests(session), or null when the RPC isn't deployed yet. */
export async function loadStackRequests(sb: Sb, sessionId: string): Promise<StackRequestRow[] | null> {
  const { data, error } = await rpcAny(sb, "staff_stack_requests", { session: sessionId });
  if (error) {
    if (isMissing(error, "staff_stack_requests")) return null;
    throw new Error(error.message);
  }
  return Array.isArray(data) ? (data as StackRequestRow[]) : [];
}

export async function loadConsole(sb: Sb, sessionId: string): Promise<ConsoleData> {
  const session = must(await sb.from("sessions").select("*").eq("id", sessionId).single());
  const since = new Date(Date.now() - RECENT_MATCH_MS).toISOString();
  const [courts, sessionCourts, matches, roster, stacks, stackRequests, prefs] = await Promise.all([
    listCourts(sb, session.venue_id),
    sb.from("session_courts").select("*").eq("session_id", sessionId).then((r) => must<SessionCourtRow[] | null>(r)),
    sb
      .from("matches")
      .select("*")
      .eq("session_id", sessionId)
      .or(`status.in.(called,in_progress,disputed),and(status.eq.completed,ended_at.gte.${since})`)
      .then((r) => must<ConsoleData["matches"] | null>(r)),
    sb.rpc("staff_session_roster", { session: sessionId }).then((r) => must<ConsoleData["roster"] | null>(r)),
    sb
      .from("stacks")
      .select("id, kind, status")
      .eq("session_id", sessionId)
      .in("status", ["pending_approval", "active", "playing"])
      .order("created_at")
      .then((r) => must<ConsoleData["stacks"] | null>(r)),
    loadStackRequests(sb, sessionId),
    sb
      .from("session_players")
      .select("player_id, court_tag_pref")
      .eq("session_id", sessionId)
      .then((r) => (r.error ? [] : (r.data ?? []))),
  ]);
  const tagPrefs = Object.fromEntries(prefs.map((p) => [p.player_id, p.court_tag_pref ?? null]));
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
          .order("created_at")
          .then((r) => must<ConsoleData["stackMembers"] | null>(r))
      : Promise.resolve([]),
  ]);
  return {
    session,
    courts,
    sessionCourts,
    matches,
    matchPlayers,
    roster,
    stacks,
    stackMembers,
    stackRequests,
    tagPrefs,
  };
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

  approveStack: async (sb: Sb, stackId: string) => must(await sb.rpc("staff_approve_stack", { stack: stackId })),
  declineStack: async (sb: Sb, stackId: string) => must(await sb.rpc("staff_decline_stack", { stack: stackId })),
  disbandStack: async (sb: Sb, stackId: string) => must(await sb.rpc("staff_disband_stack", { stack: stackId })),

  /**
   * Phase-2 contract: disputed → completed + confirmed with this score. Until
   * that RPC is deployed, staff_end_match does the same for a disputed match
   * (completed with the staff score, which counts as confirmed).
   */
  resolveDispute: async (sb: Sb, matchId: string, a: number, b: number) => {
    const res = await rpcAny(sb, "staff_resolve_dispute", { match: matchId, a, b });
    if (res.error && isMissing(res.error, "staff_resolve_dispute")) {
      return must(await sb.rpc("staff_end_match", { match: matchId, a, b }));
    }
    return ok(res);
  },

  /** Phase-2 contract: disputed / completed → cancelled (excluded from stats). */
  voidMatch: async (sb: Sb, matchId: string) => ok(await rpcAny(sb, "staff_void_match", { match: matchId })),
};
