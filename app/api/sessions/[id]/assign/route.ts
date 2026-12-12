import { NextResponse } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { errorResponse, isUuid, jsonError, readJson, statusForPgCode } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/sessions/[id]/assign  (staff only)
 * body: { courtId, teamA: [playerId, playerId], teamB: [playerId, playerId] }
 * Manual assignment (source 'manual'). 409 { error } when a player is not ready.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/sessions/[id]/assign">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff");
  if ("response" in auth) return auth.response;

  const body = await readJson(request);
  if (!body) return jsonError(400, "body must be a JSON object");
  const { courtId, teamA, teamB } = body;
  if (!isUuid(courtId)) return jsonError(400, "invalid courtId");
  const team = (t: unknown): t is string[] => Array.isArray(t) && t.length === 2 && t.every(isUuid);
  if (!team(teamA) || !team(teamB)) return jsonError(400, "teamA and teamB must each be two player ids");
  if (new Set([...teamA, ...teamB]).size !== 4) return jsonError(400, "players must be distinct");

  try {
    const { data, error } = await createAdminClient().rpc("assign_court", {
      session: id,
      court: courtId,
      picks: [
        ...teamA.map((player_id) => ({ player_id, team: "A" })),
        ...teamB.map((player_id) => ({ player_id, team: "B" })),
      ],
      source: "manual",
    });
    if (error) return jsonError(statusForPgCode(error.code), error.message);
    return NextResponse.json({ matchId: data.id });
  } catch (err) {
    return errorResponse(err);
  }
}
