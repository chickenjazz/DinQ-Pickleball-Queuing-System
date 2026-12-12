import { describe, expect, it, vi } from "vitest";

import { PRESETS } from "@/lib/matchmaking";

import { createAdminApi } from "./api";
import { isMissing } from "./data";
import { clearPin, isValidPin, kioskPinKey, pinSetupError, readPin, savePin } from "./kiosk";
import { defaultSessionForm, formFromSession, selectPreset, sessionColumns, setWeight, weightsFor } from "./setup";
import type { CourtRow, SessionWithP2 } from "./types";

const courts = [{ id: "c1", label: "Court 1", active: true, default_tag: null } as CourtRow];

describe("custom preset", () => {
  it("starts the sliders from the selected preset and saves them as custom", () => {
    const f = selectPreset(selectPreset(defaultSessionForm(courts), "balanced"), "custom");
    expect(f.preset).toBe("custom");
    expect(f.weights).toEqual(PRESETS.balanced);
    const g = setWeight(f, "partner", 7.3);
    expect(g.weights.partner).toBe(7.5); // 0.5 steps
    expect(setWeight(f, "wait", 99).weights.wait).toBe(10);
    expect(setWeight(f, "wait", -3).weights.wait).toBe(0);
    const cols = sessionColumns(g);
    expect(cols.preset).toBe("custom");
    expect(cols.weights).toEqual({ ...PRESETS.balanced, partner: 7.5 });
  });

  it("moving a slider switches to custom; picking a named preset resets the weights", () => {
    const f = setWeight(defaultSessionForm(courts), "balance", 5);
    expect(f.preset).toBe("custom");
    const social = selectPreset(f, "social");
    expect(social.weights).toEqual(PRESETS.social);
    expect(sessionColumns(social).weights).toEqual(PRESETS.social);
  });

  it("reads custom weights back from a session, filling gaps from Fair and clamping", () => {
    const s = { preset: "custom", weights: { wait: 12, partner: 4 }, checkin_seconds: 120 } as unknown as SessionWithP2;
    const f = formFromSession({ ...s, name: "x", break_timeout_minutes: 45 } as SessionWithP2, courts, []);
    expect(f.preset).toBe("custom");
    expect(f.weights).toEqual({ ...PRESETS.fair, wait: 10, partner: 4 });
    expect(weightsFor("fair")).toEqual(PRESETS.fair);
  });
});

describe("auto-fill setting", () => {
  it("defaults on, round-trips through session columns", () => {
    const f = defaultSessionForm(courts);
    expect(f.autoFill).toBe(true);
    expect(sessionColumns({ ...f, autoFill: false }).auto_fill).toBe(false);
    const s = { preset: "fair", weights: {}, auto_fill: false, name: "x", checkin_seconds: 120 } as unknown as SessionWithP2;
    expect(formFromSession(s, courts, []).autoFill).toBe(false);
    expect(formFromSession({ ...s, auto_fill: undefined }, courts, []).autoFill).toBe(true);
  });
});

describe("shuffle", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it("asks fill-preview for the N-th pick and commits the same N", async () => {
    const f = vi.fn().mockImplementation(async () => ok({ pick: null, filled: [], skipped: [] }));
    const api = createAdminApi(f);
    await api.preview("s1", "c1", 2);
    await api.preview("s1", "c1", 0);
    await api.fill("s1", "c1", 2);
    await api.fill("s1", "c1", 0);
    expect(f.mock.calls[0][0]).toBe("/api/sessions/s1/fill-preview?courtId=c1&shuffle=2");
    expect(f.mock.calls[1][0]).toBe("/api/sessions/s1/fill-preview?courtId=c1");
    expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({ courtId: "c1", shuffle: 2 });
    expect(JSON.parse(f.mock.calls[3][1].body)).toEqual({ courtId: "c1" });
  });
});

describe("kiosk PIN", () => {
  it("validates 4-digit PINs and the repeat", () => {
    expect(isValidPin("1234")).toBe(true);
    expect(isValidPin("123")).toBe(false);
    expect(isValidPin("12a4")).toBe(false);
    expect(pinSetupError("12", "12")).toMatch(/4 digits/);
    expect(pinSetupError("1234", "1243")).toMatch(/match/);
    expect(pinSetupError("1234", "1234")).toBeNull();
  });

  it("keeps the PIN per session in storage", () => {
    const m = new Map<string, string>();
    const storage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    expect(readPin(storage, "s1")).toBeNull();
    savePin(storage, "s1", "4321");
    expect(m.get(kioskPinKey("s1"))).toBe("4321");
    expect(readPin(storage, "s1")).toBe("4321");
    expect(readPin(storage, "s2")).toBeNull();
    clearPin(storage, "s1");
    expect(readPin(storage, "s1")).toBeNull();
    // Broken storage never throws.
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readPin(broken, "s1")).toBeNull();
    expect(() => savePin(broken, "s1", "1111")).not.toThrow();
  });
});

describe("isMissing", () => {
  it("recognises PostgREST missing function / column errors", () => {
    expect(isMissing({ code: "PGRST202", message: "Could not find the function public.staff_stack_requests(session)" })).toBe(true);
    expect(isMissing({ code: "PGRST204", message: "Could not find the 'auto_fill' column of 'sessions'" }, "auto_fill")).toBe(true);
    expect(isMissing({ code: "PGRST204", message: "Could not find the 'auto_fill' column" }, "weights")).toBe(false);
    expect(isMissing({ code: "42501", message: "staff only" })).toBe(false);
    expect(isMissing(null)).toBe(false);
  });
});
