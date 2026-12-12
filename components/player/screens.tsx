"use client";

import { BellRing, Check, Link2, Trophy } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Net, TeamSide, type TeamId } from "@/components/ui/team";
import type { QueueView } from "@/lib/player/deriveQueueView";
import { formatClock, formatEta, teamLabel } from "@/lib/player/format";
import { cn } from "@/lib/utils";

import { CourtList } from "./CourtList";
import { ballButton, bigButton } from "./PlayerShell";

// ---------------------------------------------------------------------------
// Waiting (DESIGN §3.2)
// ---------------------------------------------------------------------------
export function WaitingScreen({
  view,
  now,
  cards,
  footer,
}: {
  view: QueueView;
  now: number;
  /** Prompts and the "My stack" card, under the position. */
  cards?: ReactNode;
  /** Recent games, under "Games today". */
  footer?: ReactNode;
}) {
  const heldStack = view.held ? view.myStacks.find((st) => st.held) : undefined;
  return (
    <div className="flex flex-col gap-6">
      {view.paused && (
        <p role="status" className="rounded-xl bg-muted px-4 py-3 text-center text-base font-semibold">
          Paused by organizer. You keep your place.
        </p>
      )}

      <section aria-label="Your place in line" className="flex flex-col items-center py-2 text-center">
        {heldStack ? (
          <>
            <p className="text-[2.5rem] leading-tight font-extrabold text-court dark:text-ball" data-testid="held">
              Held for your stack
            </p>
            <p className="text-xl font-semibold">
              Your stack plays at {heldStack.latestName === "You" ? "your" : `${heldStack.latestName}'s`} turn — #
              {heldStack.playsAtPosition}
            </p>
            <p className="mt-3 rounded-full bg-court px-4 py-1.5 text-lg font-bold text-line tabular" data-testid="eta">
              {formatEta(view.etaMinutes, view.gamesUntilPlay)}
            </p>
          </>
        ) : view.position !== null ? (
          <>
            <p className="text-xl font-semibold">You&apos;re</p>
            <p className="text-[6rem] leading-none font-extrabold text-court tabular dark:text-ball" data-testid="position">
              #{view.position}
            </p>
            <p className="text-xl font-semibold">in line</p>
            <p className="mt-3 rounded-full bg-court px-4 py-1.5 text-lg font-bold text-line tabular" data-testid="eta">
              {formatEta(view.etaMinutes, view.gamesUntilPlay)}
            </p>
          </>
        ) : (
          <p className="text-xl font-semibold">Getting your spot…</p>
        )}
      </section>

      {cards}

      <section aria-labelledby="courts-h" className="flex flex-col gap-2">
        <h2 id="courts-h" className="text-base font-bold">
          Courts
        </h2>
        <CourtList courts={view.courts} now={now} />
      </section>

      {view.upNext.length > 0 && (
        <section aria-labelledby="next-h" className="flex flex-col gap-2">
          <h2 id="next-h" className="flex items-baseline justify-between text-base font-bold">
            Up next <span className="text-sm font-semibold text-muted-foreground tabular">{view.queueLength} waiting</span>
          </h2>
          <ol className="flex flex-col gap-1.5">
            {view.upNext.map((group, i) => (
              <li
                key={i}
                className={cn(
                  "flex gap-3 rounded-xl bg-card px-3 py-2 text-base",
                  group.includes("You") && "border-2 border-court font-bold",
                )}
              >
                <span className="w-5 shrink-0 font-bold text-muted-foreground tabular">{i + 1}</span>
                <span className="min-w-0">{group.join(", ")}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="text-base font-semibold">
        Games today: <span className="tabular">{view.gamesToday}</span>
      </p>
      {footer}
    </div>
  );
}

/** Leaderboard and stack links under the greeting. */
export function QueueLinks({ sessionId, stacksVisible }: { sessionId: string; stacksVisible: boolean }) {
  const pill = "flex h-11 items-center gap-1.5 rounded-full border-2 px-4 text-base font-bold";
  return (
    <nav aria-label="Session" className="mb-4 flex flex-wrap gap-2">
      <Link href={`/s/${sessionId}/leaderboard`} className={pill}>
        <Trophy aria-hidden className="size-5" /> Leaderboard
      </Link>
      {stacksVisible && (
        <Link href={`/s/${sessionId}/stack`} className={pill}>
          <Link2 aria-hidden className="size-5" /> Stack with friends
        </Link>
      )}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Court call (DESIGN §3.3): full-screen ball yellow, steady (no flashing).
// ---------------------------------------------------------------------------
export function CalledScreen({
  view,
  now,
  busy,
  onCheckIn,
  onDecline,
}: {
  view: QueueView;
  now: number;
  busy: boolean;
  onCheckIn: () => void;
  onDecline: () => void;
}) {
  const m = view.myMatch!;
  const left = m.checkinDeadline - now;
  return (
    <div className="fixed inset-0 z-30 flex flex-col items-center justify-center gap-6 overflow-y-auto bg-ball px-6 py-10 text-center text-ink motion-safe:animate-in motion-safe:fade-in-0">
      <div role="alert" aria-live="assertive" className="flex flex-col items-center gap-2">
        <BellRing aria-hidden className="size-10" />
        <p className="text-[2.5rem] leading-none font-extrabold">You&apos;re up</p>
        <p className="text-[4.5rem] leading-none font-extrabold tracking-tight">{m.courtLabel}</p>
      </div>
      <Matchup myTeam={m.myTeam} teammates={m.teammates} opponents={m.opponents} className="max-w-sm bg-line text-ink" />

      {m.checkedIn ? (
        <p
          className="flex w-full max-w-sm items-center justify-center gap-2 rounded-full bg-court px-4 py-4 text-xl font-bold text-line"
          role="status"
        >
          <Check aria-hidden className="size-6" /> Checked in. Waiting for the others.
        </p>
      ) : (
        <Button
          onClick={onCheckIn}
          disabled={busy}
          className={cn(bigButton, "h-16 max-w-sm bg-court text-2xl text-line hover:bg-court-2")}
        >
          I&apos;m here
        </Button>
      )}
      <p className="text-xl font-bold tabular" aria-live="off">
        {left > 0 ? `${formatClock(left)} to check in` : "Time's up. Checking…"}
      </p>
      {!m.checkedIn && (
        <button
          type="button"
          onClick={onDecline}
          disabled={busy}
          className="min-h-12 px-4 text-lg font-semibold underline underline-offset-4"
        >
          Can&apos;t play now
        </button>
      )}
    </div>
  );
}

/** Your side of the net (with "You") above the other team's, each in its team colour. */
function Matchup({
  myTeam,
  teammates,
  opponents,
  className,
}: {
  myTeam: TeamId;
  teammates: string[];
  opponents: string[];
  className?: string;
}) {
  const them: TeamId = myTeam === "A" ? "B" : "A";
  return (
    <div className={cn("w-full overflow-hidden rounded-2xl text-left", className)} data-testid="matchup">
      <TeamSide team={myTeam} className="px-5 py-4">
        <p className="text-sm font-semibold opacity-70">Your team</p>
        <p className="text-xl font-bold">{teamLabel(["You", ...teammates])}</p>
      </TeamSide>
      <Net />
      <TeamSide team={them} className="px-5 py-4">
        <p className="text-sm font-semibold opacity-70">Against</p>
        <p className="text-xl font-bold">{teamLabel(opponents)}</p>
      </TeamSide>
    </div>
  );
}

// ---------------------------------------------------------------------------
// On court (DESIGN §3.4): big "Report score".
// ---------------------------------------------------------------------------
export function OnCourtScreen({
  view,
  now,
  busy,
  onReport,
}: {
  view: QueueView;
  now: number;
  busy: boolean;
  onReport: () => void;
}) {
  const m = view.myMatch;
  const since = m?.startedAt ?? m?.calledAt ?? null;
  return (
    <div className="flex flex-1 flex-col items-center gap-6 py-4 text-center">
      <p className="text-xl font-semibold">You&apos;re playing on</p>
      <p className="text-[3.5rem] leading-none font-extrabold text-court dark:text-ball">
        {m?.courtLabel ?? "Court"}
      </p>
      {m && <Matchup myTeam={m.myTeam} teammates={m.teammates} opponents={m.opponents} className="bg-card" />}
      {since && (
        <p className="text-[2.5rem] leading-none font-bold tabular" aria-label="Time on court">
          {formatClock(now - new Date(since).getTime())}
        </p>
      )}
      {m?.status === "in_progress" && (
        <Button onClick={onReport} disabled={busy} className={cn(ballButton, "h-16 text-2xl")}>
          Report score
        </Button>
      )}
      <p className="text-base text-muted-foreground">Either team can send the score when the game ends.</p>
      <p className="text-base font-semibold">
        Games today: <span className="tabular">{view.gamesToday}</span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Break (DESIGN §3.2b): amber.
// ---------------------------------------------------------------------------
export function BreakScreen({
  view,
  now,
  busy,
  onBack,
}: {
  view: QueueView;
  now: number;
  busy: boolean;
  onBack: () => void;
}) {
  const since = view.breakStartedAt ? new Date(view.breakStartedAt).getTime() : now;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 rounded-2xl bg-warn px-6 py-10 text-center text-ink">
      <p className="text-[1.75rem] leading-tight font-extrabold">On break</p>
      <p className="text-xl font-semibold">Your wait is paused. You keep your place.</p>
      <p className="text-[3.5rem] leading-none font-bold tabular" aria-label="Break time">
        {formatClock(now - since)}
      </p>
      <Button onClick={onBack} disabled={busy} className={cn(bigButton, "h-16 bg-ink text-2xl text-line hover:bg-ink/85")}>
        I&apos;m back
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// "Still here?" prompt after the break timeout.
// ---------------------------------------------------------------------------
export function StillHereScreen({
  view,
  now,
  busy,
  onBack,
  onLeave,
}: {
  view: QueueView;
  now: number;
  busy: boolean;
  onBack: () => void;
  onLeave: () => void;
}) {
  const left = (view.stillHereDeadline ?? now) - now;
  return (
    <div
      role="alertdialog"
      aria-labelledby="still-here-h"
      className="fixed inset-0 z-30 flex flex-col items-center justify-center gap-6 bg-warn px-6 text-center text-ink"
    >
      <p id="still-here-h" className="text-[2.5rem] leading-none font-extrabold">
        Still here?
      </p>
      <p className="text-xl font-semibold">You&apos;ve been on break a while.</p>
      <p className="text-lg font-semibold tabular">
        {left > 0 ? `We'll mark you as left in ${formatClock(left)}` : "Marking you as left…"}
      </p>
      <Button onClick={onBack} disabled={busy} className={cn(bigButton, "h-16 max-w-sm bg-ink text-2xl text-line hover:bg-ink/85")}>
        I&apos;m back
      </Button>
      <Button onClick={onLeave} disabled={busy} variant="outline" className={cn(bigButton, "max-w-sm border-2 border-ink bg-transparent text-ink")}>
        I&apos;ve left
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Left / session ended / removed: summary.
// ---------------------------------------------------------------------------
export function SummaryScreen({
  view,
  busy,
  canRejoin,
  onRejoin,
  winsRank,
}: {
  view: QueueView;
  busy: boolean;
  canRejoin: boolean;
  onRejoin: () => void;
  /** My rank in "Most wins" today, when I'm on the board. */
  winsRank?: number | null;
}) {
  const ended = view.screen === "ended";
  const kicked = view.screen === "kicked";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      <p className="text-[1.75rem] leading-tight font-extrabold">
        {kicked ? "You were removed from this session" : ended ? "That's a wrap!" : "You've left the session"}
      </p>
      <div className="w-full rounded-2xl bg-court p-6 text-line">
        <p className="text-base font-semibold text-ball">{view.sessionName}</p>
        <p className="text-[4.5rem] leading-none font-extrabold tabular">{view.gamesToday}</p>
        <p className="text-xl font-semibold">{view.gamesToday === 1 ? "game played today" : "games played today"}</p>
        {winsRank ? (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-lg font-bold text-ball" data-testid="wins-rank">
            <Trophy aria-hidden className="size-5" />
            {ended ? "You finished" : "You're"} #{winsRank} in Most wins today
          </p>
        ) : null}
      </div>
      {kicked ? (
        <p className="text-base">Talk to the organizer if you think this is a mistake.</p>
      ) : ended ? (
        <p className="text-base">Thanks for playing. See you next time!</p>
      ) : canRejoin ? (
        <>
          <Button onClick={onRejoin} disabled={busy} className={ballButton}>
            Rejoin
          </Button>
          <p className="text-base text-muted-foreground">Rejoining puts you at the back of the line.</p>
        </>
      ) : (
        <p className="text-base">Scan the QR code to rejoin. You&apos;ll go to the back of the line.</p>
      )}
    </div>
  );
}
