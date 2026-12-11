import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import type { MyPlayer, PlayerSnapshot, PlayerStatus, SessionPlayerRow } from "./types";

/** Typed data access for the player screens. Works with the browser or server client. */
export type DinqClient = SupabaseClient<Database>;

export class PlayerDataError extends Error {}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new PlayerDataError(res.error.message);
  return res.data;
}

const SESSION_PLAYER_COLUMNS =
  "player_id, status, wait_since, games_played, break_started_at, idle_prompted_at, kicked_at, left_at";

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
      .select("id, name, status, venue_id, checkin_seconds, avg_game_seconds, break_timeout_minutes")
      .eq("id", sessionId)
      .maybeSingle(),
    getMyPlayer(supabase),
    supabase.from("session_players").select(SESSION_PLAYER_COLUMNS).eq("session_id", sessionId),
    supabase
      .from("matches")
      .select("id, court_id, status, called_at, started_at")
      .eq("session_id", sessionId)
      .in("status", ["called", "in_progress"]),
    supabase.from("session_courts").select("court_id, active").eq("session_id", sessionId),
  ]);

  const session = check(sessionRes);
  if (!session) return null;
  const sessionPlayers = check(spRes) ?? [];
  const matches = check(matchRes) ?? [];
  const sessionCourts = check(scRes) ?? [];

  const matchIds = matches.map((m) => m.id);
  const [venueRes, courtRes, mpRes] = await Promise.all([
    supabase.from("venues").select("id, name, rating_mode").eq("id", session.venue_id).maybeSingle(),
    supabase.from("courts").select("id, label, sort_order, active").eq("venue_id", session.venue_id),
    matchIds.length
      ? supabase.from("match_players").select("match_id, player_id, team, checked_in_at").in("match_id", matchIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const matchPlayers = check(mpRes) ?? [];

  const playerIds = Array.from(
    new Set([...sessionPlayers.map((sp) => sp.player_id), ...matchPlayers.map((mp) => mp.player_id)]),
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
  };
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
