/** Session leaderboard shaping (PRD §7.2, DESIGN §3.4a). Pure. */

export type LeaderboardCategory = "wins" | "win_pct" | "point_diff" | "streak" | "games" | "partners";

/** One row of get_session_leaderboard(session, category). */
export interface LeaderboardRow {
  rank: number;
  display_name: string;
  is_walk_in: boolean;
  games: number;
  wins: number;
  losses: number;
  win_pct: number | null;
  point_diff: number;
  distinct_partners: number;
  longest_streak: number;
  current_streak: number;
  is_me: boolean;
}

export const WIN_PCT_MIN_GAMES = 4;

export const CATEGORIES: { id: LeaderboardCategory; chip: string; title: string }[] = [
  { id: "wins", chip: "Wins", title: "Most wins" },
  { id: "win_pct", chip: "Win %", title: "Best win %" },
  { id: "point_diff", chip: "+/-", title: "Point difference" },
  { id: "streak", chip: "🔥 Streak", title: "Hot streak" },
  { id: "games", chip: "Games", title: "Iron player" },
  { id: "partners", chip: "Partners", title: "Social butterfly" },
];

export function isCategory(v: string | null | undefined): v is LeaderboardCategory {
  return CATEGORIES.some((c) => c.id === v);
}

export function medal(rank: number): string {
  return rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : "";
}

export function formatDiff(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}

export function formatRecord(r: Pick<LeaderboardRow, "wins" | "losses">): string {
  return `${r.wins}–${r.losses}`;
}

/** The highlighted number on the right of a row, per category. */
export function categoryValue(category: LeaderboardCategory, r: LeaderboardRow): string {
  switch (category) {
    case "wins":
      return formatDiff(r.point_diff);
    case "win_pct":
      return r.win_pct === null ? "—" : `${Math.round(Number(r.win_pct) * 100)}%`;
    case "point_diff":
      return formatDiff(r.point_diff);
    case "streak":
      return `🔥${r.longest_streak}`;
    case "games":
      return `${r.games}`;
    case "partners":
      return `${r.distinct_partners}`;
  }
}

export interface LeaderboardView {
  ranked: LeaderboardRow[];
  /** Win %: players under the minimum, greyed under "Not enough games yet". */
  notEnough: LeaderboardRow[];
  /** My row (ranked or not-enough), for the pinned "You" row. */
  me: LeaderboardRow | null;
  meRanked: boolean;
}

/**
 * Arrange the board. For Win %, the RPC leaves out players under the minimum, so
 * they come from another category's rows (`allRows`, e.g. the Games board).
 */
export function shapeLeaderboard(
  category: LeaderboardCategory,
  rows: LeaderboardRow[],
  allRows: LeaderboardRow[] = [],
): LeaderboardView {
  const ranked = [...rows].sort((a, b) => a.rank - b.rank || a.display_name.localeCompare(b.display_name));
  let notEnough: LeaderboardRow[] = [];
  if (category === "win_pct") {
    const rankedNames = new Set(ranked.map((r) => `${r.display_name}|${r.is_me}`));
    notEnough = allRows
      .filter((r) => r.games < WIN_PCT_MIN_GAMES && !rankedNames.has(`${r.display_name}|${r.is_me}`))
      .sort((a, b) => b.games - a.games || a.display_name.localeCompare(b.display_name));
  }
  const rankedMe = ranked.find((r) => r.is_me) ?? null;
  const me = rankedMe ?? notEnough.find((r) => r.is_me) ?? null;
  return { ranked, notEnough, me, meRanked: !!rankedMe };
}

/** Coerce RPC rows (numeric arrives as string or number, bigint rank likewise). */
export function normalizeRows(raw: unknown): LeaderboardRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r: Record<string, unknown>) => ({
    rank: Number(r.rank ?? 0),
    display_name: String(r.display_name ?? "Player"),
    is_walk_in: !!r.is_walk_in,
    games: Number(r.games ?? 0),
    wins: Number(r.wins ?? 0),
    losses: Number(r.losses ?? 0),
    win_pct: r.win_pct === null || r.win_pct === undefined ? null : Number(r.win_pct),
    point_diff: Number(r.point_diff ?? 0),
    distinct_partners: Number(r.distinct_partners ?? 0),
    longest_streak: Number(r.longest_streak ?? 0),
    current_streak: Number(r.current_streak ?? 0),
    is_me: !!r.is_me,
  }));
}
