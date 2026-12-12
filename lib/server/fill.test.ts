import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const loadEngineInput = vi.fn();
vi.mock("./engine-io", () => ({ loadEngineInput: (...args: unknown[]) => loadEngineInput(...args) }));

import type { Candidate, EngineInput } from "@/lib/matchmaking";

import { rankPicks } from "@/lib/matchmaking";

import { AUTO_FILL_OFF, fillCourt, fillFreeCourts, isRaceError, parseShuffle, pickWithShuffle } from "./fill";

const NOW = Date.parse("2026-12-11T10:00:00Z");

function input(ids: string[]): EngineInput {
  const candidates: Candidate[] = ids.map((id, i) => ({
    playerId: id,
    rating: 3,
    waitSince: NOW - (60 - i) * 60_000,
    gamesPlayed: 0,
    sitOutsInARow: 0,
  }));
  return { candidates, now: NOW };
}

type RpcResult = { data: { id: string } | null; error: { message: string; code?: string } | null };

function fakeAdmin(results: RpcResult[]) {
  const rpc = vi.fn(async () => results.shift() ?? { data: null, error: { message: "unexpected call" } });
  return { rpc, client: { rpc } as never };
}

describe("fillCourt race retry", () => {
  beforeEach(() => loadEngineInput.mockReset());

  it("recognises assign_court's race refusals", () => {
    expect(isRaceError("player 1234 is not ready (already on court, called, on break or not in session)")).toBe(true);
    expect(isRaceError("a stack member was picked without the rest of the stack")).toBe(true);
    expect(isRaceError("court already has an active match")).toBe(false);
  });

  it("retries once with fresh engine input after a 'not ready' conflict", async () => {
    // First load: p1..p5. Between the load and assign_court someone else took p1.
    loadEngineInput
      .mockResolvedValueOnce({ input: input(["p1", "p2", "p3", "p4", "p5"]), sessionStatus: "live", venueId: "v" })
      .mockResolvedValueOnce({ input: input(["p2", "p3", "p4", "p5"]), sessionStatus: "live", venueId: "v" });
    const { rpc, client } = fakeAdmin([
      { data: null, error: { message: "player p1 is not ready (already on court, called, on break or not in session)", code: "P0001" } },
      { data: { id: "match-2" }, error: null },
    ]);

    const r = await fillCourt("s", "c", client, 2);

    expect(loadEngineInput).toHaveBeenCalledTimes(2);
    expect(loadEngineInput).toHaveBeenNthCalledWith(1, "s", "c", client, 2);
    expect(rpc).toHaveBeenCalledTimes(2);
    const firstPicks = (rpc.mock.calls[0] as unknown[])[1] as { picks: { player_id: string }[] };
    const secondPicks = (rpc.mock.calls[1] as unknown[])[1] as { picks: { player_id: string }[] };
    expect(firstPicks.picks.map((p) => p.player_id)).toContain("p1");
    expect(secondPicks.picks.map((p) => p.player_id).sort()).toEqual(["p2", "p3", "p4", "p5"]);
    expect(r).toMatchObject({ ok: true, matchId: "match-2" });
  });

  it("gives up as a skip when the second attempt races too", async () => {
    loadEngineInput.mockResolvedValue({ input: input(["p1", "p2", "p3", "p4"]), sessionStatus: "live", venueId: "v" });
    const race = { data: null, error: { message: "player p1 is not ready", code: "P0001" } };
    const { rpc, client } = fakeAdmin([race, race]);

    const r = await fillCourt("s", "c", client, 1);

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ ok: false, reason: "player p1 is not ready" });
  });
});

/** Minimal service-role client: table reads resolve to fixed rows; rpc is a spy. */
function fakeDb(tables: Record<string, unknown[]>, rpcResults: RpcResult[] = []) {
  const rpc = vi.fn(async () => rpcResults.shift() ?? { data: null, error: { message: "unexpected call" } });
  const from = (table: string) => {
    const rows = tables[table] ?? [];
    const q = {
      select: () => q,
      eq: () => q,
      in: () => q,
      order: () => q,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  };
  return { rpc, client: { rpc, from } as never };
}

const courts = [
  { id: "c1", label: "Court 1", sort_order: 1 },
  { id: "c2", label: "Court 2", sort_order: 2 },
];

describe("auto-fill toggle", () => {
  beforeEach(() => loadEngineInput.mockReset());

  it("auto_fill off: the automatic fill starts no court and says why", async () => {
    const { rpc, client } = fakeDb({ sessions: [{ status: "live", auto_fill: false }], courts, session_courts: [], matches: [] });
    const r = await fillFreeCourts("s", client);
    expect(r).toEqual({
      filled: [],
      skipped: [
        { courtId: "c1", reason: AUTO_FILL_OFF },
        { courtId: "c2", reason: AUTO_FILL_OFF },
      ],
    });
    expect(AUTO_FILL_OFF).toBe("auto_fill_off");
    expect(loadEngineInput).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("auto_fill on: fills every free court", async () => {
    loadEngineInput
      .mockResolvedValueOnce({ input: input(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]), sessionStatus: "live", venueId: "v" })
      .mockResolvedValueOnce({ input: input(["p5", "p6", "p7", "p8"]), sessionStatus: "live", venueId: "v" });
    const { rpc, client } = fakeDb(
      { sessions: [{ status: "live", auto_fill: true }], courts, session_courts: [], matches: [] },
      [{ data: { id: "m1" }, error: null }, { data: { id: "m2" }, error: null }],
    );
    const r = await fillFreeCourts("s", client);
    expect(r.filled.map((f) => f.matchId)).toEqual(["m1", "m2"]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("an explicit court fill (organizer Accept) ignores auto_fill", async () => {
    // fillCourt never reads sessions.auto_fill.
    loadEngineInput.mockResolvedValueOnce({ input: input(["p1", "p2", "p3", "p4"]), sessionStatus: "live", venueId: "v" });
    const { client } = fakeAdmin([{ data: { id: "m9" }, error: null }]);
    expect(await fillCourt("s", "c1", client, 1)).toMatchObject({ ok: true, matchId: "m9" });
  });
});

describe("shuffle", () => {
  beforeEach(() => loadEngineInput.mockReset());

  it("parseShuffle accepts absent or non-negative integers only", () => {
    expect(parseShuffle(undefined)).toBe(0);
    expect(parseShuffle(null)).toBe(0);
    expect(parseShuffle("3")).toBe(3);
    expect(parseShuffle(2)).toBe(2);
    expect(parseShuffle(-1)).toBeNull();
    expect(parseShuffle(1.5)).toBeNull();
    expect(parseShuffle("x")).toBeNull();
  });

  it("pickWithShuffle: 0 = the engine pick, N = the N-th best, wrapping around", () => {
    const inp = input(["p1", "p2", "p3", "p4", "p5", "p6"]);
    const ranked = rankPicks(inp, Infinity);
    expect(ranked).toHaveLength(10); // p1 + 3 of 5
    expect(pickWithShuffle(inp)!.pick).toEqual(ranked[0]);
    expect(pickWithShuffle(inp, 0)!.total).toBeNull();
    expect(pickWithShuffle(inp, 0, true)!.total).toBe(10);
    expect(pickWithShuffle(inp, 3)).toMatchObject({ index: 3, total: 10, pick: ranked[3] });
    expect(pickWithShuffle(inp, 13)).toMatchObject({ index: 3, pick: ranked[3] });
    expect(pickWithShuffle(input(["p1", "p2", "p3"]), 2)).toBeNull();
  });

  it("fillCourt(shuffle = N) assigns exactly the N-th pick", async () => {
    const inp = input(["p1", "p2", "p3", "p4", "p5", "p6"]);
    loadEngineInput.mockResolvedValueOnce({ input: inp, sessionStatus: "live", venueId: "v" });
    const { rpc, client } = fakeAdmin([{ data: { id: "m2" }, error: null }]);
    const r = await fillCourt("s", "c", client, 1, 2);
    const want = rankPicks(inp, 3)[2];
    expect(r).toMatchObject({ ok: true, teamA: want.teamA, teamB: want.teamB });
    const picks = (rpc.mock.calls[0] as unknown[])[1] as { picks: { player_id: string; team: string }[]; passed_over: string[] };
    expect(picks.picks.filter((p) => p.team === "A").map((p) => p.player_id)).toEqual(want.teamA);
    expect(picks.passed_over).toEqual(want.passedOverIds);
  });
});
