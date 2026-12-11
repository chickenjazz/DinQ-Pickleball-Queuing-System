import { NextResponse, type NextRequest } from "next/server";

import { pickMatch } from "@/lib/matchmaking";
import { authorizeSession } from "@/lib/server/auth";
import { loadEngineInput } from "@/lib/server/engine-io";
import { countFreeCourts } from "@/lib/server/fill";
import { errorResponse, isUuid, jsonError } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/sessions/[id]/fill-preview?courtId=  (staff only)
 * Runs the engine without writing.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/sessions/[id]/fill-preview">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff");
  if ("response" in auth) return auth.response;

  const courtId = request.nextUrl.searchParams.get("courtId");
  if (!isUuid(courtId)) return jsonError(400, "courtId query parameter is required");

  try {
    const admin = createAdminClient();
    const { input } = await loadEngineInput(id, courtId, admin, await countFreeCourts(id, courtId, admin));
    const pick = pickMatch(input);
    if (!pick) return NextResponse.json({ pick: null });
    const byId = new Map(input.candidates.map((c) => [c.playerId, c]));
    const side = (ids: string[]) =>
      ids.map((pid) => {
        const c = byId.get(pid);
        return { id: pid, name: c?.name ?? "Player", rating: Math.round((c?.rating ?? 0) * 100) / 100 };
      });
    return NextResponse.json({
      pick: { teamA: side(pick.teamA), teamB: side(pick.teamB), explanation: pick.explanation },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
