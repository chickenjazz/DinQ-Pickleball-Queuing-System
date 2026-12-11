import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { pickMatch } from "@/lib/matchmaking";

import { courtTagOk, mapEngineInput, parseWeights, seedRating, type RawEngineData, type RawSessionPlayer } from "./engine-io";

const T0 = Date.parse("2026-12-11T10:00:00Z");

function player(n: number, over: Partial<RawSessionPlayer> = {}): RawSessionPlayer {
  return {
    playerId: `p${n}`,
    displayName: `Player ${n}`,
    status: "ready",
    waitSince: new Date(T0 + n * 60_000).toISOString(),
    gamesPlayed: 0,
    sitOutsInARow: 0,
    courtTagPref: null,
    kickedAt: null,
    selfRating: 3.0,
    duprRating: null,
    elo: null,
    gamesTotal: 0,
    ...over,
  };
}

function raw(over: Partial<RawEngineData> = {}): RawEngineData {
  return {
    preset: "fair",
    weights: {},
    ratingMode: "internal",
    courtTag: null,
    players: [1, 2, 3, 4, 5].map((n) => player(n)),
    busyPlayerIds: [],
    stacks: [],
    completedMatches: [],
    now: T0 + 30 * 60_000,
    ...over,
  };
}

describe("mapEngineInput", () => {
  it("maps ready players with wait, games and sit-outs", () => {
    const input = mapEngineInput(raw({ players: [player(1, { gamesPlayed: 2, sitOutsInARow: 1 })] }));
    expect(input.candidates).toHaveLength(1);
    const c = input.candidates[0];
    expect(c).toMatchObject({ playerId: "p1", name: "Player 1", rating: 3, gamesPlayed: 2, sitOutsInARow: 1, status: "ready" });
    expect(c.waitSince).toBe(T0 + 60_000);
    expect(input.now).toBe(T0 + 30 * 60_000);
    expect(input.preset).toBe("fair");
  });

  it("drops kicked, left, called, on-court and busy players but keeps break (holds stacks)", () => {
    const input = mapEngineInput(
      raw({
        players: [
          player(1),
          player(2, { status: "break" }),
          player(3, { status: "left" }),
          player(4, { status: "called" }),
          player(5, { kickedAt: new Date(T0).toISOString() }),
          player(6),
        ],
        busyPlayerIds: ["p6"],
      }),
    );
    expect(input.candidates.map((c) => [c.playerId, c.status])).toEqual([
      ["p1", "ready"],
      ["p2", "break"],
    ]);
  });

  it("seeds ratings per venue rating mode", () => {
    const p = player(1, { selfRating: 3.5, duprRating: 4.25 });
    expect(mapEngineInput(raw({ players: [p] })).candidates[0].rating).toBe(3.5);
    expect(mapEngineInput(raw({ players: [p], ratingMode: "dupr" })).candidates[0].rating).toBe(4.25);
    expect(seedRating({ selfRating: null, duprRating: 4.1 }, "internal")).toBe(4.1);
    expect(seedRating({ selfRating: 2.5, duprRating: null }, "dupr")).toBe(2.5);
  });

  it("blends in Elo-lite once a player has rated games", () => {
    // elo 1200 = 3.5 on the display scale; 5+ games uses it outright.
    const c = mapEngineInput(raw({ players: [player(1, { selfRating: 3.0, elo: 1200, gamesTotal: 6 })] })).candidates[0];
    expect(c.rating).toBeCloseTo(3.5);
  });

  it("builds history from completed doubles matches only", () => {
    const input = mapEngineInput(
      raw({
        completedMatches: [
          { teamA: ["p1", "p2"], teamB: ["p3", "p4"] },
          { teamA: ["p1"], teamB: ["p2"] },
        ],
      }),
    );
    expect(input.history?.partners.get("p1|p2")).toBe(1);
    expect(input.history?.opponents.get("p1|p3")).toBe(1);
    expect(input.history?.lastPartner?.get("p3")).toBe("p4");
  });

  it("passes stacks, court tag and custom weights through", () => {
    const input = mapEngineInput(
      raw({
        preset: "custom",
        weights: { wait: 5, balance: "2", bogus: 9, spread: "x" },
        courtTag: "beginner",
        stacks: [{ id: "s1", kind: "pair", memberIds: ["p1", "p2"] }],
      }),
    );
    expect(input.weights).toEqual({ wait: 5, balance: 2 });
    expect(input.courtTag).toBe("beginner");
    expect(input.stacks).toEqual([{ id: "s1", kind: "pair", memberIds: ["p1", "p2"] }]);
  });

  it("passes freeCourts through so the engine sizes its window by it", () => {
    expect(mapEngineInput(raw()).freeCourts).toBeUndefined();
    expect(mapEngineInput(raw({ freeCourts: 3 })).freeCourts).toBe(3);
  });

  it("produces input the engine can fill from (anchor = longest wait)", () => {
    const pick = pickMatch(mapEngineInput(raw()));
    expect(pick).not.toBeNull();
    expect([...pick!.teamA, ...pick!.teamB]).toContain("p1");
  });

  it("respects court-tag preferences", () => {
    const players = [1, 2, 3, 4].map((n) => player(n, { courtTagPref: n === 1 ? "competitive" : null }));
    const pick = pickMatch(mapEngineInput(raw({ players: [...players, player(5)], courtTag: "beginner" })));
    expect([...pick!.teamA, ...pick!.teamB].sort()).toEqual(["p2", "p3", "p4", "p5"]);
  });
});

describe("helpers", () => {
  it("parseWeights ignores non-objects", () => {
    expect(parseWeights(null)).toBeUndefined();
    expect(parseWeights([1, 2])).toBeUndefined();
    expect(parseWeights({})).toBeUndefined();
  });
  it("courtTagOk: no preference fits all, preference fits only its tag", () => {
    expect(courtTagOk(null)("beginner")).toBe(true);
    expect(courtTagOk(null)(null)).toBe(true);
    expect(courtTagOk("beginner")("beginner")).toBe(true);
    expect(courtTagOk("beginner")(null)).toBe(false);
    expect(courtTagOk("beginner")("competitive")).toBe(false);
  });
});
