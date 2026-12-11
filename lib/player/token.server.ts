import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { RatingMode, SessionStatus } from "./types";

export type TokenLookup =
  | {
      ok: true;
      sessionId: string;
      sessionName: string;
      sessionStatus: SessionStatus;
      venueName: string;
      ratingMode: RatingMode;
    }
  | { ok: false; reason: "invalid" | "ended" | "unavailable" };

/**
 * Resolve a raw join token to its session for the join form header and rating mode.
 * Runs as the visitor (anon or their anonymous user) through resolve_join_token(),
 * a security-definer RPC that returns only the session id, status and rating mode;
 * session and venue names come from the publicly readable sessions / venues tables.
 * join_session re-validates the token.
 */
export async function lookupJoinToken(token: string): Promise<TokenLookup> {
  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  const { data: rows, error } = await supabase.rpc("resolve_join_token", { token });
  if (error) return { ok: false, reason: "unavailable" };
  const tok = rows?.[0];
  if (!tok) return { ok: false, reason: "invalid" };
  if (tok.status !== "live" && tok.status !== "paused") return { ok: false, reason: "ended" };

  const { data: session } = await supabase
    .from("sessions")
    .select("id, name, venues(name)")
    .eq("id", tok.session_id)
    .maybeSingle();
  const venue = Array.isArray(session?.venues) ? session.venues[0] : session?.venues;
  return {
    ok: true,
    sessionId: tok.session_id,
    sessionName: session?.name?.trim() || "Open play",
    sessionStatus: tok.status,
    venueName: venue?.name ?? "Dinq",
    ratingMode: tok.venue_rating_mode ?? "internal",
  };
}
