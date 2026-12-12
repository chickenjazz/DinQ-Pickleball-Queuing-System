import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { SESSION, VENUE, COURT, P, state, userRpc, adminRpc, fillCourt, fillFreeCourts, engineInput } = vi.hoisted(() => {
  const SESSION = "11111111-1111-4111-8111-111111111111";
  const VENUE = "22222222-2222-4222-8222-222222222222";
  const COURT = "33333333-3333-4333-8333-333333333333";
  const P = ["a", "b", "c", "d"].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`);

  // --- caller (user JWT) client ------------------------------------------------
  const state = { user: null as null | { id: string }, staff: false, member: false, sessionExists: true };
  type Rpc = (fn: string, args?: unknown) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
  const userRpc = vi.fn<Rpc>(async (fn) => {
    if (fn === "is_venue_staff") return { data: state.staff, error: null };
    if (fn === "is_session_member") return { data: state.member, error: null };
    if (fn === "current_join_token") {
      return { data: { token: "tok123", rotate_at: new Date(Date.now() + 600_000).toISOString(), rotated: true }, error: null };
    }
    return { data: null, error: { message: `unexpected ${fn}` } };
  });
  const adminRpc = vi.fn<Rpc>(async (fn) => {
    if (fn === "assign_court") return { data: { id: "match-1" }, error: null };
    if (fn === "expire_calls") return { data: { cancelled_matches: [] }, error: null };
    return { data: null, error: { message: `unexpected ${fn}` } };
  });
  const fillCourt = vi.fn(async (_s: string, courtId: string) => ({
    ok: true as const, courtId, matchId: "m1", teamA: [P[0], P[1]], teamB: [P[2], P[3]], explanation: "x",
  }));
  const fillFreeCourts = vi.fn(async () => ({ filled: [], skipped: [] }));
  const engineInput = vi.fn();
  return { SESSION, VENUE, COURT, P, state, userRpc, adminRpc, fillCourt, fillFreeCourts, engineInput };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    rpc: userRpc,
  }),
}));

// --- service-role client ------------------------------------------------------
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: state.sessionExists ? { venue_id: VENUE } : null, error: null }),
      };
      return q;
    },
    rpc: adminRpc,
  }),
}));

vi.mock("@/lib/server/fill", async (orig) => ({
  ...(await orig<typeof import("./fill")>()),
  fillCourt,
  fillFreeCourts,
  countFreeCourts: async () => 1,
}));

vi.mock("@/lib/server/engine-io", async (orig) => ({
  ...(await orig<typeof import("./engine-io")>()),
  loadEngineInput: engineInput,
}));

import { GET as cron } from "@/app/api/cron/no-shows/route";
import { POST as assign } from "@/app/api/sessions/[id]/assign/route";
import { POST as fill } from "@/app/api/sessions/[id]/fill/route";
import { GET as preview } from "@/app/api/sessions/[id]/fill-preview/route";
import { POST as qr } from "@/app/api/sessions/[id]/qr/route";
import { POST as tick } from "@/app/api/sessions/[id]/tick/route";
import { NextRequest } from "next/server";

const ctx = (id = SESSION) => ({ params: Promise.resolve({ id }) });
const post = (path: string, body?: unknown) =>
  new NextRequest(`http://localhost:3004${path}`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const get = (path: string) => new NextRequest(`http://localhost:3004${path}`);

const assignBody = { courtId: COURT, teamA: [P[0], P[1]], teamB: [P[2], P[3]] };

beforeEach(() => {
  Object.assign(state, { user: null, staff: false, member: false, sessionExists: true });
  vi.clearAllMocks();
});

const asStaff = () => Object.assign(state, { user: { id: "u-staff" }, staff: true });
const asMember = () => Object.assign(state, { user: { id: "u-player" }, member: true });
const asStranger = () => Object.assign(state, { user: { id: "u-other" } });

describe("auth guards", () => {
  const cases: [string, () => Promise<Response>, "staff" | "member"][] = [
    ["fill", () => fill(post(`/api/sessions/${SESSION}/fill`, {}), ctx()), "member"],
    ["tick", () => tick(post(`/api/sessions/${SESSION}/tick`), ctx()), "member"],
    ["assign", () => assign(post(`/api/sessions/${SESSION}/assign`, assignBody), ctx()), "staff"],
    ["fill-preview", () => preview(get(`/api/sessions/${SESSION}/fill-preview?courtId=${COURT}`), ctx()), "staff"],
    ["qr", () => qr(post(`/api/sessions/${SESSION}/qr`), ctx()), "staff"],
  ];

  for (const [name, call, level] of cases) {
    it(`${name}: 401 when signed out`, async () => {
      const res = await call();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: expect.any(String) });
    });
    it(`${name}: 403 for a signed-in stranger`, async () => {
      asStranger();
      expect((await call()).status).toBe(403);
    });
    it(`${name}: ${level === "staff" ? "403" : "allowed"} for a session member`, async () => {
      asMember();
      expect((await call()).status).toBe(level === "staff" ? 403 : 200);
    });
    it(`${name}: 404 when the session does not exist`, async () => {
      asStaff();
      state.sessionExists = false;
      expect((await call()).status).toBe(404);
    });
  }

  it("rejects a malformed session id with 400", async () => {
    asStaff();
    expect((await fill(post(`/api/sessions/nope/fill`, {}), ctx("nope"))).status).toBe(400);
  });

  it("never touches the service-role RPCs when unauthorised", async () => {
    asMember();
    await assign(post(`/api/sessions/${SESSION}/assign`, assignBody), ctx());
    expect(adminRpc).not.toHaveBeenCalled();
  });
});

describe("staff happy paths", () => {
  it("fill with courtId fills that court", async () => {
    asStaff();
    const res = await fill(post(`/api/sessions/${SESSION}/fill`, { courtId: COURT }), ctx());
    expect(await res.json()).toEqual({
      filled: [{ courtId: COURT, matchId: "m1", teamA: [P[0], P[1]], teamB: [P[2], P[3]], explanation: "x" }],
      skipped: [],
    });
    expect(fillCourt).toHaveBeenCalledWith(SESSION, COURT, undefined, undefined, 0);
  });

  it("fill with courtId + shuffle commits that alternative", async () => {
    asStaff();
    const res = await fill(post(`/api/sessions/${SESSION}/fill`, { courtId: COURT, shuffle: 2 }), ctx());
    expect(res.status).toBe(200);
    expect(fillCourt).toHaveBeenCalledWith(SESSION, COURT, undefined, undefined, 2);
  });

  it("fill validates shuffle", async () => {
    asStaff();
    for (const body of [{ courtId: COURT, shuffle: -1 }, { courtId: COURT, shuffle: 1.5 }, { courtId: COURT, shuffle: "1" }, { shuffle: 1 }]) {
      expect((await fill(post(`/api/sessions/${SESSION}/fill`, body), ctx())).status).toBe(400);
    }
    expect(fillCourt).not.toHaveBeenCalled();
    expect(fillFreeCourts).not.toHaveBeenCalled();
  });

  it("fill without courtId fills every free court", async () => {
    asMember();
    await fill(post(`/api/sessions/${SESSION}/fill`), ctx());
    expect(fillFreeCourts).toHaveBeenCalledWith(SESSION);
  });

  it("assign calls assign_court with source manual", async () => {
    asStaff();
    const res = await assign(post(`/api/sessions/${SESSION}/assign`, assignBody), ctx());
    expect(await res.json()).toEqual({ matchId: "match-1" });
    expect(adminRpc).toHaveBeenCalledWith("assign_court", expect.objectContaining({ session: SESSION, court: COURT, source: "manual" }));
  });

  it("assign returns 409 when a player is not ready", async () => {
    asStaff();
    adminRpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "player x is not ready" } });
    const res = await assign(post(`/api/sessions/${SESSION}/assign`, assignBody), ctx());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "player x is not ready" });
  });

  it("assign validates the body", async () => {
    asStaff();
    const dup = { ...assignBody, teamB: [P[0], P[3]] };
    expect((await assign(post(`/api/sessions/${SESSION}/assign`, dup), ctx())).status).toBe(400);
    expect((await assign(post(`/api/sessions/${SESSION}/assign`, { courtId: COURT }), ctx())).status).toBe(400);
  });

  it("qr gets the current token as the caller and builds the join URL from the request origin", async () => {
    asStaff();
    const res = await qr(post(`/api/sessions/${SESSION}/qr`), ctx());
    const body = await res.json();
    expect(body).toMatchObject({ token: "tok123", joinUrl: "http://localhost:3004/j/tok123", rotated: true });
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    // One code for the whole session (24 h cap; join refuses tokens of ended sessions).
    expect(userRpc).toHaveBeenCalledWith("current_join_token", { session: SESSION, ttl_minutes: 1440, grace_minutes: 2 });
  });

  it("qr reset replaces the token at once: no grace, rotation forced", async () => {
    asStaff();
    const res = await qr(post(`/api/sessions/${SESSION}/qr`, { reset: true }), ctx());
    expect(res.status).toBe(200);
    expect(userRpc).toHaveBeenCalledWith("current_join_token", {
      session: SESSION,
      ttl_minutes: 1440,
      grace_minutes: 0,
      min_remaining_minutes: 1441,
    });
  });

  it("tick expires calls then fills", async () => {
    asMember();
    const res = await tick(post(`/api/sessions/${SESSION}/tick`), ctx());
    expect(res.status).toBe(200);
    expect(adminRpc).toHaveBeenCalledWith("expire_calls", { session: SESSION });
    expect(fillFreeCourts).toHaveBeenCalled();
  });

  it("fill-preview needs a courtId and returns null when no pick", async () => {
    asStaff();
    expect((await preview(get(`/api/sessions/${SESSION}/fill-preview`), ctx())).status).toBe(400);
    engineInput.mockResolvedValueOnce({ input: { candidates: [], now: Date.now() }, sessionStatus: "live", venueId: VENUE });
    const res = await preview(get(`/api/sessions/${SESSION}/fill-preview?courtId=${COURT}`), ctx());
    expect(await res.json()).toEqual({ pick: null, shuffle: 0, alternatives: 0 });
  });

  it("fill-preview shuffle=N shows the N-th best distinct pick and wraps around", async () => {
    asStaff();
    const now = Date.now();
    const ids = ["p1", "p2", "p3", "p4", "p5"];
    const input = {
      candidates: ids.map((playerId, i) => ({
        playerId, name: playerId.toUpperCase(), rating: 3, waitSince: now - (50 - i) * 60_000, gamesPlayed: 0, sitOutsInARow: 0,
      })),
      now,
    };
    const players = async (q: string) => {
      engineInput.mockResolvedValueOnce({ input, sessionStatus: "live", venueId: VENUE });
      const body = await (await preview(get(`/api/sessions/${SESSION}/fill-preview?courtId=${COURT}${q}`), ctx())).json();
      return { body, four: [...body.pick.teamA, ...body.pick.teamB].map((p: { id: string }) => p.id).sort().join(",") };
    };
    const best = await players("");
    const second = await players("&shuffle=1");
    // p1 anchors; with 5 players there are C(4,3) = 4 distinct foursomes.
    expect(best.body).toMatchObject({ shuffle: 0, alternatives: 4 });
    expect(second.body).toMatchObject({ shuffle: 1, alternatives: 4 });
    expect(second.four).not.toBe(best.four);
    expect(second.four).toContain("p1");
    expect((await players("&shuffle=4")).four).toBe(best.four);
    expect((await preview(get(`/api/sessions/${SESSION}/fill-preview?courtId=${COURT}&shuffle=x`), ctx())).status).toBe(400);
  });
});

describe("cron", () => {
  it("requires the CRON_SECRET bearer token", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await cron(new Request("http://x/api/cron/no-shows"))).status).toBe(401);
    expect(
      (await cron(new Request("http://x/api/cron/no-shows", { headers: { authorization: "Bearer wrong" } }))).status,
    ).toBe(401);
  });
  it("fails closed when CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    expect(
      (await cron(new Request("http://x/api/cron/no-shows", { headers: { authorization: "Bearer undefined" } }))).status,
    ).toBe(500);
  });
});
