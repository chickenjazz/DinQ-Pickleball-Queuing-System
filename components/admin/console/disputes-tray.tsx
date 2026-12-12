"use client";

import { Check, ClipboardList, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { QuickScore } from "@/components/ui/quick-score";
import { TeamDot } from "@/components/ui/team";
import type { DisputeView } from "@/lib/admin/console-view";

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
        <TriangleAlert aria-hidden className="size-5" /> Disputes <span className="tabular">({disputes.length})</span>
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
  const [score, setScore] = useState<[number, number] | null>(null);
  const teamA = d.teamA.join(" & ");
  const teamB = d.teamB.join(" & ");
  const reporterSide = d.reportedTeam === "A" ? "Team A" : d.reportedTeam === "B" ? "Team B" : null;
  const otherSide = d.reportedTeam === "A" ? "Team B" : d.reportedTeam === "B" ? "Team A" : "The other team";

  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-3" data-testid="dispute">
      <p className="text-sm font-semibold text-muted-foreground">{d.courtLabel}</p>
      <MatchLine teamA={teamA} teamB={teamB} />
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
          <QuickScore
            sides={[
              { title: "Team A", names: teamA || "Team A", team: "A" },
              { title: "Team B", names: teamB || "Team B", team: "B" },
            ]}
            initial={d.scoreA != null && d.scoreB != null ? [d.scoreA, d.scoreB] : null}
            onChange={setScore}
          />
          <div className="flex gap-2">
            <button
              disabled={busy || !score}
              onClick={async () => {
                if (!score) return;
                await onResolve(d, score[0], score[1]);
                setEditing(false);
              }}
              className="h-11 flex-1 rounded-full bg-court font-semibold text-line disabled:opacity-60"
            >
              {score ? `Save ${score[0]}–${score[1]}` : "Save score"}
            </button>
            <button onClick={() => setEditing(false)} className="h-11 rounded-full border px-4 font-medium">
              Cancel
            </button>
          </div>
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

function MatchLine({ teamA, teamB }: { teamA: string; teamB: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-base font-semibold">
      <span className="flex items-center gap-1.5">
        <TeamDot team="A" />
        {teamA || "Team A"}
      </span>
      <span className="text-sm font-normal text-muted-foreground">vs</span>
      <span className="flex items-center gap-1.5">
        <TeamDot team="B" />
        {teamB || "Team B"}
      </span>
    </p>
  );
}

/**
 * "Scores to confirm (n)": reported scores the other team hasn't answered. One tap
 * makes a score count now; untouched ones still count on their own after 10 minutes.
 */
export function PendingScoresTray({
  scores,
  busy,
  onConfirm,
}: {
  scores: DisputeView[];
  busy: boolean;
  onConfirm: (d: DisputeView) => void;
}) {
  if (scores.length === 0) return null;
  return (
    <section aria-label="Scores to confirm" data-testid="pending-scores" className="mb-3 rounded-xl border bg-card">
      <h2 className="flex items-center gap-2 px-3 pt-2 text-lg font-bold">
        <ClipboardList aria-hidden className="size-5" /> Scores to confirm <span className="tabular">({scores.length})</span>
        <span className="ml-1 text-sm font-normal text-muted-foreground">These count on their own after 10 minutes.</span>
      </h2>
      <ul className="grid gap-2 p-3 md:grid-cols-2">
        {scores.map((d) => (
          <li key={d.matchId} className="flex items-center gap-3 rounded-lg border p-2.5" data-testid="pending-score">
            <strong className="text-xl tabular">
              {d.scoreA}–{d.scoreB}
            </strong>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted-foreground">
                {d.courtLabel}
                {d.reportedBy ? `, sent by ${d.reportedBy}` : ""}
              </p>
              <MatchLine teamA={d.teamA.join(" & ")} teamB={d.teamB.join(" & ")} />
            </div>
            <button
              disabled={busy}
              onClick={() => onConfirm(d)}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-court px-4 font-semibold text-line disabled:opacity-60"
            >
              <Check aria-hidden className="size-4" /> Confirm
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
