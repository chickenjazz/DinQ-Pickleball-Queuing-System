"use client";

import { useEffect, useState } from "react";

import { fetchLeaderboard, type LeaderCategory, type LeaderRow } from "./leaderboard";

export type LeadersByCategory = Partial<Record<LeaderCategory, LeaderRow[]>>;

/**
 * Leaderboard rows for some categories of one session, fetched while `enabled` and again
 * whenever `refreshKey` changes. Keeps the last good rows on error. `data` is null until
 * the first fetch finishes.
 */
export function useLeaders(
  sessionId: string,
  categories: readonly LeaderCategory[],
  { enabled, refreshKey }: { enabled: boolean; refreshKey?: string | number },
): { data: LeadersByCategory | null; error: string | null } {
  const [state, setState] = useState<{ key: string; data: LeadersByCategory | null; error: string | null }>({
    key: "",
    data: null,
    error: null,
  });
  const cats = categories.join(",");
  const key = `${sessionId}|${cats}`;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const list = cats.split(",") as LeaderCategory[];
    Promise.all(list.map((c) => fetchLeaderboard(sessionId, c)))
      .then((rows) => {
        if (cancelled) return;
        const data: LeadersByCategory = {};
        list.forEach((c, i) => (data[c] = rows[i]));
        setState({ key, data, error: null });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, cats, key, enabled, refreshKey]);

  // Rows from another session/category set are stale: hide them until the new fetch lands.
  if (!enabled || state.key !== key) return { data: null, error: null };
  return { data: state.data, error: state.error };
}
