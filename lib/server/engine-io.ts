import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildHistory,
  engineRating,
  type Candidate,
  type EngineInput,
  type PastMatch,
  type Preset,
  type RatingMode,
  type Stack,
  type Weights,
} from "@/lib/matchmaking";
import { createAdminClient } from "@/lib/supabase/admin";
import { epochMs } from "@/lib/time";
import type { Database } from "@/lib/supabase/database.types";

type Admin = SupabaseClient<Database>;
type SessionStatus = Database["public"]["Enums"]["session_status"];

// ---------------------------------------------------------------------------
// Raw rows (what the DB gives us) and the pure mapping to EngineInput.
// ---------------------------------------------------------------------------

export interface RawSessionPlayer {
  playerId: string;
  displayName: string;
  status: Database["public"]["Enums"]["player_status"];
  waitSince: string;
  gamesPlayed: number;
  sitOutsInARow: number;
  courtTagPref: string | null;
  kickedAt: string | null;
  selfRating: number | null;
  duprRating: number | null;
  elo: number | null;
  gamesTotal: number;
}

export interface RawEngineData {
  preset: Preset;
  weights: unknown;
  ratingMode: RatingMode;
  courtTag: string | null;
  players: RawSessionPlayer[];
  /** Players in a called / in-progress match of this session. */
  busyPlayerIds: string[];
  /** Approved stacks waiting to play (status 'active'). */
  stacks: Stack[];
  /** This session's completed matches, oldest first. */
  completedMatches: { teamA: string[]; teamB: string[] }[];
  now: number;
  /** Courts free right now, including the one being filled (sizes the engine window). */
  freeCourts?: number;
}

const WEIGHT_KEYS: (keyof Weights)[] = ["wait", "balance", "spread", "partner", "opponent", "sitout", "games"];

/** sessions.weights is free-form jsonb: keep only finite numeric weight keys. */
export function parseWeights(raw: unknown): Partial<Weights> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Partial<Weights> = {};
  for (const k of WEIGHT_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The seed value per venue rating mode: DUPR venues prefer the DUPR rating,
 * internal venues the self-rating; either falls back to the other. Both use
 * the same linear Elo map, so the engine scale stays comparable.
 */
export function seedRating(p: Pick<RawSessionPlayer, "selfRating" | "duprRating">, mode: RatingMode): number {
  const first = mode === "dupr" ? p.duprRating : p.selfRating;
  const second = mode === "dupr" ? p.selfRating : p.duprRating;
  return Number(first ?? second ?? 3.0);
}

/**
 * Court-tag rule: a player with no preference fits every court; a player who
 * prefers a tag (e.g. "beginner") only plays courts carrying that tag.
 */
export function courtTagOk(pref: string | null) {
  return (tag: string | null | undefined) => !pref || pref === (tag ?? null);
}

/** Pure: raw DB rows → EngineInput. */
export function mapEngineInput(raw: RawEngineData): EngineInput {
  const busy = new Set(raw.busyPlayerIds);
  const candidates: Candidate[] = [];
  for (const p of raw.players) {
    if (p.kickedAt) continue;
    if (p.status !== "ready" && p.status !== "break") continue;
    if (busy.has(p.playerId)) continue;
    const seed = seedRating(p, raw.ratingMode);
    candidates.push({
      playerId: p.playerId,
      name: p.displayName,
      rating: engineRating(seed, p.elo ?? undefined, p.elo == null ? 0 : p.gamesTotal),
      waitSince: epochMs(p.waitSince),
      gamesPlayed: p.gamesPlayed,
      sitOutsInARow: p.sitOutsInARow,
      status: p.status,
      courtTagOk: courtTagOk(p.courtTagPref),
    });
  }

  const past: PastMatch[] = [];
  for (const m of raw.completedMatches) {
    // History is doubles-only; singles force-fills don't affect variety.
    if (m.teamA.length === 2 && m.teamB.length === 2) {
      past.push({ teamA: [m.teamA[0], m.teamA[1]], teamB: [m.teamB[0], m.teamB[1]] });
    }
  }

  return {
    candidates,
    stacks: raw.stacks,
    history: buildHistory(past),
    preset: raw.preset,
    weights: parseWeights(raw.weights),
    now: raw.now,
    courtTag: raw.courtTag,
    freeCourts: raw.freeCourts,
  };
}

// ---------------------------------------------------------------------------
// DB loading (service role).
// ---------------------------------------------------------------------------

export class EngineIoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface EngineLoad {
  input: EngineInput;
  sessionStatus: SessionStatus;
  venueId: string;
}

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

/** Load everything the engine needs to fill `courtId` in `sessionId`. */
export async function loadEngineData(
  sessionId: string,
  courtId: string,
  admin: Admin = createAdminClient(),
): Promise<{ raw: RawEngineData; sessionStatus: SessionStatus; venueId: string }> {
  const { data: session, error: sessionError } = await admin
    .from("sessions")
    .select("id, venue_id, status, preset, weights, venues(rating_mode)")
    .eq("id", sessionId)
    .maybeSingle();
  if (sessionError) throw new Error(`load session: ${sessionError.message}`);
  if (!session) throw new EngineIoError("session not found", 404);

  const [court, sessionCourt, players, active, stacks, completed] = await Promise.all([
    admin.from("courts").select("id, venue_id, default_tag").eq("id", courtId).maybeSingle(),
    admin.from("session_courts").select("tag").eq("session_id", sessionId).eq("court_id", courtId).maybeSingle(),
    admin
      .from("session_players")
      .select(
        "player_id, status, wait_since, games_played, sit_outs_in_a_row, court_tag_pref, kicked_at, players(display_name, self_rating, dupr_rating, elo, games_total)",
      )
      .eq("session_id", sessionId)
      .in("status", ["ready", "break"]),
    admin
      .from("matches")
      .select("id, match_players(player_id)")
      .eq("session_id", sessionId)
      .in("status", ["called", "in_progress"]),
    admin.from("stacks").select("id, kind, stack_members(player_id)").eq("session_id", sessionId).eq("status", "active"),
    admin
      .from("matches")
      .select("id, ended_at, match_players(player_id, team)")
      .eq("session_id", sessionId)
      .eq("status", "completed")
      .order("ended_at", { ascending: true }),
  ]);

  const courtRow = must(court, "load court");
  if (!courtRow || courtRow.venue_id !== session.venue_id) {
    throw new EngineIoError("court not found in this venue", 404);
  }
  const tag = must(sessionCourt, "load session court")?.tag ?? courtRow.default_tag ?? null;

  const raw: RawEngineData = {
    preset: session.preset,
    weights: session.weights,
    ratingMode: session.venues?.rating_mode ?? "internal",
    courtTag: tag,
    players: must(players, "load players").map((sp) => ({
      playerId: sp.player_id,
      displayName: sp.players?.display_name ?? "Player",
      status: sp.status,
      waitSince: sp.wait_since,
      gamesPlayed: sp.games_played,
      sitOutsInARow: sp.sit_outs_in_a_row,
      courtTagPref: sp.court_tag_pref,
      kickedAt: sp.kicked_at,
      selfRating: sp.players?.self_rating ?? null,
      duprRating: sp.players?.dupr_rating ?? null,
      elo: sp.players?.elo ?? null,
      gamesTotal: sp.players?.games_total ?? 0,
    })),
    busyPlayerIds: must(active, "load active matches").flatMap((m) => m.match_players.map((mp) => mp.player_id)),
    stacks: must(stacks, "load stacks").map((s) => ({
      id: s.id,
      kind: s.kind,
      memberIds: s.stack_members.map((m) => m.player_id),
    })),
    completedMatches: must(completed, "load history").map((m) => ({
      teamA: m.match_players.filter((mp) => mp.team === "A").map((mp) => mp.player_id),
      teamB: m.match_players.filter((mp) => mp.team === "B").map((mp) => mp.player_id),
    })),
    now: Date.now(),
  };
  return { raw, sessionStatus: session.status, venueId: session.venue_id };
}

/**
 * loadEngineData + mapEngineInput. `freeCourts` is how many courts are free right
 * now including this one (the engine sizes its window by it); at least 1.
 */
export async function loadEngineInput(
  sessionId: string,
  courtId: string,
  admin: Admin = createAdminClient(),
  freeCourts = 1,
): Promise<EngineLoad> {
  const { raw, sessionStatus, venueId } = await loadEngineData(sessionId, courtId, admin);
  return { input: mapEngineInput({ ...raw, freeCourts: Math.max(1, freeCourts) }), sessionStatus, venueId };
}
