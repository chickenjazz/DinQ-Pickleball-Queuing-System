"use client";

import { useState } from "react";

import type { DisputeView } from "@/lib/admin/console-view";

import { ScoreSteppers } from "../controls";

/**
 * "Disputes (n)" (F16): a disputed match never blocks a court; it waits here
 * until the organizer sets the score or voids the result.
 */
export function DisputesTray({
  disputes,
  busy,
  onResolve,
  onVoid,
}: {
  disputes: DisputeView[];
  busy: boolean;
  onResolve: (d: DisputeView, a: number, b: number) => Promise<void> | void;
  onVoid: (d: DisputeView) => void;
}) {
  if (disputes.length === 0) return null;
  return (
    <section
      aria-label="Disputes"
      data-testid="disputes-tray"
      className="mb-3 rounded-xl border-2 border-warn bg-warn/10"
    >
      <h2 className="flex items-center gap-2 px-3 pt-2 text-lg font-bold">
        <span aria-hidden>⚠️</span> Disputes <span className="tabular">({disputes.length})</span>
        <span className="ml-1 text-sm font-normal text-muted-foreground">Courts keep running. Settle these when you can.</span>
      </h2>
      <ul className="grid gap-2 p-3 md:grid-cols-2">
        {disputes.map((d) => (
          <DisputeRow key={d.matchId} d={d} busy={busy} onResolve={onResolve} onVoid={onVoid} />
        ))}
      </ul>
    </section>
  );
}

function DisputeRow({
  d,
  busy,
  onResolve,
  onVoid,
}: {
  d: DisputeView;
  busy: boolean;
  onResolve: (d: DisputeView, a: number, b: number) => Promise<void> | void;
  onVoid: (d: DisputeView) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [a, setA] = useState(d.scoreA ?? 11);
  const [b, setB] = useState(d.scoreB ?? 0);
  const teamA = d.teamA.join(" · ");
  const teamB = d.teamB.join(" · ");
  const reporterSide = d.reportedTeam === "A" ? "Team A" : d.reportedTeam === "B" ? "Team B" : null;
  const otherSide = d.reportedTeam === "A" ? "Team B" : d.reportedTeam === "B" ? "Team A" : "The other team";

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-3" data-testid="dispute">
      <p className="text-sm font-semibold text-muted-foreground uppercase">{d.courtLabel}</p>
      <p className="text-base font-semibold">
        <span>A: {teamA}</span>
        <span className="mx-2 text-muted-foreground">vs</span>
        <span>B: {teamB}</span>
      </p>
      <ul className="text-sm">
        <li>
          Reported:{" "}
          <strong className="tabular">
            {d.scoreA != null && d.scoreB != null ? `${d.scoreA}–${d.scoreB}` : "no score"}
          </strong>
          {d.reportedBy ? ` by ${d.reportedBy}${reporterSide ? ` (${reporterSide})` : ""}` : ""}
        </li>
        <li>{otherSide} disputed it.</li>
      </ul>
      {editing ? (
        <div className="flex flex-col gap-3">
          <ScoreSteppers a={a} b={b} labelA={teamA || "Team A"} labelB={teamB || "Team B"} onChange={(x, y) => (setA(x), setB(y))} />
          <div className="flex gap-2">
            <button
              disabled={busy || a === b}
              onClick={async () => {
                await onResolve(d, a, b);
                setEditing(false);
              }}
              className="h-11 flex-1 rounded-full bg-court font-semibold text-line disabled:opacity-60"
            >
              Save {a}–{b}
            </button>
            <button onClick={() => setEditing(false)} className="h-11 rounded-full border px-4 font-medium">
              Cancel
            </button>
          </div>
          {a === b ? <p className="text-sm text-muted-foreground">A game can&apos;t end in a tie.</p> : null}
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            disabled={busy}
            onClick={() => setEditing(true)}
            className="h-11 flex-1 rounded-full bg-court font-semibold text-line disabled:opacity-60"
          >
            Set score
          </button>
          <button
            disabled={busy}
            onClick={() => onVoid(d)}
            className="h-11 flex-1 rounded-full border border-danger/50 font-semibold text-danger disabled:opacity-60"
          >
            Void
          </button>
        </div>
      )}
    </li>
  );
}
