import { describe, expect, it } from "vitest";

import { categoryValue, formatDiff, medal, normalizeRows, shapeLeaderboard, type LeaderboardRow } from "./leaderboard";

const row = (name: string, over: Partial<LeaderboardRow> = {}): LeaderboardRow => ({
  rank: 1,
  display_name: name,
  is_walk_in: false,
  games: 5,
  wins: 3,
  losses: 2,
  win_pct: 0.6,
  point_diff: 4,
  distinct_partners: 3,
  longest_streak: 2,
  current_streak: 1,
  is_me: false,
  ...over,
});

describe("leaderboard", () => {
  it("normalizes RPC rows (bigint/numeric as strings)", () => {
    const [r] = normalizeRows([{ rank: "2", display_name: "Ana", win_pct: "0.7500", games: 4, is_me: true }]);
    expect(r).toMatchObject({ rank: 2, win_pct: 0.75, games: 4, is_me: true, wins: 0 });
    expect(normalizeRows(null)).toEqual([]);
  });

  it("Win %: players under 4 games come from the full list, greyed", () => {
    const ranked = [row("Ana", { rank: 1 }), row("Ben", { rank: 2 })];
    const all = [...ranked, row("Cy", { games: 2 }), row("You", { games: 3, is_me: true })];
    const v = shapeLeaderboard("win_pct", ranked, all);
    expect(v.ranked.map((r) => r.display_name)).toEqual(["Ana", "Ben"]);
    expect(v.notEnough.map((r) => r.display_name)).toEqual(["You", "Cy"]);
    expect(v.me?.display_name).toBe("You");
    expect(v.meRanked).toBe(false);
  });

  it("other categories: no not-enough section; finds my ranked row", () => {
    const v = shapeLeaderboard("wins", [row("B", { rank: 2, is_me: true }), row("A", { rank: 1 })], []);
    expect(v.ranked.map((r) => r.display_name)).toEqual(["A", "B"]);
    expect(v.notEnough).toEqual([]);
    expect(v.meRanked).toBe(true);
  });

  it("formats", () => {
    expect(medal(1)).toBe("🥇");
    expect(medal(4)).toBe("");
    expect(formatDiff(5)).toBe("+5");
    expect(formatDiff(-3)).toBe("−3");
    expect(categoryValue("win_pct", row("A", { win_pct: 0.667 }))).toBe("67%");
    expect(categoryValue("streak", row("A", { longest_streak: 4 }))).toBe("🔥4");
    expect(categoryValue("partners", row("A"))).toBe("3");
  });
});
