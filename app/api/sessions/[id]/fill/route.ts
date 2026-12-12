import { NextResponse } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { fillCourt, fillFreeCourts, parseShuffle, type FillSummary } from "@/lib/server/fill";
import { errorResponse, isUuid, jsonError, readJson } from "@/lib/server/http";

/**
 * POST /api/sessions/[id]/fill  body: { courtId?: string, shuffle?: number }
 * Staff of the venue or a session member (players call it after decline_call
 * and report_score).
 * - With courtId: fill that court now (organizer Fill / Accept). Always works,
 *   whatever sessions.auto_fill says. shuffle=N commits the N-th best pick, the
 *   same one GET /fill-preview?shuffle=N showed.
 * - Without courtId: fill every free court in order, unless auto-fill is off
 *   (then each free court is skipped with reason 'auto_fill_off').
 */
export async function POST(request: Request, ctx: RouteContext<"/api/sessions/[id]/fill">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff_or_member");
  if ("response" in auth) return auth.response;

  const body = await readJson(request);
  if (!body) return jsonError(400, "body must be a JSON object");
  const { courtId } = body;
  if (courtId !== undefined && courtId !== null && !isUuid(courtId)) return jsonError(400, "invalid courtId");
  const shuffle = parseShuffle(body.shuffle);
  if (shuffle === null || typeof body.shuffle === "string") return jsonError(400, "shuffle must be a non-negative integer");
  if (shuffle > 0 && !courtId) return jsonError(400, "shuffle needs a courtId");

  try {
    if (courtId) {
      const r = await fillCourt(id, courtId, undefined, undefined, shuffle);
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
