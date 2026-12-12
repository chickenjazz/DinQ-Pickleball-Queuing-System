import type { FillPreview, FillResult, QrResult } from "./types";

/**
 * Client wrappers for the server worker's routes (API contract in the phase-1 brief).
 * Every route answers errors as JSON { error } with a status code; these throw
 * ApiError carrying that message and status.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type FetchLike = typeof fetch;

async function call<T>(f: FetchLike, url: string, init?: RequestInit): Promise<T> {
  const res = await f(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
        ? (body as { error: string }).error
        : res.status === 404
          ? "This action isn't available yet (route not found)"
          : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

const base = (sessionId: string) => `/api/sessions/${encodeURIComponent(sessionId)}`;

export function createAdminApi(f: FetchLike = (...args) => fetch(...args)) {
  return {
    /**
     * Fill one court, or every free active court when courtId is omitted.
     * shuffle = N commits the N-th best distinct pick (the one fill-preview showed).
     */
    fill: (sessionId: string, courtId?: string, shuffle = 0) =>
      call<FillResult>(f, `${base(sessionId)}/fill`, {
        method: "POST",
        body: JSON.stringify(courtId ? (shuffle > 0 ? { courtId, shuffle } : { courtId }) : {}),
      }),

    /** Manual assignment (source 'manual'). 409 when a player is not ready. */
    assign: (sessionId: string, courtId: string, teamA: [string, string], teamB: [string, string]) =>
      call<{ matchId: string }>(f, `${base(sessionId)}/assign`, {
        method: "POST",
        body: JSON.stringify({ courtId, teamA, teamB }),
      }),

    /** Engine pick without writing. */
    preview: (sessionId: string, courtId: string, shuffle = 0) =>
      call<FillPreview>(
        f,
        `${base(sessionId)}/fill-preview?courtId=${encodeURIComponent(courtId)}${shuffle > 0 ? `&shuffle=${shuffle}` : ""}`,
        { method: "GET" },
      ),

    /** The session's join QR; `reset` replaces it and the old code stops working. */
    qr: (sessionId: string, opts: { reset?: boolean } = {}) =>
      call<QrResult>(f, `${base(sessionId)}/qr`, { method: "POST", body: JSON.stringify(opts.reset ? { reset: true } : {}) }),

    /** expire_calls + auto-fill of freed courts. */
    tick: (sessionId: string) => call<unknown>(f, `${base(sessionId)}/tick`, { method: "POST", body: "{}" }),
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
