import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/supabase/database.types";

/**
 * Score report → back in queue → opponent confirms → leaderboard (PRD F16, F20a):
 *   PORT=3001 npx playwright test tests/e2e/player-score.spec.ts
 * Needs the phase-2 score-flow migration (report_score ends the match). Own venue
 * ("player-score-e2e").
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
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const shots = path.join(process.cwd(), "tests", "e2e", "screenshots");

type Admin = SupabaseClient<Database>;

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as NonNullable<T>;
}

async function setupSession(admin: Admin, slug: string) {
  let venue = (await admin.from("venues").select("id").eq("slug", slug).maybeSingle()).data;
  if (!venue) {
    venue = await must(admin.from("venues").insert({ name: `${slug} Club`, slug }).select("id").single());
    await must(admin.from("courts").insert([{ venue_id: venue.id, label: "Court 1", sort_order: 1 }]));
  }
  const courts = await must(admin.from("courts").select("id").eq("venue_id", venue.id));
  await must(
    admin
      .from("matches")
      .update({ status: "cancelled", ended_at: new Date().toISOString() })
      .in("court_id", courts.map((c) => c.id))
      .in("status", ["called", "in_progress"]),
  );
  await must(admin.from("sessions").update({ status: "ended" }).eq("venue_id", venue.id).in("status", ["live", "paused"]));
  const session = await must(
    admin
      .from("sessions")
      .insert({ venue_id: venue.id, name: `${slug} Open`, status: "live", leaderboard_visibility: "on" })
      .select("id")
      .single(),
  );
  const token = (await must(admin.rpc("rotate_join_token", { session: session.id }))) as string;
  return { sessionId: session.id, token, courtId: courts[0].id };
}

async function addWalkIn(admin: Admin, sessionId: string, name: string, waitMinutesAgo: number) {
  const p = await must(
    admin.from("players").insert({ display_name: name, self_rating: 3.5, is_walk_in: true }).select("id").single(),
  );
  await must(
    admin.from("session_players").insert({
      session_id: sessionId,
      player_id: p.id,
      added_by_staff: true,
      wait_since: new Date(Date.now() - waitMinutesAgo * 60_000).toISOString(),
    }),
  );
  return p.id;
}

async function join(page: Page, token: string, name: string) {
  await page.goto(`/j/${token}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "JOIN THE QUEUE" }).click();
}

async function playerId(admin: Admin, sessionId: string, name: string) {
  const rows = await must(
    admin.from("session_players").select("player_id, players!inner(display_name)").eq("session_id", sessionId),
  );
  const row = (rows as unknown as { player_id: string; players: { display_name: string } }[]).find(
    (r) => r.players.display_name === name,
  );
  if (!row) throw new Error(`no player ${name}`);
  return row.player_id;
}

async function phone(browser: Browser, baseURL: string | undefined) {
  const ctx = await browser.newContext({ baseURL });
  return { ctx, page: await ctx.newPage() };
}

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
}

test.describe("player score flow", () => {
  test.skip(!url || !serviceKey, "NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");

  test("report score → back in line; opponent confirms → on the leaderboard", async ({ browser, baseURL }) => {
    test.setTimeout(150_000);
    const admin = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } });
    const probe = await admin.from("sessions").select("auto_fill" as "id").limit(1);
    test.skip(!!probe.error, "phase-2 score-flow migration not applied to this database");

    const { sessionId, token, courtId } = await setupSession(admin, "player-score-e2e");
    const wally = await addWalkIn(admin, sessionId, "Pscr Wally", 20);
    const wendy = await addWalkIn(admin, sessionId, "Pscr Wendy", 19);

    const jess = await phone(browser, baseURL);
    const opp = await phone(browser, baseURL);
    await join(jess.page, token, "Pscr Jess");
    await jess.page.waitForURL(`**/s/${sessionId}`);
    await join(opp.page, token, "Pscr Omar");
    await opp.page.waitForURL(`**/s/${sessionId}`);

    // Seed an in-progress match: Jess + Wally (A) vs Omar + Wendy (B).
    const jessId = await playerId(admin, sessionId, "Pscr Jess");
    const omarId = await playerId(admin, sessionId, "Pscr Omar");
    await must(
      admin.rpc("assign_court", {
        session: sessionId,
        court: courtId,
        picks: [
          { player_id: jessId, team: "A" },
          { player_id: wally, team: "A" },
          { player_id: omarId, team: "B" },
          { player_id: wendy, team: "B" },
        ],
        source: "manual",
      }),
    );
    const match = await must(admin.from("matches").select("id").eq("session_id", sessionId).eq("status", "called").single());
    for (const p of [jessId, wally, omarId, wendy]) {
      await must(admin.rpc("staff_check_in", { match: match.id, player: p }));
    }
    // Pause, so the /fill after reporting (phase-1 route or auto_fill on) can't call the same four straight back.
    await must(admin.from("sessions").update({ status: "paused" }).eq("id", sessionId));

    // Jess reports 11–7 from the on-court screen.
    await jess.page.reload();
    await expect(jess.page.getByText("You're playing on")).toBeVisible({ timeout: 15_000 });
    await jess.page.getByRole("button", { name: "Report score" }).click();
    const sheet = jess.page.getByRole("dialog", { name: "Report score" });
    await expect(sheet.getByRole("button", { name: "Send score" })).toBeDisabled(); // 0–0 is a tie
    for (let i = 0; i < 11; i++) await sheet.getByRole("button", { name: "Your team: add a point" }).click();
    for (let i = 0; i < 7; i++) await sheet.getByRole("button", { name: "Them: add a point" }).click();
    await expect(sheet.getByTestId("score-ours")).toHaveText("11");
    await expect(sheet.getByTestId("score-theirs")).toHaveText("7");
    await expect(sheet.getByText("You won 11–7")).toBeVisible();
    await shot(jess.page, "player-score-sheet");
    await sheet.getByRole("button", { name: "Send score" }).click();

    // Ended immediately: Jess is back in line.
    await expect(jess.page.getByText("Score sent — you're back in line")).toBeVisible({ timeout: 15_000 });
    await expect(jess.page.getByTestId("position")).toBeVisible({ timeout: 15_000 });
    await expect(jess.page.getByTestId("recent-games")).toContainText("Score pending");
    const ended = await must(admin.from("matches").select("status").eq("id", match.id).single());
    expect(ended.status).toBe("completed");

    // Omar (other team) gets the confirm prompt.
    const prompt = opp.page.getByTestId("confirm-score");
    await expect(prompt).toContainText("Confirm 7–11 vs Pscr Jess & Pscr Wally?", { timeout: 20_000 });
    await shot(opp.page, "player-score-confirm");
    await prompt.getByRole("button", { name: "Confirm" }).click();
    await expect(prompt).toHaveCount(0, { timeout: 15_000 });
    await expect(opp.page.getByTestId("recent-games")).toContainText("Score confirmed ✓", { timeout: 15_000 });
    await expect(jess.page.getByTestId("recent-games")).toContainText("Score confirmed ✓", { timeout: 20_000 });

    // The leaderboard counts it: Jess 1–0, pinned "You" row.
    await jess.page.getByRole("link", { name: "🏆 Leaderboard" }).click();
    await jess.page.waitForURL(`**/s/${sessionId}/leaderboard**`);
    await expect(jess.page.getByTestId("leaderboard-me")).toContainText("You (Pscr Jess)", { timeout: 15_000 });
    await expect(jess.page.getByTestId("leaderboard-me")).toContainText("1–0");
    await expect(jess.page.getByTestId("leaderboard-row").first()).toContainText("🥇");
    await shot(jess.page, "player-leaderboard");

    // Win %: everyone is under the 4-game minimum.
    await jess.page.getByRole("tab", { name: "Win %" }).click();
    await expect(jess.page.getByText("min. 4 games")).toBeVisible();
    await expect(jess.page.getByText("Not enough games yet")).toBeVisible({ timeout: 15_000 });
    await shot(jess.page, "player-leaderboard-winpct");

    // Organizer turns the board off.
    await must(admin.from("sessions").update({ leaderboard_visibility: "off" }).eq("id", sessionId));
    await jess.page.reload();
    await expect(jess.page.getByText("The organizer has turned the leaderboard off")).toBeVisible({ timeout: 15_000 });

    await jess.ctx.close();
    await opp.ctx.close();
    await must(admin.from("sessions").update({ status: "ended" }).eq("id", sessionId));
  });
});
