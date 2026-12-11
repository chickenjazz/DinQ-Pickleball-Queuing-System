import { NextResponse } from "next/server";

import { fillFreeCourts } from "@/lib/server/fill";
import { errorResponse, jsonError } from "@/lib/server/http";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/cron/no-shows  (Vercel Cron, every minute; backup to the console tick)
 * Protected by `Authorization: Bearer ${CRON_SECRET}`.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return jsonError(500, "CRON_SECRET is not configured");
  if (request.headers.get("authorization") !== `Bearer ${secret}`) return jsonError(401, "unauthorized");

  try {
    const admin = createAdminClient();
    const { data: sessions, error } = await admin.from("sessions").select("id").eq("status", "live");
    if (error) return jsonError(500, error.message);

    const results = [];
    for (const { id } of sessions ?? []) {
      try {
        const expired = await admin.rpc("expire_calls", { session: id });
        if (expired.error) throw new Error(expired.error.message);
        const fill = await fillFreeCourts(id, admin);
        results.push({ sessionId: id, expired: expired.data, filled: fill.filled.length, skipped: fill.skipped.length });
      } catch (err) {
        // One broken session must not stop the sweep for the others.
        results.push({ sessionId: id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return NextResponse.json({ sessions: results });
  } catch (err) {
    return errorResponse(err);
  }
}
