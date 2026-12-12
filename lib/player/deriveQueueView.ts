import { estimateGamesUntilPlay, estimateWaitMinutes } from "@/lib/matchmaking";
import { epochMs } from "@/lib/time";

import type {
  MatchStatus,
  PlayerSnapshot,
  RatingMode,
  SessionPlayerRow,
  SessionStatus,
} from "./types";

/** Which full screen /s/[sessionId] shows. */
export type PlayerScreen =
  | "not_member"
  | "kicked"
  | "ended"
  | "left"
  | "still_here"
  | "break"
  | "called"
  | "on_court"
  | "waiting";

export interface CourtView {
  courtId: string;
  label: string;
  /** No match, a match waiting for check-in, or a match being played. */
  state: "empty" | "called" | "in_progress";
  teamA: string[];
  teamB: string[];
  /** ISO time the current state started (called_at or started_at). */
  since: string | null;
  includesMe: boolean;
}

export interface MyMatchView {
  matchId: string;
  courtId: string;
  courtLabel: string;
  status: MatchStatus;
  myTeam: "A" | "B";
  teammates: string[];
  opponents: string[];
  calledAt: string;
  startedAt: string | null;
  /** Epoch ms when the check-in window closes (called_at + checkin_seconds). */
  checkinDeadline: number;
  checkedIn: boolean;
}

export interface QueueView {
  screen: PlayerScreen;
  sessionId: string;
  sessionName: string;
  sessionStatus: SessionStatus;
  paused: boolean;
  venueName: string | null;
  ratingMode: RatingMode;
  myPlayerId: string | null;
  myName: string | null;
  /** 1-based place among ready players, or null when not waiting. */
  position: number | null;
  playersAhead: number | null;
  queueLength: number;
  /** Estimated minutes until called; null when no estimate is possible. */
  etaMinutes: number | null;
  /**
   * Game lengths until I play (estimateGamesUntilPlay): 0 = a free court takes me
   * now, null when nothing is running and no court is free.
   */
  gamesUntilPlay: number | null;
  activeCourts: number;
  /** Active courts with no called / in-progress match right now. */
  freeCourts: number;
  myMatch: MyMatchView | null;
  courts: CourtView[];
  /** The next foursomes in line (up to 4 groups of 4 names), "You" for the caller. */
  upNext: string[][];
  gamesToday: number;
  breakStartedAt: string | null;
  idlePromptedAt: string | null;
  /** Epoch ms when an unanswered "Still here?" turns into Left. */
  stillHereDeadline: number | null;
}

/** "Still here?" auto-leave delay after the prompt (ARCHITECTURE §7). */
export const STILL_HERE_GRACE_MS = 5 * 60_000;
const UP_NEXT_GROUPS = 4;

/**
 * Courts that free up at the engine ETA's rate: the ones mid-game, or every
 * active court when none is running yet (they all start once the free ones fill).
 */
function runningCourts(activeCourts: number, freeCourts: number): number {
  const running = activeCourts - freeCourts;
  return running > 0 ? running : activeCourts;
}

// Microsecond-precise, so ties within a millisecond sort like the database (lib/time).
const ms = (iso: string) => epochMs(iso);

function byQueueOrder(a: SessionPlayerRow, b: SessionPlayerRow): number {
  const diff = ms(a.wait_since) - ms(b.wait_since);
  if (diff !== 0) return diff;
  return a.player_id < b.player_id ? -1 : a.player_id > b.player_id ? 1 : 0;
}

/**
 * Pure: turn the raw rows of one session into what the player screen renders.
 * Queue order matches the database's queue_head(): ready players, not in an active
 * match, by wait_since then player id. (Phase 2 stacks are not reflected yet.)
 */
export function deriveQueueView(snap: PlayerSnapshot): QueueView {
  const { session, venue, me } = snap;
  const nameOf = new Map(snap.players.map((p) => [p.id, p.display_name]));
  if (me) nameOf.set(me.id, me.display_name);
  const label = (id: string) => (me && id === me.id ? "You" : (nameOf.get(id) ?? "Player"));

  // Courts in play this session: active at the venue, and not switched off for the session.
  const sessionCourtActive = new Map(snap.sessionCourts.map((sc) => [sc.court_id, sc.active]));
  const activeCourts = snap.courts
    .filter((c) => c.active && (sessionCourtActive.get(c.id) ?? true))
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
  const courtLabel = new Map(snap.courts.map((c) => [c.id, c.label]));

  const activeMatches = snap.matches.filter((m) => m.status === "called" || m.status === "in_progress");
  const playersByMatch = new Map<string, typeof snap.matchPlayers>();
  for (const mp of snap.matchPlayers) {
    const list = playersByMatch.get(mp.match_id) ?? [];
    list.push(mp);
    playersByMatch.set(mp.match_id, list);
  }
  const inActiveMatch = new Set<string>();
  for (const m of activeMatches) {
    for (const mp of playersByMatch.get(m.id) ?? []) inActiveMatch.add(mp.player_id);
  }

  const courts: CourtView[] = activeCourts.map((c) => {
    const match = activeMatches.find((m) => m.court_id === c.id);
    if (!match) {
      return { courtId: c.id, label: c.label, state: "empty", teamA: [], teamB: [], since: null, includesMe: false };
    }
    const mps = playersByMatch.get(match.id) ?? [];
    const team = (t: "A" | "B") => mps.filter((mp) => mp.team === t).map((mp) => label(mp.player_id));
    return {
      courtId: c.id,
      label: c.label,
      state: match.status === "called" ? "called" : "in_progress",
      teamA: team("A"),
      teamB: team("B"),
      since: match.status === "called" ? match.called_at : (match.started_at ?? match.called_at),
      includesMe: !!me && mps.some((mp) => mp.player_id === me.id),
    };
  });

  const queue = snap.sessionPlayers
    .filter((sp) => sp.status === "ready" && !sp.kicked_at && !inActiveMatch.has(sp.player_id))
    .sort(byQueueOrder);

  const mine = me ? snap.sessionPlayers.find((sp) => sp.player_id === me.id) : undefined;

  // My active match, if any.
  let myMatch: MyMatchView | null = null;
  if (me) {
    for (const m of activeMatches) {
      const mps = playersByMatch.get(m.id) ?? [];
      const myRow = mps.find((mp) => mp.player_id === me.id);
      if (!myRow) continue;
      const myTeam = myRow.team === "B" ? "B" : "A";
      myMatch = {
        matchId: m.id,
        courtId: m.court_id,
        courtLabel: courtLabel.get(m.court_id) ?? "Court",
        status: m.status,
        myTeam,
        teammates: mps.filter((mp) => mp.team === myTeam && mp.player_id !== me.id).map((mp) => label(mp.player_id)),
        opponents: mps.filter((mp) => mp.team !== myTeam).map((mp) => label(mp.player_id)),
        calledAt: m.called_at,
        startedAt: m.started_at,
        checkinDeadline: ms(m.called_at) + session.checkin_seconds * 1000,
        checkedIn: myRow.checked_in_at !== null,
      };
      break;
    }
  }

  let screen: PlayerScreen;
  if (!me || !mine) screen = "not_member";
  else if (mine.kicked_at) screen = "kicked";
  else if (session.status === "ended") screen = "ended";
  else if (mine.status === "left") screen = "left";
  else if (mine.status === "break" && mine.idle_prompted_at) screen = "still_here";
  else if (mine.status === "break") screen = "break";
  else if (myMatch?.status === "called") screen = "called";
  else if (myMatch?.status === "in_progress" || mine.status === "on_court") screen = "on_court";
  else screen = "waiting";

  const freeCourts = courts.filter((c) => c.state === "empty").length;
  const running = runningCourts(activeCourts.length, freeCourts);

  const myIndex = screen === "waiting" && me ? queue.findIndex((sp) => sp.player_id === me.id) : -1;
  const playersAhead = myIndex >= 0 ? myIndex : null;

  return {
    screen,
    sessionId: session.id,
    sessionName: session.name?.trim() || "Open play",
    sessionStatus: session.status,
    paused: session.status === "paused",
    venueName: venue?.name ?? null,
    ratingMode: venue?.rating_mode ?? "internal",
    myPlayerId: me?.id ?? null,
    myName: me?.display_name ?? null,
    position: playersAhead === null ? null : playersAhead + 1,
    playersAhead,
    queueLength: queue.length,
    etaMinutes:
      playersAhead === null
        ? null
        : estimateWaitMinutes(playersAhead, running, session.avg_game_seconds, freeCourts),
    gamesUntilPlay: playersAhead === null ? null : estimateGamesUntilPlay(playersAhead, running, freeCourts),
    activeCourts: activeCourts.length,
    freeCourts,
    myMatch,
    courts,
    upNext: Array.from({ length: Math.min(UP_NEXT_GROUPS, Math.ceil(queue.length / 4)) }, (_, g) =>
      queue.slice(g * 4, g * 4 + 4).map((sp) => label(sp.player_id)),
    ),
    gamesToday: mine?.games_played ?? 0,
    breakStartedAt: mine?.break_started_at ?? null,
    idlePromptedAt: mine?.idle_prompted_at ?? null,
    stillHereDeadline: mine?.idle_prompted_at ? ms(mine.idle_prompted_at) + STILL_HERE_GRACE_MS : null,
  };
}
