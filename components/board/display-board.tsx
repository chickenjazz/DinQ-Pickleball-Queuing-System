"use client";

import { use, useCallback, useRef } from "react";

import {
  callingCourts,
  courtTimer,
  secondsUntil,
  teamPlayers,
  upNextGroups,
} from "@/lib/board/helpers";
import type { Board, BoardCourt, BoardMatchPlayer } from "@/lib/board/types";
import { useBoard, useNow } from "@/lib/board/useBoard";
import type { SessionEvent } from "@/lib/realtime/useSessionChannel";
import { cn } from "@/lib/utils";

import { JoinQr, type JoinQrHandle } from "./join-qr";
import { ReconnectBanner } from "./reconnect-banner";

/*
 * Sizing: everything is in `em` against a root size of 16px at 1920×1080 that scales with
 * the viewport (min of height and width ratios), so the 16:9 layout fits without scrolling
 * from 1280×720 up. Names are 2.5em = 40px at 1080p; calling names are 1.5× that.
 */
const ROOT_FONT = "clamp(9px, min(1.4815vh, 0.8333vw), 32px)";

const FLASH_CSS = `
@keyframes dinq-court-flash {
  0%, 45% { background-color: var(--ball); color: var(--ink); }
  55%, 100% { background-color: #8fa32c; color: var(--ink); }
}
@media (prefers-reduced-motion: no-preference) {
  .dinq-calling { animation: dinq-court-flash 1.4s ease-in-out infinite; }
}
`;

export function DisplayBoard({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const qrRef = useRef<JoinQrHandle>(null);

  const onEvent = useCallback((event: SessionEvent, payload: Record<string, unknown>) => {
    // Another TV (or the console) rotated the token. The broadcast carries no token
    // (public channel), so ask POST /qr for the current one; it only rotates when due.
    if (event === "qr_rotated") {
      if (typeof payload.joinUrl === "string") qrRef.current?.showJoinUrl(payload.joinUrl);
      else qrRef.current?.refresh();
    }
  }, []);

  const { board, loaded, notFound, error, status, reload } = useBoard(sessionId, { onEvent });
  const now = useNow();

  return (
    <div
      className="dark fixed inset-0 flex flex-col overflow-hidden bg-background text-foreground"
      style={{ fontSize: ROOT_FONT }}
      data-testid="display-board"
    >
      <style>{FLASH_CSS}</style>
      <ReconnectBanner status={status} loaded={loaded} className="text-[1.5em]" />
      {!loaded ? (
        <DisplaySkeletonBody />
      ) : notFound ? (
        <FullMessage title="Session not found" body="Check the display link with the organizer." />
      ) : !board ? (
        <FullMessage title="Can't load the board" body={error ?? "Unknown error"} onRetry={() => void reload()} />
      ) : board.session.status === "ended" ? (
        <FullMessage title="Thanks for playing 🎾" body={`${board.session.name} has ended. See you next time!`} />
      ) : (
        <BoardBody board={board} now={now} sessionId={sessionId} qrRef={qrRef} />
      )}
    </div>
  );
}

function BoardBody({
  board,
  now,
  sessionId,
  qrRef,
}: {
  board: Board;
  now: number | null;
  sessionId: string;
  qrRef: React.RefObject<JoinQrHandle | null>;
}) {
  const { session, courts, queue } = board;
  const paused = session.status === "paused";
  const groups = upNextGroups(queue, 3);
  const calling = callingCourts(courts);
  const cols = courts.length <= 1 ? 1 : courts.length <= 4 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(courts.length / cols));
  // Shrink a bit when the grid is dense so names still fit.
  const density = rows >= 3 ? 0.8 : 1;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-[1em] bg-court px-[2em] py-[0.75em] text-line">
        <h1 className="min-w-0 truncate text-[2.25em] leading-tight font-bold">
          <span className="text-ball">DINQ</span>
          <span className="opacity-60"> · </span>
          <span data-testid="session-name">{session.name}</span>
          <span className="ml-[0.5em] text-[0.6em] font-semibold opacity-75">{session.venue_name}</span>
        </h1>
        <div className="flex shrink-0 items-center gap-[1em]">
          {session.status === "draft" && (
            <span className="rounded-full bg-ball px-[0.75em] py-[0.2em] text-[1.25em] font-bold text-ink">
              Starting soon
            </span>
          )}
          <Clock now={now} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-[1.25em] p-[1.25em]">
        {/* Courts */}
        <section
          aria-label="Courts"
          className="grid min-h-0 min-w-0 flex-1 gap-[1.25em]"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
            fontSize: `${density}em`,
          }}
        >
          {courts.length === 0 ? (
            <div className="flex items-center justify-center rounded-[0.75em] bg-card text-[2em] text-muted-foreground">
              No courts are open yet
            </div>
          ) : (
            courts.map((c) => <CourtCard key={c.court_id} court={c} now={now} />)
          )}
        </section>

        {/* Up next */}
        <section
          aria-label="Up next"
          className="flex w-[24%] min-w-0 shrink-0 flex-col rounded-[0.75em] bg-card px-[1.25em] py-[1em]"
          data-testid="up-next"
        >
          <h2 className="text-[1.5em] font-bold tracking-widest text-ball">UP NEXT</h2>
          {groups.length === 0 ? (
            <p className="mt-[1em] text-[2em] leading-tight font-semibold">
              {queue.length === 0 ? "Everyone's playing 🎾" : "Waiting for more players"}
            </p>
          ) : (
            <ol className="mt-[0.5em] flex flex-col gap-[0.75em]">
              {groups.map((g, i) => (
                <li key={i} className="flex gap-[0.5em]">
                  <span className="tabular text-[2em] leading-[1.25] font-bold text-ball">{i + 1}</span>
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-[0.75em]">
                    {g.map((p) => (
                      <span
                        key={`${p.position}`}
                        className="truncate text-[2.5em] leading-[1.15] font-semibold"
                        data-testid="up-next-name"
                      >
                        {p.display_name}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-auto pt-[1em]">
            <p className="tabular text-[2.5em] leading-tight font-bold" data-testid="waiting-count">
              {queue.length} waiting
            </p>
            {board.on_break_count > 0 && (
              <p className="tabular text-[1.5em] text-muted-foreground">{board.on_break_count} on break</p>
            )}
          </div>
        </section>

        {/* Join QR */}
        <aside aria-label="Join" className="flex w-[15%] min-w-0 shrink-0 flex-col justify-center">
          <JoinQr ref={qrRef} sessionId={sessionId} enabled={session.status !== "ended"} />
        </aside>
      </div>

      {/* Screen readers: announce calls. */}
      <div className="sr-only" aria-live="assertive">
        {calling
          .map((c) => `Court ${c.label}: ${c.match!.players.map((p) => p.display_name).join(", ")}`)
          .join(". ")}
      </div>

      {paused && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-zinc-700/80 backdrop-grayscale"
          data-testid="paused-overlay"
        >
          <p className="rounded-[0.75em] bg-zinc-900/90 px-[1.5em] py-[0.75em] text-[4.5em] font-bold text-white">
            Paused by organizer
          </p>
        </div>
      )}
    </div>
  );
}

function CourtCard({ court, now }: { court: BoardCourt; now: number | null }) {
  const m = court.match;
  const calling = m?.status === "called";
  const timer = now !== null ? courtTimer(m, now) : null;
  const checkinLeft = calling && now !== null ? secondsUntil(m.checkin_deadline, now) : null;

  return (
    <article
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[0.75em] border-[0.2em] px-[1.25em] py-[0.75em]",
        calling ? "dinq-calling border-ball bg-ball text-ink" : "border-transparent bg-card",
      )}
      data-testid="court"
      data-court-label={court.label}
      data-calling={calling ? "true" : "false"}
      data-state={!m ? "empty" : calling ? "calling" : "in_play"}
    >
      <div className="flex items-baseline justify-between gap-[0.5em]">
        <h2 className="truncate text-[1.75em] font-bold tracking-wide uppercase">
          Court {court.label}
          {court.tag && <span className="ml-[0.5em] text-[0.7em] font-semibold opacity-70">{court.tag}</span>}
        </h2>
        {calling ? (
          <span className="shrink-0 text-[1.75em] font-black tracking-widest">
            CALLING
            {checkinLeft !== null && (
              <span className="tabular ml-[0.5em] font-bold">
                {Math.floor(checkinLeft / 60)}:{String(checkinLeft % 60).padStart(2, "0")}
              </span>
            )}
          </span>
        ) : (
          timer && <span className="tabular shrink-0 text-[1.75em] font-semibold opacity-80">{timer}</span>
        )}
      </div>

      {!m ? (
        <div className="flex flex-1 items-center text-[2.5em] font-semibold text-muted-foreground">Open</div>
      ) : (
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col justify-center",
            calling ? "text-[3.75em]" : "text-[2.5em]", // 1.5× while calling
          )}
        >
          <TeamLine players={teamPlayers(m, "A")} calling={calling} />
          <div className={cn("text-[0.5em] font-semibold uppercase", calling ? "opacity-70" : "text-muted-foreground")}>
            vs
          </div>
          <TeamLine players={teamPlayers(m, "B")} calling={calling} />
        </div>
      )}
    </article>
  );
}

function TeamLine({ players, calling }: { players: BoardMatchPlayer[]; calling: boolean }) {
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-[0.3em] leading-[1.1] font-bold">
      {players.map((p, i) => (
        <span key={`${p.display_name}-${i}`} className="flex min-w-0 items-baseline">
          {i > 0 && <span className="mr-[0.3em] opacity-50">·</span>}
          <span
            className="max-w-full truncate"
            data-testid="court-player"
            data-walk-in={p.is_walk_in ? "true" : "false"}
          >
            {calling && p.is_walk_in && (
              <span aria-label="Walk-in, listen for your name" data-testid="walk-in-callout">
                📢{" "}
              </span>
            )}
            {p.display_name}
          </span>
          {calling && p.checked_in && (
            <span className="ml-[0.15em] text-[0.6em]" aria-label="checked in">
              ✓
            </span>
          )}
        </span>
      ))}
    </p>
  );
}

function Clock({ now }: { now: number | null }) {
  return (
    <time className="tabular text-[2.25em] font-bold" suppressHydrationWarning>
      {now === null ? "" : new Date(now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}

function FullMessage({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-[1em] bg-court p-[2em] text-center text-line">
      <p className="text-[2em] font-bold text-ball">DINQ</p>
      <h1 className="text-[4.5em] leading-tight font-black">{title}</h1>
      <p className="text-[2em] opacity-85">{body}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-[1em] rounded-full bg-ball px-[1.5em] py-[0.5em] text-[1.75em] font-bold text-ink"
        >
          Retry
        </button>
      )}
    </div>
  );
}

function DisplaySkeletonBody() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="Loading board">
      <div className="h-[4.5em] bg-court" />
      <div className="flex min-h-0 flex-1 gap-[1.25em] p-[1.25em]">
        <div className="grid min-w-0 flex-1 grid-cols-2 grid-rows-2 gap-[1.25em]">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-[0.75em] bg-card" />
          ))}
        </div>
        <div className="w-[24%] animate-pulse rounded-[0.75em] bg-card" />
        <div className="w-[15%]" />
      </div>
    </div>
  );
}

/** Suspense fallback for the display route. */
export function DisplaySkeleton() {
  return (
    <div className="dark fixed inset-0 flex flex-col bg-background" style={{ fontSize: ROOT_FONT }}>
      <DisplaySkeletonBody />
    </div>
  );
}
