import { NextResponse } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { fillCourt, fillFreeCourts, type FillSummary } from "@/lib/server/fill";
import { errorResponse, isUuid, jsonError, readJson } from "@/lib/server/http";

/**
 * POST /api/sessions/[id]/fill  body: { courtId?: string }
 * Fill one court, or every free court in order. Staff of the venue or a session
 * member (players call it after decline_call).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/sessions/[id]/fill">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff_or_member");
  if ("response" in auth) return auth.response;

  const body = await readJson(request);
  if (!body) return jsonError(400, "body must be a JSON object");
  const { courtId } = body;
  if (courtId !== undefined && courtId !== null && !isUuid(courtId)) return jsonError(400, "invalid courtId");

  try {
    if (courtId) {
      const r = await fillCourt(id, courtId);
      const out: FillSummary = r.ok
        ? { filled: [{ courtId: r.courtId, matchId: r.matchId, teamA: r.teamA, teamB: r.teamB, explanation: r.explanation }], skipped: [] }
        : { filled: [], skipped: [{ courtId: r.courtId, reason: r.reason }] };
      return NextResponse.json(out);
    }
    return NextResponse.json(await fillFreeCourts(id));
  } catch (err) {
    return errorResponse(err);
  }
}
