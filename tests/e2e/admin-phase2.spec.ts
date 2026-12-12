import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { gateScript } from "./timer-gate";

/**
 * Organizer phase-2 e2e (port 3002): stack requests, Fill preview Shuffle,
 * end match with a score, disputes, kiosk mode.
 *
 * Each test seeds its own venue + live session through the service role, so
 * the tests can run in parallel. Phase-2 RPCs the server worker hasn't
 * deployed yet are detected up front and stood in for with page.route mocks
 * that apply the same change through the service role (noted per test).
 */

const SHOTS = join(__dirname, "screenshots");

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  try {
    for (const line of readFileSync(join(__dirname, "..", "..", ".env.local"), "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) env[m[1]] = m[2].replace(/^"|"$/g, "");
    }
  } catch {
    // no .env.local: fall back to process.env
  }
  return { ...env, ...(process.env as Record<string, string>) };
}

const env = loadEnv();
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, isMobile: false, hasTouch: true });
test.skip(!SUPABASE_URL || !SERVICE_KEY, "Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (.env.local)");

const stamp = Date.now().toString(36);
const EMAIL = `organizer-p2-e2e-${stamp}@example.com`;
let admin: SupabaseClient;
let userId: string;
const sessions: string[] = [];

test.beforeAll(async () => {
  admin = createClient(SUPABASE_URL!, SERVICE_KEY!, { auth: { persistSession: false } });
  const { data: u, error } = await admin.auth.admin.createUser({ email: EMAIL, email_confirm: true });
  if (error) {
    // Another worker already created it.
    const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
    userId = data.users.find((x) => x.email === EMAIL)!.id;
  } else {
    userId = u.user!.id;
  }
});

test.afterAll(async () => {
  if (sessions.length) await admin.from("sessions").update({ status: "ended" }).in("id", sessions);
});

/** True when the RPC exists in the DB (PGRST202 = not found). */
async function rpcExists(fn: string, args: Record<string, unknown>): Promise<boolean> {
  const { error } = await admin.rpc(fn, args);
  return !(error && (error.code === "PGRST202" || /could not find the function/i.test(error.message)));
}

interface Seeded {
  sessionId: string;
  courtIds: string[];
  players: Record<string, string>;
}

/** A venue the test user staffs, with live session, courts and walk-ins. */
async function seed(label: string, nCourts: number, names: string[]): Promise<Seeded> {
  const { data: v, error: ve } = await admin.from("venues").insert({ name: `organizer P2 ${label} ${stamp}` }).select("id").single();
  if (ve) throw ve;
  const { error: se } = await admin.from("venue_staff").insert({ venue_id: v.id, user_id: userId, role: "owner" });
  if (se) throw se;
  const { data: courts, error: ce } = await admin
    .from("courts")
    .insert(Array.from({ length: nCourts }, (_, i) => ({ venue_id: v.id, label: `Court ${i + 1}`, sort_order: i + 1 })))
    .select("id, sort_order");
  if (ce) throw ce;
  const courtIds = courts.sort((a, b) => a.sort_order - b.sort_order).map((c) => c.id);
  const { data: s, error: sse } = await admin
    .from("sessions")
    .insert({ venue_id: v.id, name: `P2 ${label} ${stamp}`, status: "live" })
    .select("id")
    .single();
  if (sse) throw sse;
  sessions.push(s.id);
  await admin.from("session_courts").insert(courtIds.map((id) => ({ session_id: s.id, court_id: id, active: true })));
  const players: Record<string, string> = {};
  for (const name of names) {
    const { data, error } = await admin.rpc("staff_add_walk_in", { session: s.id, name, rating: 3.5 });
    if (error) throw error;
    players[name] = data[0].player_id;
  }
  return { sessionId: s.id, courtIds, players };
}

/** Called + checked-in match: in progress on the given court. */
async function startMatch(s: Seeded, courtId: string, ids: string[]): Promise<string> {
  const { data: m, error } = await admin.rpc("assign_court", {
    session: s.sessionId,
    court: courtId,
    source: "manual",
    picks: ids.map((id, i) => ({ player_id: id, team: i < 2 ? "A" : "B" })),
  });
  if (error) throw error;
  for (const id of ids) {
    const { error: ce } = await admin.rpc("staff_check_in", { match: m.id, player: id });
    if (ce) throw ce;
  }
  return m.id as string;
}

async function signIn(page: Page, next: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  if (error) throw error;
  await page.goto(`/admin/auth/confirm?token_hash=${data.properties.hashed_token}&type=magiclink&next=${encodeURIComponent(next)}`);
}

/** Keep the console's own auto-fill out of the way of what the test drives. */
async function holdAutoFill(page: Page, opts: { blockFill?: boolean } = {}) {
  await page.context().addInitScript(gateScript);
  await page.route(/\/api\/sessions\/[^/]+\/tick$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  if (opts.blockFill) {
    await page.route(/\/api\/sessions\/[^/]+\/fill$/, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ filled: [], skipped: [] }) }),
    );
  }
}

test("approve a pair request; it queues as one row and can be disbanded", async ({ page }) => {
  test.setTimeout(90_000);
  const s = await seed("requests", 1, ["OrgAna", "OrgBen", "OrgCy", "OrgDee", "OrgEli"]);
  const { data: st, error } = await admin
    .from("stacks")
    .insert({ session_id: s.sessionId, kind: "pair", code: "PQRS", status: "pending_approval", created_by: s.players.OrgAna })
    .select("id")
    .single();
  if (error) throw error;
  // One at a time, like create_stack then join_stack (join order = display order).
  await admin.from("stack_members").insert({ stack_id: st.id, player_id: s.players.OrgAna });
  await admin.from("stack_members").insert({ stack_id: st.id, player_id: s.players.OrgBen });

  await holdAutoFill(page, { blockFill: true });
  await signIn(page, `/admin/sessions/${s.sessionId}`);

  const tray = page.getByTestId("requests-tray");
  await expect(tray).toBeVisible();
  await expect(tray.getByRole("heading")).toContainText("Requests (1)");
  await expect(tray.getByTestId("stack-request")).toContainText("Pair: OrgAna + OrgBen");
  await page.screenshot({ path: join(SHOTS, "admin-requests-tray.png") });

  await tray.getByRole("button", { name: /^Approve/ }).click();
  await expect(tray).toHaveCount(0);
  const pairRow = page.getByTestId("queue-row").filter({ hasText: "OrgAna + OrgBen" });
  await expect(pairRow).toBeVisible();
  await expect(pairRow).toContainText("🔗");
  await expect(page.getByTestId("queue-row")).toHaveCount(4); // pair + 3 solos
  const { data: approved } = await admin.from("stacks").select("status").eq("id", st.id).single();
  expect(approved?.status).toBe("active");

  // ⋮ → Disband: both partners return as solos.
  await pairRow.getByRole("button", { name: "Actions for OrgAna + OrgBen" }).click();
  await page.getByRole("menuitem", { name: "Disband" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disband" }).click();
  await expect(page.getByTestId("queue-row")).toHaveCount(5);
  await expect(page.getByTestId("queue-row").filter({ hasText: "OrgAna + OrgBen" })).toHaveCount(0);
});

test("fill preview: shuffle, then accept the shuffled pick", async ({ page }) => {
  test.setTimeout(90_000);
  const s = await seed("shuffle", 1, ["OrgA1", "OrgA2", "OrgA3", "OrgA4", "OrgA5", "OrgA6"]);
  await holdAutoFill(page);
  await signIn(page, `/admin/sessions/${s.sessionId}`);

  const court1 = page.getByTestId("court-Court 1");
  await expect(court1).toHaveAttribute("data-state", "empty");
  await court1.getByRole("button", { name: "Fill court" }).click();
  await expect(page.getByTestId("fill-preview")).toBeVisible();
  await expect(page.getByTestId("fill-preview")).toHaveAttribute("data-shuffle", "0");

  const shuffleReq = page.waitForRequest((r) => r.url().includes("/fill-preview?") && r.url().includes("shuffle=1"));
  await page.getByRole("button", { name: "Shuffle" }).click();
  await shuffleReq;
  const preview = page.getByTestId("fill-preview");
  // The server may answer the 2nd pick, or (before shuffle ships) the same pick.
  await expect(preview.or(page.getByText("No other good pick right now."))).toBeVisible();
  if (await preview.isVisible()) {
    await expect(preview).toHaveAttribute("data-shuffle", "1");
    await expect(preview).toContainText("Option 2");
    await page.screenshot({ path: join(SHOTS, "admin-shuffle-preview.png") });

    const fillReq = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${s.sessionId}/fill`) && r.method() === "POST");
    await page.getByRole("button", { name: "Accept" }).click();
    expect((await fillReq).postDataJSON()).toEqual({ courtId: s.courtIds[0], shuffle: 1 });
    await expect(court1).toHaveAttribute("data-state", "calling");
  }
});

test("end a match with a score; the court shows it after", async ({ page }) => {
  test.setTimeout(90_000);
  const names = ["OrgS1", "OrgS2", "OrgS3", "OrgS4"];
  const s = await seed("score", 1, names);
  const matchId = await startMatch(s, s.courtIds[0], names.map((n) => s.players[n]));
  await holdAutoFill(page);
  await signIn(page, `/admin/sessions/${s.sessionId}`);

  const court1 = page.getByTestId("court-Court 1");
  await expect(court1).toHaveAttribute("data-state", "in_play");
  await court1.getByRole("button", { name: "Court 1 menu" }).click();
  await page.getByRole("menuitem", { name: "End match…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: /Enter score/ })).toHaveAttribute("aria-checked", "true");
  // 11–7 by default → make it 11–9.
  await dialog.getByRole("button", { name: /OrgS3 · OrgS4 plus one/ }).click();
  await dialog.getByRole("button", { name: /OrgS3 · OrgS4 plus one/ }).click();
  const fillAfter = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${s.sessionId}/fill`) && r.method() === "POST");
  await dialog.getByRole("button", { name: "End 11–9" }).click();
  await fillAfter; // the caller POSTs /fill after freeing a court

  await expect(court1.getByTestId("last-score")).toContainText("11–9");
  const { data: m } = await admin.from("matches").select("status, score_a, score_b").eq("id", matchId).single();
  expect(m).toEqual({ status: "completed", score_a: 11, score_b: 9 });
});

test("disputes: set the score on one, void the other", async ({ page }) => {
  test.setTimeout(90_000);
  const names = ["OrgD1", "OrgD2", "OrgD3", "OrgD4", "OrgD5", "OrgD6", "OrgD7", "OrgD8"];
  const s = await seed("disputes", 2, names);
  const ids = names.map((n) => s.players[n]);
  const m1 = await startMatch(s, s.courtIds[0], ids.slice(0, 4));
  const m2 = await startMatch(s, s.courtIds[1], ids.slice(4));
  for (const [m, rep] of [
    [m1, ids[0]],
    [m2, ids[4]],
  ] as const) {
    const { error } = await admin.rpc("staff_end_match", { match: m, a: 11, b: 6 });
    if (error) throw error;
    await admin.from("matches").update({ status: "disputed", reported_by: rep, confirmed_by: null }).eq("id", m);
  }

  // staff_resolve_dispute falls back to staff_end_match in the app until it
  // ships; staff_void_match has no fallback, so mock it when missing.
  const hasVoid = await rpcExists("staff_void_match", { match: "00000000-0000-0000-0000-000000000000" });
  if (!hasVoid) {
    await page.route(/\/rest\/v1\/rpc\/staff_void_match/, async (r) => {
      const { match } = r.request().postDataJSON() as { match: string };
      await admin.from("matches").update({ status: "cancelled" }).eq("id", match);
      await r.fulfill({ status: 200, contentType: "application/json", body: "null" });
    });
  }

  await holdAutoFill(page, { blockFill: true });
  await signIn(page, `/admin/sessions/${s.sessionId}`);

  const tray = page.getByTestId("disputes-tray");
  await expect(tray).toBeVisible();
  await expect(tray.getByRole("heading")).toContainText("Disputes (2)");
  const first = tray.getByTestId("dispute").filter({ hasText: "OrgD1" });
  await expect(first).toContainText("11–6");
  await expect(first).toContainText("by OrgD1 (Team A)");
  await page.screenshot({ path: join(SHOTS, "admin-dispute-tray.png") });

  // Set score 11–8 on the first.
  await first.getByRole("button", { name: "Set score" }).click();
  for (let i = 0; i < 2; i++) await first.getByRole("button", { name: /OrgD3 · OrgD4 plus one/ }).click();
  await first.getByRole("button", { name: "Save 11–8" }).click();
  await expect(tray.getByRole("heading")).toContainText("Disputes (1)");
  const { data: r1 } = await admin.from("matches").select("status, score_a, score_b").eq("id", m1).single();
  expect(r1).toEqual({ status: "completed", score_a: 11, score_b: 8 });

  // Void the second.
  await tray.getByTestId("dispute").filter({ hasText: "OrgD5" }).getByRole("button", { name: "Void" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Void result" }).click();
  await expect(tray).toHaveCount(0);
  const { data: r2 } = await admin.from("matches").select("status").eq("id", m2).single();
  expect(r2?.status).toBe("cancelled");
  test.info().annotations.push({ type: "mocked", description: hasVoid ? "none" : "staff_void_match (route mock)" });
});

test("kiosk: set a PIN, add a walk-in, reset, exit with the PIN", async ({ page }) => {
  test.setTimeout(90_000);
  const s = await seed("kiosk", 1, []);
  await holdAutoFill(page);
  await signIn(page, `/admin/sessions/${s.sessionId}`);
  await page.getByRole("link", { name: "Kiosk mode" }).click();
  await page.waitForURL(/\/kiosk$/);

  const kiosk = page.getByTestId("kiosk");
  await expect(page.getByRole("heading", { name: "Start kiosk mode" })).toBeVisible();
  await page.getByLabel("New PIN").fill("2468");
  await page.getByLabel("Repeat PIN").fill("2467");
  await page.getByRole("button", { name: "Start kiosk" }).click();
  await expect(page.getByText("The two PINs don't match")).toBeVisible();
  await page.getByLabel("Repeat PIN").fill("2468");
  await page.getByRole("button", { name: "Start kiosk" }).click();
  await expect(kiosk).toHaveAttribute("data-phase", "form");
  expect(await page.evaluate((id) => sessionStorage.getItem(`dinq:kiosk-pin:${id}`), s.sessionId)).toBe("2468");

  await page.getByLabel("Your name").fill("OrgKiosk");
  await page.getByRole("radio", { name: /3\.5/ }).click();
  await page.screenshot({ path: join(SHOTS, "admin-kiosk-form.png") });
  await page.getByRole("button", { name: "Join the queue" }).click();
  await expect(page.getByTestId("kiosk-claim-code")).toHaveText(/^[A-HJ-NP-Z2-9]{4}$/);
  await expect(page.getByTestId("kiosk-claim")).toContainText("You're in, OrgKiosk! #1 in line");
  await page.screenshot({ path: join(SHOTS, "admin-kiosk-claim-code.png") });

  const { data: roster } = await admin.rpc("staff_session_roster", { session: s.sessionId });
  expect((roster as { display_name: string; is_walk_in: boolean }[]).map((r) => [r.display_name, r.is_walk_in])).toEqual([
    ["OrgKiosk", true],
  ]);

  // Resets to the form after 10 s.
  await expect(kiosk).toHaveAttribute("data-phase", "form", { timeout: 15_000 });
  await expect(page.getByLabel("Your name")).toHaveValue("");

  // Exit needs the PIN.
  await page.getByRole("button", { name: "Exit kiosk" }).click();
  await page.getByLabel("Organizer PIN").fill("1111");
  await page.getByRole("dialog", { name: "Exit kiosk" }).getByRole("button", { name: "Exit" }).click();
  await expect(page.getByText("Wrong PIN")).toBeVisible();
  await expect(page).toHaveURL(/\/kiosk$/);
  await page.getByLabel("Organizer PIN").fill("2468");
  await page.getByRole("dialog", { name: "Exit kiosk" }).getByRole("button", { name: "Exit" }).click();
  await page.waitForURL(new RegExp(`/admin/sessions/${s.sessionId}$`));
  expect(await page.evaluate((id) => sessionStorage.getItem(`dinq:kiosk-pin:${id}`), s.sessionId)).toBeNull();
});

test("auto-fill off: banner and prominent empty courts; settings sheet toggles it live", async ({ page }) => {
  test.setTimeout(90_000);
  const s = await seed("autofill", 2, []);
  const hasAutoFill = !(await admin.from("sessions").update({ auto_fill: false }).eq("id", s.sessionId)).error;
  test.skip(!hasAutoFill, "sessions.auto_fill not migrated yet (server worker)");
  await holdAutoFill(page);
  await signIn(page, `/admin/sessions/${s.sessionId}`);
  await expect(page.getByTestId("auto-fill-off")).toContainText("Auto-fill off — approve each court");
  await page.getByRole("button", { name: "⚙ Settings" }).click();
  await page.getByRole("switch", { name: "Auto-fill courts" }).click();
  await expect(page.getByTestId("auto-fill-off")).toHaveCount(0);
  const { data } = await admin.from("sessions").select("auto_fill").eq("id", s.sessionId).single();
  expect((data as { auto_fill: boolean }).auto_fill).toBe(true);
});
