"use client";

import { useDraggable } from "@dnd-kit/core";
import { GripVertical, Link2, MoreVertical, Pause, PhoneOff, Search } from "lucide-react";
import { useState } from "react";

import { filterQueueByTag, type ConsolePlayer, type ConsoleView, type QueueEntry } from "@/lib/admin/console-view";
import { formatRating, formatWait } from "@/lib/admin/format";
import { cn } from "@/lib/utils";

import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../menu";

export interface QueueActions {
  addWalkIn: () => void;
  putOnCourt: (courtId: string, player: ConsolePlayer) => void;
  sendOnBreak: (p: ConsolePlayer) => void;
  returnToQueue: (p: ConsolePlayer) => void;
  markLeft: (p: ConsolePlayer) => void;
  kick: (p: ConsolePlayer) => void;
  showClaimCode: (p: ConsolePlayer) => void;
  disbandStack: (entry: QueueEntry) => void;
}

/**
 * Right-hand queue list. Built for long queues (DESIGN §1.1): compact ~40px rows,
 * sticky header with search, on-break section collapsed by default.
 */
export function QueuePanel({
  view,
  emptyCourts,
  actions,
}: {
  view: ConsoleView;
  emptyCourts: { id: string; label: string }[];
  actions: QueueActions;
}) {
  const [q, setQ] = useState("");
  const [breakOpen, setBreakOpen] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const activeTag = tag && view.tags.includes(tag) ? tag : null;
  const needle = q.trim().toLowerCase();
  const match = (p: ConsolePlayer) => !needle || p.name.toLowerCase().includes(needle);
  const tagged = filterQueueByTag(view.queue, activeTag);
  const queue = needle ? tagged.filter((e) => e.players.some(match)) : tagged;
  const onBreak = view.onBreak.filter(match);
  const assignable = new Set(view.assignable.map((p) => p.id));

  return (
    <section aria-label="Queue" className="flex min-h-0 flex-1 flex-col rounded-xl border bg-card">
      <div className="sticky top-0 z-10 flex flex-col gap-2 rounded-t-xl border-b bg-card p-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold">
            Queue <span className="tabular">({view.counts.queued})</span>
          </h2>
          <button
            onClick={actions.addWalkIn}
            className="ml-auto h-11 rounded-full bg-ball px-4 font-bold text-ink"
          >
            + Walk-in
          </button>
        </div>
        <label className="relative">
          <span className="sr-only">Search players</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search players"
            className="h-10 w-full rounded-lg border bg-background pr-3 pl-9 text-base"
          />
        </label>
        {view.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Filter by court tag">
            {[null, ...view.tags].map((t) => (
              <button
                key={t ?? "__all"}
                role="radio"
                aria-checked={activeTag === t}
                onClick={() => setTag(t)}
                className={cn(
                  "h-8 rounded-full border px-3 text-sm font-medium",
                  activeTag === t ? "border-court bg-court text-line" : "bg-background",
                )}
              >
                {t ?? "All courts"}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {view.queue.length === 0 ? (
          <p className="p-6 text-center text-muted-foreground">Everyone&apos;s playing</p>
        ) : queue.length === 0 ? (
          <p className="p-6 text-center text-muted-foreground">
            {needle ? <>No one matches “{q}”.</> : <>No one is waiting for {activeTag} courts.</>}
          </p>
        ) : (
          <ol aria-label="Players in line" className="divide-y">
            {queue.map((e) => (
              <QueueRow
                key={e.unitId}
                entry={e}
                draggable={e.kind === "solo" && assignable.has(e.players[0].id)}
                emptyCourts={emptyCourts}
                actions={actions}
              />
            ))}
          </ol>
        )}

        <div className="border-t">
          <button
            className="flex h-11 w-full items-center gap-2 px-3 text-left font-semibold"
            aria-expanded={breakOpen}
            onClick={() => setBreakOpen((o) => !o)}
          >
            <span aria-hidden>{breakOpen ? "▾" : "▸"}</span> On break{" "}
            <span className="tabular">({view.counts.onBreak})</span>
            {!breakOpen && view.onBreak.length > 0 ? (
              <span className="ml-2 truncate font-normal text-muted-foreground">
                {view.onBreak.map((p) => p.name).join(", ")}
              </span>
            ) : null}
          </button>
          {breakOpen ? (
            <ul aria-label="On break" className="divide-y">
              {onBreak.map((p) => (
                <li key={p.id} className="flex h-10 items-center gap-2 px-3 text-base">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
                    {p.isWalkIn ? <PhoneOff aria-label="No phone" className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                    {p.name}
                  </span>
                  {p.idlePrompted ? (
                    <span className="rounded-full bg-warn px-2 text-xs font-bold text-ink">Still here?</span>
                  ) : null}
                  <span className="ml-auto flex items-center gap-1 text-sm text-muted-foreground tabular">
                    <Pause aria-hidden className="size-3.5" />
                    {formatWait(p.breakMs ?? 0)}
                  </span>
                  <PlayerMenu player={p} actions={actions} emptyCourts={[]} onBreak />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function QueueRow({
  entry,
  draggable,
  emptyCourts,
  actions,
}: {
  entry: QueueEntry;
  draggable: boolean;
  emptyCourts: { id: string; label: string }[];
  actions: QueueActions;
}) {
  const solo = entry.kind === "solo" ? entry.players[0] : null;
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: solo?.id ?? entry.unitId,
    data: { player: solo },
    disabled: !draggable,
  });

  return (
    <li
      ref={setNodeRef}
      data-testid="queue-row"
      className={cn(
        "flex h-10 items-center gap-2 pr-1 pl-1 text-base",
        isDragging && "opacity-40",
        !entry.eligible && "text-muted-foreground",
      )}
    >
      <span
        {...(draggable ? listeners : {})}
        {...(draggable ? attributes : {})}
        className={cn(
          "grid h-10 w-6 shrink-0 place-items-center text-muted-foreground",
          draggable ? "cursor-grab touch-none active:cursor-grabbing" : "opacity-0",
        )}
        aria-label={draggable && solo ? `Drag ${solo.name} onto a court` : undefined}
      >
        <GripVertical className="size-4" />
      </span>
      <span className="w-7 shrink-0 text-right font-bold tabular">{entry.position}</span>
      {solo ? (
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="truncate font-medium">{solo.name}</span>
          {solo.isWalkIn ? (
            <PhoneOff aria-label="Walk-in, no phone" className="size-3.5 shrink-0 text-muted-foreground" />
          ) : null}
          {solo.ratingChanged ? (
            <span className="rounded bg-warn/25 px-1 text-xs font-bold" title="Changed their level this session">
              New level
            </span>
          ) : null}
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5" data-testid="stack-row">
          <Link2 aria-label={entry.kind === "group" ? "Stack of 4" : "Pair"} className="size-4 shrink-0 text-court dark:text-ball" />
          <span className="truncate font-medium">
            {entry.kind === "group"
              ? entry.players.map((p) => p.name).join(", ")
              : entry.players.map((p) => p.name).join(" + ")}
          </span>
          {entry.waitingOn.length ? (
            <span className="truncate text-xs text-warn">Waiting on {entry.waitingOn.join(", ")}</span>
          ) : null}
        </span>
      )}
      <span className="w-9 shrink-0 text-right text-sm tabular">{solo ? formatRating(solo.rating) : ""}</span>
      <span className="w-14 shrink-0 text-right text-sm text-muted-foreground tabular">{formatWait(entry.waitMs)}</span>
      {solo ? (
        <PlayerMenu player={solo} actions={actions} emptyCourts={draggable ? emptyCourts : []} />
      ) : (
        <Menu
          label={`Actions for ${entry.players.map((p) => p.name).join(" + ")}`}
          trigger={
            <button className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-muted">
              <MoreVertical className="size-5" />
            </button>
          }
        >
          <MenuLabel>{entry.kind === "pair" ? "Pair" : `Stack of ${entry.players.length}`}</MenuLabel>
          <MenuItem danger onSelect={() => actions.disbandStack(entry)}>
            Disband
          </MenuItem>
        </Menu>
      )}
    </li>
  );
}

function PlayerMenu({
  player,
  actions,
  emptyCourts,
  onBreak,
}: {
  player: ConsolePlayer;
  actions: QueueActions;
  emptyCourts: { id: string; label: string }[];
  onBreak?: boolean;
}) {
  return (
    <Menu
      label={`Actions for ${player.name}`}
      trigger={
        <button className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-muted">
          <MoreVertical className="size-5" />
        </button>
      }
    >
      <MenuLabel>{player.name}</MenuLabel>
      {!onBreak
        ? emptyCourts.map((c) => (
            <MenuItem key={c.id} onSelect={() => actions.putOnCourt(c.id, player)}>
              Put on {c.label}
            </MenuItem>
          ))
        : null}
      {onBreak ? (
        <MenuItem onSelect={() => actions.returnToQueue(player)}>Back in the queue</MenuItem>
      ) : (
        <MenuItem onSelect={() => actions.sendOnBreak(player)}>Send on break</MenuItem>
      )}
      <MenuItem onSelect={() => actions.markLeft(player)}>Mark as left</MenuItem>
      {player.claimCode ? (
        <MenuItem onSelect={() => actions.showClaimCode(player)}>Show claim code</MenuItem>
      ) : null}
      <MenuSeparator />
      <MenuItem danger onSelect={() => actions.kick(player)}>
        Kick…
      </MenuItem>
    </Menu>
  );
}
