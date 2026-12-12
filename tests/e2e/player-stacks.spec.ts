import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/supabase/database.types";

/**
 * Stacks (PRD F15 / F15a, DESIGN §3.2 "My stack") against the local Supabase stack:
 *   PORT=3001 npx playwright test tests/e2e/player-stacks.spec.ts
 * Own venue ("player-stacks-e2e"), so it never touches other workers' data.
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
  // Paused: nothing auto-fills the court while the test arranges the queue.
  const session = await must(
    admin
      .from("sessions")
      .insert({ venue_id: venue.id, name: `${slug} Open`, status: "paused", stacks_enabled: true, auto_approve_pairs: false })
      .select("id")
      .single(),
  );
  const token = (await must(admin.rpc("rotate_join_token", { session: session.id }))) as string;
  return { sessionId: session.id, token };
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

async function join(page: Page, token: string, name: string, stackCode?: string) {
  await page.goto(`/j/${token}`);
  await page.getByLabel("Your name").fill(name);
  if (stackCode) {
    await page.getByRole("button", { name: "Have a stack code" }).click();
    await page.getByLabel("Stack code").fill(stackCode);
  }
  await page.getByRole("button", { name: "JOIN THE QUEUE" }).click();
}

async function phone(browser: Browser, baseURL: string | undefined) {
  const ctx = await browser.newContext({ baseURL });
  return { ctx, page: await ctx.newPage() };
}

async function shot(page: Page, name: string) {
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
}

test.describe("player stacks", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!url || !serviceKey, "NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");

  test("create a pair, partner joins by code, organizer approves → both 'Partnered with'", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    const admin = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } });
    const { sessionId, token } = await setupSession(admin, "player-stacks-e2e");
    await addWalkIn(admin, sessionId, "Pstk Filler", 30);

    const ana = await phone(browser, baseURL);
    const ben = await phone(browser, baseURL);

    // Ana joins and creates a pair from the ⋯ menu.
    await join(ana.page, token, "Pstk Ana");
    await ana.page.waitForURL(`**/s/${sessionId}`);
    await ana.page.getByRole("button", { name: "More options" }).click();
    await ana.page.getByRole("link", { name: "Stack with friends" }).click();
    await ana.page.waitForURL(`**/s/${sessionId}/stack`);
    await ana.page.getByRole("button", { name: /Partner up/ }).click();
    const code = (await ana.page.getByTestId("stack-code").textContent({ timeout: 15_000 }))!.trim();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    await expect(ana.page.getByTestId("stack-status")).toHaveText("Forming 1/2");
    await shot(ana.page, "player-stack-code");

    // Ben joins the session with the stack code on the join form.
    await join(ben.page, token, "Pstk Ben", code);
    await ben.page.waitForURL(`**/s/${sessionId}/stack**`);
    await expect(ben.page.getByTestId("stack-status")).toHaveText("Waiting for organizer", { timeout: 15_000 });
    await expect(ana.page.getByTestId("stack-status")).toHaveText("Waiting for organizer", { timeout: 20_000 });

    // Organizer approves (service role = trusted server).
    const stack = await must(
      admin.from("stacks").select("id, status").eq("session_id", sessionId).eq("code", code).single(),
    );
    expect(stack.status).toBe("pending_approval");
    await must(admin.rpc("staff_approve_stack", { stack: stack.id }));

    // Both queue screens: "Partnered with …" and the pair's position.
    await ana.page.goto(`/s/${sessionId}`);
    await ben.page.goto(`/s/${sessionId}`);
    await expect(ana.page.getByTestId("my-stack")).toContainText("Partnered with Pstk Ben", { timeout: 15_000 });
    await expect(ben.page.getByTestId("my-stack")).toContainText("Partnered with Pstk Ana", { timeout: 15_000 });
    // The pair queues at Ben's (later) turn: behind the filler, #2 for both.
    await expect(ana.page.getByTestId("position")).toHaveText("#2");
    await expect(ben.page.getByTestId("position")).toHaveText("#2");
    await expect(ana.page.getByRole("button", { name: "Unstack" })).toBeVisible();
    await shot(ana.page, "player-stack-pair-card");

    // Unstack: both are solo again.
    await ana.page.getByRole("button", { name: "Unstack" }).click();
    await expect(ana.page.getByTestId("my-stack")).toHaveCount(0, { timeout: 15_000 });
    await expect(ben.page.getByTestId("my-stack")).toHaveCount(0, { timeout: 20_000 });

    await ana.ctx.close();
    await ben.ctx.close();
    await must(admin.from("sessions").update({ status: "ended" }).eq("id", sessionId));
  });

  test("stack of 4: earlier members see 'Held for your stack'", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const admin = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } });
    const { sessionId, token } = await setupSession(admin, "player-stacks4-e2e");
    await addWalkIn(admin, sessionId, "Pstk Early", 60);

    const jess = await phone(browser, baseURL);
    await join(jess.page, token, "Pstk Jess");
    await jess.page.waitForURL(`**/s/${sessionId}`);
    await expect(jess.page.getByTestId("position")).toHaveText("#2");

    // Three friends who joined after Jess, and two solo players in between.
    const me = await must(
      admin.from("players").select("id").eq("display_name", "Pstk Jess").order("created_at", { ascending: false }).limit(1).single(),
    );
    await addWalkIn(admin, sessionId, "Pstk Solo1", -1);
    await addWalkIn(admin, sessionId, "Pstk Solo2", -2);
    const friends = [
      await addWalkIn(admin, sessionId, "Pstk Kai", -3),
      await addWalkIn(admin, sessionId, "Pstk Lu", -4),
      await addWalkIn(admin, sessionId, "Pstk Max", -5),
    ];
    const stack = await must(
      admin
        .from("stacks")
        .insert({ session_id: sessionId, kind: "group", code: "HKMP", created_by: me.id, status: "pending_approval" })
        .select("id")
        .single(),
    );
    await must(
      admin.from("stack_members").insert([me.id, ...friends].map((player_id) => ({ stack_id: stack.id, player_id }))),
    );
    await must(admin.rpc("staff_approve_stack", { stack: stack.id }));

    // Queue: Early, Solo1, Solo2, then the stack at Max's turn → #4.
    await jess.page.reload();
    await expect(jess.page.getByTestId("held")).toHaveText("Held for your stack", { timeout: 15_000 });
    await expect(jess.page.getByText("Your stack plays at Pstk Max's turn — #4").first()).toBeVisible();
    await expect(jess.page.getByTestId("position")).toHaveCount(0);
    await expect(jess.page.getByRole("button", { name: "Cancel stack" })).toBeVisible();
    await shot(jess.page, "player-stack-held");

    // Cancel: Jess gets her own place back (#2).
    await jess.page.getByRole("button", { name: "Cancel stack" }).click();
    await expect(jess.page.getByTestId("position")).toHaveText("#2", { timeout: 15_000 });

    await jess.ctx.close();
    await must(admin.from("sessions").update({ status: "ended" }).eq("id", sessionId));
  });
});
