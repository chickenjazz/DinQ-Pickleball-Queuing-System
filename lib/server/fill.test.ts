import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const loadEngineInput = vi.fn();
vi.mock("./engine-io", () => ({ loadEngineInput: (...args: unknown[]) => loadEngineInput(...args) }));

import type { Candidate, EngineInput } from "@/lib/matchmaking";

import { fillCourt, isRaceError } from "./fill";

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
