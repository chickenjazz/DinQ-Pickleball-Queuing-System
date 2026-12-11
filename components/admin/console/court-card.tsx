"use client";

import { useDroppable } from "@dnd-kit/core";
import { MoreVertical } from "lucide-react";

import type { ConsolePlayer, CourtView, SlotPlayer } from "@/lib/admin/console-view";
import { formatClock, formatRating } from "@/lib/admin/format";
import { cn } from "@/lib/utils";

import { Menu, MenuItem } from "../menu";

export interface CourtActions {
  fill: (court: CourtView) => void;
  assign: (courtId: string) => void;
  clearDraft: (courtId: string) => void;
  clearSlot: (courtId: string, slot: number) => void;
  endMatch: (court: CourtView) => void;
  substitute: (court: CourtView) => void;
  checkIn: (matchId: string, player: SlotPlayer) => void;
}

/** One court on the console grid: EMPTY (drop slots + Fill), CALLING (check-in dots), IN PLAY (timer). */
export function CourtCard({
  court,
  draft,
  actions,
  paused,
  busy,
}: {
  court: CourtView;
  /** Players dropped onto this empty court's 4 slots (A1, A2, B1, B2). */
  draft: (ConsolePlayer | null)[];
  actions: CourtActions;
  paused: boolean;
  busy: boolean;
}) {
  const m = court.match;
  const calling = court.state === "calling";
  const callingWalkIn = calling && (m?.callOut.length ?? 0) > 0;

  return (
    <article
      aria-label={court.label}
      data-testid={`court-${court.label}`}
      data-state={court.state}
      className={cn(
        "flex min-h-56 flex-col rounded-xl border-2 p-3 transition-colors",
        court.state === "empty" && "border-dashed border-border bg-card",
        court.state === "in_play" && "border-court bg-court text-line",
        calling && !callingWalkIn && "border-ball bg-court-2 text-line",
        callingWalkIn && "animate-pulse border-warn bg-ball text-ink motion-reduce:animate-none",
      )}
    >
      <header className="flex items-center gap-2">
        <h3 className="text-lg font-bold">{court.label}</h3>
        {court.tag ? (
          <span className="rounded-full bg-black/10 px-2 py-0.5 text-xs font-semibold uppercase dark:bg-white/10">
            {court.tag}
          </span>
        ) : null}
        <span className="ml-auto text-sm font-bold tracking-wide uppercase">
          {court.state === "empty" ? "Empty" : calling ? "Calling" : "In play"}
        </span>
        {m ? (
          <Menu
            label={`${court.label} menu`}
            trigger={
              <button className="-mr-1 grid size-11 place-items-center rounded-full hover:bg-black/10">
                <MoreVertical className="size-5" />
              </button>
            }
          >
            <MenuItem onSelect={() => actions.endMatch(court)}>End match</MenuItem>
            <MenuItem onSelect={() => actions.substitute(court)}>Substitute…</MenuItem>
          </Menu>
        ) : null}
      </header>

      {callingWalkIn ? (
        <p className="mt-2 rounded-lg bg-ink px-3 py-2 text-lg font-bold text-ball" role="status">
          📢 Call out: {m!.callOut.join(", ")}
        </p>
      ) : null}

      {m ? (
        <>
          <div className="mt-2 grid flex-1 grid-cols-1 content-center gap-1">
            <TeamLine players={m.teamA} />
            <div className="flex items-center gap-2 text-xs font-bold opacity-70">
              <span className="h-px flex-1 bg-current" /> vs <span className="h-px flex-1 bg-current" />
            </div>
            <TeamLine players={m.teamB} />
          </div>
          <footer className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-2xl font-bold tabular" aria-label="Elapsed">
              {calling ? <span className="mr-1 text-sm font-semibold">called</span> : null}
              {formatClock(m.elapsedMs)}
            </span>
            {calling && m.checkinRemainingMs != null ? (
              <span className="ml-auto text-sm font-semibold tabular">
                {formatClock(m.checkinRemainingMs)} to check in
              </span>
            ) : null}
            {calling ? (
              <div className="flex w-full gap-2" aria-label={`${m.checkedInCount} of 4 checked in`}>
                {[...m.teamA, ...m.teamB].map((p) => (
                  <CheckInDot key={p.id} player={p} onTap={() => actions.checkIn(m.id, p)} />
                ))}
              </div>
            ) : null}
          </footer>
        </>
      ) : (
        <EmptyCourt court={court} draft={draft} actions={actions} paused={paused} busy={busy} />
      )}
    </article>
  );
}

function TeamLine({ players }: { players: SlotPlayer[] }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-lg leading-tight font-semibold">
      {players.map((p, i) => (
        <span key={p.id} className="whitespace-nowrap">
          {p.isWalkIn ? <span aria-label="walk-in">📵</span> : null}
          {p.name}
          <span className="ml-1 text-xs font-normal opacity-75 tabular">{formatRating(p.rating)}</span>
          {i < players.length - 1 ? <span className="ml-2 opacity-60">·</span> : null}
        </span>
      ))}
    </p>
  );
}

function CheckInDot({ player, onTap }: { player: SlotPlayer; onTap: () => void }) {
  const base = "relative grid size-11 place-items-center rounded-full border-2 text-sm font-bold";
  if (player.checkedIn) {
    return (
      <span className={cn(base, "border-current bg-current/20")} title={`${player.name} checked in`}>
        ✓
      </span>
    );
  }
  if (player.isWalkIn) {
    return (
      <button
        onClick={onTap}
        className={cn(base, "border-ink bg-white text-ink shadow")}
        aria-label={`Check in ${player.name}`}
        title={`Check in ${player.name}`}
      >
        📵
      </button>
    );
  }
  return <span className={cn(base, "border-current opacity-60")} title={`${player.name}: waiting`} />;
}

function EmptyCourt({
  court,
  draft,
  actions,
  paused,
  busy,
}: {
  court: CourtView;
  draft: (ConsolePlayer | null)[];
  actions: CourtActions;
  paused: boolean;
  busy: boolean;
}) {
  const filled = draft.filter(Boolean).length;
  return (
    <div className="mt-2 flex flex-1 flex-col gap-2">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="flex flex-col gap-1.5">
          <Slot courtId={court.courtId} index={0} player={draft[0]} onClear={actions.clearSlot} />
          <Slot courtId={court.courtId} index={1} player={draft[1]} onClear={actions.clearSlot} />
        </div>
        <span className="text-xs font-bold text-muted-foreground">vs</span>
        <div className="flex flex-col gap-1.5">
          <Slot courtId={court.courtId} index={2} player={draft[2]} onClear={actions.clearSlot} />
          <Slot courtId={court.courtId} index={3} player={draft[3]} onClear={actions.clearSlot} />
        </div>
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
            className="h-12 flex-1 rounded-full bg-court text-lg font-bold text-line disabled:opacity-50"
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
        "flex h-10 items-center rounded-lg border-2 border-dashed px-2 text-sm",
        isOver ? "border-court bg-court/15" : "border-border",
        player && "border-solid border-court bg-court/10",
      )}
    >
      {player ? (
        <>
          <span className="truncate font-semibold">
            {player.isWalkIn ? "📵" : ""}
            {player.name}
          </span>
          <button
            onClick={() => onClear(courtId, index)}
            className="ml-auto grid size-8 place-items-center rounded-full hover:bg-black/10"
            aria-label={`Remove ${player.name}`}
          >
            ×
          </button>
        </>
      ) : (
        <span className="text-muted-foreground">Drop player</span>
      )}
    </div>
  );
}
