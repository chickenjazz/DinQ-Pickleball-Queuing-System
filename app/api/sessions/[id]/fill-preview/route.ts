import { NextResponse, type NextRequest } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { loadEngineInput } from "@/lib/server/engine-io";
import { countFreeCourts, parseShuffle, pickWithShuffle } from "@/lib/server/fill";
import { errorResponse, isUuid, jsonError } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/sessions/[id]/fill-preview?courtId=&shuffle=N  (staff only)
 * Runs the engine without writing. shuffle=N (default 0) = the N-th best
 * distinct foursome under the same hard rules (anchor, sit-outs, stacks);
 * it wraps around past the last alternative. Commit the same pick with
 * POST /fill { courtId, shuffle: N }.
 * Response: { pick: { teamA, teamB, explanation } | null, shuffle, alternatives }.
 * `shuffle` is the index actually shown, `alternatives` how many distinct
 * picks Shuffle can cycle through (capped at 50).
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/sessions/[id]/fill-preview">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff");
  if ("response" in auth) return auth.response;

  const courtId = request.nextUrl.searchParams.get("courtId");
  if (!isUuid(courtId)) return jsonError(400, "courtId query parameter is required");
  const shuffle = parseShuffle(request.nextUrl.searchParams.get("shuffle"));
  if (shuffle === null) return jsonError(400, "shuffle must be a non-negative integer");

  try {
    const admin = createAdminClient();
    const { input } = await loadEngineInput(id, courtId, admin, await countFreeCourts(id, courtId, admin));
    const r = pickWithShuffle(input, shuffle, true);
    if (!r) return NextResponse.json({ pick: null, shuffle: 0, alternatives: 0 });
    const byId = new Map(input.candidates.map((c) => [c.playerId, c]));
    const side = (ids: string[]) =>
      ids.map((pid) => {
        const c = byId.get(pid);
        return { id: pid, name: c?.name ?? "Player", rating: Math.round((c?.rating ?? 0) * 100) / 100 };
      });
    return NextResponse.json({
      pick: { teamA: side(r.pick.teamA), teamB: side(r.pick.teamB), explanation: r.pick.explanation },
      shuffle: r.index,
      alternatives: r.total,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
