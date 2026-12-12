import { estimateGamesUntilPlay, estimateWaitMinutes } from "@/lib/matchmaking";
import { epochMs } from "@/lib/time";

import { deriveScoreViews, type ConfirmPromptView, type RecentGameView } from "./scores";
import type {
  MatchStatus,
  MyStackRpcEntry,
  PlayerSnapshot,
  RatingMode,
  SessionPlayerRow,
  SessionStatus,
  StackKind,
  StackStatus,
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

export interface StackMemberView {
  name: string;
  /** Ready in the queue (not on break / left). */
  ready: boolean;
  isMe: boolean;
  /** The member who waited least: the stack plays at their turn. */
  isLatest: boolean;
}

/** A stack I'm in (DESIGN §3.2 "My stack"). */
export interface MyStackView {
  id: string;
  kind: StackKind;
  /** 4 for a group, 2 for a pair. */
  size: number;
  code: string;
  status: StackStatus;
  members: StackMemberView[];
  /** 1-based queue position the stack plays at (queued stacks only). */
  playsAtPosition: number | null;
  /** Name of the latest member ("You" for me), whose turn the stack plays at. */
  latestName: string | null;
  /** I was ahead of the latest member: my own place is held for the stack (groups only). */
  held: boolean;
  /** Members not ready (on break), by name. */
  waitingOn: string[];
  /** For a pair: my partner's name. */
  partnerName: string | null;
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
  /**
   * 1-based place among ready players, or null when not waiting. In a queued stack
   * it is the stack's place (the latest member's turn).
   */
  position: number | null;
  /** My place is held for my queued stack of 4: show "Held for your stack" instead of #N. */
  held: boolean;
  /** Stacks I'm in: forming / pending_approval / active / playing. */
  myStacks: MyStackView[];
  /** Ids of my stacks the organizer declined (toast once). */
  declinedStackIds: string[];
  /** Opponents reported a score I should confirm or dispute (filter by expiresAt at render). */
  confirmPrompts: ConfirmPromptView[];
  /** My finished games this session, newest first. */
  recentGames: RecentGameView[];
  stacksEnabled: boolean;
  /** Distinct tags of the session's active courts (empty: no court preference item). */
  courtTags: string[];
  /** My court tag preference; null = any court. */
  courtTagPref: string | null;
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

const OPEN_STACK: StackStatus[] = ["forming", "pending_approval", "active", "playing"];
export const stackSize = (kind: StackKind) => (kind === "group" ? 4 : 2);

/**
 * Pure: turn the raw rows of one session into what the player screen renders.
 * Queue order matches public_session_board / the engine: ready players, not in an
 * active match, by their unit's wait (an approved stack queues at its latest
 * member's wait_since, PRD §7 rule 3), then their own wait_since, then player id.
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

  // Stacks: an approved (active) stack queues at max(member.wait_since).
  const spById = new Map(snap.sessionPlayers.map((sp) => [sp.player_id, sp]));
  const membersOf = new Map<string, string[]>();
  for (const m of [...snap.stackMembers].sort((a, b) => ms(a.created_at) - ms(b.created_at))) {
    const list = membersOf.get(m.stack_id) ?? [];
    list.push(m.player_id);
    membersOf.set(m.stack_id, list);
  }
  const latestMemberOf = (stackId: string): SessionPlayerRow | null => {
    let latest: SessionPlayerRow | null = null;
    for (const pid of membersOf.get(stackId) ?? []) {
      const row = spById.get(pid);
      if (row && (!latest || byQueueOrder(row, latest) > 0)) latest = row;
    }
    return latest;
  };
  // Groups first so a player in both an active group and pair is placed with the group.
  const activeStacks = snap.stacks
    .filter((st) => st.status === "active")
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "group" ? -1 : 1));
  const unitWait = new Map<string, number>();
  const activeStackOf = new Map<string, string>();
  for (const st of activeStacks) {
    const latest = latestMemberOf(st.id);
    if (!latest) continue;
    for (const pid of membersOf.get(st.id) ?? []) {
      if (activeStackOf.has(pid)) continue;
      activeStackOf.set(pid, st.id);
      unitWait.set(pid, ms(latest.wait_since));
    }
  }
  const unitKey = (sp: SessionPlayerRow) => unitWait.get(sp.player_id) ?? ms(sp.wait_since);

  const queue = snap.sessionPlayers
    .filter((sp) => sp.status === "ready" && !sp.kicked_at && !inActiveMatch.has(sp.player_id))
    .sort((a, b) => unitKey(a) - unitKey(b) || byQueueOrder(a, b));
  const queueIndex = new Map(queue.map((sp, i) => [sp.player_id, i]));

  const mine = me ? snap.sessionPlayers.find((sp) => sp.player_id === me.id) : undefined;

  // My stacks, from the table rows; get_my_stacks (when available) decides which are mine.
  const localStacks: MyStackView[] = [];
  if (me) {
    for (const st of snap.stacks) {
      if (!OPEN_STACK.includes(st.status)) continue;
      const ids = membersOf.get(st.id) ?? [];
      if (!ids.includes(me.id)) continue;
      const latest = st.status === "active" ? latestMemberOf(st.id) : null;
      const firstIndex = ids.reduce<number | null>((best, pid) => {
        const i = queueIndex.get(pid);
        return i === undefined ? best : best === null ? i : Math.min(best, i);
      }, null);
      const queued = st.status === "active" && activeStackOf.get(me.id) === st.id;
      const members = ids.map((pid) => {
        const row = spById.get(pid);
        return {
          name: label(pid),
          ready: row?.status === "ready" || row?.status === "called" || row?.status === "on_court",
          isMe: pid === me.id,
          isLatest: !!latest && latest.player_id === pid,
        };
      });
      localStacks.push({
        id: st.id,
        kind: st.kind,
        size: stackSize(st.kind),
        code: st.code,
        status: st.status,
        members,
        playsAtPosition: queued && firstIndex !== null ? firstIndex + 1 : null,
        latestName: latest ? label(latest.player_id) : null,
        held:
          queued &&
          st.kind === "group" &&
          !!latest &&
          !!mine &&
          latest.player_id !== me.id &&
          ms(mine.wait_since) < ms(latest.wait_since),
        waitingOn: members.filter((m) => !m.ready).map((m) => m.name),
        partnerName: st.kind === "pair" ? (members.find((m) => !m.isMe)?.name ?? null) : null,
      });
    }
  }
  const myStacks = mergeMyStacks(localStacks, snap.myStacksRpc);
  const declinedStackIds = me
    ? snap.stacks
        .filter((st) => st.status === "declined" && (membersOf.get(st.id) ?? []).includes(me.id))
        .map((st) => st.id)
    : [];
  const queuedStack = myStacks.find((st) => st.status === "active" && st.playsAtPosition !== null) ?? null;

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
  // In a queued stack my turn is the stack's turn (the latest member's).
  const unitIndex = myIndex >= 0 && queuedStack?.playsAtPosition ? queuedStack.playsAtPosition - 1 : myIndex;
  const playersAhead = unitIndex >= 0 ? unitIndex : null;

  const tagged = new Set(activeCourts.map((c) => c.id));
  const courtTags = Array.from(
    new Set(
      snap.sessionCourts
        .filter((sc) => sc.active && tagged.has(sc.court_id) && sc.tag && sc.tag.trim())
        .map((sc) => sc.tag!.trim()),
    ),
  ).sort((a, b) => a.localeCompare(b));
  const scores = me
    ? deriveScoreViews(snap.finishedMatches, snap.finishedMatchPlayers, me.id, label)
    : { confirmPrompts: [], recentGames: [] };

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
    held: screen === "waiting" && !!queuedStack?.held,
    myStacks,
    declinedStackIds,
    confirmPrompts: scores.confirmPrompts,
    recentGames: scores.recentGames,
    stacksEnabled: session.stacks_enabled,
    courtTags,
    courtTagPref: mine?.court_tag_pref ?? null,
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

/**
 * get_my_stacks is the authority on which stacks are mine and who is in them; the
 * table rows add queue placement. Without the RPC, the table-derived list stands.
 */
export function mergeMyStacks(local: MyStackView[], rpc: MyStackRpcEntry[] | null): MyStackView[] {
  if (!rpc) return local;
  const byId = new Map(local.map((st) => [st.id, st]));
  const merged: MyStackView[] = rpc.map((r) => {
    const l = byId.get(r.id);
    const members = r.members.map((m) => {
      const lm = l?.members.find((x) => x.isMe === m.isMe && (m.isMe || x.name === m.name));
      // Local rows tell "on break" apart from "on a court"; the RPC only knows status = ready.
      return { name: m.isMe ? "You" : m.name, ready: lm?.ready ?? m.ready, isMe: m.isMe, isLatest: lm?.isLatest ?? false };
    });
    return {
      id: r.id,
      kind: r.kind,
      size: stackSize(r.kind),
      code: r.code,
      status: r.status,
      members,
      playsAtPosition: l?.playsAtPosition ?? r.playsAtPosition ?? null,
      latestName: l?.latestName ?? null,
      held: l?.held ?? false,
      waitingOn: members.filter((m) => !m.ready).map((m) => m.name),
      partnerName: r.kind === "pair" ? (members.find((m) => !m.isMe)?.name ?? null) : null,
    };
  });
  // A stack on court ("playing") is not in get_my_stacks; keep the local one.
  for (const l of local) if (l.status === "playing" && !merged.some((m) => m.id === l.id)) merged.push(l);
  return merged;
}
