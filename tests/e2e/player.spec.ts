import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/supabase/database.types";

/**
 * Player flow against a real local Supabase stack and a dev server:
 *   PORT=3001 npx playwright test tests/e2e/player.spec.ts
 * Creates its own venue / session / filler players with the service role (prefixed
 * "player-e2e"), so it never touches other data. Skips when the env is missing.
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

async function maybe<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}

async function setupSession(admin: Admin) {
  const slug = "player-e2e-club";
  let venue = await maybe(admin.from("venues").select("id").eq("slug", slug).maybeSingle());
  if (!venue) {
    venue = await must(
      admin.from("venues").insert({ name: "player-e2e Club", slug, rating_mode: "internal" }).select("id").single(),
    );
  }
  let courts = await must(admin.from("courts").select("id, label").eq("venue_id", venue.id).order("sort_order"));
  if (courts.length < 2) {
    await must(
      admin.from("courts").insert([
        { venue_id: venue.id, label: "Court 1", sort_order: 1 },
        { venue_id: venue.id, label: "Court 2", sort_order: 2 },
      ]),
    );
    courts = await must(admin.from("courts").select("id, label").eq("venue_id", venue.id).order("sort_order"));
  }
  // Close earlier e2e runs: their open calls would still hold our courts.
  await must(
    admin
      .from("matches")
      .update({ status: "cancelled", ended_at: new Date().toISOString() })
      .in("court_id", courts.map((c) => c.id))
      .in("status", ["called", "in_progress"]),
  );
  // One live session per venue.
  await must(admin.from("sessions").update({ status: "ended" }).eq("venue_id", venue.id).in("status", ["live", "paused"]));
  const session = await must(
    admin
      .from("sessions")
      .insert({ venue_id: venue.id, name: "player-e2e Open", status: "live", checkin_seconds: 120 })
      .select("id")
      .single(),
  );

  // Three walk-in fillers who have been waiting longer than our player.
  const fillers: string[] = [];
  for (const [i, name] of ["Ana", "Ben", "Cy"].entries()) {
    const p = await must(
      admin
        .from("players")
        .insert({ display_name: `${name} e2e`, self_rating: 3.5, is_walk_in: true })
        .select("id")
        .single(),
    );
    await must(
      admin.from("session_players").insert({
        session_id: session.id,
        player_id: p.id,
        added_by_staff: true,
        wait_since: new Date(Date.now() - (10 - i) * 60_000).toISOString(),
      }),
    );
    fillers.push(p.id);
  }

  const token = await must(admin.rpc("rotate_join_token", { session: session.id }));
  return { sessionId: session.id, courts, fillers, token: token as string };
}

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
}

test.describe("player flow", () => {
  // Both tests share the e2e venue and its courts.
  test.describe.configure({ mode: "serial" });
  test.skip(!url || !serviceKey, "NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");

  test("join → queue → break → court call → check in", async ({ page }) => {
    test.setTimeout(120_000);
    const admin = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } });
    const { sessionId, courts, fillers, token } = await setupSession(admin);

    // Join
    await page.goto(`/j/${token}`);
    await expect(page.getByRole("heading", { name: "Join the queue" })).toBeVisible();
    await page.getByLabel("Your name").fill("Jess e2e");
    await expect(page.getByText("“Rallies well, learning to dink and drop”")).toBeVisible();
    await shot(page, "player-join");
    await page.getByRole("button", { name: "JOIN THE QUEUE" }).click();

    // Waiting: behind the three fillers
    await page.waitForURL(`**/s/${sessionId}`);
    await expect(page.getByTestId("position")).toHaveText("#4");
    await expect(page.getByTestId("eta")).toContainText("Next game");
    await expect(page.getByText("Hi Jess e2e")).toBeVisible();
    await shot(page, "player-waiting");

    // Re-opening the QR on the same device goes straight back to the queue (F2)
    await page.goto(`/j/${token}`);
    await page.waitForURL(`**/s/${sessionId}`);
    await expect(page.getByTestId("position")).toHaveText("#4");

    // Break and back
    await page.getByRole("button", { name: "⏸ Break" }).click();
    await expect(page.getByText("Your wait is paused. You keep your place.")).toBeVisible();
    await shot(page, "player-break");
    await page.getByRole("button", { name: "I'm back" }).click();
    await expect(page.getByTestId("position")).toHaveText("#4");

    // Simulate the engine calling this player to Court 1 (service role = trusted server)
    const me = await must(
      admin.from("session_players").select("player_id").eq("session_id", sessionId).not("player_id", "in", `(${fillers.join(",")})`).single(),
    );
    await must(
      admin.rpc("assign_court", {
        session: sessionId,
        court: courts[0].id,
        picks: [
          { player_id: me.player_id, team: "A" },
          { player_id: fillers[0], team: "A" },
          { player_id: fillers[1], team: "B" },
          { player_id: fillers[2], team: "B" },
        ],
        source: "manual",
      }),
    );

    // Called screen arrives via realtime broadcast or the polling fallback
    const call = page.getByRole("alert").filter({ hasText: "YOU'RE UP!" });
    await expect(call).toBeVisible({ timeout: 25_000 });
    await expect(call).toContainText("Court 1");
    await expect(page.getByText("You + Ana e2e")).toBeVisible();
    await expect(page.getByText(/to check in$/)).toBeVisible();
    await shot(page, "player-called");

    await page.getByRole("button", { name: "I'M HERE ✓" }).click();
    await expect(page.getByText("Checked in ✓ — waiting for the others")).toBeVisible();

    // Organizer checks the walk-ins in → match starts → on-court view
    const match = await must(
      admin.from("matches").select("id").eq("session_id", sessionId).eq("status", "called").single(),
    );
    for (const f of fillers) {
      await must(admin.rpc("staff_check_in", { match: match.id, player: f }));
    }
    await page.reload();
    await expect(page.getByText("You're playing on")).toBeVisible({ timeout: 15_000 });
    await shot(page, "player-on-court");

    // Clean up: end the e2e session.
    await must(admin.from("sessions").update({ status: "ended" }).eq("id", sessionId));
  });
  test("walk-in claims their spot with the 4-character code", async ({ page }) => {
    test.setTimeout(90_000);
    const admin = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } });
    const { sessionId, token } = await setupSession(admin);
    const [walkIn] = await must(
      admin.rpc("staff_add_walk_in", { session: sessionId, name: "Rosa e2e", rating: 3 }),
    );

    // /watch links walk-ins here with ?claim=1, which opens the code sheet directly.
    await page.goto(`/j/${token}?claim=1`);
    await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
    await page.getByLabel("Character 1").fill(walkIn.claim_code);
    await expect(page.getByLabel("Character 4")).toHaveValue(walkIn.claim_code[3]);
    await page.getByRole("button", { name: "That's me" }).click();

    await page.waitForURL(`**/s/${sessionId}**`);
    await expect(page.getByText("Hi Rosa e2e")).toBeVisible();
    await expect(page.getByText(/Welcome back, Rosa e2e — you're #4/)).toBeVisible();
    await expect(page.getByTestId("position")).toHaveText("#4");

    await must(admin.from("sessions").update({ status: "ended" }).eq("id", sessionId));
  });
});
