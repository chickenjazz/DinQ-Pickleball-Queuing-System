import { describe, expect, it } from "vitest";

import { formatClock, formatElapsedMinutes, formatEta, friendlyError, teamLabel } from "./format";
import { levelDescription, parseDupr, snapSelfRating } from "./levels";

describe("levels", () => {
  it("snaps self-ratings to 0.5 steps within 2.0–5.0", () => {
    expect(snapSelfRating(3.24)).toBe(3.0);
    expect(snapSelfRating(3.26)).toBe(3.5);
    expect(snapSelfRating(1)).toBe(2.0);
    expect(snapSelfRating(9)).toBe(5.0);
    expect(snapSelfRating(Number.NaN)).toBe(3.0);
  });

  it("has a description for every step", () => {
    for (let r = 2; r <= 5; r += 0.5) expect(levelDescription(r)).not.toBe("");
    expect(levelDescription(3.5)).toBe("Consistent dinks, can sustain rallies");
  });

  it("parses DUPR ratings 2.000–8.000 with up to 3 decimals", () => {
    expect(parseDupr("3.742")).toBe(3.742);
    expect(parseDupr(" 4,25 ")).toBe(4.25);
    expect(parseDupr("2")).toBe(2);
    expect(parseDupr("8.000")).toBe(8);
    expect(parseDupr("1.999")).toBeNull();
    expect(parseDupr("8.001")).toBeNull();
    expect(parseDupr("3.7421")).toBeNull();
    expect(parseDupr("abc")).toBeNull();
    expect(parseDupr("")).toBeNull();
  });
});

describe("format", () => {
  it("formats clocks", () => {
    expect(formatClock(102_000)).toBe("1:42");
    expect(formatClock(-5)).toBe("0:00");
    expect(formatClock(3_725_000)).toBe("1:02:05");
  });

  it("formats elapsed minutes and ETA", () => {
    const now = Date.parse("2026-12-11T18:08:30Z");
    expect(formatElapsedMinutes("2026-12-11T18:00:00Z", now)).toBe("8m");
    expect(formatElapsedMinutes(null, now)).toBe("");
    expect(formatEta(null)).toBe("Waiting for courts");
    expect(formatEta(0, 0)).toBe("Next game · up any minute");
    expect(formatEta(1, 0.1)).toBe("Next game · up any minute");
    expect(formatEta(25, 2)).toBe("~2 games · ~25 min");
    expect(formatEta(8, 0.5)).toBe("~0.5 games · ~8 min");
    expect(formatEta(6)).toBe("~6 min");
  });

  it("joins team names", () => {
    expect(teamLabel(["You", "Ben"])).toBe("You + Ben");
    expect(teamLabel([])).toBe("—");
  });

  it("maps database errors to player-facing text", () => {
    expect(friendlyError("invalid or expired join token")).toMatch(/Ask the organizer for the current code/);
    expect(friendlyError("session is not open for joining")).toBe("This session has ended.");
    expect(friendlyError("you were removed from this session")).toMatch(/removed you/);
    expect(friendlyError("too many claim attempts; wait a minute")).toMatch(/Wait a minute/);
    expect(friendlyError(undefined)).toBe("Something went wrong. Try again.");
    expect(friendlyError("weird thing")).toBe("weird thing");
  });
});
