import { describe, expect, it, vi } from "vitest";

import { ApiError, createAdminApi } from "./api";
import { formatClock, formatRating, formatWait } from "./format";
import {
  defaultSessionForm,
  nextCourtLabel,
  sessionColumns,
  sessionCourtRows,
  validateSessionForm,
} from "./setup";
import type { CourtRow } from "./types";

const court = (n: number, over: Partial<CourtRow> = {}): CourtRow => ({
  id: `c${n}`,
  created_at: "",
  venue_id: "v1",
  label: `Court ${n}`,
  sort_order: n,
  default_tag: null,
  active: true,
  ...over,
});

describe("format", () => {
  it("formats clocks and waits", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(492_000)).toBe("8:12");
    expect(formatClock(3_909_000)).toBe("1:05:09");
    expect(formatWait(30_000)).toBe("<1m");
    expect(formatWait(12 * 60_000)).toBe("12m");
    expect(formatWait(65 * 60_000)).toBe("1h 05m");
    expect(formatRating(3.5)).toBe("3.5");
    expect(formatRating(null)).toBe("–");
  });
});

describe("session setup", () => {
  const courts = [court(1, { default_tag: "beginner" }), court(2), court(3, { active: false })];

  it("defaults to every active court, Fair, 120 s check-in and a 45 min break timeout", () => {
    const f = defaultSessionForm(courts, new Date("2026-12-10T12:00:00"));
    expect(f.name).toBe("Thursday Open Play");
    expect(f.activeCourtIds).toEqual(["c1", "c2"]);
    expect(f.courtTags).toEqual({ c1: "beginner", c2: "" });
    expect(f.preset).toBe("fair");
    expect(f.checkinSeconds).toBe(120);
    expect(f.breakTimeoutMinutes).toBe(45);
  });

  it("validates", () => {
    const f = defaultSessionForm(courts);
    expect(validateSessionForm(f, { starting: true })).toBeNull();
    expect(validateSessionForm({ ...f, name: "  " }, { starting: false })).toMatch(/name/);
    expect(validateSessionForm({ ...f, activeCourtIds: [] }, { starting: false })).toBeNull();
    expect(validateSessionForm({ ...f, activeCourtIds: [] }, { starting: true })).toMatch(/court/);
    expect(validateSessionForm({ ...f, checkinSeconds: 5 }, { starting: false })).toMatch(/Check-in/);
    expect(validateSessionForm({ ...f, breakTimeoutMinutes: null }, { starting: true })).toBeNull();
  });

  it("maps the form onto session columns with a preset weight snapshot", () => {
    const f = { ...defaultSessionForm(courts), preset: "social" as const, breakTimeoutMinutes: null };
    const cols = sessionColumns(f);
    expect(cols.preset).toBe("social");
    expect(cols.weights.partner).toBe(6);
    expect(cols.break_timeout_minutes).toBeNull();
  });

  it("writes one session_courts row per active venue court", () => {
    const f = { ...defaultSessionForm(courts), activeCourtIds: ["c2"], courtTags: { c1: "beginner", c2: " " } };
    expect(sessionCourtRows("s1", f, courts)).toEqual([
      { session_id: "s1", court_id: "c1", active: false, tag: "beginner" },
      { session_id: "s1", court_id: "c2", active: true, tag: null },
    ]);
  });

  it("labels an added court after the highest number", () => {
    expect(nextCourtLabel([{ label: "Court 1" }, { label: "Court 6" }])).toEqual({ label: "Court 7", n: 7 });
    expect(nextCourtLabel([])).toEqual({ label: "Court 1", n: 1 });
  });
});

describe("admin api client", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("posts fill with an optional courtId", async () => {
    const f = vi.fn().mockImplementation(async () => ok({ filled: [], skipped: [] }));
    const api = createAdminApi(f);
    await api.fill("s1", "c1");
    await api.fill("s1");
    expect(f.mock.calls[0][0]).toBe("/api/sessions/s1/fill");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ courtId: "c1" });
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({});
  });

  it("posts a manual assignment with both teams", async () => {
    const f = vi.fn().mockResolvedValue(ok({ matchId: "m1" }));
    const res = await createAdminApi(f).assign("s1", "c1", ["a", "b"], ["c", "d"]);
    expect(res.matchId).toBe("m1");
    expect(f.mock.calls[0][0]).toBe("/api/sessions/s1/assign");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ courtId: "c1", teamA: ["a", "b"], teamB: ["c", "d"] });
  });

  it("gets a preview for one court", async () => {
    const f = vi.fn().mockResolvedValue(ok({ pick: null }));
    await createAdminApi(f).preview("s1", "c 1");
    expect(f.mock.calls[0][0]).toBe("/api/sessions/s1/fill-preview?courtId=c%201");
    expect(f.mock.calls[0][1].method).toBe("GET");
  });

  it("throws the route's { error } message with its status", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Rosa is not ready" }), { status: 409 }));
    const err = await createAdminApi(f)
      .assign("s1", "c1", ["a", "b"], ["c", "d"])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe("Rosa is not ready");
    expect((err as ApiError).status).toBe(409);
  });

  it("explains a missing route", async () => {
    const f = vi.fn().mockResolvedValue(new Response("<html>", { status: 404 }));
    await expect(createAdminApi(f).tick("s1")).rejects.toThrow(/isn.t available yet/);
  });
});

describe("describeAudit", () => {
  const names = new Map([
    ["a", "Ana"],
    ["b", "Ben"],
    ["c", "Cy"],
    ["d", "Dee"],
  ]);

  it("describes an assignment with both teams", async () => {
    const { describeAudit } = await import("./audit");
    const d = describeAudit(
      {
        action: "assign",
        payload: {
          source: "manual",
          picks: [
            { player_id: "a", team: "A" },
            { player_id: "b", team: "A" },
            { player_id: "c", team: "B" },
            { player_id: "d", team: "B" },
          ],
        },
      },
      names,
    );
    expect(d).toEqual({ label: "Court assigned", details: "Ana + Ben vs Cy + Dee · manual" });
  });

  it("describes substitutes, kicks and unknown actions", async () => {
    const { describeAudit } = await import("./audit");
    expect(describeAudit({ action: "substitute", payload: { out: "a", in: "b", out_status: "break" } }, names).details).toBe(
      "Ana off, Ben on (break)",
    );
    expect(describeAudit({ action: "kick", payload: { player_id: "zz" } }, names).details).toBe("a player");
    expect(describeAudit({ action: "something_new", payload: {} }, names).label).toBe("something new");
  });
});
