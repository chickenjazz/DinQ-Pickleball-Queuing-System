import "server-only";

import { NextResponse } from "next/server";

import { EngineIoError } from "./engine-io";

export function jsonError(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Map a PostgREST/Postgres error code to an HTTP status. */
export function statusForPgCode(code: string | undefined): number {
  switch (code) {
    case "42501":
      return 403;
    case "28000":
      return 401;
    case "P0002":
      return 404;
    case "P0001":
      return 409;
    case "22023":
    case "22P02":
      return 400;
    default:
      return 500;
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** Last-resort handler so every route answers JSON { error }. */
export function errorResponse(err: unknown) {
  if (err instanceof EngineIoError) return jsonError(err.status, err.message);
  console.error(err);
  return jsonError(500, err instanceof Error ? err.message : "internal error");
}
