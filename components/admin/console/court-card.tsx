"use client";

import { useDroppable } from "@dnd-kit/core";
import {
  BellRing,
  Check,
  CheckCheck,
  Circle,
  CircleStop,
  ClipboardCheck,
  Megaphone,
  MoreHorizontal,
  PhoneOff,
  Repeat,
  Timer,
  X,
} from "lucide-react";

import { Net, TeamDot, TeamSide, type TeamId } from "@/components/ui/team";

import type { ConsolePlayer, CourtView, SlotPlayer } from "@/lib/admin/console-view";
import { formatClock, formatRating } from "@/lib/admin/format";
import { cn } from "@/lib/utils";

import { Menu, MenuItem } from "../menu";

export interface CourtActions {
  fill: (court: CourtView) => void;
  assign: (courtId: string) => void;
  clearDraft: (courtId: string) => void;
  clearSlot: (courtId: string, slot: number) => void;
  /** "score" opens the score pad; "none" ends the match without one. */
  endMatch: (court: CourtView, mode: "score" | "none") => void;
  substitute: (court: CourtView) => void;
  checkIn: (matchId: string, player: SlotPlayer) => void;
  checkInAll: (court: CourtView) => void;
  confirmScore: (court: CourtView) => void;
}

/**
 * One court on the console grid: EMPTY (drop slots + Fill), CALLING (tap a name to
 * check them in, or Check in all), IN PLAY (timer + Enter score). Both teams sit on
 * either side of the net in their team colour.
 */
export function CourtCard({
  court,
  draft,
  actions,
  paused,
  busy,
  autoFillOff = false,
}: {
  court: CourtView;
  /** Players dropped onto this empty court's 4 slots (A1, A2, B1, B2). */
  draft: (ConsolePlayer | null)[];
  actions: CourtActions;
  paused: boolean;
  busy: boolean;
  /** Auto-fill is off: empty courts wait for the organizer, so they stand out. */
  autoFillOff?: boolean;
}) {
  const m = court.match;
  const waitingOnYou = court.state === "empty" && autoFillOff && !paused;
  const calling = court.state === "calling";
  const callOut = calling ? (m?.callOut ?? []) : [];

  return (
    <article
      aria-label={court.label}
      data-testid={`court-${court.label}`}
      data-state={court.state}
      className={cn(
        "flex min-h-56 flex-col gap-2 rounded-xl border-2 bg-card p-3",
        court.state === "empty" && !waitingOnYou && "border-dashed border-border",
        waitingOnYou && "border-solid border-court ring-2 ring-court/25",
        court.state === "in_play" && "border-court",
        calling && "border-ball ring-4 ring-ball/35",
      )}
    >
      <header className="flex items-center gap-2">
        <h3 className="text-lg font-bold">{court.label}</h3>
        {court.tag ? (
          <span
            className="max-w-[10rem] truncate rounded-full bg-muted px-2 py-0.5 text-xs font-semibold"
            data-testid="court-tag"
            title={`Tag: ${court.tag}`}
          >
            {court.tag}
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
          {court.state === "empty" ? (
            "Empty"
          ) : calling ? (
            <>
              <BellRing aria-hidden className="size-4 text-foreground" />
              <span className="text-foreground">Calling</span>
            </>
          ) : (
            <>
              <Timer aria-hidden className="size-4" />
              <span className="sr-only">In play</span>
            </>
          )}
        </span>
        {m && calling ? (
          <span className="text-xl font-bold tabular" aria-label="Time left to check in">
            {formatClock(m.checkinRemainingMs ?? 0)}
          </span>
        ) : m ? (
          <span className="text-xl font-bold tabular" aria-label="Time in play">
            {formatClock(m.elapsedMs)}
          </span>
        ) : null}
      </header>

      {court.lastScore ? <LastScoreStrip court={court} busy={busy} onConfirm={() => actions.confirmScore(court)} /> : null}

      {callOut.length > 0 ? (
        <p className="flex items-center gap-2 rounded-lg bg-ink px-3 py-2 text-base font-bold text-ball" role="status">
          <Megaphone aria-hidden className="size-5 shrink-0" />
          <span>Call out {callOut.join(", ")}</span>
        </p>
      ) : null}

      {m ? (
        <>
          <div className="flex flex-1 flex-col justify-center overflow-hidden rounded-lg">
            <TeamPanel team="A" players={m.teamA} calling={calling} busy={busy} onCheckIn={(p) => actions.checkIn(m.id, p)} />
            <Net className="text-foreground" />
            <TeamPanel team="B" players={m.teamB} calling={calling} busy={busy} onCheckIn={(p) => actions.checkIn(m.id, p)} />
          </div>
          <footer className="flex items-center gap-2">
            {calling ? (
              <>
                <span
                  className="flex items-baseline gap-1 text-sm font-semibold whitespace-nowrap text-muted-foreground"
                  data-testid="checked-in-count"
                  aria-label={`${m.checkedInCount} of 4 checked in`}
                >
                  <span className="text-lg font-bold text-foreground tabular">{m.checkedInCount}/4</span>
                </span>
                <button
                  disabled={busy}
                  onClick={() => actions.checkInAll(court)}
                  className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-court px-3 font-semibold whitespace-nowrap text-line disabled:opacity-60"
                >
                  <CheckCheck aria-hidden className="size-5" />
                  Check in all
                </button>
              </>
            ) : (
              <button
                disabled={busy}
                onClick={() => actions.endMatch(court, "score")}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-court font-semibold text-line disabled:opacity-60"
              >
                <ClipboardCheck aria-hidden className="size-5" />
                Enter score
              </button>
            )}
            <Menu
              label={`${court.label} menu`}
              trigger={
                <button className="grid size-11 shrink-0 place-items-center rounded-full border hover:bg-muted">
                  <MoreHorizontal className="size-5" />
                </button>
              }
            >
              <MenuItem onSelect={() => actions.substitute(court)}>
                <Repeat aria-hidden className="size-4" /> Substitute…
              </MenuItem>
              <MenuItem onSelect={() => actions.endMatch(court, "none")}>
                <CircleStop aria-hidden className="size-4" /> End without score…
              </MenuItem>
            </Menu>
          </footer>
        </>
      ) : (
        <EmptyCourt court={court} draft={draft} actions={actions} paused={paused} busy={busy} prominent={waitingOnYou} />
      )}
    </article>
  );
}

function LastScoreStrip({ court, busy, onConfirm }: { court: CourtView; busy: boolean; onConfirm: () => void }) {
  const s = court.lastScore!;
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-sm" data-testid="last-score" role="status">
      <span className="text-muted-foreground">Last</span>
      <strong className="text-base tabular">
        {s.a}–{s.b}
      </strong>
      <span className="min-w-0 flex-1 truncate">
        <TeamDot team="A" className="mr-1" />
        {s.teamA.join(" & ")} <span className="text-muted-foreground">vs</span> <TeamDot team="B" className="mr-1" />
        {s.teamB.join(" & ")}
      </span>
      {s.confirmed ? (
        <Check aria-label="Confirmed" className="size-4 shrink-0 text-court" />
      ) : (
        <button
          disabled={busy}
          onClick={onConfirm}
          className="h-8 shrink-0 rounded-full bg-court px-3 text-sm font-semibold text-line disabled:opacity-60"
        >
          Confirm
        </button>
      )}
    </div>
  );
}

function TeamPanel({
  team,
  players,
  calling,
  busy,
  onCheckIn,
}: {
  team: TeamId;
  players: SlotPlayer[];
  calling: boolean;
  busy: boolean;
  onCheckIn: (p: SlotPlayer) => void;
}) {
  return (
    <TeamSide team={team} className="flex flex-wrap items-center gap-1.5 px-2.5 py-2" aria-label={`Team ${team}`}>
      {players.map((p) =>
        calling ? (
          <CheckInChip key={p.id} player={p} busy={busy} onTap={() => onCheckIn(p)} />
        ) : (
          <span key={p.id} className="flex items-baseline gap-1 pr-2 text-lg leading-tight font-semibold whitespace-nowrap">
            {p.isWalkIn ? <PhoneOff aria-label="No phone" className="size-3.5 self-center text-muted-foreground" /> : null}
            {p.name}
            <span className="text-xs font-normal text-muted-foreground tabular">{formatRating(p.rating)}</span>
          </span>
        ),
      )}
    </TeamSide>
  );
}

/** A player on a calling court: green with a check once in, outlined and tappable until then. */
function CheckInChip({ player, busy, onTap }: { player: SlotPlayer; busy: boolean; onTap: () => void }) {
  const base = "flex h-10 items-center gap-1.5 rounded-full border-2 pr-3 pl-2 text-base font-semibold whitespace-nowrap";
  if (player.checkedIn) {
    return (
      <span className={cn(base, "border-court bg-court text-line")} data-checked-in="true">
        <Check aria-hidden className="size-4" />
        {player.name}
        <span className="sr-only">checked in</span>
      </span>
    );
  }
  return (
    <button
      disabled={busy}
      onClick={onTap}
      data-checked-in="false"
      className={cn(base, "border-dashed border-foreground/40 bg-card hover:border-court disabled:opacity-60")}
      aria-label={`Check in ${player.name}`}
      title={`Check in ${player.name}`}
    >
      {player.isWalkIn ? (
        <PhoneOff aria-hidden className="size-4 text-muted-foreground" />
      ) : (
        <Circle aria-hidden className="size-4 text-muted-foreground" />
      )}
      {player.name}
    </button>
  );
}

function EmptyCourt({
  court,
  draft,
  actions,
  paused,
  busy,
  prominent,
}: {
  court: CourtView;
  draft: (ConsolePlayer | null)[];
  actions: CourtActions;
  paused: boolean;
  busy: boolean;
  prominent: boolean;
}) {
  const filled = draft.filter(Boolean).length;
  return (
    <div className="flex flex-1 flex-col gap-2">
      <div className="grid grid-cols-[1fr_auto_1fr] gap-1.5">
        <TeamSide team="A" className="flex flex-col gap-1.5 rounded-l-lg p-1.5" aria-label="Team A">
          <Slot courtId={court.courtId} index={0} player={draft[0]} onClear={actions.clearSlot} />
          <Slot courtId={court.courtId} index={1} player={draft[1]} onClear={actions.clearSlot} />
        </TeamSide>
        <Net orientation="vertical" className="text-foreground" />
        <TeamSide team="B" edge="right" className="flex flex-col gap-1.5 rounded-r-lg p-1.5" aria-label="Team B">
          <Slot courtId={court.courtId} index={2} player={draft[2]} onClear={actions.clearSlot} />
          <Slot courtId={court.courtId} index={3} player={draft[3]} onClear={actions.clearSlot} />
        </TeamSide>
      </div>
      <div className="mt-auto flex gap-2">
        {filled === 4 ? (
          <button
            disabled={busy}
            onClick={() => actions.assign(court.courtId)}
            className="h-12 flex-1 rounded-full bg-ball text-lg font-bold text-ink disabled:opacity-60"
          >
            Assign
          </button>
        ) : (
          <button
            disabled={busy || paused}
            onClick={() => actions.fill(court)}
            className={cn(
              "h-12 flex-1 rounded-full text-lg font-bold disabled:opacity-50",
              prominent ? "bg-ball text-ink shadow" : "bg-court text-line",
            )}
            title={paused ? "Resume the session to fill courts" : undefined}
          >
            Fill court
          </button>
        )}
        {filled > 0 ? (
          <button onClick={() => actions.clearDraft(court.courtId)} className="h-12 rounded-full border px-4 font-medium">
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Slot({
  courtId,
  index,
  player,
  onClear,
}: {
  courtId: string;
  index: number;
  player: ConsolePlayer | null;
  onClear: (courtId: string, slot: number) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `slot:${courtId}:${index}`, data: { courtId, slot: index } });
  return (
    <div
      ref={setNodeRef}
      data-testid={`slot-${index}`}
      className={cn(
        "flex h-10 items-center rounded-md border-2 border-dashed bg-card px-2 text-sm",
        isOver ? "border-court bg-court/15" : "border-border",
        player && "border-solid border-court",
      )}
    >
      {player ? (
        <>
          <span className="flex min-w-0 items-center gap-1 truncate font-semibold">
            {player.isWalkIn ? <PhoneOff aria-label="No phone" className="size-3.5 shrink-0 text-muted-foreground" /> : null}
            {player.name}
          </span>
          <button
            onClick={() => onClear(courtId, index)}
            className="ml-auto grid size-8 place-items-center rounded-full hover:bg-black/10"
            aria-label={`Remove ${player.name}`}
          >
            <X className="size-4" />
          </button>
        </>
      ) : (
        <span className="truncate text-muted-foreground">Drop here</span>
      )}
    </div>
  );
}
