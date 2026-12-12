/**
 * BOARD e2e: /display (TV) and /watch (phone) against a session seeded through the
 * service-role REST API. Run with: PORT=3003 npx playwright test tests/e2e/board.spec.ts
 * Skips when the Supabase env (from .env.local or the process env) is missing.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";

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
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE = env.SUPABASE_SERVICE_ROLE_KEY;
const SHOTS = path.join(process.cwd(), "tests", "e2e", "screenshots");

test.skip(!URL || !SERVICE, "Supabase env missing (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");

const TAG = `board-e2e-${Date.now().toString(36)}`;
const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

interface Seeded {
  venueId: string;
  sessionId: string;
  playerIds: string[];
}

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * Live session, `courts` courts. Court 1: a called match with a walk-in (Wanda). Court 2:
 * a match in progress. Other courts in progress too. `queued` ready players in line.
 */
async function seed(db: SupabaseClient, name: string, courts: number, queued: number): Promise<Seeded> {
  const venue = await must<{ id: string }>(
    db.from("venues").insert({ name: `${TAG} ${name}` }).select("id").single(),
  );
  const courtRows = await must<{ id: string; label: string }[]>(
    db
      .from("courts")
      .insert(Array.from({ length: courts }, (_, i) => ({ venue_id: venue.id, label: String(i + 1), sort_order: i })))
      .select("id,label"),
  );
  courtRows.sort((a, b) => Number(a.label) - Number(b.label));
  const session = await must<{ id: string }>(
    db
      .from("sessions")
      .insert({ venue_id: venue.id, name: `${name} Open Play`, status: "live", started_at: ago(60 * MIN) })
      .select("id")
      .single(),
  );

  const onCourtNames = [
    ["Wanda", "Ana", "Cy", "Dee"], // court 1, called; Wanda is the walk-in
    ["Eli", "Fay", "Gus", "Hal"],
    ["Ike", "Jun", "Kat", "Leo"],
    ["Mia", "Nik", "Oli", "Pam"],
  ];
  const queueNames = Array.from({ length: queued }, (_, i) => (i < 6 ? ["Ivy", "Jo", "Jess", "Kai", "Lu", "Max"][i] : `Q${i + 1}`));

  const allPlayers = [
    ...onCourtNames.slice(0, courts).flat().map((n) => ({ display_name: n, self_rating: 3.5, is_walk_in: n === "Wanda" })),
    ...queueNames.map((n, i) => ({ display_name: n, self_rating: 3.0, is_walk_in: i === 2 })),
  ];
  const players = await must<{ id: string; display_name: string }[]>(
    db.from("players").insert(allPlayers).select("id,display_name"),
  );
  const idOf = (n: string) => players.find((p) => p.display_name === n)!.id;

  await must(
    db.from("session_players").insert([
      ...onCourtNames.slice(0, courts).flatMap((four, ci) =>
        four.map((n) => ({ session_id: session.id, player_id: idOf(n), status: ci === 0 ? "called" : "on_court", wait_since: ago(30 * MIN) })),
      ),
      ...queueNames.map((n, i) => ({
        session_id: session.id,
        player_id: idOf(n),
        status: "ready",
        wait_since: ago((queued - i) * MIN),
      })),
    ]),
  );

  for (let ci = 0; ci < courts; ci++) {
    const calling = ci === 0;
    const match = await must<{ id: string }>(
      db
        .from("matches")
        .insert({
          session_id: session.id,
          court_id: courtRows[ci].id,
          status: calling ? "called" : "in_progress",
          source: "manual",
          called_at: calling ? ago(20_000) : ago((5 + ci * 3) * MIN),
          started_at: calling ? null : ago((4 + ci * 3) * MIN),
        })
        .select("id")
        .single(),
    );
    await must(
      db.from("match_players").insert(
        onCourtNames[ci].map((n, i) => ({ match_id: match.id, player_id: idOf(n), team: i < 2 ? "A" : "B" })),
      ),
    );
  }
  return { venueId: venue.id, sessionId: session.id, playerIds: players.map((p) => p.id) };
}

async function cleanup(db: SupabaseClient, s: Seeded | undefined) {
  if (!s) return;
  await db.from("sessions").delete().eq("id", s.sessionId);
  await db.from("players").delete().in("id", s.playerIds);
  await db.from("venues").delete().eq("id", s.venueId);
}

/** Fake the server's QR route so the screenshot shows a real QR. */
async function mockQr(page: Page, status = 200) {
  await page.route("**/api/sessions/*/qr", (route) =>
    status === 200
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ token: "e2e-token", joinUrl: "http://localhost:3003/j/e2e-token", expiresAt: ago(-12 * MIN) }),
        })
      : route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: "Staff only" }) }),
  );
}

async function tvPage(browser: Browser, width: number, height: number) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  return { ctx, page: await ctx.newPage() };
}

test.describe("public board", () => {
  test.describe.configure({ mode: "serial" });

  let db: SupabaseClient;
  let small: Seeded | undefined;
  let big: Seeded | undefined;

  test.beforeAll(async () => {
    db = createClient(URL!, SERVICE!, { auth: { persistSession: false } });
    mkdirSync(SHOTS, { recursive: true });
    small = await seed(db, "Thursday", 2, 6);
    big = await seed(db, "Saturday", 4, 44);
  });

  test.afterAll(async () => {
    await cleanup(db, small);
    await cleanup(db, big);
  });

  test("TV display: courts, walk-in callout, up next, QR", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser, 1920, 1080);
    await mockQr(page);
    await page.goto(`/display/${small!.sessionId}`);

    await expect(page.getByTestId("session-name")).toHaveText("Thursday Open Play");
    const courts = page.getByTestId("court");
    await expect(courts).toHaveCount(2);
    await expect(courts.nth(0)).toHaveAttribute("data-calling", "true");
    await expect(courts.nth(0)).toContainText("Calling");
    await expect(courts.nth(1)).toHaveAttribute("data-calling", "false");
    for (const n of ["Eli", "Fay", "Gus", "Hal"]) await expect(courts.nth(1)).toContainText(n);

    // Walk-in is called first with the megaphone marker.
    const firstName = courts.nth(0).getByTestId("court-player").first();
    await expect(firstName).toContainText("Wanda");
    await expect(firstName).toHaveAttribute("data-walk-in", "true");
    await expect(courts.nth(0).getByTestId("walk-in-callout")).toHaveCount(1);

    // Up next: 6 in line → one full foursome in queue order.
    await expect(page.getByTestId("up-next-name")).toHaveText(["Ivy", "Jo", "Jess", "Kai"]);
    await expect(page.getByTestId("waiting-count")).toHaveText("6 waiting");

    // QR rendered from the joinUrl.
    await expect(page.locator("[data-join-url]")).toHaveAttribute("data-join-url", "http://localhost:3003/j/e2e-token");
    await expect(page.getByText("Scan to join")).toBeVisible();

    // No scrolling at 1080p.
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOTS, "display-1920x1080.png") });
    await ctx.close();
  });

  test("TV display: long queue (4 courts, 44 waiting) fits at 1080p and 720p", async ({ browser }) => {
    for (const [w, h] of [
      [1920, 1080],
      [1280, 720],
    ] as const) {
      const { ctx, page } = await tvPage(browser, w, h);
      await mockQr(page);
      await page.goto(`/display/${big!.sessionId}`);
      await expect(page.getByTestId("court")).toHaveCount(4);
      await expect(page.getByTestId("waiting-count")).toHaveText("44 waiting");
      // 3 foursomes up next.
      await expect(page.getByTestId("up-next-name")).toHaveCount(12);
      const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
      expect(overflow).toBe(false);
      await page.screenshot({ path: path.join(SHOTS, `display-long-queue-${w}x${h}.png`) });
      await ctx.close();
    }
  });

  test("TV display: staff sign-in hint when the QR route refuses", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser, 1920, 1080);
    await mockQr(page, 401);
    await page.goto(`/display/${small!.sessionId}`);
    await expect(page.getByTestId("qr-message")).toHaveText("Sign in as staff on this screen to show the join QR");
    await expect(page.getByTestId("court")).toHaveCount(2); // board still works
    await ctx.close();
  });

  test("TV display: paused overlay and ended screen", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser, 1920, 1080);
    await mockQr(page);
    await must(db.from("sessions").update({ status: "paused" }).eq("id", small!.sessionId));
    try {
      await page.goto(`/display/${small!.sessionId}`);
      await expect(page.getByTestId("paused-overlay")).toHaveText("Paused by organizer");
      await must(db.from("sessions").update({ status: "ended" }).eq("id", small!.sessionId));
      await page.reload();
      await expect(page.getByText("Thanks for playing")).toBeVisible();
    } finally {
      await must(db.from("sessions").update({ status: "live" }).eq("id", small!.sessionId));
      await ctx.close();
    }
  });

  test("watch mode: courts, up next, queue search, join footer", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();

    await page.goto(`/watch/${small!.sessionId}`);
    await expect(page.getByTestId("session-name")).toHaveText("Thursday Open Play");
    const courts = page.getByTestId("court");
    await expect(courts).toHaveCount(2);
    await expect(courts.nth(0)).toHaveAttribute("data-calling", "true");
    await expect(courts.nth(0).getByTestId("walk-in-callout")).toHaveCount(1);
    await expect(page.getByTestId("up-next")).toContainText("Ivy · Jo · Jess · Kai");
    await expect(page.getByTestId("queue-row")).toHaveCount(6);
    await expect(page.getByTestId("join-footer")).toHaveText("Scan the QR at the courts to join");
    await page.screenshot({ path: path.join(SHOTS, "watch-390x844.png") });

    await page.getByTestId("name-search").fill("jes");
    await expect(page.getByTestId("queue-row")).toHaveCount(1);
    await expect(page.getByTestId("queue-row")).toContainText("Jess");
    await page.getByTestId("name-search").fill("wan");
    await expect(page.getByTestId("search-results")).toContainText("Wanda is being called to Court 1");

    await page.goto(`/watch/${small!.sessionId}?t=tok123`);
    const footer = page.getByTestId("join-footer");
    await expect(footer.getByRole("link", { name: "Join the queue" })).toHaveAttribute("href", "/j/tok123");
    await expect(footer.getByRole("link", { name: "I was added by the organizer" })).toHaveAttribute(
      "href",
      "/j/tok123?claim=1",
    );

    await page.goto(`/watch/${big!.sessionId}?t=tok123`);
    await expect(page.getByTestId("queue-row")).toHaveCount(44);
    await page.screenshot({ path: path.join(SHOTS, "watch-long-queue-390x844.png") });
    await ctx.close();
  });
});
