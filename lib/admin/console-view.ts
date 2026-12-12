import { buildUnits, type Candidate, type Stack } from "@/lib/matchmaking";
import { epochMs } from "@/lib/time";

import type { ConsoleData, PlayerStatus, RosterRow } from "./types";

/**
 * Pure view model for the live console (DESIGN §4.2).
 *
 * Courts follow the same rule as public_session_board: venue courts that are
 * active, minus those switched off for this session, in sort order. The queue
 * uses the engine's unit rules (lib/matchmaking buildUnits): an approved stack
 * is one row placed at its latest member's turn, and its members never show up
 * as solos while the stack is active.
 */

export type CourtState = "empty" | "calling" | "in_play";

export interface ConsolePlayer {
  id: string;
  name: string;
  rating: number | null;
  isWalkIn: boolean;
  claimCode: string | null;
  /** The player changed their own rating during this session (Δ level badge). */
  ratingChanged: boolean;
  status: PlayerStatus;
  gamesPlayed: number;
  /** ms since wait_since (only meaningful while ready). */
  waitMs: number;
  /** ms since break_started_at, when on break. */
  breakMs: number | null;
  /** Break timeout ran out and the "Still here?" prompt is showing. */
  idlePrompted: boolean;
}

export interface SlotPlayer extends ConsolePlayer {
  team: "A" | "B";
  checkedIn: boolean;
}

export interface CourtMatchView {
  id: string;
  status: "called" | "in_progress";
  calledAt: string;
  startedAt: string | null;
  /** In play: since started_at. Calling: since called_at. */
  elapsedMs: number;
  /** Earliest check-in deadline among unchecked players (walk-ins get 1.5×). */
  checkinRemainingMs: number | null;
  teamA: SlotPlayer[];
  teamB: SlotPlayer[];
  checkedInCount: number;
  /** Walk-ins on a calling court who have not checked in: the organizer calls these out. */
  callOut: string[];
  hasWalkIn: boolean;
}

export interface CourtView {
  courtId: string;
  label: string;
  tag: string | null;
  state: CourtState;
  match: CourtMatchView | null;
}

export interface QueueEntry {
  /** 1-based position among queue rows. */
  position: number;
  unitId: string;
  kind: "solo" | "pair" | "group";
  players: ConsolePlayer[];
  /** ms since the unit's place in line (max member wait for stacks). */
  waitMs: number;
  /** Every member is ready; a paused stack keeps its place but is skipped. */
  eligible: boolean;
  /** Names of members on break, for a paused stack. */
  waitingOn: string[];
}

export interface ConsoleView {
  courts: CourtView[];
  queue: QueueEntry[];
  onBreak: ConsolePlayer[];
  /** Ready players who can be dragged onto a court (solo queue rows only). */
  assignable: ConsolePlayer[];
  freeCourtIds: string[];
  counts: { queued: number; onBreak: number; onCourt: number; left: number };
  /** Head of the queue, the default substitute. */
  queueHead: ConsolePlayer | null;
}

// Microsecond-precise, so ties within a millisecond sort like the database (lib/time).
const ms = (iso: string | null | undefined): number | null => (iso ? epochMs(iso) : null);

export function rosterRating(r: Pick<RosterRow, "self_rating" | "dupr_rating">): number | null {
  const v = r.self_rating ?? r.dupr_rating;
  return v == null ? null : Number(v);
}

function toPlayer(r: RosterRow, now: number): ConsolePlayer {
  const wait = ms(r.wait_since);
  const brk = ms(r.break_started_at);
  return {
    id: r.player_id,
    name: r.display_name,
    rating: rosterRating(r),
    isWalkIn: r.is_walk_in,
    claimCode: r.claim_code ?? null,
    ratingChanged: r.rating_changed_at != null,
    status: r.status,
    gamesPlayed: r.games_played ?? 0,
    waitMs: wait == null ? 0 : Math.max(0, now - wait),
    breakMs: r.status === "break" && brk != null ? Math.max(0, now - brk) : null,
    idlePrompted: r.status === "break" && r.idle_prompted_at != null,
  };
}

export function deriveConsoleView(data: ConsoleData, now: number): ConsoleView {
  const { session } = data;
  const roster = data.roster.filter((r) => r.kicked_at == null);
  const players = new Map<string, ConsolePlayer>();
  for (const r of roster) players.set(r.player_id, toPlayer(r, now));

  // --- Courts -------------------------------------------------------------
  const sc = new Map(data.sessionCourts.map((s) => [s.court_id, s]));
  const courtRows = data.courts
    .filter((c) => c.active && (sc.get(c.id)?.active ?? true))
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));

  const activeMatches = data.matches.filter((m) => m.status === "called" || m.status === "in_progress");
  const inMatch = new Set<string>();
  const checkinMs = session.checkin_seconds * 1000;

  const courts: CourtView[] = courtRows.map((c) => {
    const m = activeMatches.find((x) => x.court_id === c.id);
    const tag = sc.get(c.id)?.tag ?? c.default_tag ?? null;
    if (!m) return { courtId: c.id, label: c.label, tag, state: "empty", match: null };

    const calledAt = ms(m.called_at) ?? now;
    const slots: SlotPlayer[] = data.matchPlayers
      .filter((mp) => mp.match_id === m.id)
      .map((mp) => {
        inMatch.add(mp.player_id);
        const base: ConsolePlayer = players.get(mp.player_id) ?? {
          id: mp.player_id,
          name: "Unknown",
          rating: null,
          isWalkIn: false,
          claimCode: null,
          ratingChanged: false,
          status: "called",
          gamesPlayed: 0,
          waitMs: 0,
          breakMs: null,
          idlePrompted: false,
        };
        return { ...base, team: (mp.team === "B" ? "B" : "A") as SlotPlayer["team"], checkedIn: mp.checked_in_at != null };
      })
      // Walk-ins first so their names are called out first; then by name.
      .sort((a, b) => Number(b.isWalkIn) - Number(a.isWalkIn) || a.name.localeCompare(b.name));

    const calling = m.status === "called";
    let remaining: number | null = null;
    if (calling) {
      for (const s of slots) {
        if (s.checkedIn) continue;
        const deadline = calledAt + checkinMs * (s.isWalkIn ? 1.5 : 1);
        const left = Math.max(0, deadline - now);
        remaining = remaining == null ? left : Math.min(remaining, left);
      }
    }
    const started = ms(m.started_at);
    const match: CourtMatchView = {
      id: m.id,
      status: calling ? "called" : "in_progress",
      calledAt: m.called_at,
      startedAt: m.started_at,
      elapsedMs: Math.max(0, now - (calling ? calledAt : (started ?? calledAt))),
      checkinRemainingMs: remaining,
      teamA: slots.filter((s) => s.team === "A"),
      teamB: slots.filter((s) => s.team === "B"),
      checkedInCount: slots.filter((s) => s.checkedIn).length,
      callOut: calling ? slots.filter((s) => s.isWalkIn && !s.checkedIn).map((s) => s.name) : [],
      hasWalkIn: slots.some((s) => s.isWalkIn),
    };
    return { courtId: c.id, label: c.label, tag, state: calling ? "calling" : "in_play", match };
  });

  // --- Queue (engine unit rules) -------------------------------------------
  const present = roster.filter(
    (r) => (r.status === "ready" || r.status === "break") && !inMatch.has(r.player_id),
  );
  const candidates: Candidate[] = present.map((r) => ({
    playerId: r.player_id,
    rating: rosterRating(r) ?? 3,
    waitSince: ms(r.wait_since) ?? now,
    gamesPlayed: r.games_played ?? 0,
    sitOutsInARow: r.sit_outs_in_a_row ?? 0,
    status: r.status === "break" ? "break" : "ready",
  }));
  const presentIds = new Set(present.map((r) => r.player_id));
  const stacks: Stack[] = data.stacks
    .filter((s) => s.status === "active")
    .map((s) => ({
      id: s.id,
      kind: s.kind,
      memberIds: data.stackMembers
        .filter((m) => m.stack_id === s.id && presentIds.has(m.player_id))
        .map((m) => m.player_id),
    }));

  const { all } = buildUnits(candidates, stacks, null);
  const queue: QueueEntry[] = [];
  for (const u of all) {
    const members = u.memberIds.map((id) => players.get(id)).filter((p): p is ConsolePlayer => !!p);
    // A solo on break is listed under "On break", not in the line.
    if (u.kind === "solo" && members[0]?.status !== "ready") continue;
    if (!members.some((p) => p.status === "ready")) continue;
    queue.push({
      position: queue.length + 1,
      unitId: u.id,
      kind: u.kind,
      players: members,
      waitMs: Math.max(0, now - u.waitSince),
      eligible: u.eligible,
      waitingOn: members.filter((p) => p.status !== "ready").map((p) => p.name),
    });
  }

  const onBreak = roster
    .filter((r) => r.status === "break")
    .map((r) => players.get(r.player_id)!)
    .sort((a, b) => (b.breakMs ?? 0) - (a.breakMs ?? 0));

  const assignable = queue
    .filter((q) => q.kind === "solo" && q.eligible)
    .map((q) => q.players[0]);

  return {
    courts,
    queue,
    onBreak,
    assignable,
    freeCourtIds: courts.filter((c) => c.state === "empty").map((c) => c.courtId),
    counts: {
      queued: queue.reduce((n, q) => n + q.players.filter((p) => p.status === "ready").length, 0),
      onBreak: onBreak.length,
      onCourt: inMatch.size,
      left: roster.filter((r) => r.status === "left").length,
    },
    queueHead: assignable[0] ?? null,
  };
}
