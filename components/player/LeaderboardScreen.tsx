"use client";

import { ArrowLeft, EyeOff, Flame, PhoneOff } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { RankBadge } from "@/components/ui/rank";
import { getLeaderboardVisibility, getSessionLeaderboard } from "@/lib/player/data";
import { friendlyError } from "@/lib/player/format";
import {
  CATEGORIES,
  categoryValue,
  formatRecord,
  shapeLeaderboard,
  WIN_PCT_MIN_GAMES,
  type LeaderboardCategory,
  type LeaderboardRow,
  type LeaderboardView,
} from "@/lib/player/leaderboard";
import { useSessionChannel } from "@/lib/realtime/useSessionChannel";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

import { ballButton, PlayerMessage, PlayerShell } from "./PlayerShell";
import { ReconnectBanner } from "./ReconnectBanner";

type Loaded =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "hidden"; name: string }
  | { kind: "error"; message: string; name: string }
  | { kind: "ok"; name: string; board: LeaderboardView };

function Row({
  r,
  category,
  greyed = false,
  pinned = false,
}: {
  r: LeaderboardRow;
  category: LeaderboardCategory;
  greyed?: boolean;
  pinned?: boolean;
}) {
  return (
    <li
      className={cn(
        "flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 text-base",
        r.is_me ? "border-2 border-court bg-ball/30 font-bold" : "bg-card",
        greyed && "text-muted-foreground",
      )}
      data-testid={pinned ? "leaderboard-me" : "leaderboard-row"}
    >
      {greyed ? (
        <span className="w-[1.75em] shrink-0 text-center font-bold">–</span>
      ) : (
        <RankBadge rank={r.rank} className="text-base" />
      )}
      <span className="min-w-0 flex-1 truncate">
        {pinned ? `You (${r.display_name})` : r.display_name}
        {r.is_walk_in && <PhoneOff aria-label="walk-in" className="ml-1 inline size-3.5 align-[-0.1em] text-muted-foreground" />}
        {r.current_streak >= 2 && (
          <span className="ml-1.5 inline-flex items-center gap-0.5 text-sm font-semibold text-muted-foreground">
            <Flame aria-label="win streak" className="size-3.5" />
            {r.current_streak}
          </span>
        )}
      </span>
      <span className="shrink-0 tabular">{formatRecord(r)}</span>
      <span className="w-14 shrink-0 text-right font-bold tabular">{categoryValue(category, r)}</span>
    </li>
  );
}

/** /s/[sessionId]/leaderboard: today's board (DESIGN §3.4a, PRD §7.2). */
export function LeaderboardScreen({
  sessionId,
  initialCategory,
}: {
  sessionId: string;
  initialCategory: LeaderboardCategory;
}) {
  const [category, setCategory] = useState<LeaderboardCategory>(initialCategory);
  const [state, setState] = useState<Loaded>({ kind: "loading" });

  const load = useCallback(async () => {
    const supabase = createClient();
    let name = "";
    try {
      const session = await getLeaderboardVisibility(supabase, sessionId);
      if (!session) {
        setState({ kind: "missing" });
        return;
      }
      name = session.name?.trim() || "Open play";
      if (session.leaderboard_visibility !== "on") {
        setState({ kind: "hidden", name });
        return;
      }
      const [rows, all] = await Promise.all([
        getSessionLeaderboard(supabase, sessionId, category),
        category === "win_pct" ? getSessionLeaderboard(supabase, sessionId, "games") : Promise.resolve([]),
      ]);
      setState({ kind: "ok", name, board: shapeLeaderboard(category, rows, all) });
    } catch (err) {
      setState({ kind: "error", name, message: friendlyError(err instanceof Error ? err.message : String(err)) });
    }
  }, [sessionId, category]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on category change
    void load();
  }, [load]);
  const { status } = useSessionChannel(sessionId, { onChange: () => void load() });

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("cat", category);
    window.history.replaceState(null, "", url);
  }, [category]);

  if (state.kind === "missing") {
    return <PlayerMessage title="Session not found" body="Scan the QR code at the venue to join." />;
  }

  const title = CATEGORIES.find((c) => c.id === category)!.title;
  const back = (
    <Link
      href={`/s/${sessionId}`}
      className="flex h-11 shrink-0 items-center rounded-full bg-line px-4 text-base font-bold whitespace-nowrap text-court"
    >
      <ArrowLeft aria-hidden className="mr-1 size-5" /> Queue
    </Link>
  );

  return (
    <>
      {status === "reconnecting" && <ReconnectBanner />}
      <PlayerShell title={state.kind === "loading" ? undefined : state.name} right={back}>
        <h1 className="text-[1.75rem] leading-tight font-bold">Leaderboard</h1>

        <div className="mt-3 flex gap-2" role="tablist" aria-label="Board">
          <span
            role="tab"
            aria-selected="true"
            className="flex h-10 items-center rounded-full bg-court px-4 text-base font-bold text-line"
          >
            Today
          </span>
          <span
            role="tab"
            aria-selected="false"
            aria-disabled="true"
            title="The venue board is coming soon"
            className="flex h-10 items-center rounded-full border-2 border-dashed px-4 text-base font-semibold text-muted-foreground"
          >
            Venue (soon)
          </span>
        </div>

        {state.kind === "hidden" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center" data-testid="leaderboard-hidden">
            <EyeOff aria-hidden className="size-12 text-muted-foreground" />
            <p className="text-xl font-bold">The organizer has turned the leaderboard off</p>
            <p className="text-base text-muted-foreground">Keep playing — your games still count.</p>
          </div>
        ) : (
          <>
            <div
              className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1"
              role="tablist"
              aria-label="Category"
            >
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={c.id === category}
                  onClick={() => setCategory(c.id)}
                  className={cn(
                    "h-11 shrink-0 rounded-full border-2 px-4 text-base font-bold whitespace-nowrap",
                    c.id === category ? "border-court bg-court text-line" : "bg-card",
                  )}
                >
                  {c.chip}
                </button>
              ))}
            </div>

            <div className="mt-4 mb-2">
              <h2 className="text-xl font-bold">{title}</h2>
              {category === "win_pct" && (
                <p className="text-sm font-semibold text-muted-foreground">min. {WIN_PCT_MIN_GAMES} games</p>
              )}
            </div>

            {state.kind === "loading" && (
              <div className="flex flex-col gap-2" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-12 w-full animate-pulse rounded-xl bg-muted" />
                ))}
              </div>
            )}

            {state.kind === "error" && (
              <div className="flex flex-col items-center gap-3 py-6 text-center" role="alert">
                <p className="text-lg font-semibold">{state.message}</p>
                <Button onClick={() => void load()} className={ballButton}>
                  Try again
                </Button>
              </div>
            )}

            {state.kind === "ok" && (
              <>
                {state.board.ranked.length === 0 && state.board.notEnough.length === 0 ? (
                  <p className="py-8 text-center text-lg text-muted-foreground" data-testid="leaderboard-empty">
                    No confirmed scores yet. The board fills up as games are confirmed.
                  </p>
                ) : (
                  <ol className="flex flex-col gap-1.5" aria-label={title}>
                    {state.board.ranked.map((r, i) => (
                      <Row key={`${r.display_name}-${i}`} r={r} category={category} />
                    ))}
                  </ol>
                )}

                {state.board.notEnough.length > 0 && (
                  <section className="mt-5 flex flex-col gap-1.5" aria-labelledby="not-enough-h">
                    <h3 id="not-enough-h" className="text-base font-bold">
                      Not enough games yet
                    </h3>
                    <ol className="flex flex-col gap-1.5">
                      {state.board.notEnough.map((r, i) => (
                        <Row key={`${r.display_name}-${i}`} r={r} category={category} greyed />
                      ))}
                    </ol>
                  </section>
                )}

                <div className="sticky bottom-0 mt-auto bg-background pt-4 pb-2">
                  {state.board.me ? (
                    <ol>
                      <Row r={state.board.me} category={category} greyed={!state.board.meRanked} pinned />
                    </ol>
                  ) : (
                    <p
                      className="rounded-xl border-2 border-dashed px-3 py-3 text-center text-base font-semibold text-muted-foreground"
                      data-testid="leaderboard-me"
                    >
                      You: no confirmed games yet
                    </p>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </PlayerShell>
    </>
  );
}
