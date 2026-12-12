/**
 * BOARD phase 2 e2e: TV leaderboard rotation, stack grouping, court tags, watch leaders tab.
 * Seeds through the service-role REST API. Run with:
 *   PORT=3003 npx playwright test tests/e2e/board-phase2.spec.ts
 * Rotation uses Playwright's clock (fastForward) instead of waiting 30 s.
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

const TAG = `board-p2-${Date.now().toString(36)}`;
const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

interface Seeded {
  venueId: string;
  sessionId: string;
  courtIds: string[];
  playerIds: string[];
  idOf: (name: string) => string;
}

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

const ON_COURT = ["Ana", "Ben", "Cy", "Dee"];
// Queue (oldest wait first): Ivy, pair Pia+Pat (unit waits at Pat's turn), Jo, group G1–G4
// (at G4's turn), Kai, Lu.
const QUEUE: [string, number][] = [
  ["Ivy", 10],
  ["Pia", 9],
  ["Pat", 8],
  ["Jo", 7],
  ["Gia", 6],
  ["Gus", 5],
  ["Gwen", 4],
  ["Gil", 3],
  ["Kai", 2],
  ["Lu", 1],
];

/**
 * Live session with leaderboard On and TV rotation on. Court 1 ("Beginners" session tag) has
 * a match in progress; court 2 (default tag "Advanced") is open. `scored` completed,
 * confirmed matches between the on-court four feed the leaderboard.
 */
async function seed(db: SupabaseClient, name: string, scored: number): Promise<Seeded> {
  const venue = await must<{ id: string }>(db.from("venues").insert({ name: `${TAG} ${name}` }).select("id").single());
  const courts = await must<{ id: string; label: string }[]>(
    db
      .from("courts")
      .insert([
        { venue_id: venue.id, label: "1", sort_order: 0 },
        { venue_id: venue.id, label: "2", sort_order: 1, default_tag: "Advanced" },
      ])
      .select("id,label"),
  );
  courts.sort((a, b) => Number(a.label) - Number(b.label));
  const session = await must<{ id: string }>(
    db
      .from("sessions")
      .insert({
        venue_id: venue.id,
        name: `${name} Open Play`,
        status: "live",
        started_at: ago(90 * MIN),
        leaderboard_visibility: "on",
        tv_rotate_leaderboard: true,
      })
      .select("id")
      .single(),
  );
  await must(db.from("session_courts").insert({ session_id: session.id, court_id: courts[0].id, tag: "Beginners" }));

  const players = await must<{ id: string; display_name: string }[]>(
    db
      .from("players")
      .insert([...ON_COURT, ...QUEUE.map(([n]) => n)].map((n) => ({ display_name: n, self_rating: 3.5 })))
      .select("id,display_name"),
  );
  const idOf = (n: string) => players.find((p) => p.display_name === n)!.id;

  await must(
    db.from("session_players").insert([
      ...ON_COURT.map((n) => ({ session_id: session.id, player_id: idOf(n), status: "on_court", wait_since: ago(30 * MIN) })),
      ...QUEUE.map(([n, m]) => ({ session_id: session.id, player_id: idOf(n), status: "ready", wait_since: ago(m * MIN) })),
    ]),
  );

  // Stacks: an approved pair and an approved group of 4.
  const stacks = await must<{ id: string; kind: string }[]>(
    db
      .from("stacks")
      .insert([
        { session_id: session.id, kind: "pair", code: "PRAB", status: "active", created_by: idOf("Pia") },
        { session_id: session.id, kind: "group", code: "GRPA", status: "active", created_by: idOf("Gia") },
      ])
      .select("id,kind"),
  );
  const pair = stacks.find((s) => s.kind === "pair")!.id;
  const group = stacks.find((s) => s.kind === "group")!.id;
  await must(
    db.from("stack_members").insert([
      ...["Pia", "Pat"].map((n) => ({ stack_id: pair, player_id: idOf(n) })),
      ...["Gia", "Gus", "Gwen", "Gil"].map((n) => ({ stack_id: group, player_id: idOf(n) })),
    ]),
  );

  // Finished, confirmed games: Ana + Ben beat Cy + Dee every time.
  for (let i = 0; i < scored; i++) {
    const row = {
      session_id: session.id,
      court_id: courts[0].id,
      status: "completed",
      source: "manual",
      called_at: ago((80 - i * 20) * MIN),
      started_at: ago((78 - i * 20) * MIN),
      ended_at: ago((65 - i * 20) * MIN),
      score_a: 11,
      score_b: 5 + i,
      reported_by: idOf("Ana"),
      confirmed_by: idOf("Cy"),
    };
    // Phase 2 marks a counted result with confirmed_at/confirmed_via; a phase-1 schema
    // has neither column, so fall back to confirmed_by alone.
    let ins = await db
      .from("matches")
      .insert({ ...row, confirmed_at: row.ended_at, confirmed_via: "opponent" })
      .select("id")
      .single();
    if (ins.error && /confirmed_(at|via)/.test(ins.error.message)) {
      ins = await db.from("matches").insert(row).select("id").single();
    }
    const m = await must<{ id: string }>(Promise.resolve(ins));
    await must(
      db.from("match_players").insert(ON_COURT.map((n, j) => ({ match_id: m.id, player_id: idOf(n), team: j < 2 ? "A" : "B" }))),
    );
  }

  // Court 1: a game in progress.
  const live = await must<{ id: string }>(
    db
      .from("matches")
      .insert({
        session_id: session.id,
        court_id: courts[0].id,
        status: "in_progress",
        source: "manual",
        called_at: ago(6 * MIN),
        started_at: ago(5 * MIN),
      })
      .select("id")
      .single(),
  );
  await must(
    db.from("match_players").insert(ON_COURT.map((n, j) => ({ match_id: live.id, player_id: idOf(n), team: j < 2 ? "A" : "B" }))),
  );

  return { venueId: venue.id, sessionId: session.id, courtIds: courts.map((c) => c.id), playerIds: players.map((p) => p.id), idOf };
}

/** Call Ivy, Jo, Kai and Lu to court 2. */
async function callCourt2(db: SupabaseClient, s: Seeded) {
  const four = ["Ivy", "Jo", "Kai", "Lu"];
  await must(
    db
      .from("session_players")
      .update({ status: "called" })
      .eq("session_id", s.sessionId)
      .in("player_id", four.map(s.idOf)),
  );
  const m = await must<{ id: string }>(
    db
      .from("matches")
      .insert({ session_id: s.sessionId, court_id: s.courtIds[1], status: "called", source: "manual", called_at: ago(1000) })
      .select("id")
      .single(),
  );
  await must(db.from("match_players").insert(four.map((n, j) => ({ match_id: m.id, player_id: s.idOf(n), team: j < 2 ? "A" : "B" }))));
}

async function cleanup(db: SupabaseClient, s: Seeded | undefined) {
  if (!s) return;
  await db.from("sessions").delete().eq("id", s.sessionId);
  await db.from("players").delete().in("id", s.playerIds);
  await db.from("venues").delete().eq("id", s.venueId);
}

async function mockQr(page: Page) {
  await page.route("**/api/sessions/*/qr", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ token: "e2e-token", joinUrl: "http://localhost:3003/j/e2e-token", expiresAt: ago(-12 * MIN) }),
    }),
  );
}

async function tvPage(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.clock.install();
  await mockQr(page);
  return { ctx, page };
}

test.describe("board phase 2", () => {
  test.describe.configure({ mode: "serial" });

  let db: SupabaseClient;
  let scored: Seeded | undefined;
  let fresh: Seeded | undefined;

  test.beforeAll(async () => {
    db = createClient(URL!, SERVICE!, { auth: { persistSession: false } });
    mkdirSync(SHOTS, { recursive: true });
    scored = await seed(db, "Friday", 2);
    fresh = await seed(db, "Monday", 0);
  });

  test.afterAll(async () => {
    await cleanup(db, scored);
    await cleanup(db, fresh);
  });

  test("TV: stacks grouped in Up next, court tags shown", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser);
    await page.goto(`/display/${scored!.sessionId}`);

    const courts = page.getByTestId("court");
    await expect(courts).toHaveCount(2);
    await expect(courts.nth(0).getByTestId("court-tag")).toHaveText("Beginners");
    await expect(courts.nth(1).getByTestId("court-tag")).toHaveText("Advanced");

    // Foursome 1: Ivy, Pia + Pat (a pair), Jo. Foursome 2: the group of 4. Kai + Lu aren't a full four yet.
    const groups = page.getByTestId("up-next-group");
    await expect(groups).toHaveCount(2);
    const pair = groups.nth(0).getByTestId("up-next-stack");
    await expect(pair).toHaveAttribute("data-stack-size", "2");
    await expect(pair).toHaveText(/Pia\s*\+\s*Pat/);
    await expect(groups.nth(0).getByTestId("up-next-name")).toHaveText(["Ivy", "Pia", "Pat", "Jo"]);
    const four = groups.nth(1).getByTestId("up-next-stack");
    await expect(four).toHaveAttribute("data-stack-size", "4");
    await expect(four.getByTestId("up-next-name")).toHaveText(["Gia", "Gus", "Gwen", "Gil"]);
    await expect(page.getByTestId("waiting-count")).toHaveText("10 waiting");
    await ctx.close();
  });

  test("TV: leaderboard rotates in after 30 s and a court call cuts straight back", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser);
    await page.goto(`/display/${scored!.sessionId}`);
    await expect(page.getByTestId("court-board")).toBeVisible();
    await expect(page.getByTestId("leaders-board")).toHaveCount(0);

    await page.clock.fastForward(31_000);
    const leaders = page.getByTestId("leaders-board");
    await expect(leaders).toBeVisible();
    await expect(page.getByTestId("court-board")).toBeHidden();
    const cols = page.getByTestId("leader-column");
    await expect(cols).toHaveCount(3);
    await expect(cols.nth(0)).toHaveAttribute("data-category", "wins");
    await expect(cols.nth(1)).toHaveAttribute("data-category", "streak");
    await expect(cols.nth(2)).toHaveAttribute("data-category", "games");
    // Ana and Ben won both games; everyone played two.
    await expect(cols.nth(0).getByTestId("leader-name")).toHaveText(["Ana", "Ben"]);
    await expect(cols.nth(0)).toContainText("2–0");
    await expect(cols.nth(2).getByTestId("leader-row")).toHaveCount(4);
    const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOTS, "display-leaders-1920x1080.png") });

    // Back to courts at 60 s.
    await page.clock.fastForward(30_000);
    await expect(page.getByTestId("court-board")).toBeVisible();
    await page.clock.fastForward(30_000);
    await expect(leaders).toBeVisible();

    // A court call cuts straight back to the court board, mid-leaders slot.
    await callCourt2(db, scored!);
    await expect(page.getByTestId("court-board")).toBeVisible({ timeout: 20_000 });
    await expect(leaders).toHaveCount(0);
    await expect(page.getByTestId("court").nth(1)).toHaveAttribute("data-calling", "true");
    // And stays there while the court is calling.
    await page.clock.fastForward(31_000);
    await expect(page.getByTestId("leaders-board")).toHaveCount(0);
    await ctx.close();
  });

  test("TV: no rotation without confirmed games, or when the board isn't public", async ({ browser }) => {
    const { ctx, page } = await tvPage(browser);
    await page.goto(`/display/${fresh!.sessionId}`);
    await expect(page.getByTestId("court-board")).toBeVisible();
    await page.clock.fastForward(31_000);
    await page.waitForTimeout(1000);
    await expect(page.getByTestId("leaders-board")).toHaveCount(0);
    await ctx.close();

    await must(db.from("sessions").update({ leaderboard_visibility: "staff" }).eq("id", scored!.sessionId));
    try {
      const tv = await tvPage(browser);
      // Clear court 2's call so only visibility blocks the rotation.
      await must(db.from("matches").update({ status: "cancelled" }).eq("court_id", scored!.courtIds[1]).eq("status", "called"));
      await tv.page.goto(`/display/${scored!.sessionId}`);
      await expect(tv.page.getByTestId("court").nth(1)).toHaveAttribute("data-state", "empty");
      await tv.page.clock.fastForward(31_000);
      await tv.page.waitForTimeout(1000);
      await expect(tv.page.getByTestId("leaders-board")).toHaveCount(0);
      await tv.ctx.close();
    } finally {
      await must(db.from("sessions").update({ leaderboard_visibility: "on" }).eq("id", scored!.sessionId));
    }
  });

  test("watch: court tags, stacks in line, Today's leaders tab", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`/watch/${scored!.sessionId}`);

    const courts = page.getByTestId("court");
    await expect(courts).toHaveCount(2);
    await expect(courts.nth(0).getByTestId("court-tag")).toHaveText("Beginners");
    await expect(courts.nth(1).getByTestId("court-tag")).toHaveText("Advanced");

    const pairRow = page.locator('[data-testid="queue-row"][data-stack="2"]');
    await expect(pairRow).toHaveCount(1);
    await expect(pairRow).toContainText("Pia + Pat");
    await expect(page.locator('[data-testid="queue-row"][data-stack="4"]')).toContainText("Gia + Gus + Gwen + Gil");
    // Ivy, Jo, Kai and Lu were called earlier, so Up next is Pia + Pat waiting for two more
    // (incomplete, not shown) and the group of 4 as a whole foursome.
    await expect(page.getByTestId("up-next").getByTestId("up-next-stack")).toHaveText(["Gia + Gus + Gwen + Gil"]);
    // Searching one member finds the whole stack.
    await page.getByTestId("name-search").fill("gwen");
    await expect(page.getByTestId("queue-row")).toHaveCount(1);
    await expect(page.getByTestId("queue-row")).toContainText("Gia + Gus + Gwen + Gil");
    await page.getByTestId("name-search").fill("");

    await page.getByTestId("watch-tab-today").click();
    const lb = page.getByTestId("watch-leaderboard");
    await expect(lb).toBeVisible();
    await expect(lb.getByTestId("leader-name")).toHaveText(["Ana", "Ben", "Cy", "Dee"]);
    await expect(lb.getByTestId("leader-value").first()).toHaveText("2–0");
    await page.screenshot({ path: path.join(SHOTS, "watch-leaderboard-390x844.png") });

    await page.getByTestId("leader-chip-point_diff").click();
    await expect(lb.getByTestId("leader-value").first()).toHaveText("+11");
    await page.getByTestId("leader-chip-win_pct").click();
    await expect(lb).toContainText("min. 4 games");
    await expect(lb.getByTestId("leaderboard-empty")).toBeVisible();
    for (const c of ["streak", "games", "partners"]) {
      await page.getByTestId(`leader-chip-${c}`).click();
      await expect(lb.getByTestId("leader-row").first()).toBeVisible();
    }

    // Hidden when the board isn't public.
    await must(db.from("sessions").update({ leaderboard_visibility: "staff" }).eq("id", scored!.sessionId));
    try {
      await page.reload();
      await expect(page.getByTestId("court")).toHaveCount(2);
      await expect(page.getByTestId("watch-tab-today")).toHaveCount(0);
    } finally {
      await must(db.from("sessions").update({ leaderboard_visibility: "on" }).eq("id", scored!.sessionId));
    }
    await ctx.close();
  });

  test("ended screen shows the top 3 in Most wins", async ({ browser }) => {
    await must(db.from("sessions").update({ status: "ended" }).eq("id", scored!.sessionId));
    const { ctx, page } = await tvPage(browser);
    await page.goto(`/display/${scored!.sessionId}`);
    await expect(page.getByText("Thanks for playing")).toBeVisible();
    await expect(page.getByTestId("ended-leaders").getByTestId("leader-row")).toHaveCount(2);
    await expect(page.getByTestId("ended-leaders")).toContainText("Ana");
    await ctx.close();
  });
});
