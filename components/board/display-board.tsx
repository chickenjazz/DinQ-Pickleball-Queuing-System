"use client";

import { BellRing, Check, Flame, Link2, Megaphone } from "lucide-react";
import { use, useCallback, useRef, useState } from "react";

import { RankBadge } from "@/components/ui/rank";
import { Net, TeamSide, type TeamId } from "@/components/ui/team";

import {
  callingCourts,
  courtTimer,
  secondsUntil,
  teamPlayers,
  unitLabel,
  upNextUnits,
  type QueueUnit,
} from "@/lib/board/helpers";
import {
  boardSettings,
  leaderboardPublic,
  leaderValue,
  rankedRows,
  topRows,
  TV_CATEGORIES,
  type LeaderRow,
} from "@/lib/board/leaderboard";
import { rotationEnabled, rotationSlot, tvView, type TvView } from "@/lib/board/rotation";
import type { Board, BoardCourt, BoardMatchPlayer } from "@/lib/board/types";
import { useBoard, useNow } from "@/lib/board/useBoard";
import { useLeaders, type LeadersByCategory } from "@/lib/board/useLeaders";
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

export function DisplayBoard({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const qrRef = useRef<JoinQrHandle>(null);
  // Start of the current leaderboard-rotation cycle (see lib/board/rotation.ts).
  const [anchor, setAnchor] = useState<number | null>(null);

  const onEvent = useCallback((event: SessionEvent, payload: Record<string, unknown>) => {
    // Another TV (or the console) rotated the token. The broadcast carries no token
    // (public channel), so ask POST /qr for the current one; it only rotates when due.
    // A court call cuts straight back to the court board and restarts the rotation cycle.
    if (event === "court_call") setAnchor(Date.now());
    if (event === "qr_rotated") {
      if (typeof payload.joinUrl === "string") qrRef.current?.showJoinUrl(payload.joinUrl);
      else qrRef.current?.refresh();
    }
  }, []);

  const { board, loaded, notFound, error, status: channelStatus, reload } = useBoard(sessionId, { onEvent });
  const now = useNow();

  const settings = board ? boardSettings(board) : null;
  const anyCalling = !!board && callingCourts(board.courts).length > 0;
  // Adjust rotation state during render (no effect): start the cycle on the first clock tick,
  // and restart it when the last call clears, so the courts get a full slot after a call.
  const [prevCalling, setPrevCalling] = useState(anyCalling);
  if (anchor === null && now !== null) setAnchor(now);
  if (prevCalling !== anyCalling) {
    setPrevCalling(anyCalling);
    if (!anyCalling && now !== null) setAnchor(now);
  }

  const status = board?.session.status ?? "draft";
  const rotating = !!settings && rotationEnabled(settings, status);
  const slot = rotationSlot(now, anchor);
  const { data: leaders } = useLeaders(sessionId, TV_CATEGORIES, { enabled: rotating, refreshKey: slot });
  const hasLeaders = rankedRows(leaders?.games ?? [], "games").length > 0;
  const view: TvView = settings
    ? tvView({ now, anchor, settings, status, anyCalling, hasLeaders })
    : "courts";

  const ended = status === "ended";
  const showEndedLeaders = ended && !!settings && leaderboardPublic(settings);
  const { data: endedLeaders } = useLeaders(sessionId, ["wins"], { enabled: showEndedLeaders });

  return (
    <div
      className="dark fixed inset-0 flex flex-col overflow-hidden bg-background text-foreground"
      style={{ fontSize: ROOT_FONT }}
      data-testid="display-board"
    >
      <ReconnectBanner status={channelStatus} loaded={loaded} className="text-[1.5em]" />
      {!loaded ? (
        <DisplaySkeletonBody />
      ) : notFound ? (
        <FullMessage title="Session not found" body="Check the display link with the organizer." />
      ) : !board ? (
        <FullMessage title="Can't load the board" body={error ?? "Unknown error"} onRetry={() => void reload()} />
      ) : ended ? (
        <FullMessage title="Thanks for playing" body={`${board.session.name} has ended. See you next time!`}>
          {showEndedLeaders && <EndedLeaders rows={topRows(endedLeaders?.wins ?? [], "wins", 3)} />}
        </FullMessage>
      ) : (
        <BoardBody board={board} now={now} sessionId={sessionId} qrRef={qrRef} view={view} leaders={leaders} />
      )}
    </div>
  );
}

function BoardBody({
  board,
  now,
  sessionId,
  qrRef,
  view,
  leaders,
}: {
  board: Board;
  now: number | null;
  sessionId: string;
  qrRef: React.RefObject<JoinQrHandle | null>;
  view: TvView;
  leaders: LeadersByCategory | null;
}) {
  const { session, courts, queue } = board;
  const paused = session.status === "paused";
  const groups = upNextUnits(queue, 3);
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

      {view === "leaders" && <LeadersBoard leaders={leaders} />}

      <div
        className={cn("min-h-0 flex-1 gap-[1.25em] p-[1.25em]", view === "leaders" ? "hidden" : "flex")}
        data-testid="court-board"
      >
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
          <h2 className="text-[1.5em] font-bold text-ball">Up next</h2>
          {groups.length === 0 ? (
            <p className="mt-[1em] text-[2em] leading-tight font-semibold">
              {queue.length === 0 ? "Everyone's playing" : "Waiting for more players"}
            </p>
          ) : (
            <ol className="mt-[0.5em] flex flex-col gap-[0.75em]">
              {groups.map((g, i) => (
                <li key={i} className="flex gap-[0.5em]" data-testid="up-next-group">
                  <span className="tabular text-[2em] leading-[1.25] font-bold text-ball">{i + 1}</span>
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-[0.75em]">
                    {g.map((u) => (u.isStack ? <UpNextStack key={u.position} unit={u} /> : <UpNextName key={u.position} name={u.members[0].display_name} />))}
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

function UpNextName({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("truncate text-[2.5em] leading-[1.15] font-semibold", className)} data-testid="up-next-name">
      {name}
    </span>
  );
}

/** A stack in Up next: a pair reads "Ana + Ben 🔗" on one line; a group of 4 fills the foursome. */
function UpNextStack({ unit }: { unit: QueueUnit }) {
  const pair = unit.members.length <= 2;
  return (
    <div
      className={cn(
        "col-span-2 min-w-0 rounded-[0.4em] bg-ball/15 px-[0.4em] ring-1 ring-ball/40",
        pair ? "flex items-baseline" : "grid grid-cols-2 gap-x-[0.75em]",
      )}
      data-testid="up-next-stack"
      data-stack-size={unit.stackSize ?? unit.members.length}
      aria-label={`Stack: ${unitLabel(unit)}`}
    >
      {unit.members.map((m, i) => (
        <span key={m.position} className={cn("flex min-w-0 items-baseline", pair && "shrink")}>
          {pair && i > 0 && <span className="mx-[0.3em] shrink-0 text-[2em] font-bold text-ball">+</span>}
          <UpNextName name={m.display_name} />
        </span>
      ))}
      <span
        className={cn("shrink-0 text-[1.75em]", pair ? "ml-[0.3em]" : "col-span-2 -mt-[0.2em] text-[1.25em] font-semibold text-ball")}
        aria-hidden
      >
        {pair ? <Link2 className="inline size-[1em]" /> : (
          <span className="inline-flex items-center gap-[0.3em]">
            <Link2 className="size-[1em]" /> Stack of 4
          </span>
        )}
      </span>
    </div>
  );
}

const TV_TITLES: Record<(typeof TV_CATEGORIES)[number], { title: string; unit: string }> = {
  wins: { title: "Most wins", unit: "W–L" },
  streak: { title: "Hot streak", unit: "wins in a row" },
  games: { title: "Iron player", unit: "games" },
};

/** Full-screen "Today's leaders": top 5 of Most wins, Hot streak and Iron player side by side. */
function LeadersBoard({ leaders }: { leaders: LeadersByCategory | null }) {
  return (
    <section
      aria-label="Today's leaders"
      className="flex min-h-0 flex-1 flex-col gap-[1.25em] p-[1.25em] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-8 motion-safe:duration-500"
      data-testid="leaders-board"
    >
      <h2 className="text-center text-[3.5em] leading-none font-black tracking-wide text-ball">Today&apos;s leaders</h2>
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-[1.25em]">
        {TV_CATEGORIES.map((c) => (
          <LeaderColumn key={c} category={c} rows={topRows(leaders?.[c] ?? [], c, 5)} />
        ))}
      </div>
    </section>
  );
}

function LeaderColumn({ category, rows }: { category: (typeof TV_CATEGORIES)[number]; rows: LeaderRow[] }) {
  const { title, unit } = TV_TITLES[category];
  return (
    <article
      className="flex min-h-0 min-w-0 flex-col rounded-[0.75em] bg-card px-[1.25em] py-[1em]"
      data-testid="leader-column"
      data-category={category}
    >
      <h3 className="text-[2.25em] font-black">{title}</h3>
      <p className="text-[1.25em] font-semibold text-muted-foreground">{unit}</p>
      {rows.length === 0 ? (
        <p className="mt-[1em] text-[2em] text-muted-foreground">No games yet</p>
      ) : (
        <ol className="mt-[0.75em] flex flex-col gap-[0.4em]">
          {rows.map((r) => (
            <li key={`${r.rank}-${r.display_name}`} className="flex items-baseline gap-[0.5em]" data-testid="leader-row">
              <RankBadge rank={r.rank} className="self-center text-[2em]" />
              <span className="min-w-0 flex-1 truncate text-[2.5em] font-semibold">
                <span data-testid="leader-name">{r.display_name}</span>
                {category === "streak" && r.current_streak > 0 && (
                  <span
                    className="ml-[0.3em] inline-flex items-center text-[0.6em] text-ball"
                    aria-label={`on a ${r.current_streak}-win streak`}
                  >
                    <Flame aria-hidden className="size-[1em]" />
                    {r.current_streak}
                  </span>
                )}
              </span>
              <span className="tabular shrink-0 text-[2.5em] font-bold">{leaderValue(r, category)}</span>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

function EndedLeaders({ rows }: { rows: LeaderRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Most wins today" className="mt-[1em] w-full max-w-[40em]" data-testid="ended-leaders">
      <h2 className="text-[2em] font-bold text-ball">Most wins today</h2>
      <ol className="mt-[0.5em] flex flex-col gap-[0.3em]">
        {rows.map((r) => (
          <li key={`${r.rank}-${r.display_name}`} className="flex items-baseline gap-[0.5em] text-[2.5em] font-semibold" data-testid="leader-row">
            <RankBadge rank={r.rank} className="self-center" />
            <span className="min-w-0 flex-1 truncate text-left">{r.display_name}</span>
            <span className="tabular font-bold">{leaderValue(r, "wins")}</span>
          </li>
        ))}
      </ol>
    </section>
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
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[0.75em] border-[0.2em] bg-card px-[1.25em] py-[0.75em]",
        calling ? "border-ball" : "border-transparent",
      )}
      data-testid="court"
      data-court-label={court.label}
      data-calling={calling ? "true" : "false"}
      data-state={!m ? "empty" : calling ? "calling" : "in_play"}
    >
      <div className="flex items-baseline justify-between gap-[0.5em]">
        <h2 className="truncate text-[1.75em] font-bold">
          Court {court.label}
          {court.tag && (
            <span
              className="ml-[0.5em] rounded-full bg-muted px-[0.5em] py-[0.05em] align-middle text-[0.6em] font-semibold text-muted-foreground"
              data-testid="court-tag"
            >
              {court.tag}
            </span>
          )}
        </h2>
        {calling ? (
          <span className="flex shrink-0 items-center gap-[0.3em] text-[1.75em] font-bold text-ball">
            <BellRing aria-hidden className="size-[0.9em]" />
            Calling
            {checkinLeft !== null && (
              <span className="tabular ml-[0.3em] font-semibold text-foreground">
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
            "mt-[0.4em] flex min-h-0 flex-1 flex-col justify-center overflow-hidden rounded-[0.4em]",
            calling ? "text-[3.25em]" : "text-[2.5em]", // larger while calling
          )}
        >
          <TeamLine team="A" players={teamPlayers(m, "A")} calling={calling} />
          <Net className="h-[0.3em] text-foreground" />
          <TeamLine team="B" players={teamPlayers(m, "B")} calling={calling} />
        </div>
      )}
    </article>
  );
}

function TeamLine({ team, players, calling }: { team: TeamId; players: BoardMatchPlayer[]; calling: boolean }) {
  return (
    <TeamSide
      team={team}
      className="flex min-w-0 flex-wrap items-baseline gap-x-[0.5em] border-l-[0.15em] px-[0.4em] py-[0.25em] leading-[1.1] font-bold"
    >
      {players.map((p, i) => (
        <span key={`${p.display_name}-${i}`} className="flex min-w-0 items-center">
          {i > 0 && <span className="mr-[0.5em] font-semibold opacity-45">&amp;</span>}
          <span
            className="max-w-full truncate"
            data-testid="court-player"
            data-walk-in={p.is_walk_in ? "true" : "false"}
          >
            {calling && p.is_walk_in && (
              <Megaphone
                aria-label="Walk-in, listen for your name"
                data-testid="walk-in-callout"
                className="mr-[0.2em] inline size-[0.8em] align-[-0.05em] text-ball"
              />
            )}
            {p.display_name}
          </span>
          {calling && p.checked_in && <Check aria-label="checked in" className="ml-[0.15em] size-[0.6em] text-ball" />}
        </span>
      ))}
    </TeamSide>
  );
}

function Clock({ now }: { now: number | null }) {
  return (
    <time className="tabular text-[2.25em] font-bold" suppressHydrationWarning>
      {now === null ? "" : new Date(now).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}

function FullMessage({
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
    <div className="flex flex-1 flex-col items-center justify-center gap-[1em] bg-court p-[2em] text-center text-line">
      <p className="text-[2em] font-bold text-ball">DINQ</p>
      <h1 className="text-[4.5em] leading-tight font-black">{title}</h1>
      <p className="text-[2em] opacity-85">{body}</p>
      {children}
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
