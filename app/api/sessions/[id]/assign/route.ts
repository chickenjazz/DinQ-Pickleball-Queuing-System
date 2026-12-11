import { NextResponse } from "next/server";

/** POST /api/sessions/[id]/assign. Not implemented until phase 1. */
export async function POST() {
  return NextResponse.json({ error: "Not implemented" }, { status: 501 });
}
