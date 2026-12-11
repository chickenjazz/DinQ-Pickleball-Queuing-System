import { describe, expect, it } from "vitest";

import { estimateGamesUntilPlay, estimateWaitMinutes } from "@/lib/matchmaking";

import { deriveQueueView, STILL_HERE_GRACE_MS } from "./deriveQueueView";
import type { PlayerSnapshot, SessionPlayerRow } from "./types";

const T0 = Date.parse("2026-12-11T18:00:00Z");
const iso = (minutesAfterT0: number) => new Date(T0 + minutesAfterT0 * 60_000).toISOString();

function sp(player_id: string, waitMin: number, extra: Partial<SessionPlayerRow> = {}): SessionPlayerRow {
  return {
    player_id,
    status: "ready",
    wait_since: iso(waitMin),
    games_played: 0,
    break_started_at: null,
    idle_prompted_at: null,
    kicked_at: null,
    left_at: null,
    ...extra,
  };
}

const NAMES = ["me", "ana", "ben", "cy", "dee", "eli", "fay", "gus", "hal"];

function snapshot(overrides: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    session: {
      id: "s1",
      name: "Thursday Open",
      status: "live",
      venue_id: "v1",
      checkin_seconds: 120,
      avg_game_seconds: 900,
      break_timeout_minutes: 45,
    },
    venue: { id: "v1", name: "Test Club", rating_mode: "internal" },
    me: { id: "me", display_name: "Jess", self_rating: 3.5, dupr_rating: null, dupr_id: null, is_walk_in: false },
    sessionPlayers: [sp("ana", 0), sp("ben", 1), sp("me", 2), sp("cy", 3), sp("dee", 4)],
    matches: [],
    matchPlayers: [],
    players: NAMES.filter((n) => n !== "me").map((n) => ({
      id: n,
      display_name: n[0].toUpperCase() + n.slice(1),
      is_walk_in: false,
    })),
    courts: [
      { id: "c2", label: "Court 2", sort_order: 2, active: true },
      { id: "c1", label: "Court 1", sort_order: 1, active: true },
      { id: "c3", label: "Court 3", sort_order: 3, active: false },
    ],
    sessionCourts: [],
    ...overrides,
  };
}

describe("deriveQueueView", () => {
  it("waiting: position, ETA and up-next follow wait_since order", () => {
    const v = deriveQueueView(snapshot());
    expect(v.screen).toBe("waiting");
    expect(v.position).toBe(3);
    expect(v.playersAhead).toBe(2);
    expect(v.queueLength).toBe(5);
    expect(v.activeCourts).toBe(2);
    // Both courts are free: the 2 ahead and I all fit on them now.
    expect(v.freeCourts).toBe(2);
    expect(v.etaMinutes).toBe(estimateWaitMinutes(2, 2, 900, 2));
    expect(v.etaMinutes).toBe(0);
    expect(v.gamesUntilPlay).toBe(0);
    expect(v.upNext).toEqual([["Ana", "Ben", "You", "Cy"], ["Dee"]]);
    expect(v.sessionName).toBe("Thursday Open");
    expect(v.myName).toBe("Jess");
  });

  it("orders courts by sort_order and skips inactive courts", () => {
    const v = deriveQueueView(snapshot());
    expect(v.courts.map((c) => c.label)).toEqual(["Court 1", "Court 2"]);
    expect(v.courts.every((c) => c.state === "empty")).toBe(true);
  });

  it("drops courts switched off for the session", () => {
    const v = deriveQueueView(snapshot({ sessionCourts: [{ court_id: "c2", active: false }] }));
    expect(v.courts.map((c) => c.courtId)).toEqual(["c1"]);
    expect(v.activeCourts).toBe(1);
  });

  it("breaks wait_since ties by player id, like queue_head()", () => {
    const v = deriveQueueView(snapshot({ sessionPlayers: [sp("zed", 0), sp("me", 0), sp("abe", 0)] }));
    // abe < me < zed
    expect(v.position).toBe(2);
  });

  it("excludes players on break, left, kicked or in an active match from the queue", () => {
    const v = deriveQueueView(
      snapshot({
        sessionPlayers: [
          sp("ana", 0, { status: "break", break_started_at: iso(5) }),
          sp("ben", 1, { status: "left" }),
          sp("cy", 1.5, { kicked_at: iso(3) }),
          sp("dee", 1.7), // ready but already in a called match (race): not counted
          sp("me", 2),
        ],
        matches: [{ id: "m1", court_id: "c1", status: "called", called_at: iso(10), started_at: null }],
        matchPlayers: [{ match_id: "m1", player_id: "dee", team: "A", checked_in_at: null }],
      }),
    );
    expect(v.position).toBe(1);
    expect(v.queueLength).toBe(1);
  });

  it("called: my match, teammates vs opponents and the check-in deadline", () => {
    const v = deriveQueueView(
      snapshot({
        sessionPlayers: [sp("me", 0, { status: "called" }), sp("ana", 0, { status: "called" }), sp("cy", 5)],
        matches: [{ id: "m1", court_id: "c2", status: "called", called_at: iso(10), started_at: null }],
        matchPlayers: [
          { match_id: "m1", player_id: "me", team: "B", checked_in_at: null },
          { match_id: "m1", player_id: "ana", team: "B", checked_in_at: iso(10.5) },
          { match_id: "m1", player_id: "ben", team: "A", checked_in_at: null },
          { match_id: "m1", player_id: "dee", team: "A", checked_in_at: null },
        ],
      }),
    );
    expect(v.screen).toBe("called");
    expect(v.position).toBeNull();
    expect(v.etaMinutes).toBeNull();
    expect(v.myMatch).toMatchObject({
      matchId: "m1",
      courtLabel: "Court 2",
      myTeam: "B",
      teammates: ["Ana"],
      opponents: ["Ben", "Dee"],
      checkedIn: false,
      checkinDeadline: T0 + 10 * 60_000 + 120_000,
    });
    const court2 = v.courts.find((c) => c.courtId === "c2")!;
    expect(court2).toMatchObject({ state: "called", includesMe: true, teamB: ["You", "Ana"] });
  });

  it("called and already checked in stays on the call screen until everyone is in", () => {
    const v = deriveQueueView(
      snapshot({
        sessionPlayers: [sp("me", 0, { status: "called" })],
        matches: [{ id: "m1", court_id: "c1", status: "called", called_at: iso(10), started_at: null }],
        matchPlayers: [{ match_id: "m1", player_id: "me", team: "A", checked_in_at: iso(11) }],
      }),
    );
    expect(v.screen).toBe("called");
    expect(v.myMatch?.checkedIn).toBe(true);
  });

  it("on_court: in_progress match shows teams and start time", () => {
    const v = deriveQueueView(
      snapshot({
        sessionPlayers: [sp("me", 0, { status: "on_court", games_played: 2 })],
        matches: [{ id: "m1", court_id: "c1", status: "in_progress", called_at: iso(10), started_at: iso(11) }],
        matchPlayers: [
          { match_id: "m1", player_id: "me", team: "A", checked_in_at: iso(11) },
          { match_id: "m1", player_id: "eli", team: "A", checked_in_at: iso(11) },
          { match_id: "m1", player_id: "fay", team: "B", checked_in_at: iso(11) },
          { match_id: "m1", player_id: "gus", team: "B", checked_in_at: iso(11) },
        ],
      }),
    );
    expect(v.screen).toBe("on_court");
    expect(v.myMatch).toMatchObject({ teammates: ["Eli"], opponents: ["Fay", "Gus"], startedAt: iso(11) });
    expect(v.courts[0]).toMatchObject({ state: "in_progress", since: iso(11) });
    expect(v.gamesToday).toBe(2);
  });

  it("status called with no visible match falls back to waiting (refetch race)", () => {
    const v = deriveQueueView(snapshot({ sessionPlayers: [sp("me", 0, { status: "called" })] }));
    expect(v.screen).toBe("waiting");
    expect(v.position).toBeNull();
  });

  it("break and still-here screens", () => {
    const onBreak = deriveQueueView(
      snapshot({ sessionPlayers: [sp("me", 0, { status: "break", break_started_at: iso(1) })] }),
    );
    expect(onBreak.screen).toBe("break");
    expect(onBreak.breakStartedAt).toBe(iso(1));
    expect(onBreak.stillHereDeadline).toBeNull();

    const prompted = deriveQueueView(
      snapshot({
        sessionPlayers: [sp("me", 0, { status: "break", break_started_at: iso(1), idle_prompted_at: iso(46) })],
      }),
    );
    expect(prompted.screen).toBe("still_here");
    expect(prompted.stillHereDeadline).toBe(T0 + 46 * 60_000 + STILL_HERE_GRACE_MS);
  });

  it("left, kicked, ended and not a member", () => {
    expect(deriveQueueView(snapshot({ sessionPlayers: [sp("me", 0, { status: "left" })] })).screen).toBe("left");
    expect(
      deriveQueueView(snapshot({ sessionPlayers: [sp("me", 0, { status: "left", kicked_at: iso(3) })] })).screen,
    ).toBe("kicked");
    const ended = snapshot();
    ended.session = { ...ended.session, status: "ended" };
    expect(deriveQueueView(ended).screen).toBe("ended");
    expect(deriveQueueView(snapshot({ me: null })).screen).toBe("not_member");
    expect(deriveQueueView(snapshot({ sessionPlayers: [sp("ana", 0)] })).screen).toBe("not_member");
  });

  it("paused session still shows the queue, flagged as paused", () => {
    const s = snapshot();
    s.session = { ...s.session, status: "paused" };
    const v = deriveQueueView(s);
    expect(v.screen).toBe("waiting");
    expect(v.paused).toBe(true);
  });

  it("long queues (8–12 per court): games until play and up to 4 foursomes", () => {
    const many = Array.from({ length: 40 }, (_, i) => sp(`p${String(i).padStart(2, "0")}`, i));
    many[25] = sp("me", 25);
    const v = deriveQueueView(snapshot({ sessionPlayers: many }));
    expect(v.position).toBe(26);
    // Both courts free: 8 go now, 17 still ahead, then 2 courts free per game length.
    expect(v.gamesUntilPlay).toBe(estimateGamesUntilPlay(25, 2, 2));
    expect(v.gamesUntilPlay).toBe(2.3);
    expect(v.upNext).toHaveLength(4);
    expect(v.upNext.every((g) => g.length === 4)).toBe(true);
    expect(v.queueLength).toBe(40);
  });

  it("games until play counts free courts and the courts in play (engine ETA)", () => {
    const onCourt = ["eli", "fay", "gus", "hal"];
    const v = deriveQueueView(
      snapshot({
        sessionPlayers: [
          ...["ana", "ben", "cy", "dee", "p1", "p2"].map((id, i) => sp(id, i)),
          sp("me", 10),
          ...onCourt.map((id) => sp(id, 0, { status: "on_court" })),
        ],
        matches: [{ id: "m1", court_id: "c1", status: "in_progress", called_at: iso(10), started_at: iso(11) }],
        matchPlayers: onCourt.map((id, i) => ({ match_id: "m1", player_id: id, team: i < 2 ? "A" : "B", checked_in_at: iso(11) })),
      }),
    );
    expect(v.freeCourts).toBe(1);
    expect(v.playersAhead).toBe(6);
    // Court 2 takes 4 now; 2 still ahead wait on Court 1 (half a game on average).
    expect(v.gamesUntilPlay).toBe(estimateGamesUntilPlay(6, 1, 1));
    expect(v.gamesUntilPlay).toBe(0.5);
    expect(v.etaMinutes).toBe(estimateWaitMinutes(6, 1, 900, 1));
  });

  it("no active courts: no ETA", () => {
    const v = deriveQueueView(snapshot({ courts: [] }));
    expect(v.etaMinutes).toBeNull();
  });

  it("falls back to defaults for missing names and session name", () => {
    const s = snapshot({ players: [], venue: null });
    s.session = { ...s.session, name: null };
    const v = deriveQueueView(s);
    expect(v.upNext[0][0]).toBe("Player");
    expect(v.sessionName).toBe("Open play");
    expect(v.ratingMode).toBe("internal");
  });
});
