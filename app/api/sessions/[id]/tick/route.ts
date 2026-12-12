import { NextResponse } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { fillFreeCourts } from "@/lib/server/fill";
import { errorResponse, jsonError, statusForPgCode } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/sessions/[id]/tick  (staff or session member)
 * expire_calls (no-shows, break timeouts), then fill any freed courts.
 * The organizer console calls this every 15 s while open.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/sessions/[id]/tick">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff_or_member");
  if ("response" in auth) return auth.response;

  try {
    const admin = createAdminClient();
    const { data: expired, error } = await admin.rpc("expire_calls", { session: id });
    if (error) return jsonError(statusForPgCode(error.code), error.message);
    const fill = await fillFreeCourts(id, admin);
    return NextResponse.json({ expired, ...fill });
  } catch (err) {
    return errorResponse(err);
  }
}
