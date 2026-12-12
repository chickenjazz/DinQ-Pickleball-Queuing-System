"use client";

import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { CourtView } from "@/lib/admin/console-view";
import { errorMessage } from "@/lib/admin/format";

import { ScoreSteppers } from "../controls";

/**
 * Court menu → End match (US12e): "Enter score" (two steppers, counts as a
 * confirmed result) or "End without score" (ended early, never counts).
 */
export function EndMatchDialog({
  court,
  onClose,
  onEnd,
}: {
  court: CourtView | null;
  onClose: () => void;
  /** a/b omitted = end without a score. */
  onEnd: (court: CourtView, score?: { a: number; b: number }) => Promise<void>;
}) {
  return (
    <Dialog open={!!court} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        {court ? <Body key={court.match?.id ?? court.courtId} court={court} onClose={onClose} onEnd={onEnd} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  court,
  onClose,
  onEnd,
}: {
  court: CourtView;
  onClose: () => void;
  onEnd: (court: CourtView, score?: { a: number; b: number }) => Promise<void>;
}) {
  const inPlay = court.state === "in_play";
  const [mode, setMode] = useState<"score" | "none">(inPlay ? "score" : "none");
  const [a, setA] = useState(11);
  const [b, setB] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const teamA = court.match?.teamA.map((p) => p.name).join(" · ") || "Team A";
  const teamB = court.match?.teamB.map((p) => p.name).join(" · ") || "Team B";

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onEnd(court, mode === "score" ? { a, b } : undefined);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogTitle className="text-xl font-bold">End the match on {court.label}?</DialogTitle>
      <DialogDescription className="text-base">
        The court frees up and all four players go back into the queue.
      </DialogDescription>

      <div role="radiogroup" aria-label="How to end" className="grid grid-cols-2 gap-2">
        {(
          [
            ["score", "Enter score", "Counts on the leaderboard"],
            ["none", "End without score", "Ended early, doesn't count"],
          ] as const
        ).map(([v, label, hint]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={mode === v}
            onClick={() => setMode(v)}
            className={
              mode === v
                ? "rounded-xl border-2 border-court bg-court/10 p-3 text-left"
                : "rounded-xl border-2 border-border bg-card p-3 text-left"
            }
          >
            <span className="block font-semibold">{label}</span>
            <span className="block text-sm text-muted-foreground">{hint}</span>
          </button>
        ))}
      </div>

      {mode === "score" ? (
        <div className="rounded-xl border bg-card p-4">
          <ScoreSteppers a={a} b={b} labelA={teamA} labelB={teamB} onChange={(x, y) => (setA(x), setB(y))} />
          {a === b ? <p className="mt-2 text-center text-sm text-muted-foreground">A game can&apos;t end in a tie.</p> : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg bg-danger/10 p-3 text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-2 flex justify-end gap-3">
        <button className="h-12 rounded-full border px-5 font-medium" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          className="h-12 rounded-full bg-court px-6 font-semibold text-line disabled:opacity-60"
          disabled={busy || (mode === "score" && a === b)}
          onClick={submit}
        >
          {busy ? "Ending…" : mode === "score" ? `End ${a}–${b}` : "End match"}
        </button>
      </div>
    </>
  );
}
