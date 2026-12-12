import { epochMs } from "@/lib/time";

import type { FinishedMatchRow, MatchPlayerRow } from "./types";

/** Unconfirmed reports auto-confirm this long after the match ended (PRD F16). */
export const CONFIRM_WINDOW_MS = 10 * 60_000;
/** Steppers go to 15 and keep going for win-by-2 games ("15+"). */
export const SCORE_MAX = 30;

/** How a finished game counts (DESIGN §3.4: "Score confirmed ✓ / pending / disputed"). */
export type ScoreState = "confirmed" | "pending" | "disputed" | "voided" | "no_score";

export interface RecentGameView {
  matchId: string;
  myScore: number | null;
  theirScore: number | null;
  won: boolean | null;
  teammates: string[];
  opponents: string[];
  state: ScoreState;
  endedAt: string | null;
}

/** "Confirm 11–7 vs Ana & Ben?" for a score the other team reported. */
export interface ConfirmPromptView {
  matchId: string;
  myScore: number;
  theirScore: number;
  /** The reporting team (my opponents). */
  opponents: string[];
  /** Epoch ms after which it auto-confirms and the prompt disappears. */
  expiresAt: number;
}

export function scoreState(m: FinishedMatchRow): ScoreState {
  const scored = m.score_a !== null && m.score_b !== null;
  if (m.status === "disputed") return "disputed";
  if (m.status === "cancelled") return "voided";
  if (!scored) return "no_score";
  // Confirmed by the other team, or entered by staff (no player reported it).
  if (m.confirmed_at || m.confirmed_by !== null || m.reported_by === null) return "confirmed";
  return "pending";
}

/**
 * Pure: my finished games, newest first, and the scores I'm asked to confirm.
 * Cancelled matches without a score were calls that never played: left out.
 */
export function deriveScoreViews(
  matches: FinishedMatchRow[],
  matchPlayers: MatchPlayerRow[],
  myId: string,
  label: (playerId: string) => string,
): { confirmPrompts: ConfirmPromptView[]; recentGames: RecentGameView[] } {
  const byMatch = new Map<string, MatchPlayerRow[]>();
  for (const mp of matchPlayers) {
    const list = byMatch.get(mp.match_id) ?? [];
    list.push(mp);
    byMatch.set(mp.match_id, list);
  }

  const recentGames: RecentGameView[] = [];
  const confirmPrompts: ConfirmPromptView[] = [];
  const sorted = [...matches].sort((a, b) => epochMs(b.ended_at ?? "") - epochMs(a.ended_at ?? "") || 0);
  for (const m of sorted) {
    const mps = byMatch.get(m.id) ?? [];
    const mine = mps.find((mp) => mp.player_id === myId);
    if (!mine) continue;
    const state = scoreState(m);
    if (state === "voided" && (m.score_a === null || m.score_b === null)) continue;
    const myTeam = mine.team === "B" ? "B" : "A";
    const scored = m.score_a !== null && m.score_b !== null;
    const myScore = scored ? (myTeam === "A" ? m.score_a! : m.score_b!) : null;
    const theirScore = scored ? (myTeam === "A" ? m.score_b! : m.score_a!) : null;
    // Stable order (match_players has none): the reporter first, then by name.
    const ordered = [...mps].sort(
      (x, y) =>
        Number(y.player_id === m.reported_by) - Number(x.player_id === m.reported_by) ||
        label(x.player_id).localeCompare(label(y.player_id)),
    );
    const teammates = ordered.filter((mp) => mp.team === myTeam && mp.player_id !== myId).map((mp) => label(mp.player_id));
    const opponents = ordered.filter((mp) => mp.team !== myTeam).map((mp) => label(mp.player_id));
    recentGames.push({
      matchId: m.id,
      myScore,
      theirScore,
      won: myScore !== null && theirScore !== null ? myScore > theirScore : null,
      teammates,
      opponents,
      state,
      endedAt: m.ended_at,
    });

    if (m.status === "completed" && state === "pending" && m.ended_at) {
      const reporterTeam = mps.find((mp) => mp.player_id === m.reported_by)?.team;
      if (reporterTeam && reporterTeam !== mine.team) {
        confirmPrompts.push({
          matchId: m.id,
          myScore: myScore!,
          theirScore: theirScore!,
          opponents,
          expiresAt: epochMs(m.ended_at) + CONFIRM_WINDOW_MS,
        });
      }
    }
  }
  return { confirmPrompts, recentGames };
}

/** Score sheet validation: whole numbers 0..SCORE_MAX, and no ties. */
export function validateScore(ours: number, theirs: number): string | null {
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= SCORE_MAX;
  if (!ok(ours) || !ok(theirs)) return `Scores go from 0 to ${SCORE_MAX}.`;
  if (ours === theirs) return "A game can't end in a tie.";
  return null;
}

/** report_score takes team A's score first: map "ours / theirs" onto A / B. */
export function toTeamScores(myTeam: "A" | "B", ours: number, theirs: number): { a: number; b: number } {
  return myTeam === "A" ? { a: ours, b: theirs } : { a: theirs, b: ours };
}

/** "Ana & Ben" for prompts and recent games. */
export function andNames(names: string[]): string {
  if (names.length === 0) return "—";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}
