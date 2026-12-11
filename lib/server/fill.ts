import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { pickMatch, type MatchPick } from "@/lib/matchmaking";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

import { loadEngineInput } from "./engine-io";

type Admin = SupabaseClient<Database>;

export interface Filled {
  courtId: string;
  matchId: string;
  teamA: string[];
  teamB: string[];
  explanation: string;
}

export interface Skipped {
  courtId: string;
  reason: string;
}

export interface FillSummary {
  filled: Filled[];
  skipped: Skipped[];
}

export type FillOutcome = ({ ok: true } & Filled) | ({ ok: false } & Skipped);

/** assign_court refused because the pool moved under us (another court took a player). */
export function isRaceError(message: string): boolean {
  return /not ready|without the rest of the stack/i.test(message);
}

export function picksJson(pick: Pick<MatchPick, "teamA" | "teamB">) {
  return [
    ...pick.teamA.map((player_id) => ({ player_id, team: "A" })),
    ...pick.teamB.map((player_id) => ({ player_id, team: "B" })),
  ];
}

/**
 * Fill one court with the engine's pick. assign_court re-verifies every player
 * under the session's advisory lock, so two concurrent fills can never double-book
 * a player: the loser gets "not ready" and retries once with fresh input.
 */
export async function fillCourt(
  sessionId: string,
  courtId: string,
  admin: Admin = createAdminClient(),
  freeCourts?: number,
): Promise<FillOutcome> {
  const free = freeCourts ?? (await countFreeCourts(sessionId, courtId, admin));
  for (let attempt = 0; attempt < 2; attempt++) {
    const { input, sessionStatus } = await loadEngineInput(sessionId, courtId, admin, free);
    if (sessionStatus !== "live") return { ok: false, courtId, reason: `session is ${sessionStatus}` };

    const pick = pickMatch(input);
    if (!pick) return { ok: false, courtId, reason: "not enough ready players" };

    const source = pick.unitIds.some((u) => u.startsWith("pair:") || u.startsWith("group:")) ? "stack" : "auto";
    const { data, error } = await admin.rpc("assign_court", {
      session: sessionId,
      court: courtId,
      picks: picksJson(pick),
      source,
      engine_score: Number.isFinite(pick.score) ? pick.score : undefined,
      passed_over: pick.passedOverIds,
    });

    if (!error && data) {
      return {
        ok: true,
        courtId,
        matchId: data.id,
        teamA: pick.teamA,
        teamB: pick.teamB,
        explanation: pick.explanation,
      };
    }
    const message = error?.message ?? "assign_court returned no match";
    if (attempt === 0 && isRaceError(message)) continue;
    // Business-rule refusals (court busy, inactive, session not live) are skips.
    if (error?.code === "P0001" || error?.code === "P0002") return { ok: false, courtId, reason: message };
    throw new Error(`assign_court failed: ${message}`);
  }
  return { ok: false, courtId, reason: "pool changed during assignment; try again" };
}

/**
 * Courts of the session that can take a match now, in court order. A session
 * that lists courts in session_courts uses its active ones; one that lists none
 * uses every active court of the venue (the same rule assign_court enforces).
 */
export async function listFreeCourts(sessionId: string, admin: Admin = createAdminClient()): Promise<string[]> {
  const { data: session, error } = await admin.from("sessions").select("venue_id").eq("id", sessionId).maybeSingle();
  if (error) throw new Error(`load session: ${error.message}`);
  if (!session) return [];

  const [courts, sessionCourts, busy] = await Promise.all([
    admin
      .from("courts")
      .select("id, label, sort_order")
      .eq("venue_id", session.venue_id)
      .eq("active", true)
      .order("sort_order")
      .order("label"),
    admin.from("session_courts").select("court_id, active").eq("session_id", sessionId),
    admin.from("matches").select("court_id").in("status", ["called", "in_progress"]),
  ]);
  for (const r of [courts, sessionCourts, busy]) if (r.error) throw new Error(`list courts: ${r.error.message}`);

  const listed = sessionCourts.data ?? [];
  const busyIds = new Set((busy.data ?? []).map((m) => m.court_id));
  const allowed = listed.length
    ? new Set(listed.filter((c) => c.active).map((c) => c.court_id))
    : null;
  return (courts.data ?? []).map((c) => c.id).filter((id) => !busyIds.has(id) && (!allowed || allowed.has(id)));
}

/** Free courts of the session, counting `courtId` itself (at least 1): the engine's window input. */
export async function countFreeCourts(sessionId: string, courtId: string, admin: Admin = createAdminClient()) {
  const free = await listFreeCourts(sessionId, admin);
  return Math.max(1, free.length + (free.includes(courtId) ? 0 : 1));
}

/** Fill every free court of a live session, in court order. */
export async function fillFreeCourts(sessionId: string, admin: Admin = createAdminClient()): Promise<FillSummary> {
  const summary: FillSummary = { filled: [], skipped: [] };
  const { data: session, error } = await admin.from("sessions").select("status").eq("id", sessionId).maybeSingle();
  if (error) throw new Error(`load session: ${error.message}`);
  if (!session) return summary;

  const courts = await listFreeCourts(sessionId, admin);
  if (session.status !== "live") {
    summary.skipped = courts.map((courtId) => ({ courtId, reason: `session is ${session.status}` }));
    return summary;
  }
  for (const [i, courtId] of courts.entries()) {
    // This court and the ones after it are free while it is being filled.
    const r = await fillCourt(sessionId, courtId, admin, courts.length - i);
    if (r.ok) {
      summary.filled.push({
        courtId: r.courtId,
        matchId: r.matchId,
        teamA: r.teamA,
        teamB: r.teamB,
        explanation: r.explanation,
      });
    } else {
      summary.skipped.push({ courtId: r.courtId, reason: r.reason });
    }
  }
  return summary;
}
