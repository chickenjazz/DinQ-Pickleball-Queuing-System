import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { gateScript } from "./timer-gate";

/**
 * Organizer e2e (port 3002): log in, create a session, add 4 walk-ins, start,
 * fill a court, end the match.
 *
 * Login skips the email round-trip: the admin API mints a magic-link token hash,
 * and /admin/auth/confirm verifies it exactly like a clicked email link.
 *
 * Fill court: when the server worker's /fill-preview and /fill routes exist, the
 * real engine path is used. Until then the test asserts the preview request is
 * sent, assigns manually from the menus, asserts the /assign request body, and
 * (if /assign is missing too) seeds the call through the service-role
 * assign_court RPC so the rest of the flow can still run.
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

// Minted in beforeAll: with fullyParallel a worker can run this file's
// beforeAll more than once while the module (and any top-level value) is cached.
let stamp = "";
let EMAIL = "";
let admin: SupabaseClient;
let venueId: string;
let sessionId: string | null = null;

test.beforeAll(async () => {
  stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  EMAIL = `organizer-e2e-${stamp}@example.com`;
  admin = createClient(SUPABASE_URL!, SERVICE_KEY!, { auth: { persistSession: false } });
  const { data: u, error: ue } = await admin.auth.admin.createUser({ email: EMAIL, email_confirm: true });
  if (ue) throw ue;
  const { data: v, error: ve } = await admin.from("venues").insert({ name: `organizer E2E ${stamp}` }).select("id").single();
  if (ve) throw ve;
  venueId = v.id;
  const courts = [1, 2, 3].map((n) => ({ venue_id: venueId, label: `Court ${n}`, sort_order: n }));
  const { error: ce } = await admin.from("courts").insert(courts);
  if (ce) throw ce;
  const { error: se } = await admin.from("venue_staff").insert({ venue_id: venueId, user_id: u.user!.id, role: "owner" });
  if (se) throw se;
});

test.afterAll(async () => {
  if (sessionId) await admin.from("sessions").update({ status: "ended" }).eq("id", sessionId);
});

async function signIn(page: Page) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  if (error) throw error;
  await page.goto(`/admin/auth/confirm?token_hash=${data.properties.hashed_token}&type=magiclink&next=/admin`);
  await expect(page.getByRole("link", { name: "+ New session" })).toBeVisible();
}

test("signed-out visitor gets the organizer login", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Organizer sign-in" })).toBeVisible();
});

test("anonymous player on this device gets the organizer login", async ({ page, context }) => {
  // Sign in anonymously (as /j does) and hand the session to the browser the way
  // @supabase/ssr stores it: cookie sb-<project-ref>-auth-token = "base64-" + base64url(JSON).
  const anon = createClient(SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await anon.auth.signInAnonymously();
  if (error) throw error;
  const ref = new URL(SUPABASE_URL!).hostname.split(".")[0];
  const value = "base64-" + Buffer.from(JSON.stringify(data.session)).toString("base64url");
  await context.addCookies([{ name: `sb-${ref}-auth-token`, value, url: `http://localhost:${process.env.PORT ?? 3002}` }]);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Organizer sign-in" })).toBeVisible();
  await expect(page.getByText("You're signed in as a player on this device.")).toBeVisible();
});

test("organizer runs a session end to end", async ({ page }) => {
  test.setTimeout(120_000);
  // Hold the console's 15 s /tick auto-fill so it can't fill Court 1 while the
  // walk-ins are being added (that would leave nobody for the manual Fill).
  await page.context().addInitScript(gateScript);
  await signIn(page);

  // --- Setup ---------------------------------------------------------------
  await page.getByRole("link", { name: "+ New session" }).click();
  await expect(page.getByRole("heading", { name: "New session" })).toBeVisible();
  await page.getByLabel("Session name").fill(`E2E Open Play ${stamp}`);
  await page.getByRole("button", { name: /Court 3/ }).click(); // turn Court 3 off
  await expect(page.getByRole("button", { name: /Court 3/ })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("radio", { name: /Balanced/ }).click();
  await page.screenshot({ path: join(SHOTS, "admin-setup.png"), fullPage: true });
  await page.getByRole("button", { name: "Start session" }).click();

  await page.waitForURL(/\/admin\/sessions\/[0-9a-f-]{36}$/);
  sessionId = page.url().split("/").pop()!;
  // A running session shows no status badge; only Paused is called out.
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveCount(0);
  await expect(page.getByTestId("court-Court 1")).toBeVisible();
  await expect(page.getByTestId("court-Court 3")).toHaveCount(0);

  // --- 4 walk-ins ----------------------------------------------------------
  const names = ["Rosa", "Tom", "Lito", "Mara"];
  for (const [i, name] of names.entries()) {
    await page.getByRole("button", { name: "+ Walk-in" }).click();
    await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Add to queue" }).click();
    const code = page.getByTestId("claim-code");
    await expect(code).toHaveText(/^[A-HJ-NP-Z2-9]{4}$/);
    await expect(page.getByTestId("claim-code-panel")).toContainText(`${name} is #${i + 1} in line`);
    if (i === 0) await page.screenshot({ path: join(SHOTS, "admin-walk-in-claim-code.png") });
    await page.getByRole("button", { name: "Done" }).click();
  }
  await expect(page.getByTestId("queue-row")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "Queue (4)" })).toBeVisible();

  // --- Fill court 1 -------------------------------------------------------
  const court1 = page.getByTestId("court-Court 1");
  const previewReq = page.waitForRequest((r) => r.url().includes(`/api/sessions/${sessionId}/fill-preview?courtId=`));
  const previewRes = page.waitForResponse((r) => r.url().includes("/fill-preview"));
  await court1.getByRole("button", { name: "Fill court" }).click();
  await previewReq;
  const preview = await previewRes;

  if (preview.ok()) {
    // Real engine path (server worker delivered).
    await expect(page.getByTestId("fill-preview")).toBeVisible();
    const fillReq = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${sessionId}/fill`) && r.method() === "POST");
    await page.getByRole("button", { name: "Accept" }).click();
    expect((await fillReq).postDataJSON()).toEqual({ courtId: expect.any(String) });
  } else {
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    // Manual assignment, entirely from menus (the accessible path for drag-and-drop).
    for (const name of names) {
      await page.getByRole("button", { name: `Actions for ${name}` }).click();
      await page.getByRole("menuitem", { name: "Put on Court 1" }).click();
    }
    const assignReq = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${sessionId}/assign`));
    const assignRes = page.waitForResponse((r) => r.url().endsWith("/assign"));
    await court1.getByRole("button", { name: "Assign" }).click();
    const body = (await assignReq).postDataJSON();
    expect(body.courtId).toEqual(expect.any(String));
    expect(body.teamA).toHaveLength(2);
    expect(body.teamB).toHaveLength(2);
    if (!(await assignRes).ok()) {
      // /assign not delivered yet: stand in for the server with the service-role RPC.
      const { error } = await admin.rpc("assign_court", {
        session: sessionId,
        court: body.courtId,
        source: "manual",
        picks: [
          ...body.teamA.map((id: string) => ({ player_id: id, team: "A" })),
          ...body.teamB.map((id: string) => ({ player_id: id, team: "B" })),
        ],
      });
      if (error) throw error;
      await page.reload();
    }
  }

  // Calling court with walk-ins: yellow card + "Call out".
  await expect(court1).toHaveAttribute("data-state", "calling");
  await expect(court1.getByRole("status")).toContainText("Call out");
  await expect(page.getByText("Everyone's playing")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "admin-console-calling.png") });

  // Check one walk-in in on their behalf.
  await court1.getByRole("button", { name: /Check in / }).first().click();
  await expect(court1.getByLabel(/1 of 4 checked in/)).toBeVisible();
  await expect(court1.getByTestId("checked-in-count")).toContainText("1/4");

  // --- End match ----------------------------------------------------------
  const fillAfterEnd = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${sessionId}/fill`), { timeout: 10_000 });
  await court1.getByRole("button", { name: "Court 1 menu" }).click();
  await page.getByRole("menuitem", { name: "End without score…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End match" }).click();
  await fillAfterEnd; // the caller POSTs /fill after freeing a court
  await expect(court1).toHaveAttribute("data-state", /empty|calling/);

  // --- Audit log ------------------------------------------------------------
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Audit log" }).click();
  // First visit compiles the audit route on a cold dev server.
  await expect(page.getByRole("heading", { name: /Audit log/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("cell", { name: "Match ended early" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Walk-in added" })).toHaveCount(4);
});
