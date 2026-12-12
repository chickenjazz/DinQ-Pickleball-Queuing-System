import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/supabase/database.types";
import { epochMs } from "../../lib/time";

/**
 * Phase-1 loop across the four apps, against real routes and the local Supabase
 * stack (no page.route mocks): organizer console, 9 player phones + 1 walk-in,
 * the TV board.
 *
 *   PORT=3005 npx playwright test tests/e2e/loop.spec.ts
 *
 * Every page gets a timer gate: setInterval(fn, 15000) is captured instead of
 * scheduled. That switches off the 15 s polling fallback of useSessionChannel on
 * every screen, so each update asserted here arrived over realtime, and it holds
 * the console's 15 s /tick loop until the test fires it (the real callback, which
 * POSTs the real /tick) so the organizer's manual Fill isn't raced by auto-fill.
 */

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const file = path.join(process.cwd(), ".env.local");
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
      if (m) env[m[1]] = m[2];
    }
  }
  return { ...env, ...(process.env as Record<string, string>) };
}

const env = loadEnv();
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const REALTIME_MS = 5_000; // well under the (gated) 15 s poll

test.skip(!SUPABASE_URL || !SERVICE_KEY, "Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (.env.local)");

type Admin = SupabaseClient<Database>;
const stamp = Date.now().toString(36);
const EMAIL = `loop-e2e-${stamp}@example.com`;
const WALK_IN = "Walt";
const PHONES = ["Ana", "Ben", "Cara", "Dan", "Eve", "Finn", "Gia", "Hugo", "Ivy"];

let admin: Admin;
let sessionId: string | null = null;

test.beforeAll(async () => {
  admin = createClient<Database>(SUPABASE_URL!, SERVICE_KEY!, { auth: { persistSession: false } });
  const { data: u, error: ue } = await admin.auth.admin.createUser({ email: EMAIL, email_confirm: true });
  if (ue) throw ue;
  const { data: v, error: ve } = await admin.from("venues").insert({ name: `loop-e2e ${stamp}` }).select("id").single();
  if (ve) throw ve;
  const { error: se } = await admin.from("venue_staff").insert({ venue_id: v.id, user_id: u.user!.id, role: "owner" });
  if (se) throw se;
});

test.afterAll(async () => {
  if (sessionId) await admin.from("sessions").update({ status: "ended" }).eq("id", sessionId);
});

/** Capture 15 s intervals; window.__fireGated() runs the live ones once. */
function gateScript() {
  const w = window as unknown as {
    __gated: Map<number, { fn: (...a: unknown[]) => void; args: unknown[] }>;
    __fireGated: () => number;
  };
  const realSet = window.setInterval.bind(window);
  const realClear = window.clearInterval.bind(window);
  w.__gated = new Map();
  window.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if (ms === 15_000) {
      const id = realSet(() => undefined, 2 ** 30);
      w.__gated.set(id, { fn, args });
      return id;
    }
    return realSet(fn, ms, ...args);
  }) as typeof window.setInterval;
  window.clearInterval = ((id?: number) => {
    if (id !== undefined) w.__gated.delete(id);
    realClear(id);
  }) as typeof window.clearInterval;
  w.__fireGated = () => {
    for (const g of w.__gated.values()) g.fn(...g.args);
    return w.__gated.size;
  };
}

async function newContext(browser: Browser, baseURL: string, opts: Parameters<Browser["newContext"]>[0] = {}) {
  const ctx = await browser.newContext({ baseURL, ...opts });
  await ctx.addInitScript(gateScript);
  return ctx;
}

async function signInStaff(page: Page, next: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  if (error) throw error;
  await page.goto(`/admin/auth/confirm?token_hash=${data.properties.hashed_token}&type=magiclink&next=${encodeURIComponent(next)}`);
}

// --- DB truth (service role) --------------------------------------------------
async function roster() {
  const { data, error } = await admin
    .from("session_players")
    .select("player_id, status, wait_since, players(display_name)")
    .eq("session_id", sessionId!);
  if (error) throw error;
  return data.map((r) => ({ id: r.player_id, status: r.status, wait: r.wait_since, name: r.players!.display_name }));
}

async function activeMatches() {
  const { data, error } = await admin
    .from("matches")
    .select("id, court_id, status, courts(label), match_players(player_id, team, players(display_name))")
    .eq("session_id", sessionId!)
    .in("status", ["called", "in_progress"]);
  if (error) throw error;
  return data.map((m) => ({
    id: m.id,
    court: m.courts!.label,
    status: m.status,
    names: m.match_players.map((mp) => mp.players!.display_name),
  }));
}

/** Ready players in queue order: wait_since, then player id (queue_head's order). */
async function queueOrder(): Promise<string[]> {
  const busy = new Set((await activeMatches()).flatMap((m) => m.names));
  return (await roster())
    .filter((r) => r.status === "ready" && !busy.has(r.name))
    .sort((a, b) => epochMs(a.wait) - epochMs(b.wait) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => r.name);
}

/** Invariant: nobody is in two active matches, and nobody on court is also queued. */
async function assertNoDoubleBooking() {
  const matches = await activeMatches();
  const names = matches.flatMap((m) => m.names);
  expect(new Set(names).size, `double-booked: ${names.join(",")}`).toBe(names.length);
  for (const m of matches) expect(m.names).toHaveLength(4);
  const queued = new Set(await queueOrder());
  for (const n of names) expect(queued.has(n)).toBe(false);
}

test("phase-1 loop: console, phones and TV over realtime", async ({ browser }, info) => {
  test.setTimeout(300_000);
  const baseURL = info.project.use.baseURL!;
  const timings: Record<string, number> = {};

  // --- Organizer creates the session in the console ---------------------------
  const staffCtx = await newContext(browser, baseURL, { viewport: { width: 1366, height: 900 } });
  const con = await staffCtx.newPage();
  await signInStaff(con, "/admin");
  await con.getByRole("link", { name: "+ New session" }).click();
  await con.getByLabel("Session name").fill(`Loop ${stamp}`);
  await con.getByRole("button", { name: "+ Add court" }).click();
  await expect(con.getByRole("button", { name: /Court 1/ })).toHaveAttribute("aria-pressed", "true");
  await con.getByRole("button", { name: "+ Add court" }).click();
  await expect(con.getByRole("button", { name: /Court 2/ })).toHaveAttribute("aria-pressed", "true");
  await con.getByRole("button", { name: "Start session" }).click();
  await con.waitForURL(/\/admin\/sessions\/[0-9a-f-]{36}$/);
  sessionId = con.url().split("/").pop()!;
  const court1 = con.getByTestId("court-Court 1");
  const court2 = con.getByTestId("court-Court 2");
  await expect(court1).toHaveAttribute("data-state", "empty");
  await expect(court2).toHaveAttribute("data-state", "empty");

  // --- TV (signed in as staff) shows the real join QR from POST /qr ------------
  const tvCtx = await newContext(browser, baseURL, { viewport: { width: 1920, height: 1080 } });
  const tv = await tvCtx.newPage();
  await signInStaff(tv, `/display/${sessionId}`);
  await tv.waitForURL(new RegExp(`/display/${sessionId}`));
  const qr = tv.locator("[data-join-url]");
  await expect(qr).toBeVisible({ timeout: 20_000 });
  const joinUrl = (await qr.getAttribute("data-join-url"))!;
  expect(joinUrl).toMatch(new RegExp(`^${baseURL}/j/[A-Za-z0-9_-]+$`));
  const tvCourt = (label: string) => tv.locator(`[data-testid=court][data-court-label="${label}"]`);

  // --- Walk-in first (so they anchor court 1), then 8 phones, then a 9th --------
  await con.getByRole("button", { name: "+ Walk-in" }).click();
  await con.getByRole("dialog").getByLabel("Name", { exact: true }).fill(WALK_IN);
  await con.getByRole("button", { name: "Add to queue" }).click();
  await expect(con.getByTestId("claim-code-panel")).toContainText(`${WALK_IN} is #1 in line`);
  await con.getByRole("button", { name: "Done" }).click();

  const phones = new Map<string, Page>();
  const phoneCtxs: BrowserContext[] = [];
  const join = async (name: string) => {
    const ctx = await newContext(browser, baseURL, { ...devices["Pixel 7"] });
    phoneCtxs.push(ctx);
    const p = await ctx.newPage();
    await p.goto(joinUrl);
    await expect(p.getByRole("heading", { name: "Join the queue" })).toBeVisible({ timeout: 30_000 });
    await p.getByPlaceholder("Nickname").fill(name);
    await p.getByRole("button", { name: "JOIN THE QUEUE" }).click();
    await p.waitForURL(/\/s\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await expect(p.getByTestId("position")).toBeVisible({ timeout: 15_000 });
    phones.set(name, p);
  };
  await Promise.all(PHONES.slice(0, 8).map(join));
  await con.waitForTimeout(5_000); // the 9th joins clearly later (see the break check)
  await join(PHONES[8]);

  /** Phone, console and TV all show the DB queue order. */
  const assertPositionsAgree = async () => {
    const order = await queueOrder();
    await expect(con.getByTestId("queue-row").locator("span.font-medium")).toHaveText(order, { timeout: REALTIME_MS });
    await expect(tv.getByTestId("waiting-count")).toHaveText(`${order.length} waiting`, { timeout: REALTIME_MS });
    // The TV lists complete foursomes only (up to 3), in queue order.
    const shown = Math.min(12, Math.floor(order.length / 4) * 4);
    await expect(tv.getByTestId("up-next-name")).toHaveText(order.slice(0, shown), { timeout: REALTIME_MS });
    for (const [i, name] of order.entries()) {
      const p = phones.get(name);
      if (p) await expect(p.getByTestId("position"), `${name}'s phone`).toHaveText(`#${i + 1}`, { timeout: REALTIME_MS });
    }
    return order;
  };

  const order0 = await assertPositionsAgree();
  expect(order0).toHaveLength(10);
  expect(order0[0]).toBe(WALK_IN);

  // --- Break and return keeps the place ----------------------------------------
  // The 9th position: its successor joined 5 s later, longer than this break.
  const breaker = order0[8];
  const behind = order0[9];
  const bp = phones.get(breaker)!;
  await bp.getByRole("button", { name: "⏸ Break" }).click();
  await expect(bp.getByText("On break", { exact: true })).toBeVisible();
  await expect(phones.get(behind)!.getByTestId("position")).toHaveText("#9", { timeout: REALTIME_MS });
  await expect(tv.getByText("1 on break")).toBeVisible({ timeout: REALTIME_MS });
  await bp.getByRole("button", { name: "I'm back" }).click();
  await expect(bp.getByTestId("position")).toHaveText("#9", { timeout: REALTIME_MS });
  expect(await assertPositionsAgree()).toEqual(order0);

  // --- Organizer: Fill court → preview → Accept on court 1 ---------------------
  await court1.getByRole("button", { name: "Fill court" }).click();
  await expect(con.getByTestId("fill-preview")).toBeVisible();
  const fillRes = con.waitForResponse((r) => r.url().endsWith(`/api/sessions/${sessionId}/fill`) && r.request().method() === "POST");
  const t0 = Date.now();
  await con.getByRole("button", { name: "Accept" }).click();
  expect((await fillRes).status()).toBe(200);

  const m1 = (await activeMatches()).find((m) => m.court === "Court 1")!;
  expect(m1.names).toContain(WALK_IN);
  const court1Phones = m1.names.filter((n) => n !== WALK_IN);
  await Promise.all(
    court1Phones.map(async (n) => {
      await expect(phones.get(n)!.getByText("YOU'RE UP!")).toBeVisible({ timeout: REALTIME_MS });
      timings[`accept→court call (${n})`] = (Date.now() - t0) / 1000;
    }),
  );
  await expect(tvCourt("Court 1")).toHaveAttribute("data-state", "calling", { timeout: REALTIME_MS });
  for (const n of m1.names) await expect(tvCourt("Court 1")).toContainText(n);
  await expect(court1).toHaveAttribute("data-state", "calling");
  for (const n of order0.filter((x) => !m1.names.includes(x))) {
    if (phones.has(n)) await expect(phones.get(n)!.getByText("YOU'RE UP!")).toHaveCount(0);
  }
  await assertNoDoubleBooking();
  await assertPositionsAgree();

  // --- The console's 15 s /tick loop auto-fills court 2 -------------------------
  const tickRes = con.waitForResponse((r) => r.url().endsWith(`/api/sessions/${sessionId}/tick`));
  expect(await con.evaluate(() => (window as unknown as { __fireGated: () => number }).__fireGated())).toBeGreaterThan(0);
  const tick = await tickRes;
  expect(tick.status()).toBe(200);
  expect(((await tick.json()) as { filled: unknown[] }).filled).toHaveLength(1);
  const m2 = (await activeMatches()).find((m) => m.court === "Court 2")!;
  for (const n of m2.names) await expect(phones.get(n)!.getByText("YOU'RE UP!")).toBeVisible({ timeout: REALTIME_MS });
  await expect(court2).toHaveAttribute("data-state", "calling", { timeout: REALTIME_MS });
  await expect(tvCourt("Court 2")).toHaveAttribute("data-state", "calling", { timeout: REALTIME_MS });
  await assertNoDoubleBooking();
  await assertPositionsAgree();

  // --- Court 1 checks in: 3 phones + the organizer for the walk-in → IN PLAY -----
  await expect(court1.getByRole("status")).toContainText(`Call out: ${WALK_IN}`);
  for (const n of court1Phones) await phones.get(n)!.getByRole("button", { name: "I'M HERE ✓" }).click();
  await court1.getByRole("button", { name: `Check in ${WALK_IN}` }).click();
  await expect(court1).toHaveAttribute("data-state", "in_play", { timeout: REALTIME_MS });
  await expect(tvCourt("Court 1")).toHaveAttribute("data-state", "in_play", { timeout: REALTIME_MS });
  for (const n of court1Phones) {
    await expect(phones.get(n)!.getByText("You're playing on")).toBeVisible({ timeout: REALTIME_MS });
  }

  // --- A court-2 player taps "Can't play now" → refilled from the queue ----------
  const queueBefore = await queueOrder();
  const decliner = m2.names[0];
  const dp = phones.get(decliner)!;
  const t1 = Date.now();
  await dp.getByRole("button", { name: "Can't play now" }).click();
  await expect(dp.getByText("On break", { exact: true })).toBeVisible();
  const replacement = queueBefore[0];
  await expect(phones.get(replacement)!.getByText("YOU'RE UP!")).toBeVisible({ timeout: REALTIME_MS });
  timings[`decline→replacement court call (${replacement})`] = (Date.now() - t1) / 1000;
  const m2b = (await activeMatches()).find((m) => m.court === "Court 2")!;
  expect(m2b.id).toBe(m2.id);
  expect(m2b.names).toContain(replacement);
  expect(m2b.names).not.toContain(decliner);
  await expect(court2).toContainText(replacement, { timeout: REALTIME_MS });
  await expect(court2).not.toContainText(decliner);
  await expect(tvCourt("Court 2")).toContainText(replacement, { timeout: REALTIME_MS });
  await expect(tvCourt("Court 2")).not.toContainText(decliner);
  await assertNoDoubleBooking();
  await assertPositionsAgree();

  // --- Organizer ends the match on court 1 --------------------------------------
  const refill = con.waitForResponse((r) => r.url().endsWith(`/api/sessions/${sessionId}/fill`) && r.request().method() === "POST");
  await court1.getByRole("button", { name: "Court 1 menu" }).click();
  await con.getByRole("menuitem", { name: "End match" }).click();
  await con.getByRole("dialog").getByRole("button", { name: "End match" }).click();
  expect((await refill).status()).toBe(200);
  const after = (await activeMatches()).find((m) => m.court === "Court 1");
  if (after) {
    await expect(court1).toHaveAttribute("data-state", "calling", { timeout: REALTIME_MS });
    await expect(tvCourt("Court 1")).toHaveAttribute("data-state", "calling", { timeout: REALTIME_MS });
    for (const n of after.names) {
      if (phones.has(n)) await expect(phones.get(n)!.getByText("YOU'RE UP!")).toBeVisible({ timeout: REALTIME_MS });
    }
  } else {
    await expect(court1).toHaveAttribute("data-state", "empty", { timeout: REALTIME_MS });
    await expect(court1.getByRole("button", { name: "Fill court" })).toBeVisible();
  }
  // Those not called again are back in the queue, with positions on their phones.
  const backInLine = m1.names.filter((n) => !after?.names.includes(n));
  const orderAfterEnd = await assertPositionsAgree();
  for (const n of backInLine) expect(orderAfterEnd).toContain(n);
  await assertNoDoubleBooking();

  // --- The decliner returns from break; a waiting player leaves ------------------
  await dp.getByRole("button", { name: "I'm back" }).click();
  await expect(dp.getByTestId("position")).toBeVisible({ timeout: REALTIME_MS });
  const withDecliner = await assertPositionsAgree();
  expect(withDecliner).toContain(decliner);

  const leaver = withDecliner.find((n) => phones.has(n) && n !== decliner) ?? decliner;
  const lp = phones.get(leaver)!;
  await lp.getByRole("button", { name: "More options" }).click();
  await lp.getByRole("button", { name: "Leave session" }).click();
  await lp.getByRole("dialog").getByRole("button", { name: "Leave session" }).click();
  await expect(lp.getByText("You've left the session")).toBeVisible();
  const finalOrder = await assertPositionsAgree();
  expect(finalOrder).not.toContain(leaver);
  expect((await roster()).find((r) => r.name === leaver)!.status).toBe("left");
  await assertNoDoubleBooking();

  // --- Another screen rotates the join token: the TV follows (bare qr_rotated) ---
  // rotate_join_token mints a newer token; current_join_token (what POST /qr runs)
  // then re-issues and broadcasts `qr_rotated` with no payload.
  const rot = await admin.rpc("rotate_join_token", { session: sessionId! });
  if (rot.error) throw rot.error;
  const cur = await admin.rpc("current_join_token", { session: sessionId! });
  if (cur.error) throw cur.error;
  const newToken = (cur.data as { token: string }).token;
  await expect(qr).toHaveAttribute("data-join-url", `${baseURL}/j/${newToken}`, { timeout: REALTIME_MS });
  expect(newToken).not.toBe(joinUrl.split("/").pop());

  console.log("loop timings (s):", JSON.stringify(timings, null, 2));
  info.annotations.push({ type: "timings", description: JSON.stringify(timings) });
  for (const [k, v] of Object.entries(timings)) expect(v, k).toBeLessThan(REALTIME_MS / 1000);

  await Promise.all([staffCtx.close(), tvCtx.close(), ...phoneCtxs.map((c) => c.close())]);
});
