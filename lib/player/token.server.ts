import "server-only";

import { createHash } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";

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

/** Same hash as private.hash_token(): sha256 hex of the raw token. */
export function hashJoinToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Resolve a raw join token to its session for the join form header and rating mode.
 * session_join_tokens has no client access, so this reads with the service role on the
 * server and returns only display-safe fields. join_session re-validates the token.
 */
export async function lookupJoinToken(token: string): Promise<TokenLookup> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  const nowIso = new Date().toISOString();
  const { data: tok, error } = await admin
    .from("session_join_tokens")
    .select("session_id, expires_at")
    .eq("token_hash", hashJoinToken(token))
    .eq("revoked", false)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { ok: false, reason: "unavailable" };
  if (!tok) return { ok: false, reason: "invalid" };

  const { data: session } = await admin
    .from("sessions")
    .select("id, name, status, venues(name, rating_mode)")
    .eq("id", tok.session_id)
    .maybeSingle();
  if (!session) return { ok: false, reason: "invalid" };
  if (session.status !== "live" && session.status !== "paused") return { ok: false, reason: "ended" };

  const venue = Array.isArray(session.venues) ? session.venues[0] : session.venues;
  return {
    ok: true,
    sessionId: session.id,
    sessionName: session.name?.trim() || "Open play",
    sessionStatus: session.status,
    venueName: venue?.name ?? "Dinq",
    ratingMode: venue?.rating_mode ?? "internal",
  };
}
