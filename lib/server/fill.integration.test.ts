/**
 * Integration: real engine + real assign_court against the local Supabase stack.
 * Skipped unless SUPABASE_DB_URL is set. Reads the API URL and service-role key
 * from the environment (or .env.local). Creates its own venue per test, prefixed
 * "p1-server-it", and deletes it afterwards.
 */
import { existsSync, readFileSync } from "node:fs";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { Database } from "@/lib/supabase/database.types";

import { loadEngineInput } from "./engine-io";
import { AUTO_FILL_OFF, countFreeCourts, fillCourt, fillFreeCourts, pickWithShuffle } from "./fill";

const enabled = !!process.env.SUPABASE_DB_URL;
if (enabled && existsSync(".env.local")) {
  for (const [k, v] of Object.entries(parseEnv(".env.local"))) process.env[k] ??= v;
}

function parseEnv(path: string): Record<string, string> {
  const text = readFileSync(path, "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, "");
  }
  return out;
}

const createdVenues: string[] = [];
const createdPlayers: string[] = [];
const createdUsers: string[] = [];

function admin(): SupabaseClient<Database> {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function ok<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  if (data == null) throw new Error("no data");
  return data as NonNullable<T>;
}

/** A live session with `courts` courts and `players` ready players (ratings 2.5–4.5). */
async function seedSession(db: SupabaseClient<Database>, label: string, courts: number, players: number) {
  const venue = await ok(db.from("venues").insert({ name: `p1-server-it ${label} ${Date.now()}` }).select("id").single());
  createdVenues.push(venue.id);
  const courtRows = await ok(
    db
      .from("courts")
      .insert(Array.from({ length: courts }, (_, i) => ({ venue_id: venue.id, label: `Court ${i + 1}`, sort_order: i + 1 })))
      .select("id, sort_order"),
  );
  const session = await ok(
    db.from("sessions").insert({ venue_id: venue.id, name: `p1-server-it ${label}`, status: "live" }).select("id").single(),
  );
  await ok(db.from("session_courts").insert(courtRows.map((c) => ({ session_id: session.id, court_id: c.id }))).select("court_id"));
  const playerRows = await ok(
    db
      .from("players")
      .insert(
        Array.from({ length: players }, (_, i) => ({
          display_name: `it-${label}-${i + 1}`.slice(0, 24),
          self_rating: 2.5 + (i % 5) * 0.5,
        })),
      )
      .select("id"),
  );
  createdPlayers.push(...playerRows.map((p) => p.id));
  const t0 = Date.now() - 60 * 60_000;
  await ok(
    db.from("session_players").insert(
      playerRows.map((p, i) => ({
        session_id: session.id,
        player_id: p.id,
        wait_since: new Date(t0 + i * 30_000).toISOString(),
      })),
    ).select("id"),
  );
  return {
    sessionId: session.id,
    courtIds: courtRows.sort((a, b) => a.sort_order - b.sort_order).map((c) => c.id),
    playerIds: playerRows.map((p) => p.id),
  };
}

async function activeAssignments(db: SupabaseClient<Database>, sessionId: string) {
  const matches = await ok(
    db.from("matches").select("id, court_id, status, match_players(player_id, team)").eq("session_id", sessionId),
  );
  return matches.filter((m) => m.status === "called" || m.status === "in_progress");
}

afterAll(async () => {
  if (!enabled) return;
  const db = admin();
  // Sessions first: matches reference courts without a cascade.
  if (createdVenues.length) {
    await ok(db.from("sessions").delete().in("venue_id", createdVenues).select("id"));
    await ok(db.from("venues").delete().in("id", createdVenues).select("id"));
  }
  if (createdPlayers.length) await ok(db.from("players").delete().in("id", createdPlayers).select("id"));
  for (const id of createdUsers) await db.auth.admin.deleteUser(id);
});

/** Give a seeded player a real login and return a client signed in as them. */
async function signInAs(db: SupabaseClient<Database>, playerId: string) {
  const email = `p2-server-it-${playerId.slice(0, 8)}-${Date.now()}@test.local`;
  const password = "p2-server-it-pass";
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(error?.message ?? "createUser failed");
  createdUsers.push(data.user.id);
  await ok(db.from("players").update({ auth_user_id: data.user.id }).eq("id", playerId).select("id"));
  const client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(signIn.error.message);
  return client;
}

describe.skipIf(!enabled)("fill integration (local Supabase)", () => {
  it("fills 2 courts from 8 players with 8 distinct players", async () => {
    const db = admin();
    const s = await seedSession(db, "8x2", 2, 8);
    const r = await fillFreeCourts(s.sessionId, db);

    expect(r.skipped).toEqual([]);
    expect(r.filled.map((f) => f.courtId)).toEqual(s.courtIds);
    const matches = await activeAssignments(db, s.sessionId);
    expect(matches).toHaveLength(2);
    const ids = matches.flatMap((m) => m.match_players.map((mp) => mp.player_id));
    expect(new Set(ids).size).toBe(8);
    expect(matches.every((m) => m.match_players.filter((mp) => mp.team === "A").length === 2)).toBe(true);

    const statuses = await ok(db.from("session_players").select("status").eq("session_id", s.sessionId));
    expect(statuses.every((x) => x.status === "called")).toBe(true);

    // Nothing left to fill: a second pass skips nothing and fills nothing.
    expect(await fillFreeCourts(s.sessionId, db)).toEqual({ filled: [], skipped: [] });
  });

  it("realistic density: 4 courts, 40 players — 16 distinct players called, longest waiters first", async () => {
    const db = admin();
    const s = await seedSession(db, "40x4", 4, 40);
    const r = await fillFreeCourts(s.sessionId, db);

    expect(r.filled).toHaveLength(4);
    const ids = (await activeAssignments(db, s.sessionId)).flatMap((m) => m.match_players.map((mp) => mp.player_id));
    expect(new Set(ids).size).toBe(16);
    // Fairness: every court is anchored by the longest waiter still free, so the
    // four longest waiters overall are all on court.
    for (const p of s.playerIds.slice(0, 4)) expect(ids).toContain(p);
    // Passed-over players got a sit-out recorded; nobody picked keeps one.
    const sp = await ok(db.from("session_players").select("player_id, status, sit_outs_in_a_row").eq("session_id", s.sessionId));
    expect(sp.filter((x) => x.status === "called").every((x) => x.sit_outs_in_a_row === 0)).toBe(true);
    expect(sp.filter((x) => x.status === "ready")).toHaveLength(24);
  });

  it("two concurrent fillCourt calls on different courts never double-book a player", async () => {
    const db = admin();
    for (let round = 0; round < 3; round++) {
      // 10 players, 2 courts: both calls see the same pool and pick the same anchor.
      const s = await seedSession(db, `race${round}`, 2, 10);
      const [a, b] = await Promise.all([
        fillCourt(s.sessionId, s.courtIds[0], admin()),
        fillCourt(s.sessionId, s.courtIds[1], admin()),
      ]);
      expect(a.ok && b.ok).toBe(true);
      const matches = await activeAssignments(db, s.sessionId);
      expect(matches).toHaveLength(2);
      const ids = matches.flatMap((m) => m.match_players.map((mp) => mp.player_id));
      expect(ids).toHaveLength(8);
      expect(new Set(ids).size).toBe(8);
    }
  });

  it("retries after a real 'not ready' conflict on the first assign_court", async () => {
    const db = admin();
    const s = await seedSession(db, "forced-race", 1, 6);
    // Wrap the client: just before the FIRST assign_court, another court "takes"
    // the first picked player (they go on break), so the real RPC refuses with
    // "not ready" and fillCourt must reload and retry.
    const calls: { player_id: string }[][] = [];
    let stolen: string | null = null;
    const wrapped = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return async (fn: string, args: { picks: { player_id: string }[] }) => {
          if (fn === "assign_court") {
            calls.push(args.picks);
            if (calls.length === 1) {
              stolen = args.picks[0].player_id;
              await ok(
                target
                  .from("session_players")
                  .update({ status: "break", break_started_at: new Date().toISOString() })
                  .eq("session_id", s.sessionId)
                  .eq("player_id", stolen)
                  .select("id"),
              );
            }
          }
          return (target.rpc as unknown as (f: string, a: unknown) => PromiseLike<unknown>).call(target, fn, args);
        };
      },
    }) as SupabaseClient<Database>;

    const r = await fillCourt(s.sessionId, s.courtIds[0], wrapped);

    expect(calls).toHaveLength(2);
    expect(r.ok).toBe(true);
    const matches = await activeAssignments(db, s.sessionId);
    expect(matches).toHaveLength(1);
    const ids = matches[0].match_players.map((mp) => mp.player_id);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain(stolen);
  });

  it("skips when the session is not live and when too few players are ready", async () => {
    const db = admin();
    const s = await seedSession(db, "few", 1, 3);
    expect(await fillCourt(s.sessionId, s.courtIds[0], db)).toEqual({
      ok: false,
      courtId: s.courtIds[0],
      reason: "not enough ready players",
    });
    await ok(db.from("sessions").update({ status: "paused" }).eq("id", s.sessionId).select("id"));
    const r = await fillFreeCourts(s.sessionId, db);
    expect(r).toEqual({ filled: [], skipped: [{ courtId: s.courtIds[0], reason: "session is paused" }] });
  });

  it("phase 2: report_score frees the court at once and the next fill takes it", async () => {
    const db = admin();
    const s = await seedSession(db, "p2-report", 1, 8);
    const first = await fillFreeCourts(s.sessionId, db);
    expect(first.filled).toHaveLength(1);
    const m1 = first.filled[0];
    for (const pid of [...m1.teamA, ...m1.teamB]) await ok(db.rpc("staff_check_in", { match: m1.matchId, player: pid }));

    const player = await signInAs(db, m1.teamA[0]);
    const reported = await ok(player.rpc("report_score", { match: m1.matchId, a: 11, b: 6 }));
    expect(reported).toMatchObject({ status: "completed", score_a: 11, score_b: 6, confirmed_by: null });

    // Court free, the four players back in the queue right away.
    expect(await activeAssignments(db, s.sessionId)).toHaveLength(0);
    const back = await ok(
      db.from("session_players").select("status, games_played").eq("session_id", s.sessionId).in("player_id", [...m1.teamA, ...m1.teamB]),
    );
    expect(back.every((x) => x.status === "ready" && x.games_played === 1)).toBe(true);

    // The caller POSTs /fill next: the court refills with the four who were waiting.
    const next = await fillFreeCourts(s.sessionId, db);
    expect(next.filled.map((f) => f.courtId)).toEqual([s.courtIds[0]]);
    const waited = s.playerIds.filter((p) => ![...m1.teamA, ...m1.teamB].includes(p));
    expect([...next.filled[0].teamA, ...next.filled[0].teamB].sort()).toEqual(waited.sort());

    // Unconfirmed: not on the leaderboard yet; the other team confirms → it counts.
    const lb = await ok(db.rpc("get_session_leaderboard", { session: s.sessionId, category: "games" }).select());
    expect(lb).toHaveLength(0);
    const opponent = await signInAs(db, m1.teamB[0]);
    await ok(opponent.rpc("confirm_score", { match: m1.matchId, agree: true }));
    const lb2 = await ok(db.rpc("get_session_leaderboard", { session: s.sessionId, category: "games" }).select());
    expect(lb2).toHaveLength(4);
  });

  it("phase 2: auto_fill off — automatic fills skip, an explicit court fill still works", async () => {
    const db = admin();
    const s = await seedSession(db, "p2-autofill", 2, 8);
    await ok(db.from("sessions").update({ auto_fill: false }).eq("id", s.sessionId).select("id"));

    expect(await fillFreeCourts(s.sessionId, db)).toEqual({
      filled: [],
      skipped: s.courtIds.map((courtId) => ({ courtId, reason: AUTO_FILL_OFF })),
    });
    expect(await activeAssignments(db, s.sessionId)).toHaveLength(0);

    const accepted = await fillCourt(s.sessionId, s.courtIds[1], db);
    expect(accepted.ok).toBe(true);
    expect(await activeAssignments(db, s.sessionId)).toHaveLength(1);
  });

  it("phase 2: fillCourt(shuffle = 2) commits the pick fill-preview showed for shuffle=2", async () => {
    const db = admin();
    const s = await seedSession(db, "p2-shuffle", 1, 10);
    const { input } = await loadEngineInput(s.sessionId, s.courtIds[0], db, await countFreeCourts(s.sessionId, s.courtIds[0], db));
    const preview = pickWithShuffle(input, 2, true)!;
    const best = pickWithShuffle(input, 0)!;
    expect(preview.index).toBe(2);
    expect([...preview.pick.teamA, ...preview.pick.teamB].sort()).not.toEqual([...best.pick.teamA, ...best.pick.teamB].sort());

    const r = await fillCourt(s.sessionId, s.courtIds[0], db, undefined, 2);
    expect(r).toMatchObject({ ok: true, teamA: preview.pick.teamA, teamB: preview.pick.teamB });
  });
});
