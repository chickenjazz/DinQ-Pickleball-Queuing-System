import "server-only";

import type { User } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { isUuid, jsonError } from "./http";

export type Access = "staff" | "staff_or_member";

export interface SessionCaller {
  user: User;
  venueId: string;
  isStaff: boolean;
  /** The caller's own Supabase client (user JWT), for RPCs that should run as them. */
  supabase: Awaited<ReturnType<typeof createClient>>;
}

/**
 * Authorise the caller for a session. Identity comes from the user's own client
 * (auth.getUser() verifies the JWT with Supabase Auth); staff / membership are
 * checked through is_venue_staff / is_session_member, which read auth.uid().
 * Returns the caller, or a JSON error response to return as-is.
 */
export async function authorizeSession(
  sessionId: string,
  access: Access,
): Promise<{ caller: SessionCaller } | { response: NextResponse }> {
  if (!isUuid(sessionId)) return { response: jsonError(400, "invalid session id") };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { response: jsonError(401, "not signed in") };

  const admin = createAdminClient();
  const { data: session, error } = await admin.from("sessions").select("venue_id").eq("id", sessionId).maybeSingle();
  if (error) return { response: jsonError(500, error.message) };
  if (!session) return { response: jsonError(404, "session not found") };

  const staff = await supabase.rpc("is_venue_staff", { venue: session.venue_id });
  if (staff.error) return { response: jsonError(500, staff.error.message) };
  const isStaff = staff.data === true;

  if (!isStaff) {
    if (access === "staff") return { response: jsonError(403, "staff only") };
    const member = await supabase.rpc("is_session_member", { session: sessionId });
    if (member.error) return { response: jsonError(500, member.error.message) };
    if (member.data !== true) return { response: jsonError(403, "not a member of this session") };
  }

  return { caller: { user, venueId: session.venue_id, isStaff, supabase } };
}
