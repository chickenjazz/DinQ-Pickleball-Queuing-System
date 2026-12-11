import { describe, expect, it } from "vitest";

import {
  callingCourts,
  callingNames,
  courtTimer,
  elapsedSince,
  filterByName,
  formatElapsed,
  joinHref,
  queueUnits,
  secondsUntil,
  teamPlayers,
  upNextGroups,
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

  it("treats consecutive stack members with the same unit wait as one unit", () => {
    const w = iso(2);
    const queue = [q("A", 1), q("S1", 2, { in_stack: true, waiting_since: w }), q("S2", 3, { in_stack: true, waiting_since: w }), q("B", 4)];
    const units = queueUnits(queue);
    expect(units.map((u) => u.members.map((m) => m.display_name))).toEqual([["A"], ["S1", "S2"], ["B"]]);
    expect(units[1].isStack).toBe(true);
  });

  it("never splits a stack across foursomes (first fit)", () => {
    const w = iso(3);
    const stack = ["S1", "S2", "S3", "S4"].map((n, i) => q(n, 3 + i, { in_stack: true, waiting_since: w }));
    const queue = [q("A", 1), q("B", 2), ...stack, q("C", 7), q("D", 8)];
    expect(upNextGroups(queue).map((g) => g.map((p) => p.display_name))).toEqual([
      ["A", "B", "C", "D"],
      ["S1", "S2", "S3", "S4"],
    ]);
  });

  it("keeps a pair together", () => {
    const w = iso(4);
    const queue = [q("A", 1), q("B", 2), q("C", 3), q("P1", 4, { in_stack: true, waiting_since: w }), q("P2", 5, { in_stack: true, waiting_since: w }), q("D", 6), q("E", 7)];
    // The pair doesn't fit after A B C, so D fills the first foursome; the second
    // (P1 P2 E) is incomplete and not shown.
    expect(upNextGroups(queue).map((g) => g.map((p) => p.display_name))).toEqual([["A", "B", "C", "D"]]);
    queue.push(q("F", 8));
    expect(upNextGroups(queue)[1].map((p) => p.display_name)).toEqual(["P1", "P2", "E", "F"]);
  });

  it("separates two adjacent stacks with different unit waits", () => {
    const queue = [
      q("S1", 1, { in_stack: true, waiting_since: iso(1) }),
      q("S2", 2, { in_stack: true, waiting_since: iso(1) }),
      q("T1", 3, { in_stack: true, waiting_since: iso(3) }),
      q("T2", 4, { in_stack: true, waiting_since: iso(3) }),
    ];
    expect(queueUnits(queue)).toHaveLength(2);
    expect(upNextGroups(queue)[0].map((p) => p.display_name)).toEqual(["S1", "S2", "T1", "T2"]);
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
