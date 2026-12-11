"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";

import { Input } from "@/components/ui/input";
import {
  courtTimer,
  elapsedSince,
  filterByName,
  joinHref,
  teamPlayers,
  upNextGroups,
} from "@/lib/board/helpers";
import type { Board, BoardCourt, BoardMatchPlayer } from "@/lib/board/types";
import { useBoard, useNow } from "@/lib/board/useBoard";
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

  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-background text-foreground" data-testid="watch-board">
      <ReconnectBanner status={status} loaded={loaded} />
      {!loaded ? (
        <WatchSkeletonBody />
      ) : notFound ? (
        <Message title="Session not found" body="Ask the organizer for the right link." />
      ) : !board ? (
        <Message title="Can't load the board" body={error ?? "Unknown error"} onRetry={() => void reload()} />
      ) : board.session.status === "ended" ? (
        <Message title="Thanks for playing 🎾" body={`${board.session.name} has ended. See you next time!`} />
      ) : (
        <WatchBody board={board} now={now} token={token} />
      )}
    </div>
  );
}

function WatchBody({ board, now, token }: { board: Board; now: number | null; token: string | null }) {
  const [query, setQuery] = useState("");
  const { session, courts, queue } = board;
  const groups = upNextGroups(queue, 4);
  const filtered = filterByName(queue, query);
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
          <h2 className="mb-2 text-sm font-bold tracking-widest text-muted-foreground uppercase">Courts</h2>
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
          <h2 className="mb-2 text-sm font-bold tracking-widest text-muted-foreground uppercase">Up next</h2>
          {groups.length === 0 ? (
            <p className="text-lg font-semibold">
              {queue.length === 0 ? "Everyone's playing 🎾" : "Waiting for more players"}
            </p>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {groups.map((g, i) => (
                <li key={i} className="flex items-baseline gap-3 rounded-xl bg-card px-3 py-2 ring-1 ring-border">
                  <span className="tabular w-5 text-lg font-bold text-court-2 dark:text-ball">{i + 1}</span>
                  <span className="min-w-0 flex-1 text-base font-semibold">
                    {g.map((p) => p.display_name).join(" · ")}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-label="Queue" data-testid="queue">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-sm font-bold tracking-widest text-muted-foreground uppercase">In line</h2>
            <p className="tabular text-sm font-semibold" data-testid="waiting-count">
              {queue.length} waiting{board.on_break_count > 0 ? ` · ${board.on_break_count} on break` : ""}
            </p>
          </div>
          {queue.length === 0 ? (
            <p className="text-lg font-semibold">Everyone&apos;s playing 🎾</p>
          ) : filtered.length === 0 ? (
            <p className="text-base text-muted-foreground">No one in line matches “{query.trim()}”.</p>
          ) : (
            <ol className="divide-y rounded-xl bg-card ring-1 ring-border">
              {filtered.map((p) => (
                <li key={p.position} className="flex min-h-11 items-center gap-3 px-3 py-2" data-testid="queue-row">
                  <span className="tabular w-8 text-right text-base font-bold">{p.position}</span>
                  <span className="min-w-0 flex-1 truncate text-base font-medium">
                    {p.display_name}
                    {p.is_walk_in && (
                      <span className="ml-2 text-sm" aria-label="walk-in" title="Walk-in">
                        📵
                      </span>
                    )}
                    {p.in_stack && (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">stack</span>
                    )}
                  </span>
                  <span className="tabular text-sm text-muted-foreground">
                    {now !== null ? elapsedSince(p.waiting_since, now) : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>

      <JoinFooter token={token} />
    </>
  );
}

function WatchCourt({ court, now }: { court: BoardCourt; now: number | null }) {
  const m = court.match;
  const calling = m?.status === "called";
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-xl px-3 py-2.5 ring-1",
        calling ? "bg-ball text-ink ring-ball motion-safe:animate-pulse" : "bg-card ring-border",
      )}
      data-testid="court"
      data-court-label={court.label}
      data-calling={calling ? "true" : "false"}
    >
      <span className="tabular w-8 shrink-0 text-center text-xl font-black">{court.label}</span>
      <div className="min-w-0 flex-1">
        {!m ? (
          <span className="text-base text-muted-foreground">Open</span>
        ) : (
          <p className="text-base leading-snug font-semibold">
            <Names players={teamPlayers(m, "A")} calling={calling} />
            <span className={cn("mx-1.5 text-sm font-normal", calling ? "opacity-70" : "text-muted-foreground")}>
              vs
            </span>
            <Names players={teamPlayers(m, "B")} calling={calling} />
          </p>
        )}
      </div>
      <span className="tabular shrink-0 text-sm font-semibold">
        {calling ? "Calling" : now !== null ? courtTimer(m, now) : ""}
      </span>
    </li>
  );
}

function Names({ players, calling }: { players: BoardMatchPlayer[]; calling: boolean }) {
  return (
    <>
      {players.map((p, i) => (
        <span key={`${p.display_name}-${i}`}>
          {i > 0 && " · "}
          {calling && p.is_walk_in && (
            <span aria-label="walk-in" data-testid="walk-in-callout">
              📢{" "}
            </span>
          )}
          {p.display_name}
        </span>
      ))}
    </>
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

function Message({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-[1.75rem] leading-tight font-bold">{title}</h1>
      <p className="text-base text-muted-foreground">{body}</p>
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
