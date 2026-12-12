import { describe, expect, it } from "vitest";

import { andNames, deriveScoreViews, scoreState, toTeamScores, validateScore } from "./scores";
import type { FinishedMatchRow, MatchPlayerRow } from "./types";

const m = (over: Partial<FinishedMatchRow>): FinishedMatchRow => ({
  id: "m1",
  status: "completed",
  score_a: 11,
  score_b: 7,
  reported_by: "a1",
  confirmed_by: null,
  ended_at: "2026-12-12T10:00:00Z",
  ...over,
});
const mp = (match_id: string, player_id: string, team: "A" | "B"): MatchPlayerRow => ({
  match_id,
  player_id,
  team,
  checked_in_at: null,
});
const players = (id: string) => [mp(id, "a1", "A"), mp(id, "a2", "A"), mp(id, "me", "B"), mp(id, "b2", "B")];
const label = (id: string) => (id === "me" ? "You" : id.toUpperCase());

describe("scoreState", () => {
  it("classifies finished matches", () => {
    expect(scoreState(m({}))).toBe("pending");
    expect(scoreState(m({ confirmed_by: "me" }))).toBe("confirmed");
    expect(scoreState(m({ reported_by: null }))).toBe("confirmed"); // staff entered it
    expect(scoreState(m({ status: "disputed" }))).toBe("disputed");
    expect(scoreState(m({ status: "cancelled" }))).toBe("voided");
    expect(scoreState(m({ score_a: null, score_b: null, reported_by: null }))).toBe("no_score");
  });
});

describe("deriveScoreViews", () => {
  it("prompts only the opposite team of the reporter", () => {
    const asOpponent = deriveScoreViews([m({})], players("m1"), "me", label);
    expect(asOpponent.confirmPrompts).toHaveLength(1);
    expect(asOpponent.confirmPrompts[0]).toMatchObject({ myScore: 7, theirScore: 11, opponents: ["A1", "A2"] });
    expect(asOpponent.confirmPrompts[0].expiresAt).toBe(Date.parse("2026-12-12T10:10:00Z"));

    const asReporterTeam = deriveScoreViews([m({ reported_by: "b2" })], players("m1"), "me", label);
    expect(asReporterTeam.confirmPrompts).toHaveLength(0);
    expect(asReporterTeam.recentGames[0].state).toBe("pending");
  });

  it("no prompt once confirmed or disputed", () => {
    expect(deriveScoreViews([m({ confirmed_by: "b2" })], players("m1"), "me", label).confirmPrompts).toHaveLength(0);
    expect(deriveScoreViews([m({ status: "disputed" })], players("m1"), "me", label).confirmPrompts).toHaveLength(0);
  });

  it("orders recent games newest first and drops cancelled calls that never played", () => {
    const res = deriveScoreViews(
      [
        m({ id: "old", ended_at: "2026-12-12T09:00:00Z", confirmed_by: "me" }),
        m({ id: "new", ended_at: "2026-12-12T11:00:00Z", score_a: 5, score_b: 11 }),
        m({ id: "call", status: "cancelled", score_a: null, score_b: null, reported_by: null }),
      ],
      [...players("old"), ...players("new"), ...players("call")],
      "me",
      label,
    );
    expect(res.recentGames.map((g) => g.matchId)).toEqual(["new", "old"]);
    expect(res.recentGames[0]).toMatchObject({ myScore: 11, theirScore: 5, won: true });
  });
});

describe("score sheet helpers", () => {
  it("validates", () => {
    expect(validateScore(11, 7)).toBeNull();
    expect(validateScore(7, 7)).toMatch(/tie/);
    expect(validateScore(0, 0)).toMatch(/tie/);
    expect(validateScore(-1, 11)).toMatch(/0 to/);
    expect(validateScore(17, 15)).toBeNull();
  });

  it("maps ours/theirs to team A/B", () => {
    expect(toTeamScores("A", 11, 7)).toEqual({ a: 11, b: 7 });
    expect(toTeamScores("B", 11, 7)).toEqual({ a: 7, b: 11 });
  });

  it("joins names", () => {
    expect(andNames(["Ana"])).toBe("Ana");
    expect(andNames(["Ana", "Ben"])).toBe("Ana & Ben");
    expect(andNames(["Ana", "Ben", "Cy"])).toBe("Ana, Ben & Cy");
  });
});

describe("confirmed_at (phase-2 flag)", () => {
  it("counts a staff-entered or resolved score as confirmed", () => {
    expect(scoreState(m({ confirmed_at: "2026-12-12T10:05:00Z" }))).toBe("confirmed");
    expect(
      deriveScoreViews([m({ confirmed_at: "2026-12-12T10:05:00Z" })], players("m1"), "me", label).confirmPrompts,
    ).toHaveLength(0);
  });
});

describe("name order", () => {
  it("puts the reporter first, then sorts by name", () => {
    const mps = [mp("m1", "z9", "A"), mp("m1", "a1", "A"), mp("m1", "me", "B"), mp("m1", "b2", "B")];
    const res = deriveScoreViews([m({ reported_by: "z9" })], mps, "me", label);
    expect(res.confirmPrompts[0].opponents).toEqual(["Z9", "A1"]);
    const res2 = deriveScoreViews([m({ reported_by: null, confirmed_by: null })], mps, "me", label);
    expect(res2.recentGames[0].opponents).toEqual(["A1", "Z9"]);
  });
});
