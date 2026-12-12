import { describe, expect, it } from "vitest";

import { boardSettings, leaderValue, medal, topRows, type LeaderRow } from "./leaderboard";
import type { Board } from "./types";

function row(name: string, over: Partial<LeaderRow> = {}): LeaderRow {
  return {
    rank: 1,
    display_name: name,
    is_walk_in: false,
    games: 3,
    wins: 2,
    losses: 1,
    win_pct: 0.6667,
    point_diff: 7,
    distinct_partners: 3,
    longest_streak: 2,
    current_streak: 1,
    is_me: false,
    ...over,
  };
}

function board(over: Partial<Board> = {}): Board {
  return {
    session: {
      id: "s",
      name: "Thu",
      venue_name: "V",
      status: "live",
      checkin_seconds: 120,
      avg_game_seconds: 900,
      tv_rotate_leaderboard: true,
      leaderboard_visibility: "staff",
      stacks_enabled: true,
    },
    courts: [],
    queue: [],
    on_break_count: 0,
    generated_at: "2026-12-12T19:00:00Z",
    ...over,
  };
}

describe("boardSettings", () => {
  it("prefers the phase-2 settings object", () => {
    expect(boardSettings(board({ settings: { leaderboardVisibility: "on", tvRotateLeaderboard: false } }))).toEqual({
      leaderboardVisibility: "on",
      tvRotateLeaderboard: false,
    });
  });

  it("falls back to the session fields", () => {
    expect(boardSettings(board())).toEqual({ leaderboardVisibility: "staff", tvRotateLeaderboard: true });
  });
});

describe("leaderValue / topRows / medal", () => {
  it("formats each category", () => {
    const r = row("Ana", { wins: 5, losses: 1, win_pct: 0.8333, point_diff: 18, longest_streak: 4, games: 6, distinct_partners: 5 });
    expect(leaderValue(r, "wins")).toBe("5–1");
    expect(leaderValue(r, "win_pct")).toBe("83%");
    expect(leaderValue(r, "point_diff")).toBe("+18");
    expect(leaderValue({ ...r, point_diff: -3 }, "point_diff")).toBe("-3");
    expect(leaderValue({ ...r, point_diff: 0 }, "point_diff")).toBe("0");
    expect(leaderValue(r, "streak")).toBe("4");
    expect(leaderValue(r, "games")).toBe("6");
    expect(leaderValue(r, "partners")).toBe("5");
  });

  it("drops players with nothing to rank on and caps at n", () => {
    const rows = [row("A", { wins: 3 }), row("B", { wins: 0, longest_streak: 0 }), row("C", { wins: 1 })];
    expect(topRows(rows, "wins").map((r) => r.display_name)).toEqual(["A", "C"]);
    expect(topRows(rows, "streak").map((r) => r.display_name)).toEqual(["A", "C"]);
    expect(topRows(rows, "games", 2).map((r) => r.display_name)).toEqual(["A", "B"]);
  });

  it("medals for the top three", () => {
    expect([1, 2, 3, 4].map(medal)).toEqual(["🥇", "🥈", "🥉", ""]);
  });
});
