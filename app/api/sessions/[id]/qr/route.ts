import { NextResponse } from "next/server";

import { authorizeSession } from "@/lib/server/auth";
import { errorResponse, jsonError, readJson, statusForPgCode } from "@/lib/server/http";

const DEFAULT_TTL_MINUTES = 10;
const DEFAULT_GRACE_MINUTES = 2;

/**
 * POST /api/sessions/[id]/qr  (staff only)  body (optional): { ttlMinutes?, graceMinutes? }
 * Returns the session's current join token, rotating it only when it has 2 minutes
 * or less left, so several TVs on one session show the same QR instead of
 * invalidating each other. A rotation broadcasts a bare `qr_rotated` event (no
 * token) so the other TVs POST here again. expiresAt is when the TV should ask
 * again; the token stays valid for a further grace period after that.
 * Response: { token, joinUrl, expiresAt, rotated }.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/sessions/[id]/qr">) {
  const { id } = await ctx.params;
  const auth = await authorizeSession(id, "staff");
  if ("response" in auth) return auth.response;

  const body = await readJson(request);
  if (!body) return jsonError(400, "body must be a JSON object");
  const int = (v: unknown, d: number) => (v === undefined || v === null ? d : Number.isInteger(v) ? (v as number) : NaN);
  const ttl = int(body.ttlMinutes, DEFAULT_TTL_MINUTES);
  const grace = int(body.graceMinutes, DEFAULT_GRACE_MINUTES);
  if (!(ttl >= 1 && ttl <= 24 * 60) || !(grace >= 0 && grace <= 60)) {
    return jsonError(400, "invalid ttlMinutes or graceMinutes");
  }

  try {
    const { data, error } = await auth.caller.supabase.rpc("current_join_token", {
      session: id,
      ttl_minutes: ttl,
      grace_minutes: grace,
    });
    if (error) return jsonError(statusForPgCode(error.code), error.message);
    const r = data as { token?: string; rotate_at?: string; rotated?: boolean } | null;
    if (!r?.token || !r.rotate_at) return jsonError(500, "no join token returned");
    const origin = new URL(request.url).origin;
    return NextResponse.json({
      token: r.token,
      joinUrl: `${origin}/j/${r.token}`,
      expiresAt: new Date(r.rotate_at).toISOString(),
      rotated: r.rotated === true,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
