import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { normalizeRows, type LeaderboardCategory, type LeaderboardRow } from "./leaderboard";
import type {
  FinishedMatchRow,
  MatchPlayerRow,
  MyPlayer,
  MyStackRpcEntry,
  PlayerSnapshot,
  PlayerStatus,
  SessionPlayerRow,
  StackKind,
  StackMemberRow,
  StackRow,
} from "./types";

/** Typed data access for the player screens. Works with the browser or server client. */
export type DinqClient = SupabaseClient<Database>;

export class PlayerDataError extends Error {}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new PlayerDataError(res.error.message);
  return res.data;
}

const SESSION_PLAYER_COLUMNS =
  "player_id, status, wait_since, games_played, break_started_at, idle_prompted_at, kicked_at, left_at, court_tag_pref";

/**
 * Phase-2 RPCs (get_my_stacks, set_my_court_tag_pref) are not in the generated
 * Database types yet: call them through an untyped view of rpc().
 */
type UntypedRpc = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
const rpcUntyped = (supabase: DinqClient): UntypedRpc =>
  (supabase.rpc as unknown as UntypedRpc).bind(supabase);

/** PostgREST "function not found" (the contract RPC is not deployed yet). */
const isMissingFunction = (e: { message: string; code?: string } | null) =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function/i.test(e.message));

const OPEN_STACK_STATUSES = ["forming", "pending_approval", "active", "playing"] as const;
/** Declined stacks this recent still explain themselves with a toast. */
const DECLINED_TOAST_MS = 30 * 60_000;

/** The caller's own players row, or null if this auth user never joined anything. */
export async function getMyPlayer(supabase: DinqClient): Promise<MyPlayer | null> {
  const res = await supabase.rpc("get_my_player");
  const row = check(res);
  // A security-definer function returning a composite gives an all-null row when nothing matched.
  if (!row || !row.id) return null;
  return {
    id: row.id,
    display_name: row.display_name,
    self_rating: row.self_rating,
    dupr_rating: row.dupr_rating,
    dupr_id: row.dupr_id,
    is_walk_in: row.is_walk_in,
  };
}

/** My session_players row for one session (RLS lets members read their session). */
export async function getMyMembership(
  supabase: DinqClient,
  sessionId: string,
): Promise<{ me: MyPlayer; row: SessionPlayerRow } | null> {
  const me = await getMyPlayer(supabase);
  if (!me) return null;
  const res = await supabase
    .from("session_players")
    .select(SESSION_PLAYER_COLUMNS)
    .eq("session_id", sessionId)
    .eq("player_id", me.id)
    .maybeSingle();
  const row = check(res);
  return row ? { me, row } : null;
}

/** Everything the session screen renders, in one round of parallel queries. */
export async function fetchPlayerSnapshot(
  supabase: DinqClient,
  sessionId: string,
): Promise<PlayerSnapshot | null> {
  const [sessionRes, me, spRes, matchRes, scRes] = await Promise.all([
    supabase
      .from("sessions")
      .select("id, name, status, venue_id, checkin_seconds, avg_game_seconds, break_timeout_minutes, stacks_enabled")
      .eq("id", sessionId)
      .maybeSingle(),
    getMyPlayer(supabase),
    supabase.from("session_players").select(SESSION_PLAYER_COLUMNS).eq("session_id", sessionId),
    supabase
      .from("matches")
      .select("id, court_id, status, called_at, started_at")
      .eq("session_id", sessionId)
      .in("status", ["called", "in_progress"]),
    supabase.from("session_courts").select("court_id, active, tag").eq("session_id", sessionId),
  ]);

  const session = check(sessionRes);
  if (!session) return null;
  const sessionPlayers = check(spRes) ?? [];
  const matches = check(matchRes) ?? [];
  const sessionCourts = check(scRes) ?? [];

  const matchIds = matches.map((m) => m.id);
  const [venueRes, courtRes, mpRes, stacksPart, finishedPart] = await Promise.all([
    supabase.from("venues").select("id, name, rating_mode").eq("id", session.venue_id).maybeSingle(),
    supabase.from("courts").select("id, label, sort_order, active").eq("venue_id", session.venue_id),
    matchIds.length
      ? supabase.from("match_players").select("match_id, player_id, team, checked_in_at").in("match_id", matchIds)
      : Promise.resolve({ data: [], error: null }),
    fetchStacks(supabase, sessionId),
    me ? fetchFinishedMatches(supabase, sessionId, me.id) : Promise.resolve({ matches: [], players: [] }),
  ]);
  const matchPlayers = check(mpRes) ?? [];

  const playerIds = Array.from(
    new Set([
      ...sessionPlayers.map((sp) => sp.player_id),
      ...matchPlayers.map((mp) => mp.player_id),
      ...finishedPart.players.map((mp) => mp.player_id),
      ...stacksPart.members.map((m) => m.player_id),
    ]),
  );
  const playersRes = playerIds.length
    ? await supabase.from("players").select("id, display_name, is_walk_in").in("id", playerIds)
    : { data: [], error: null };

  return {
    session,
    venue: check(venueRes),
    me,
    sessionPlayers,
    matches,
    matchPlayers,
    players: check(playersRes) ?? [],
    courts: check(courtRes) ?? [],
    sessionCourts,
    stacks: stacksPart.stacks,
    stackMembers: stacksPart.members,
    myStacksRpc: stacksPart.mine,
    finishedMatches: finishedPart.matches,
    finishedMatchPlayers: finishedPart.players,
  };
}

/** Open stacks of the session (+ recently declined ones), their members, and get_my_stacks(). */
async function fetchStacks(
  supabase: DinqClient,
  sessionId: string,
): Promise<{ stacks: StackRow[]; members: StackMemberRow[]; mine: MyStackRpcEntry[] | null }> {
  const since = new Date(Date.now() - DECLINED_TOAST_MS).toISOString();
  const [openRes, declinedRes, mine] = await Promise.all([
    supabase
      .from("stacks")
      .select("id, kind, code, status, created_at, ended_at")
      .eq("session_id", sessionId)
      .in("status", [...OPEN_STACK_STATUSES]),
    supabase
      .from("stacks")
      .select("id, kind, code, status, created_at, ended_at")
      .eq("session_id", sessionId)
      .eq("status", "declined")
      .gte("ended_at", since),
    getMyStacks(supabase, sessionId),
  ]);
  const stacks = [...(check(openRes) ?? []), ...(check(declinedRes) ?? [])];
  const ids = stacks.map((st) => st.id);
  const members = ids.length
    ? (check(await supabase.from("stack_members").select("stack_id, player_id, created_at").in("stack_id", ids)) ?? [])
    : [];
  return { stacks, members, mine };
}

/** My completed / disputed / cancelled matches this session, with their players. */
async function fetchFinishedMatches(
  supabase: DinqClient,
  sessionId: string,
  myId: string,
): Promise<{ matches: FinishedMatchRow[]; players: MatchPlayerRow[] }> {
  const mineRes = await supabase.from("match_players").select("match_id").eq("player_id", myId);
  const myMatchIds = (check(mineRes) ?? []).map((r) => r.match_id);
  if (myMatchIds.length === 0) return { matches: [], players: [] };
  const query = (columns: string) =>
    supabase
      .from("matches")
      .select(columns)
      .eq("session_id", sessionId)
      .in("id", myMatchIds)
      .in("status", ["completed", "disputed", "cancelled"])
      .order("ended_at", { ascending: false })
      .limit(20) as unknown as PromiseLike<{ data: FinishedMatchRow[] | null; error: { message: string } | null }>;
  const base = "id, status, score_a, score_b, reported_by, confirmed_by, ended_at";
  // confirmed_at arrives with the phase-2 score-flow migration; older databases lack it.
  let res = await query(`${base}, confirmed_at`);
  if (res.error && /confirmed_at/.test(res.error.message)) res = await query(base);
  const matches = check(res) ?? [];
  if (matches.length === 0) return { matches: [], players: [] };
  const players =
    check(
      await supabase
        .from("match_players")
        .select("match_id, player_id, team, checked_in_at")
        .in("match_id", matches.map((m) => m.id)),
    ) ?? [];
  return { matches, players };
}

/** get_my_stacks(session) (phase-2 contract); null when the RPC is not deployed. */
export async function getMyStacks(supabase: DinqClient, sessionId: string): Promise<MyStackRpcEntry[] | null> {
  const { data, error } = await rpcUntyped(supabase)("get_my_stacks", { session: sessionId });
  if (isMissingFunction(error)) return null;
  if (error) throw new PlayerDataError(error.message);
  return Array.isArray(data) ? (data as MyStackRpcEntry[]) : [];
}

// ---------------------------------------------------------------------------
// Actions (RPCs). Each throws PlayerDataError with the database's message.
// ---------------------------------------------------------------------------

export async function joinSession(
  supabase: DinqClient,
  args: { token: string; displayName: string; selfRating?: number; duprRating?: number },
) {
  const row = check(
    await supabase.rpc("join_session", {
      token: args.token,
      display_name: args.displayName,
      self_rating: args.selfRating,
      dupr_rating: args.duprRating,
    }),
  );
  if (!row?.session_id) throw new PlayerDataError("join failed");
  return row;
}

/** Saves the optional DUPR ID on my own players row (column grant allows dupr_id). */
export async function saveDuprId(supabase: DinqClient, playerId: string, duprId: string) {
  check(await supabase.from("players").update({ dupr_id: duprId }).eq("id", playerId));
}

/** Returns the claimed session_players row, or null when the code did not match. */
export async function claimWalkIn(supabase: DinqClient, token: string, code: string) {
  const row = check(await supabase.rpc("claim_walk_in", { token, code }));
  return row && row.id ? row : null;
}

export async function setMyStatus(supabase: DinqClient, sessionId: string, status: PlayerStatus) {
  return check(await supabase.rpc("set_my_status", { session: sessionId, status }));
}

export async function updateMyRating(
  supabase: DinqClient,
  sessionId: string,
  rating: { selfRating?: number; duprRating?: number },
) {
  return check(
    await supabase.rpc("update_my_rating", {
      session: sessionId,
      self_rating: rating.selfRating,
      dupr_rating: rating.duprRating,
    }),
  );
}

export async function checkIn(supabase: DinqClient, matchId: string) {
  return check(await supabase.rpc("check_in", { match: matchId }));
}

export async function declineCall(supabase: DinqClient, matchId: string) {
  return check(await supabase.rpc("decline_call", { match: matchId }));
}

// --- Stacks (PRD F15 / F15a) ---------------------------------------------------

export async function createStack(supabase: DinqClient, sessionId: string, kind: StackKind) {
  return check(await supabase.rpc("create_stack", { session: sessionId, kind }));
}

export async function joinStack(supabase: DinqClient, sessionId: string, code: string) {
  return check(await supabase.rpc("join_stack", { session: sessionId, code: code.trim().toUpperCase() }));
}

/** Cancel a stack before it plays, or Unstack a pair. */
export async function leaveStack(supabase: DinqClient, stackId: string) {
  return check(await supabase.rpc("leave_stack", { stack: stackId }));
}

// --- Scores (PRD F16) ----------------------------------------------------------

/** Ends the match (phase-2 contract); the caller then POSTs /fill. a = team A. */
export async function reportScore(supabase: DinqClient, matchId: string, a: number, b: number) {
  return check(await supabase.rpc("report_score", { match: matchId, a, b }));
}

export async function confirmScore(supabase: DinqClient, matchId: string, agree: boolean) {
  return check(await supabase.rpc("confirm_score", { match: matchId, agree }));
}

// --- Court preference (PRD F18) -------------------------------------------------

/** null = any court. */
export async function setMyCourtTagPref(supabase: DinqClient, sessionId: string, tag: string | null) {
  const { error } = await rpcUntyped(supabase)("set_my_court_tag_pref", { session: sessionId, tag });
  if (error) throw new PlayerDataError(error.message);
}

// --- Leaderboard (PRD §7.2) -----------------------------------------------------

export async function getSessionLeaderboard(
  supabase: DinqClient,
  sessionId: string,
  category: LeaderboardCategory,
): Promise<LeaderboardRow[]> {
  return normalizeRows(check(await supabase.rpc("get_session_leaderboard", { session: sessionId, category })));
}

/** 'on' | 'off' | 'staff' (sessions are publicly readable). */
export async function getLeaderboardVisibility(supabase: DinqClient, sessionId: string) {
  const row = check(
    await supabase.from("sessions").select("name, leaderboard_visibility, status").eq("id", sessionId).maybeSingle(),
  );
  return row;
}

// ---------------------------------------------------------------------------
// Server routes (owned by the SERVER worker; contracts in the phase-1 brief).
// ---------------------------------------------------------------------------

async function postSessionRoute(sessionId: string, route: "fill" | "tick", body: unknown = {}) {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new PlayerDataError(payload?.error ?? `${route} failed (${res.status})`);
  }
  return res.json().catch(() => ({}));
}

/** After freeing a slot (decline_call), ask the server to refill free courts. */
export function requestFill(sessionId: string, courtId?: string) {
  return postSessionRoute(sessionId, "fill", courtId ? { courtId } : {});
}

/** Expire overdue calls and refill (server runs expire_calls with its own rights). */
export function requestTick(sessionId: string) {
  return postSessionRoute(sessionId, "tick");
}
