import { describe, expect, it } from "vitest";

import { ROTATE_MS, rotationEnabled, rotationSlot, tvView, type TvViewInput } from "./rotation";

const T0 = Date.parse("2026-12-12T19:00:00Z");

function input(over: Partial<TvViewInput> = {}): TvViewInput {
  return {
    now: T0,
    anchor: T0,
    settings: { leaderboardVisibility: "on", tvRotateLeaderboard: true },
    status: "live",
    anyCalling: false,
    hasLeaders: true,
    ...over,
  };
}

describe("tvView", () => {
  it("shows courts for the first 30 s, then leaders for 30 s, then courts again", () => {
    expect(tvView(input({ now: T0 }))).toBe("courts");
    expect(tvView(input({ now: T0 + ROTATE_MS - 1 }))).toBe("courts");
    expect(tvView(input({ now: T0 + ROTATE_MS }))).toBe("leaders");
    expect(tvView(input({ now: T0 + 2 * ROTATE_MS - 1 }))).toBe("leaders");
    expect(tvView(input({ now: T0 + 2 * ROTATE_MS }))).toBe("courts");
    expect(tvView(input({ now: T0 + 3 * ROTATE_MS + 5 }))).toBe("leaders");
  });

  it("a calling court always wins, even mid-leaders slot", () => {
    expect(tvView(input({ now: T0 + ROTATE_MS + 1000, anyCalling: true }))).toBe("courts");
  });

  it("restarting the cycle (new anchor after a call) gives the courts a full slot", () => {
    const callEnded = T0 + ROTATE_MS + 10_000; // was in the leaders slot
    expect(tvView(input({ now: callEnded, anchor: callEnded }))).toBe("courts");
    expect(tvView(input({ now: callEnded + ROTATE_MS - 1, anchor: callEnded }))).toBe("courts");
    expect(tvView(input({ now: callEnded + ROTATE_MS, anchor: callEnded }))).toBe("leaders");
  });

  it("skips the rotation when the leaderboard has no confirmed games", () => {
    expect(tvView(input({ now: T0 + ROTATE_MS, hasLeaders: false }))).toBe("courts");
  });

  it("needs both the rotate setting and public visibility", () => {
    const at = T0 + ROTATE_MS;
    expect(tvView(input({ now: at, settings: { leaderboardVisibility: "on", tvRotateLeaderboard: false } }))).toBe("courts");
    expect(tvView(input({ now: at, settings: { leaderboardVisibility: "staff", tvRotateLeaderboard: true } }))).toBe("courts");
    expect(tvView(input({ now: at, settings: { leaderboardVisibility: "off", tvRotateLeaderboard: true } }))).toBe("courts");
  });

  it("only rotates while the session is live", () => {
    const at = T0 + ROTATE_MS;
    expect(tvView(input({ now: at, status: "paused" }))).toBe("courts");
    expect(tvView(input({ now: at, status: "draft" }))).toBe("courts");
    expect(tvView(input({ now: at, status: "ended" }))).toBe("courts");
  });

  it("shows courts before the clock starts and for a clock behind the anchor", () => {
    expect(tvView(input({ now: null }))).toBe("courts");
    expect(tvView(input({ anchor: null }))).toBe("courts");
    expect(tvView(input({ now: T0 - 5 * ROTATE_MS }))).toBe("courts");
  });
});

describe("rotationEnabled / rotationSlot", () => {
  it("rotationEnabled", () => {
    expect(rotationEnabled({ leaderboardVisibility: "on", tvRotateLeaderboard: true }, "live")).toBe(true);
    expect(rotationEnabled({ leaderboardVisibility: "on", tvRotateLeaderboard: true }, "paused")).toBe(false);
  });

  it("rotationSlot counts 30 s slots from the anchor", () => {
    expect(rotationSlot(null, T0)).toBe(0);
    expect(rotationSlot(T0 + 59_999, T0)).toBe(1);
    expect(rotationSlot(T0 + 60_000, T0)).toBe(2);
    expect(rotationSlot(T0 - 1, T0)).toBe(0);
  });
});
