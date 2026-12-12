"use client";

import { BellRing, Flame, Link2, Megaphone, PhoneOff, Search, Trophy } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";

import { Input } from "@/components/ui/input";
import { RankBadge } from "@/components/ui/rank";
import { Net, TeamSide, type TeamId } from "@/components/ui/team";
import {
  courtTimer,
  elapsedSince,
  filterByName,
  filterUnits,
  joinHref,
  queueUnits,
  teamPlayers,
  unitLabel,
  upNextUnits,
  type QueueUnit,
} from "@/lib/board/helpers";
import {
  boardSettings,
  CATEGORIES,
  leaderboardPublic,
  leaderValue,
  topRows,
  WIN_PCT_MIN_GAMES,
  type LeaderCategory,
  type LeaderRow,
} from "@/lib/board/leaderboard";
import type { Board, BoardCourt, BoardMatchPlayer } from "@/lib/board/types";
import { useBoard, useNow } from "@/lib/board/useBoard";
import { useLeaders } from "@/lib/board/useLeaders";
import { cn } from "@/lib/utils";

import { ReconnectBanner } from "./reconnect-banner";

export function WatchBoard({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { sessionId } = use(params);
  const sp = use(searchParams);
  const token = typeof sp.t === "string" ? sp.t : null;

  const { board, loaded, notFound, error, status, reload } = useBoard(sessionId);
  const now = useNow();
  const ended = board?.session.status === "ended";
  const showEndedLeaders = ended && !!board && leaderboardPublic(boardSettings(board));
  const { data: endedLeaders } = useLeaders(sessionId, ["wins"], { enabled: showEndedLeaders });

  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background text-foreground" data-testid="watch-board">
      <ReconnectBanner status={status} loaded={loaded} />
      {!loaded ? (
        <WatchSkeletonBody />
      ) : notFound ? (
        <Message title="Session not found" body="Ask the organizer for the right link." />
      ) : !board ? (
        <Message title="Can't load the board" body={error ?? "Unknown error"} onRetry={() => void reload()} />
      ) : ended ? (
        <Message title="Thanks for playing" body={`${board.session.name} has ended. See you next time!`}>
          {showEndedLeaders && <EndedLeaders rows={topRows(endedLeaders?.wins ?? [], "wins", 3)} />}
        </Message>
      ) : (
        <WatchBody board={board} now={now} token={token} sessionId={sessionId} />
      )}
    </div>
  );
}

type WatchTab = "board" | "today";

function WatchBody({
  board,
  now,
  token,
  sessionId,
}: {
  board: Board;
  now: number | null;
  token: string | null;
  sessionId: string;
}) {
  const [query, setQuery] = useState("");
  const [tabChoice, setTab] = useState<WatchTab>("board");
  const { session, courts, queue } = board;
  const showToday = leaderboardPublic(boardSettings(board));
  const tab: WatchTab = showToday ? tabChoice : "board";
  const groups = upNextUnits(queue, 4);
  const units = queueUnits(queue);
  const filtered = filterUnits(units, query);
  const searching = query.trim().length > 0;
  const onCourtMatches = searching
    ? courts.flatMap((c) =>
        c.match ? filterByName(c.match.players, query).map((p) => ({ court: c, player: p })) : [],
      )
    : [];

  return (
    <>
      <header className="bg-court text-line">
        <div className="mx-auto w-full max-w-xl px-4 py-3">
          <p className="text-sm font-semibold opacity-80">{session.venue_name}</p>
          <h1 className="text-xl leading-tight font-bold" data-testid="session-name">
            {session.name}
          </h1>
        </div>
      </header>

      {session.status === "paused" && (
        <div className="bg-zinc-600 px-4 py-2 text-center font-semibold text-white" data-testid="paused-overlay">
          Paused by organizer
        </div>
      )}

      {showToday && (
        <nav className="border-b bg-background" aria-label="Watch views">
          <div className="mx-auto flex w-full max-w-xl gap-2 px-4 pt-3" role="tablist">
            {(
              [
                ["board", "Courts & line"],
                ["today", "Today's leaders"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "-mb-px h-11 border-b-2 px-3 text-base font-semibold",
                  tab === id ? "border-court-2 text-foreground dark:border-ball" : "border-transparent text-muted-foreground",
                )}
                data-testid={`watch-tab-${id}`}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      {tab === "today" ? (
        <TodayLeaderboard sessionId={sessionId} refreshKey={board.generated_at} />
      ) : (
        <>
          {/* Prominent, sticky search: with 30–50 people in line, finding a name is the main job. */}
          <div className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
            <div className="relative mx-auto w-full max-w-xl px-4 py-3">
              <Search className="pointer-events-none absolute top-1/2 left-7 size-5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a player"
                aria-label="Find a player by name"
                className="h-12 rounded-full pl-10 text-base"
                data-testid="name-search"
              />
            </div>
          </div>

          <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 pt-4 pb-40">
            {searching && (
              <section aria-label="Search results" data-testid="search-results">
                {onCourtMatches.length === 0 && filtered.length === 0 ? (
                  <p className="text-base text-muted-foreground">No one called “{query.trim()}” in this session.</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {onCourtMatches.map(({ court, player }, i) => (
                      <li key={`c-${i}`} className="text-base">
                        <span className="font-semibold">{player.display_name}</span>
                        {court.match?.status === "called" ? " is being called to " : " is on "}
                        <span className="font-semibold">Court {court.label}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section aria-label="Courts">
              <h2 className="mb-2 text-base font-bold">Courts</h2>
              {courts.length === 0 ? (
                <p className="text-base text-muted-foreground">No courts are open yet.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {courts.map((c) => (
                    <WatchCourt key={c.court_id} court={c} now={now} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Up next" data-testid="up-next">
              <h2 className="mb-2 text-base font-bold">Up next</h2>
              {groups.length === 0 ? (
                <p className="text-lg font-semibold">
                  {queue.length === 0 ? "Everyone's playing" : "Waiting for more players"}
                </p>
              ) : (
                <ol className="flex flex-col gap-1.5">
                  {groups.map((g, i) => (
                    <li key={i} className="flex items-baseline gap-3 rounded-xl bg-card px-3 py-2 ring-1 ring-border">
                      <span className="tabular w-5 text-lg font-bold text-court-2 dark:text-ball">{i + 1}</span>
                      <span className="min-w-0 flex-1 text-base font-semibold">
                        {g.map((u, j) => (
                          <span key={u.position}>
                            {j > 0 && " · "}
                            {u.isStack ? (
                              <span data-testid="up-next-stack">
                                {unitLabel(u)}{" "}
                                <Link2 aria-label="Stack" className="inline size-4 align-[-0.15em] text-court-2 dark:text-ball" />
                              </span>
                            ) : (
                              u.members[0].display_name
                            )}
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section aria-label="Queue" data-testid="queue">
              <div className="mb-2 flex items-baseline justify-between">
                <h2 className="text-base font-bold">In line</h2>
                <p className="tabular text-sm font-semibold" data-testid="waiting-count">
                  {queue.length} waiting{board.on_break_count > 0 ? ` · ${board.on_break_count} on break` : ""}
                </p>
              </div>
              {queue.length === 0 ? (
                <p className="text-lg font-semibold">Everyone&apos;s playing</p>
              ) : filtered.length === 0 ? (
                <p className="text-base text-muted-foreground">No one in line matches “{query.trim()}”.</p>
              ) : (
                <ol className="divide-y rounded-xl bg-card ring-1 ring-border">
                  {filtered.map((u) => (
                    <QueueRow key={u.position} unit={u} now={now} />
                  ))}
                </ol>
              )}
            </section>
          </main>
        </>
      )}

      <JoinFooter token={token} />
    </>
  );
}

/** One line in the queue: a solo player, or a whole stack ("Ana + Ben 🔗") at its position. */
function QueueRow({ unit, now }: { unit: QueueUnit; now: number | null }) {
  const first = unit.members[0];
  return (
    <li
      className={cn("flex min-h-11 items-center gap-3 px-3 py-2", unit.isStack && "bg-ball/10")}
      data-testid="queue-row"
      data-stack={unit.isStack ? String(unit.stackSize ?? unit.members.length) : undefined}
    >
      <span className="tabular w-8 text-right text-base font-bold">{unit.position}</span>
      <span className="min-w-0 flex-1 text-base font-medium">
        {unit.members.map((m, i) => (
          <span key={m.position}>
            {i > 0 && <span className="text-muted-foreground"> + </span>}
            {m.display_name}
            {m.is_walk_in && (
              <PhoneOff aria-label="Walk-in" className="ml-1 inline size-3.5 align-[-0.1em] text-muted-foreground" />
            )}
          </span>
        ))}
        {unit.isStack && (
          <Link2 aria-label="Plays together" className="ml-2 inline size-4 align-[-0.15em] text-court-2 dark:text-ball" />
        )}
      </span>
      <span className="tabular text-sm text-muted-foreground">
        {now !== null ? elapsedSince(first.waiting_since, now) : ""}
      </span>
    </li>
  );
}

/** 🏆 Today: the session leaderboard, read-only, with the player app's categories. */
function TodayLeaderboard({ sessionId, refreshKey }: { sessionId: string; refreshKey: string }) {
  const [category, setCategory] = useState<LeaderCategory>("wins");
  const { data, error } = useLeaders(sessionId, [category], { enabled: true, refreshKey });
  const rows = data ? (data[category] ?? []) : null;
  const meta = CATEGORIES.find((c) => c.id === category)!;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-4 pt-4 pb-40" data-testid="watch-leaderboard">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Category">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={category === c.id}
            onClick={() => setCategory(c.id)}
            className={cn(
              "h-10 shrink-0 rounded-full px-4 text-sm font-semibold ring-1",
              category === c.id ? "bg-court text-line ring-court" : "bg-card ring-border",
            )}
            data-testid={`leader-chip-${c.id}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div>
        <h2 className="text-lg font-bold">{meta.title}</h2>
        {category === "win_pct" && (
          <p className="text-sm text-muted-foreground">min. {WIN_PCT_MIN_GAMES} games</p>
        )}
      </div>
      {rows === null ? (
        error ? (
          <p className="text-base text-muted-foreground">Can&apos;t load the leaderboard right now.</p>
        ) : (
          <div aria-busy="true" aria-label="Loading leaderboard" className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        )
      ) : rows.length === 0 ? (
        <p className="text-base text-muted-foreground" data-testid="leaderboard-empty">
          {category === "win_pct"
            ? `No one has played ${WIN_PCT_MIN_GAMES} games yet.`
            : "No confirmed games yet. Scores show up here once they're confirmed."}
        </p>
      ) : (
        <ol className="divide-y rounded-xl bg-card ring-1 ring-border">
          {rows.map((r) => (
            <LeaderLine key={`${r.rank}-${r.display_name}`} row={r} category={category} />
          ))}
        </ol>
      )}
    </main>
  );
}

function LeaderLine({ row, category }: { row: LeaderRow; category: LeaderCategory }) {
  const record = `${row.wins}–${row.losses}`;
  const diff = row.point_diff > 0 ? `+${row.point_diff}` : String(row.point_diff);
  return (
    <li className="flex min-h-11 items-center gap-2 px-3 py-2" data-testid="leader-row">
      <RankBadge rank={row.rank} className="text-base" />
      <span className="min-w-0 flex-1 truncate text-base font-semibold">
        <span data-testid="leader-name">{row.display_name}</span>
        {row.current_streak >= 2 && (
          <span
            className="ml-1.5 inline-flex items-center gap-0.5 text-sm text-muted-foreground"
            aria-label={`on a ${row.current_streak}-win streak`}
          >
            <Flame aria-hidden className="size-3.5" />
            {row.current_streak}
          </span>
        )}
      </span>
      <span className="tabular text-base font-bold" data-testid="leader-value">
        {leaderValue(row, category)}
      </span>
      {category !== "wins" && category !== "point_diff" && (
        <span className="tabular w-12 text-right text-sm text-muted-foreground">{record}</span>
      )}
      {category === "wins" && <span className="tabular w-10 text-right text-sm text-muted-foreground">{diff}</span>}
    </li>
  );
}

function EndedLeaders({ rows }: { rows: LeaderRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Most wins today" className="mt-4 w-full text-left" data-testid="ended-leaders">
      <h2 className="flex items-center justify-center gap-1.5 text-lg font-bold">
        <Trophy aria-hidden className="size-5" /> Most wins today
      </h2>
      <ol className="mt-2 divide-y rounded-xl bg-card ring-1 ring-border">
        {rows.map((r) => (
          <li key={`${r.rank}-${r.display_name}`} className="flex items-center gap-2 px-3 py-2" data-testid="leader-row">
            <RankBadge rank={r.rank} />
            <span className="min-w-0 flex-1 truncate font-semibold">{r.display_name}</span>
            <span className="tabular font-bold">{leaderValue(r, "wins")}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function WatchCourt({ court, now }: { court: BoardCourt; now: number | null }) {
  const m = court.match;
  const calling = m?.status === "called";
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-xl bg-card px-3 py-2.5",
        calling ? "ring-2 ring-ball" : "ring-1 ring-border",
      )}
      data-testid="court"
      data-court-label={court.label}
      data-calling={calling ? "true" : "false"}
    >
      <span className="tabular w-8 shrink-0 text-center text-xl font-black">{court.label}</span>
      <div className="min-w-0 flex-1">
        {court.tag && (
          <span
            className="mb-1 inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground"
            data-testid="court-tag"
          >
            {court.tag}
          </span>
        )}
        {!m ? (
          <span className="text-base text-muted-foreground">Open</span>
        ) : (
          <div className="overflow-hidden rounded-md text-base leading-snug font-semibold">
            <Names team="A" players={teamPlayers(m, "A")} calling={calling} />
            <Net className="h-1.5 text-foreground" />
            <Names team="B" players={teamPlayers(m, "B")} calling={calling} />
          </div>
        )}
      </div>
      <span className="tabular flex shrink-0 items-center gap-1 text-sm font-semibold">
        {calling ? (
          <>
            <BellRing aria-hidden className="size-4" />
            Calling
          </>
        ) : now !== null ? (
          courtTimer(m, now)
        ) : (
          ""
        )}
      </span>
    </li>
  );
}

function Names({ team, players, calling }: { team: TeamId; players: BoardMatchPlayer[]; calling: boolean }) {
  return (
    <TeamSide team={team} className="px-2 py-1">
      {players.map((p, i) => (
        <span key={`${p.display_name}-${i}`}>
          {i > 0 && <span className="text-muted-foreground"> & </span>}
          {calling && p.is_walk_in && (
            <Megaphone
              aria-label="walk-in"
              data-testid="walk-in-callout"
              className="mr-1 inline size-4 align-[-0.15em]"
            />
          )}
          {p.display_name}
        </span>
      ))}
    </TeamSide>
  );
}

function JoinFooter({ token }: { token: string | null }) {
  const join = joinHref(token);
  const claim = joinHref(token, true);
  return (
    <footer
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
      data-testid="join-footer"
    >
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4 py-3">
        {join && claim ? (
          <>
            <Link
              href={join}
              className="flex h-12 items-center justify-center rounded-full bg-ball text-lg font-bold text-ink"
            >
              Join the queue
            </Link>
            <Link
              href={claim}
              className="flex h-12 items-center justify-center rounded-full text-base font-semibold underline-offset-4 hover:underline"
            >
              I was added by the organizer
            </Link>
          </>
        ) : (
          <p className="py-2 text-center text-base font-semibold">Scan the QR at the courts to join</p>
        )}
      </div>
    </footer>
  );
}

function Message({
  title,
  body,
  onRetry,
  children,
}: {
  title: string;
  body: string;
  onRetry?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-[1.75rem] leading-tight font-bold">{title}</h1>
      <p className="text-base text-muted-foreground">{body}</p>
      {children}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 h-12 rounded-full bg-court px-6 text-base font-bold text-line"
        >
          Retry
        </button>
      )}
    </main>
  );
}

function WatchSkeletonBody() {
  return (
    <div aria-busy="true" aria-label="Loading board">
      <div className="h-16 bg-court" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4 pt-4">
        <div className="h-12 animate-pulse rounded-full bg-muted" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    </div>
  );
}

/** Suspense fallback for the watch route. */
export function WatchSkeleton() {
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background">
      <WatchSkeletonBody />
    </div>
  );
}
