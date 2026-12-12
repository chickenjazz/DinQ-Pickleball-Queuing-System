import { describe, expect, it } from "vitest";

import {
  callingCourts,
  callingNames,
  courtTimer,
  elapsedSince,
  filterByName,
  filterUnits,
  formatElapsed,
  joinHref,
  queueUnits,
  secondsUntil,
  teamPlayers,
  unitLabel,
  upNextGroups,
  upNextUnits,
  walkInsFirst,
} from "./helpers";
import type { BoardCourt, BoardMatch, BoardQueueEntry } from "./types";

const T0 = Date.parse("2026-12-11T19:00:00Z");
const iso = (offsetSec: number) => new Date(T0 + offsetSec * 1000).toISOString();

function q(name: string, pos: number, opts: Partial<BoardQueueEntry> = {}): BoardQueueEntry {
  return {
    position: pos,
    display_name: name,
    is_walk_in: false,
    in_stack: false,
    waiting_since: iso(pos),
    ...opts,
  };
}

function st(name: string, pos: number, key: string, size: 2 | 4, wait = iso(100)): BoardQueueEntry {
  return q(name, pos, { in_stack: true, stack_key: key, stack_size: size, waiting_since: wait });
}

function match(over: Partial<BoardMatch> = {}): BoardMatch {
  return {
    match_id: "m1",
    status: "called",
    called_at: iso(0),
    started_at: null,
    checkin_deadline: iso(120),
    has_walk_in: false,
    players: [
      { display_name: "Ana", is_walk_in: false, team: "A", checked_in: false },
      { display_name: "Ben", is_walk_in: true, team: "A", checked_in: false },
      { display_name: "Cy", is_walk_in: false, team: "B", checked_in: false },
      { display_name: "Dee", is_walk_in: false, team: "B", checked_in: false },
    ],
    ...over,
  };
}

function court(label: string, m: BoardMatch | null): BoardCourt {
  return { court_id: label, label, sort_order: 0, tag: null, match: m };
}

describe("formatElapsed", () => {
  it("formats m:ss under an hour", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(45_000)).toBe("0:45");
    expect(formatElapsed(8 * 60_000 + 12_000)).toBe("8:12");
    expect(formatElapsed(59 * 60_000 + 59_999)).toBe("59:59");
  });
  it("formats h:mm:ss above an hour", () => {
    expect(formatElapsed(3_600_000)).toBe("1:00:00");
    expect(formatElapsed(3_600_000 + 5 * 60_000 + 7_000)).toBe("1:05:07");
  });
  it("clamps negative and invalid input", () => {
    expect(formatElapsed(-5000)).toBe("0:00");
    expect(formatElapsed(Number.NaN)).toBe("0:00");
  });
});

describe("elapsedSince / secondsUntil / courtTimer", () => {
  it("measures from an ISO timestamp", () => {
    expect(elapsedSince(iso(0), T0 + 220_000)).toBe("3:40");
    expect(elapsedSince(null, T0)).toBe("0:00");
    expect(elapsedSince("nope", T0)).toBe("0:00");
  });
  it("counts down to a deadline, never negative", () => {
    expect(secondsUntil(iso(120), T0 + 18_500)).toBe(102);
    expect(secondsUntil(iso(120), T0 + 500_000)).toBe(0);
  });
  it("uses started_at while playing and called_at while calling", () => {
    expect(courtTimer(null, T0)).toBeNull();
    expect(courtTimer(match(), T0 + 30_000)).toBe("0:30");
    expect(courtTimer(match({ status: "in_progress", started_at: iso(60) }), T0 + 120_000)).toBe("1:00");
  });
});

describe("queueUnits / upNextGroups", () => {
  it("groups solo players into foursomes in queue order", () => {
    const queue = ["A", "B", "C", "D", "E", "F", "G", "H", "I"].map((n, i) => q(n, i + 1));
    const groups = upNextGroups(queue);
    expect(groups.map((g) => g.map((p) => p.display_name))).toEqual([
      ["A", "B", "C", "D"],
      ["E", "F", "G", "H"],
    ]);
  });

  it("sorts by position even if the input is unordered", () => {
    const queue = [q("D", 4), q("A", 1), q("C", 3), q("B", 2)];
    expect(upNextGroups(queue, 1)[0].map((p) => p.display_name)).toEqual(["A", "B", "C", "D"]);
  });

  it("groups stack members by stack_key into one unit", () => {
    const queue = [q("A", 1), st("S1", 2, "k1", 2), st("S2", 3, "k1", 2), q("B", 4)];
    const units = queueUnits(queue);
    expect(units.map((u) => u.members.map((m) => m.display_name))).toEqual([["A"], ["S1", "S2"], ["B"]]);
    expect(units[1]).toMatchObject({ isStack: true, stackKey: "k1", stackSize: 2, position: 2 });
    expect(units[0]).toMatchObject({ isStack: false, stackKey: null, stackSize: null });
    expect(unitLabel(units[1])).toBe("S1 + S2");
  });

  it("groups by key even when members aren't adjacent or timestamps differ", () => {
    const queue = [st("P1", 1, "k1", 2, iso(1)), q("A", 2), st("P2", 3, "k1", 2, iso(9))];
    const units = queueUnits(queue);
    expect(units.map((u) => u.members.map((m) => m.display_name))).toEqual([["P1", "P2"], ["A"]]);
    expect(units[0].position).toBe(1);
  });

  it("does not merge two stacks that share a unit wait (old heuristic's failure)", () => {
    const w = iso(5);
    const queue = [st("S1", 1, "k1", 2, w), st("S2", 2, "k1", 2, w), st("T1", 3, "k2", 2, w), st("T2", 4, "k2", 2, w)];
    expect(queueUnits(queue).map((u) => u.members.map((m) => m.display_name))).toEqual([
      ["S1", "S2"],
      ["T1", "T2"],
    ]);
  });

  it("a member flagged in_stack without a key (older payload) stays a solo unit", () => {
    const queue = [q("A", 1, { in_stack: true }), q("B", 2, { in_stack: true })];
    expect(queueUnits(queue).map((u) => u.isStack)).toEqual([false, false]);
  });

  it("a group of 4 is a whole foursome and is never split (first fit)", () => {
    const stack = ["S1", "S2", "S3", "S4"].map((n, i) => st(n, 3 + i, "g", 4));
    const queue = [q("A", 1), q("B", 2), ...stack, q("C", 7), q("D", 8)];
    expect(upNextGroups(queue).map((g) => g.map((p) => p.display_name))).toEqual([
      ["A", "B", "C", "D"],
      ["S1", "S2", "S3", "S4"],
    ]);
    const units = upNextUnits(queue);
    expect(units[1]).toHaveLength(1);
    expect(units[1][0]).toMatchObject({ isStack: true, stackSize: 4 });
  });

  it("keeps a pair together", () => {
    const queue = [q("A", 1), q("B", 2), q("C", 3), st("P1", 4, "p", 2), st("P2", 5, "p", 2), q("D", 6), q("E", 7)];
    // The pair doesn't fit after A B C, so D fills the first foursome; the second
    // (P1 P2 E) is incomplete and not shown.
    expect(upNextGroups(queue).map((g) => g.map((p) => p.display_name))).toEqual([["A", "B", "C", "D"]]);
    queue.push(q("F", 8));
    expect(upNextGroups(queue)[1].map((p) => p.display_name)).toEqual(["P1", "P2", "E", "F"]);
    expect(upNextUnits(queue)[1].map(unitLabel)).toEqual(["P1 + P2", "E", "F"]);
  });

  it("two pairs make a foursome", () => {
    const queue = [st("S1", 1, "a", 2), st("S2", 2, "a", 2), st("T1", 3, "b", 2), st("T2", 4, "b", 2)];
    expect(upNextUnits(queue)[0].map(unitLabel)).toEqual(["S1 + S2", "T1 + T2"]);
  });

  it("filterUnits keeps a whole stack when any member matches", () => {
    const units = queueUnits([q("Ana", 1), st("Ben", 2, "k", 2), st("Cy", 3, "k", 2)]);
    expect(filterUnits(units, "cy").map(unitLabel)).toEqual(["Ben + Cy"]);
    expect(filterUnits(units, " ")).toHaveLength(2);
  });

  it("returns nothing for a short or empty queue", () => {
    expect(upNextGroups([])).toEqual([]);
    expect(upNextGroups([q("A", 1), q("B", 2), q("C", 3)])).toEqual([]);
  });
});

describe("walk-in ordering", () => {
  it("walkInsFirst is stable", () => {
    const players = [
      { display_name: "a", is_walk_in: false },
      { display_name: "b", is_walk_in: true },
      { display_name: "c", is_walk_in: false },
      { display_name: "d", is_walk_in: true },
    ];
    expect(walkInsFirst(players).map((p) => p.display_name)).toEqual(["b", "d", "a", "c"]);
  });

  it("puts walk-ins first within a team only while calling", () => {
    expect(teamPlayers(match(), "A").map((p) => p.display_name)).toEqual(["Ben", "Ana"]);
    expect(teamPlayers(match({ status: "in_progress" }), "A").map((p) => p.display_name)).toEqual(["Ana", "Ben"]);
    expect(teamPlayers(match(), "B").map((p) => p.display_name)).toEqual(["Cy", "Dee"]);
  });

  it("callingNames lists walk-ins first across both teams", () => {
    const m = match({
      players: [
        { display_name: "Ana", is_walk_in: false, team: "A", checked_in: false },
        { display_name: "Ben", is_walk_in: false, team: "A", checked_in: false },
        { display_name: "Cy", is_walk_in: false, team: "B", checked_in: false },
        { display_name: "Dee", is_walk_in: true, team: "B", checked_in: false },
      ],
    });
    expect(callingNames(m).map((p) => p.display_name)).toEqual(["Dee", "Ana", "Ben", "Cy"]);
  });

  it("orders calling courts with walk-ins first, then court order", () => {
    const courts = [
      court("1", match({ has_walk_in: false })),
      court("2", match({ status: "in_progress" })),
      court("3", match({ has_walk_in: true })),
      court("4", null),
    ];
    expect(callingCourts(courts).map((c) => c.label)).toEqual(["3", "1"]);
  });
});

describe("filterByName / joinHref", () => {
  const items = [{ display_name: "José" }, { display_name: "Jess" }, { display_name: "Ana" }];
  it("filters case- and accent-insensitively", () => {
    expect(filterByName(items, "jos").map((i) => i.display_name)).toEqual(["José"]);
    expect(filterByName(items, "  JE ").map((i) => i.display_name)).toEqual(["Jess"]);
    expect(filterByName(items, "")).toHaveLength(3);
  });
  it("builds the join link only when there is a token", () => {
    expect(joinHref(null)).toBeNull();
    expect(joinHref("  ")).toBeNull();
    expect(joinHref("abc_-1")).toBe("/j/abc_-1");
    expect(joinHref("abc", true)).toBe("/j/abc?claim=1");
  });
});
