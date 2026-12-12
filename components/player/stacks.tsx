"use client";

import { Check, Link2, Pause } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { MyStackView } from "@/lib/player/deriveQueueView";
import { cn } from "@/lib/utils";

import { bigButton } from "./PlayerShell";

const possessive = (name: string) => (name === "You" ? "your" : `${name}'s`);

/** "Forming 2/4", "Waiting for organizer", "Queued", "On court". */
export function stackStatusLabel(st: MyStackView): string {
  switch (st.status) {
    case "forming":
      return `Forming ${st.members.length}/${st.size}`;
    case "pending_approval":
      return "Waiting for organizer";
    case "active":
      return "Queued";
    case "playing":
      return "On court";
    default:
      return st.status;
  }
}

/** One line under the stack title: where it plays, or who it waits on. */
export function stackHeadline(st: MyStackView): string {
  if (st.kind === "pair") {
    if (!st.partnerName) return `Share the code: ${st.code}`;
    const base = `Partnered with ${st.partnerName}`;
    if (st.status === "active" && st.waitingOn.length) return `${base} · waiting on ${st.waitingOn.join(", ")}`;
    if (st.status === "active" && st.playsAtPosition !== null) return `${base} · #${st.playsAtPosition}`;
    return base;
  }
  if (st.status === "active" && st.waitingOn.length) return `Waiting on ${st.waitingOn.join(", ")}`;
  if (st.status === "active" && st.playsAtPosition !== null) {
    return `Your stack plays at ${possessive(st.latestName ?? "the last member")} turn — #${st.playsAtPosition}`;
  }
  if (st.status === "forming") return `Share the code: ${st.code}`;
  if (st.status === "pending_approval") return "The organizer will approve it soon";
  if (st.status === "playing") return "Your stack is on court";
  return stackStatusLabel(st);
}

function MemberList({ st }: { st: MyStackView }) {
  const empty = Math.max(0, st.size - st.members.length);
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Stack members">
      {st.members.map((m, i) => (
        <li key={`${m.name}-${i}`} className="flex min-h-10 items-center gap-3 text-lg">
          <span
            aria-hidden
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-full text-base font-bold",
              m.ready ? "bg-court text-line" : "bg-warn text-ink",
            )}
          >
            {m.ready ? <Check className="size-4" /> : <Pause className="size-4" />}
          </span>
          <span className={cn("min-w-0 flex-1 truncate", m.isMe && "font-bold")}>{m.name}</span>
          <span className="shrink-0 text-sm font-semibold text-muted-foreground">
            {!m.ready ? "On break" : m.isLatest ? "Plays at their turn" : ""}
          </span>
        </li>
      ))}
      {Array.from({ length: empty }, (_, i) => (
        <li key={`empty-${i}`} className="flex min-h-10 items-center gap-3 text-lg text-muted-foreground">
          <span aria-hidden className="size-7 shrink-0 rounded-full border-2 border-dashed" />
          Waiting for a friend…
        </li>
      ))}
    </ul>
  );
}

/** "My stack" card on the queue screen (DESIGN §3.2). */
export function MyStackCard({
  st,
  sessionId,
  busy,
  onLeave,
}: {
  st: MyStackView;
  sessionId: string;
  busy: boolean;
  onLeave: () => void;
}) {
  const pair = st.kind === "pair";
  const canLeave = st.status !== "playing";
  return (
    <section
      aria-label={pair ? "Your partner" : "My stack"}
      data-testid="my-stack"
      className="flex flex-col gap-3 rounded-2xl border-2 border-court bg-card p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
            <Link2 aria-hidden className="size-4" />
            {pair ? "Partners" : "My stack"}, {stackStatusLabel(st).toLowerCase()}
          </p>
          <p className="text-xl leading-snug font-bold">{stackHeadline(st)}</p>
        </div>
        {st.status === "forming" && (
          <span className="shrink-0 rounded-lg bg-ball px-2 py-1 font-mono text-xl font-extrabold tracking-widest text-ink">
            {st.code}
          </span>
        )}
      </div>
      {!pair && <MemberList st={st} />}
      <div className="flex gap-2">
        {st.status === "forming" && (
          <Link
            href={`/s/${sessionId}/stack`}
            className="flex h-12 flex-1 items-center justify-center rounded-full border-2 text-base font-bold"
          >
            Show code
          </Link>
        )}
        {canLeave && (
          <Button
            onClick={onLeave}
            disabled={busy}
            variant="outline"
            className="h-12 flex-1 rounded-full border-2 border-danger text-base font-bold text-danger"
          >
            {pair && st.status === "active" ? "Unstack" : "Cancel stack"}
          </Button>
        )}
      </div>
    </section>
  );
}

/** Full stack panel on /s/[id]/stack: the code big, members with ready ticks, status. */
export function StackPanel({ st, busy, onLeave }: { st: MyStackView; busy: boolean; onLeave: () => void }) {
  const pair = st.kind === "pair";
  return (
    <section data-testid="stack-panel" className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-2 rounded-2xl bg-court px-4 py-6 text-center text-line">
        <p className="text-base font-semibold text-ball">
          {pair ? "Partners (stack of 2)" : "Stack of 4 · one game"}
        </p>
        {st.status === "forming" ? (
          <>
            <p className="text-base font-semibold">Share this code with your {pair ? "partner" : "friends"}</p>
            <p
              className="font-mono text-[4.5rem] leading-none font-extrabold tracking-[0.2em] text-ball"
              data-testid="stack-code"
              aria-label={`Stack code ${st.code.split("").join(" ")}`}
            >
              {st.code}
            </p>
          </>
        ) : (
          <p className="text-[1.75rem] leading-tight font-extrabold">{stackHeadline(st)}</p>
        )}
        <p className="mt-1 rounded-full bg-line px-4 py-1.5 text-lg font-bold text-court" data-testid="stack-status">
          {stackStatusLabel(st)}
        </p>
      </div>
      <MemberList st={st} />
      {st.status === "pending_approval" && (
        <p className="text-base text-muted-foreground">
          Everyone&apos;s in. The organizer approves stacks so nobody jumps the line — your stack plays at the turn of
          whoever joined the queue last.
        </p>
      )}
      {st.status !== "playing" && (
        <Button
          onClick={onLeave}
          disabled={busy}
          variant="outline"
          className={cn(bigButton, "border-2 border-danger text-danger")}
        >
          {pair && st.status === "active" ? "Unstack" : "Cancel stack"}
        </Button>
      )}
    </section>
  );
}
