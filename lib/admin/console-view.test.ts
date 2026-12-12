import { describe, expect, it } from "vitest";

import { deriveConsoleView, describeRequest, filterQueueByTag, LAST_SCORE_MS } from "./console-view";
import type { ConsoleData, CourtRow, MatchRow, RosterRow, SessionRow } from "./types";

const NOW = Date.parse("2026-12-11T19:00:00Z");
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

function session(over: Partial<SessionRow> = {}): SessionRow {
  return {
    id: "s1",
    created_at: minsAgo(120),
    venue_id: "v1",
    name: "Thursday Open",
    status: "live",
    preset: "fair",
    weights: {},
    checkin_seconds: 120,
    stacks_enabled: true,
    auto_approve_pairs: false,
    auto_fill: true,
    leaderboard_visibility: "on",
    tv_rotate_leaderboard: true,
    break_timeout_minutes: 45,
    avg_game_seconds: 900,
    started_at: minsAgo(60),
    paused_at: null,
    ended_at: null,
    ...over,
  };
}

function court(n: number, over: Partial<CourtRow> = {}): CourtRow {
  return {
    id: `c${n}`,
    created_at: minsAgo(500),
    venue_id: "v1",
    label: `Court ${n}`,
    sort_order: n,
    default_tag: null,
    active: true,
    ...over,
  };
}

function player(id: string, waitMins: number, over: Partial<RosterRow> = {}): RosterRow {
  return {
    player_id: id,
    display_name: id.toUpperCase(),
    is_walk_in: false,
    claim_code: null as unknown as string,
    self_rating: 3.5,
    dupr_rating: null as unknown as number,
    status: "ready",
    wait_since: minsAgo(waitMins),
    games_played: 0,
    sit_outs_in_a_row: 0,
    no_show_count: 0,
    break_started_at: null as unknown as string,
    idle_prompted_at: null as unknown as string,
    rating_changed_at: null as unknown as string,
    added_by_staff: false,
    claimed: true,
    joined_at: minsAgo(waitMins),
    left_at: null as unknown as string,
    kicked_at: null as unknown as string,
    ...over,
  };
}

function match(id: string, courtId: string, over: Partial<MatchRow> = {}): MatchRow {
  return {
    id,
    created_at: minsAgo(5),
    session_id: "s1",
    court_id: courtId,
    status: "in_progress",
    source: "auto",
    engine_score: null,
    called_at: minsAgo(10),
    started_at: minsAgo(8),
    ended_at: null,
    score_a: null,
    score_b: null,
    reported_by: null,
    confirmed_by: null,
    confirmed_at: null,
    confirmed_via: null,
    ...over,
  };
}

function data(over: Partial<ConsoleData> = {}): ConsoleData {
  return {
    session: session(),
    courts: [court(1), court(2), court(3)],
    sessionCourts: [],
    matches: [],
    matchPlayers: [],
    roster: [],
    stacks: [],
    stackMembers: [],
    ...over,
  };
}

describe("deriveConsoleView: courts", () => {
  it("lists active courts in sort order and drops ones switched off for the session", () => {
    const v = deriveConsoleView(
      data({
        courts: [court(3), court(1), court(2), court(4, { active: false })],
        sessionCourts: [{ session_id: "s1", court_id: "c2", created_at: "", active: false, tag: null }],
      }),
      NOW,
    );
    expect(v.courts.map((c) => c.label)).toEqual(["Court 1", "Court 3"]);
    expect(v.freeCourtIds).toEqual(["c1", "c3"]);
  });

  it("uses the session tag, falling back to the court default tag", () => {
    const v = deriveConsoleView(
      data({
        courts: [court(1, { default_tag: "beginner" }), court(2, { default_tag: "beginner" })],
        sessionCourts: [{ session_id: "s1", court_id: "c2", created_at: "", active: true, tag: "competitive" }],
      }),
      NOW,
    );
    expect(v.courts.map((c) => c.tag)).toEqual(["beginner", "competitive"]);
  });

  it("shows an in-play court with teams and time since start", () => {
    const roster = ["a", "b", "c", "d"].map((id) => player(id, 0, { status: "on_court" }));
    const v = deriveConsoleView(
      data({
        roster,
        matches: [match("m1", "c1")],
        matchPlayers: roster.map((r, i) => ({
          match_id: "m1",
          player_id: r.player_id,
          created_at: "",
          team: i < 2 ? "A" : "B",
          checked_in_at: minsAgo(9),
        })),
      }),
      NOW,
    );
    const c1 = v.courts[0];
    expect(c1.state).toBe("in_play");
    expect(c1.match?.teamA.map((p) => p.id)).toEqual(["a", "b"]);
    expect(c1.match?.teamB.map((p) => p.id)).toEqual(["c", "d"]);
    expect(c1.match?.elapsedMs).toBe(8 * 60_000);
    expect(c1.match?.callOut).toEqual([]);
    expect(v.counts.onCourt).toBe(4);
    expect(v.freeCourtIds).toEqual(["c2", "c3"]);
  });

  it("flags walk-ins to call out on a calling court, listed first, with walk-in check-in time", () => {
    const roster = [
      player("ana", 0, { status: "called" }),
      player("rosa", 0, { status: "called", is_walk_in: true, display_name: "Rosa" }),
      player("tom", 0, { status: "called", is_walk_in: true, display_name: "Tom" }),
      player("ben", 0, { status: "called" }),
    ];
    const v = deriveConsoleView(
      data({
        roster,
        matches: [match("m1", "c2", { status: "called", called_at: minsAgo(1), started_at: null })],
        matchPlayers: [
          { match_id: "m1", player_id: "ana", created_at: "", team: "A", checked_in_at: minsAgo(0.5) },
          { match_id: "m1", player_id: "rosa", created_at: "", team: "A", checked_in_at: null },
          { match_id: "m1", player_id: "tom", created_at: "", team: "B", checked_in_at: null },
          { match_id: "m1", player_id: "ben", created_at: "", team: "B", checked_in_at: minsAgo(0.5) },
        ],
      }),
      NOW,
    );
    const c2 = v.courts[1];
    expect(c2.state).toBe("calling");
    expect(c2.match?.callOut).toEqual(["Rosa", "Tom"]);
    expect(c2.match?.teamA[0].name).toBe("Rosa");
    expect(c2.match?.checkedInCount).toBe(2);
    expect(c2.match?.hasWalkIn).toBe(true);
    // Walk-ins get checkin_seconds × 1.5 = 180 s; 60 s elapsed → 120 s left.
    expect(c2.match?.checkinRemainingMs).toBe(120_000);
  });

  it("stops calling out a walk-in once checked in", () => {
    const roster = [player("rosa", 0, { status: "called", is_walk_in: true, display_name: "Rosa" })];
    const v = deriveConsoleView(
      data({
        roster,
        matches: [match("m1", "c1", { status: "called", started_at: null })],
        matchPlayers: [{ match_id: "m1", player_id: "rosa", created_at: "", team: "A", checked_in_at: minsAgo(1) }],
      }),
      NOW,
    );
    expect(v.courts[0].match?.callOut).toEqual([]);
    expect(v.courts[0].match?.checkinRemainingMs).toBeNull();
  });
});

describe("deriveConsoleView: queue", () => {
  it("orders ready players by longest wait and lists break players separately", () => {
    const v = deriveConsoleView(
      data({
        roster: [
          player("jo", 10),
          player("ivy", 12),
          player("lu", 30, { status: "break", break_started_at: minsAgo(5) }),
          player("jess", 9, { is_walk_in: true, claim_code: "K7QM" }),
          player("gone", 50, { status: "left" }),
        ],
      }),
      NOW,
    );
    expect(v.queue.map((q) => q.players[0].id)).toEqual(["ivy", "jo", "jess"]);
    expect(v.queue.map((q) => q.position)).toEqual([1, 2, 3]);
    expect(v.queue[0].waitMs).toBe(12 * 60_000);
    expect(v.queue[2].players[0].claimCode).toBe("K7QM");
    expect(v.onBreak.map((p) => p.id)).toEqual(["lu"]);
    expect(v.onBreak[0].breakMs).toBe(5 * 60_000);
    expect(v.counts).toEqual({ queued: 3, onBreak: 1, onCourt: 0, left: 1 });
    expect(v.queueHead?.id).toBe("ivy");
  });

  it("places an active stack at its latest member's turn as one row", () => {
    const v = deriveConsoleView(
      data({
        roster: [player("m1", 3), player("m2", 5), player("m3", 7), player("m4", 10), player("solo", 4)],
        stacks: [{ id: "st", kind: "group", status: "active" }],
        stackMembers: ["m1", "m2", "m3", "m4"].map((p) => ({ stack_id: "st", player_id: p })),
      }),
      NOW,
    );
    expect(v.queue.map((q) => q.unitId)).toEqual(["solo", "group:st"]);
    expect(v.queue[1].players).toHaveLength(4);
    expect(v.queue[1].waitMs).toBe(3 * 60_000);
    // Stack members are not draggable as solos.
    expect(v.assignable.map((p) => p.id)).toEqual(["solo"]);
  });

  it("keeps a paused pair in line but marks who it waits on", () => {
    const v = deriveConsoleView(
      data({
        roster: [player("ana", 8), player("ben", 6, { status: "break", break_started_at: minsAgo(1) })],
        stacks: [{ id: "p", kind: "pair", status: "active" }],
        stackMembers: [
          { stack_id: "p", player_id: "ana" },
          { stack_id: "p", player_id: "ben" },
        ],
      }),
      NOW,
    );
    expect(v.queue).toHaveLength(1);
    expect(v.queue[0].eligible).toBe(false);
    expect(v.queue[0].waitingOn).toEqual(["BEN"]);
  });

  it("ignores cancelled stacks and kicked players, and never queues someone on a court", () => {
    const v = deriveConsoleView(
      data({
        roster: [
          player("a", 9),
          player("b", 8),
          player("k", 20, { status: "left", kicked_at: minsAgo(1) }),
          player("x", 30), // ready but listed on a match: must not be queued
        ],
        stacks: [{ id: "old", kind: "pair", status: "cancelled" }],
        stackMembers: [
          { stack_id: "old", player_id: "a" },
          { stack_id: "old", player_id: "b" },
        ],
        matches: [match("m1", "c1")],
        matchPlayers: [{ match_id: "m1", player_id: "x", created_at: "", team: "A", checked_in_at: null }],
      }),
      NOW,
    );
    expect(v.queue.map((q) => q.unitId)).toEqual(["a", "b"]);
    expect(v.counts.left).toBe(0);
  });

  it("marks players who changed their rating", () => {
    const v = deriveConsoleView(data({ roster: [player("a", 1, { rating_changed_at: minsAgo(1) })] }), NOW);
    expect(v.queue[0].players[0].ratingChanged).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Phase 2: stacks, requests, disputes, last score, tags, auto-fill
// ---------------------------------------------------------------------------
const mp = (matchId: string, playerId: string, team: "A" | "B") => ({
  match_id: matchId,
  player_id: playerId,
  created_at: "",
  team,
  checked_in_at: null,
});

describe("deriveConsoleView: stacks", () => {
  it("shows an approved pair as one row at its later member's turn, with its stack id", () => {
    const roster = [player("ana", 20), player("x", 15), player("ben", 10), player("y", 5)];
    const v = deriveConsoleView(
      data({
        roster,
        stacks: [{ id: "st1", kind: "pair", status: "active" }],
        stackMembers: [
          { stack_id: "st1", player_id: "ana" },
          { stack_id: "st1", player_id: "ben" },
        ],
      }),
      NOW,
    );
    expect(v.queue.map((q) => [q.kind, q.players.map((p) => p.id)])).toEqual([
      ["solo", ["x"]],
      ["pair", ["ana", "ben"]],
      ["solo", ["y"]],
    ]);
    expect(v.queue[1].stackId).toBe("st1");
    expect(v.queue[0].stackId).toBeNull();
    // Stack members can't be dragged as solos.
    expect(v.assignable.map((p) => p.id)).toEqual(["x", "y"]);
  });

  it("shows a group of 4 as one row", () => {
    const ids = ["j", "b", "c", "d"];
    const v = deriveConsoleView(
      data({
        roster: [...ids.map((id, i) => player(id, 30 - i * 5)), player("solo", 40)],
        stacks: [{ id: "g1", kind: "group", status: "active" }],
        stackMembers: ids.map((id) => ({ stack_id: "g1", player_id: id })),
      }),
      NOW,
    );
    expect(v.queue).toHaveLength(2);
    expect(v.queue[1]).toMatchObject({ kind: "group", stackId: "g1" });
    expect(v.queue[1].players).toHaveLength(4);
  });
});

describe("deriveConsoleView: stack requests", () => {
  it("derives pending requests from the stacks when staff_stack_requests isn't available", () => {
    // Queue: ana(#1) x(#2) ben(#3) y(#4)
    const roster = [player("ana", 20), player("x", 15), player("ben", 10), player("y", 5)];
    const v = deriveConsoleView(
      data({
        roster,
        stacks: [{ id: "st1", kind: "pair", status: "pending_approval" }],
        stackMembers: [
          { stack_id: "st1", player_id: "ana" },
          { stack_id: "st1", player_id: "ben" },
        ],
        stackRequests: null,
      }),
      NOW,
    );
    // Pending stacks don't change the queue yet.
    expect(v.queue.map((q) => q.players[0].id)).toEqual(["ana", "x", "ben", "y"]);
    expect(v.requests).toEqual([
      { id: "st1", kind: "pair", names: ["ANA", "BEN"], playsAtPosition: 3, playsAtName: "BEN" },
    ]);
    expect(describeRequest(v.requests[0])).toBe("Pair: ANA + BEN");
  });

  it("uses staff_stack_requests rows when present", () => {
    const v = deriveConsoleView(
      data({
        stacks: [{ id: "g1", kind: "group", status: "pending_approval" }],
        stackRequests: [
          {
            id: "g1",
            kind: "group",
            members: [
              { name: "Jess", rating: 3.5, position: 6 },
              { name: "Ben", rating: 3, position: 2 },
              { name: "Cy", rating: 3, position: 3 },
              { name: "Dee", rating: 4, position: 1 },
            ],
            playsAtPosition: 6,
          },
        ],
      }),
      NOW,
    );
    expect(v.requests[0]).toMatchObject({ playsAtPosition: 6, playsAtName: "Jess" });
    expect(describeRequest(v.requests[0])).toBe("Stack of 4: Jess, Ben, Cy, Dee — plays at Jess's turn (#6)");
  });

  it("falls back to the furthest-back member when the RPC omits playsAtPosition", () => {
    const v = deriveConsoleView(
      data({
        stackRequests: [
          {
            id: "p1",
            kind: "pair",
            members: [
              { name: "Ana", rating: 3, position: 2 },
              { name: "Ben", rating: 3, position: 9 },
            ],
            playsAtPosition: null,
          },
        ],
      }),
      NOW,
    );
    expect(v.requests[0]).toMatchObject({ playsAtPosition: 9, playsAtName: "Ben" });
  });
});

describe("deriveConsoleView: disputes and scores", () => {
  const four = ["a", "b", "c", "d"].map((id) => player(id, 1));
  const players4 = (m: string) => [mp(m, "a", "A"), mp(m, "b", "A"), mp(m, "c", "B"), mp(m, "d", "B")];

  it("lists disputed matches with the reported score and who reported it", () => {
    const v = deriveConsoleView(
      data({
        roster: four,
        matches: [
          match("m1", "c2", { status: "disputed", score_a: 11, score_b: 7, reported_by: "a", ended_at: minsAgo(4) }),
        ],
        matchPlayers: players4("m1"),
      }),
      NOW,
    );
    expect(v.disputes).toEqual([
      {
        matchId: "m1",
        courtLabel: "Court 2",
        teamA: ["A", "B"],
        teamB: ["C", "D"],
        scoreA: 11,
        scoreB: 7,
        reportedBy: "A",
        reportedTeam: "A",
        endedAt: minsAgo(4),
      },
    ]);
    // A dispute never occupies the court.
    expect(v.courts.find((c) => c.courtId === "c2")?.state).toBe("empty");
  });

  it("flashes the last score on a court for 3 minutes after the match ends", () => {
    const recent = match("m1", "c1", {
      status: "completed",
      score_a: 11,
      score_b: 9,
      ended_at: minsAgo(1),
      confirmed_by: null,
    });
    const old = match("m0", "c1", { status: "completed", score_a: 5, score_b: 11, ended_at: minsAgo(8) });
    const v = deriveConsoleView(
      data({ roster: four, matches: [old, recent], matchPlayers: [...players4("m1"), ...players4("m0")] }),
      NOW,
    );
    const c1 = v.courts.find((c) => c.courtId === "c1")!;
    expect(c1.lastScore).toMatchObject({ matchId: "m1", a: 11, b: 9, teamA: ["A", "B"], confirmed: false });
    expect(c1.state).toBe("empty");

    const later = deriveConsoleView(
      data({ roster: four, matches: [old, recent], matchPlayers: players4("m1") }),
      NOW + LAST_SCORE_MS,
    );
    expect(later.courts.find((c) => c.courtId === "c1")!.lastScore).toBeNull();
  });

  it("ignores completed matches without a score", () => {
    const v = deriveConsoleView(
      data({ matches: [match("m1", "c1", { status: "completed", ended_at: minsAgo(1) })] }),
      NOW,
    );
    expect(v.courts[0].lastScore).toBeNull();
  });
});

describe("deriveConsoleView: tags and auto-fill", () => {
  it("lists distinct tags of active courts", () => {
    const v = deriveConsoleView(
      data({
        courts: [court(1), court(2), court(3), court(4, { active: false, default_tag: "Hidden" })],
        sessionCourts: [
          { session_id: "s1", court_id: "c1", created_at: "", active: true, tag: "Beginner" },
          { session_id: "s1", court_id: "c2", created_at: "", active: true, tag: "Competitive 4.0+" },
          { session_id: "s1", court_id: "c3", created_at: "", active: true, tag: "Beginner" },
        ],
      }),
      NOW,
    );
    expect(v.tags).toEqual(["Beginner", "Competitive 4.0+"]);
  });

  it("filters the queue by court tag: matching or no preference", () => {
    const v = deriveConsoleView(
      data({
        roster: [player("a", 4), player("b", 3), player("c", 2)],
        tagPrefs: { a: "Beginner", b: null, c: "Competitive 4.0+" },
      }),
      NOW,
    );
    expect(filterQueueByTag(v.queue, null).map((q) => q.players[0].id)).toEqual(["a", "b", "c"]);
    expect(filterQueueByTag(v.queue, "beginner").map((q) => q.players[0].id)).toEqual(["a", "b"]);
    expect(filterQueueByTag(v.queue, "Competitive 4.0+").map((q) => q.players[0].id)).toEqual(["b", "c"]);
  });

  it("reads auto_fill, defaulting to on", () => {
    expect(deriveConsoleView(data(), NOW).autoFill).toBe(true);
    expect(deriveConsoleView(data({ session: { ...session(), auto_fill: false } }), NOW).autoFill).toBe(false);
  });
});
