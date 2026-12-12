import { buildUnits, type Candidate, type Stack } from "@/lib/matchmaking";
import { epochMs } from "@/lib/time";

import type { ConsoleData, MatchRow, PlayerStatus, RosterRow } from "./types";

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
  /** session_players.court_tag_pref (null = any court). */
  tagPref: string | null;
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

/** The score of the match that just ended on a court, flashed on its card. */
export interface LastScore {
  matchId: string;
  a: number;
  b: number;
  teamA: string[];
  teamB: string[];
  confirmed: boolean;
  endedAt: string;
}

export interface CourtView {
  courtId: string;
  label: string;
  tag: string | null;
  state: CourtState;
  match: CourtMatchView | null;
  /** Set for LAST_SCORE_MS after a match with a score ends here. */
  lastScore: LastScore | null;
}

/** A stack waiting for the organizer (requests tray, DESIGN §4.2). */
export interface StackRequestView {
  id: string;
  kind: "group" | "pair";
  names: string[];
  /** Queue position the stack would take: its latest member's turn. */
  playsAtPosition: number | null;
  /** The member whose turn the stack plays at. */
  playsAtName: string | null;
}

/** A disputed match for the disputes tray (F16). */
export interface DisputeView {
  matchId: string;
  courtLabel: string;
  teamA: string[];
  teamB: string[];
  /** The reported score (null when none was reported). */
  scoreA: number | null;
  scoreB: number | null;
  reportedBy: string | null;
  reportedTeam: "A" | "B" | null;
  endedAt: string | null;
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
  /** The stack's id for pair / group rows (Disband). */
  stackId: string | null;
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
  /** Stacks waiting for approval, oldest first. */
  requests: StackRequestView[];
  /** Disputed matches, oldest first. */
  disputes: DisputeView[];
  /** Reported scores the other team hasn't confirmed yet (auto-confirm after 10 min). */
  pendingScores: DisputeView[];
  /** Distinct tags of the session's active courts (queue tag filter). */
  tags: string[];
  /** sessions.auto_fill (default on). */
  autoFill: boolean;
}

/** How long a court card shows the score of the match that just ended. */
export const LAST_SCORE_MS = 3 * 60_000;

// Microsecond-precise, so ties within a millisecond sort like the database (lib/time).
const ms = (iso: string | null | undefined): number | null => (iso ? epochMs(iso) : null);

export function rosterRating(r: Pick<RosterRow, "self_rating" | "dupr_rating">): number | null {
  const v = r.self_rating ?? r.dupr_rating;
  return v == null ? null : Number(v);
}

function toPlayer(r: RosterRow, now: number, tagPref?: string | null): ConsolePlayer {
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
    tagPref: tagPref ?? null,
  };
}

/** Requests-tray line: "Stack of 4: Jess, Ben, Cy, Dee — plays at Jess's turn (#6)" / "Pair: Ana + Ben". */
export function describeRequest(r: StackRequestView): string {
  if (r.kind === "pair") return `Pair: ${r.names.join(" + ")}`;
  const turn =
    r.playsAtName && r.playsAtPosition != null
      ? ` — plays at ${r.playsAtName}'s turn (#${r.playsAtPosition})`
      : r.playsAtPosition != null
        ? ` — plays at #${r.playsAtPosition}`
        : "";
  return `Stack of ${r.names.length}: ${r.names.join(", ")}${turn}`;
}

/**
 * Queue rows that fit a court tag: every member either prefers that tag or has
 * no preference. null = no filter.
 */
export function filterQueueByTag(queue: QueueEntry[], tag: string | null): QueueEntry[] {
  if (!tag) return queue;
  const t = tag.trim().toLowerCase();
  return queue.filter((e) => e.players.every((p) => p.tagPref == null || p.tagPref.trim().toLowerCase() === t));
}

export function deriveConsoleView(data: ConsoleData, now: number): ConsoleView {
  const { session } = data;
  const roster = data.roster.filter((r) => r.kicked_at == null);
  const prefs = data.tagPrefs ?? {};
  const players = new Map<string, ConsolePlayer>();
  for (const r of roster) players.set(r.player_id, toPlayer(r, now, prefs[r.player_id]));
  const nameOf = (id: string) => players.get(id)?.name ?? "Unknown";

  // --- Courts -------------------------------------------------------------
  const sc = new Map(data.sessionCourts.map((s) => [s.court_id, s]));
  const courtRows = data.courts
    .filter((c) => c.active && (sc.get(c.id)?.active ?? true))
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));

  const activeMatches = data.matches.filter((m) => m.status === "called" || m.status === "in_progress");
  const teamNames = (matchId: string, team: "A" | "B") =>
    data.matchPlayers
      .filter((mp) => mp.match_id === matchId && mp.team === team)
      .map((mp) => nameOf(mp.player_id))
      .sort((a, b) => a.localeCompare(b));
  const lastScoreFor = (courtId: string): LastScore | null => {
    let best: MatchRow | null = null;
    for (const m of data.matches) {
      if (m.court_id !== courtId || m.status !== "completed" || m.score_a == null || m.score_b == null) continue;
      const ended = ms(m.ended_at);
      if (ended == null || now - ended > LAST_SCORE_MS) continue;
      if (!best || ended > (ms(best.ended_at) ?? 0)) best = m;
    }
    if (!best) return null;
    return {
      matchId: best.id,
      a: best.score_a!,
      b: best.score_b!,
      teamA: teamNames(best.id, "A"),
      teamB: teamNames(best.id, "B"),
      // confirmed_at, not confirmed_by: auto and staff confirmations set confirmed_by to the reporter.
      confirmed: best.confirmed_at != null,
      endedAt: best.ended_at!,
    };
  };
  const inMatch = new Set<string>();
  const checkinMs = session.checkin_seconds * 1000;

  const courts: CourtView[] = courtRows.map((c) => {
    const m = activeMatches.find((x) => x.court_id === c.id);
    const tag = sc.get(c.id)?.tag ?? c.default_tag ?? null;
    const lastScore = lastScoreFor(c.id);
    if (!m) return { courtId: c.id, label: c.label, tag, state: "empty", match: null, lastScore };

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
          tagPref: null,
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
    return { courtId: c.id, label: c.label, tag, state: calling ? "calling" : "in_play", match, lastScore };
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
  // Stack rows list members in the order they joined (creator first), like the request.
  const joinIdx = new Map(data.stackMembers.map((m, i) => [`${m.stack_id}|${m.player_id}`, i] as const));
  const memberIdx = new Map<string, number>();
  for (const [k, i] of joinIdx) memberIdx.set(k.slice(k.indexOf("|") + 1), i);
  const joinOrder = (id: string) => memberIdx.get(id) ?? Number.MAX_SAFE_INTEGER;
  const queue: QueueEntry[] = [];
  for (const u of all) {
    const ordered = u.kind === "solo" ? u.memberIds : [...u.memberIds].sort((a, b) => joinOrder(a) - joinOrder(b));
    const members = ordered.map((id) => players.get(id)).filter((p): p is ConsolePlayer => !!p);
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
      stackId: u.kind === "solo" ? null : u.id.slice(u.id.indexOf(":") + 1),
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

  // --- Stack requests ----------------------------------------------------------
  const soloPosition = new Map<string, number>();
  for (const q of queue) if (q.kind === "solo") soloPosition.set(q.players[0].id, q.position);
  const pendingIds = data.stacks.filter((s) => s.status === "pending_approval").map((s) => s.id);
  let requests: StackRequestView[];
  if (data.stackRequests) {
    requests = data.stackRequests.map((r) => {
      // The stack plays at its latest member's turn: the member furthest back.
      const at = r.members.reduce<(typeof r.members)[number] | null>(
        (acc, m) => (m.position != null && (acc?.position == null || m.position > acc.position) ? m : acc),
        null,
      );
      return {
        id: r.id,
        kind: r.kind,
        names: r.members.map((m) => m.name),
        playsAtPosition: r.playsAtPosition ?? at?.position ?? null,
        playsAtName:
          (r.playsAtPosition != null ? r.members.find((m) => m.position === r.playsAtPosition)?.name : at?.name) ?? null,
      };
    });
  } else {
    // Fallback until staff_stack_requests ships: derive from the pending stacks.
    requests = pendingIds.map((id) => {
      const stack = data.stacks.find((s) => s.id === id)!;
      const memberIds = data.stackMembers.filter((m) => m.stack_id === id).map((m) => m.player_id);
      const ranked = memberIds
        .map((pid) => ({ pid, pos: soloPosition.get(pid) ?? null }))
        .filter((x) => x.pos != null) as { pid: string; pos: number }[];
      const latest = ranked.sort((a, b) => b.pos - a.pos)[0] ?? null;
      return {
        id,
        kind: stack.kind,
        names: memberIds.map(nameOf),
        playsAtPosition: latest?.pos ?? null,
        playsAtName: latest ? nameOf(latest.pid) : null,
      };
    });
  }

  // --- Disputes ----------------------------------------------------------------
  const labelOf = new Map(data.courts.map((c) => [c.id, c.label]));
  const toScoreView = (m: MatchRow): DisputeView => {
    const reporterTeam = m.reported_by
      ? (data.matchPlayers.find((mp) => mp.match_id === m.id && mp.player_id === m.reported_by)?.team ?? null)
      : null;
    return {
      matchId: m.id,
      courtLabel: labelOf.get(m.court_id) ?? "Court",
      teamA: teamNames(m.id, "A"),
      teamB: teamNames(m.id, "B"),
      scoreA: m.score_a,
      scoreB: m.score_b,
      reportedBy: m.reported_by ? nameOf(m.reported_by) : null,
      reportedTeam: reporterTeam === "A" || reporterTeam === "B" ? reporterTeam : null,
      endedAt: m.ended_at,
    };
  };
  const byEnded = (a: MatchRow, b: MatchRow) => (ms(a.ended_at) ?? 0) - (ms(b.ended_at) ?? 0);
  const disputes = data.matches.filter((m) => m.status === "disputed").sort(byEnded).map(toScoreView);
  const pendingScores = data.matches
    .filter((m) => m.status === "completed" && m.score_a != null && m.reported_by != null && m.confirmed_at == null)
    .sort(byEnded)
    .map(toScoreView);

  const tags = [...new Set(courts.map((c) => c.tag?.trim()).filter((t): t is string => !!t))].sort((a, b) =>
    a.localeCompare(b),
  );

  return {
    requests,
    disputes,
    pendingScores,
    tags,
    autoFill: session.auto_fill ?? true,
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
