"use client";

import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { QuickScore } from "@/components/ui/quick-score";
import type { CourtView } from "@/lib/admin/console-view";
import { errorMessage } from "@/lib/admin/format";

/**
 * Court card → "Enter score" (US12e): the score pad, counts as a confirmed result.
 * Court menu → "End without score": ended early, never counts.
 */
export function EndMatchDialog({
  court,
  mode,
  onClose,
  onEnd,
}: {
  court: CourtView | null;
  mode: "score" | "none";
  onClose: () => void;
  /** score omitted = end without a score. */
  onEnd: (court: CourtView, score?: { a: number; b: number }) => Promise<void>;
}) {
  return (
    <Dialog open={!!court} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {court ? (
          <Body key={`${court.match?.id ?? court.courtId}-${mode}`} court={court} mode={mode} onClose={onClose} onEnd={onEnd} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  court,
  mode,
  onClose,
  onEnd,
}: {
  court: CourtView;
  mode: "score" | "none";
  onClose: () => void;
  onEnd: (court: CourtView, score?: { a: number; b: number }) => Promise<void>;
}) {
  const [score, setScore] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = (team: "A" | "B") =>
    (team === "A" ? court.match?.teamA : court.match?.teamB)?.map((p) => p.name).join(" & ") || `Team ${team}`;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onEnd(court, mode === "score" && score ? { a: score[0], b: score[1] } : undefined);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogTitle className="text-xl font-bold">
        {mode === "score" ? `Score for ${court.label}` : `End ${court.label} without a score?`}
      </DialogTitle>
      <DialogDescription className="text-base">
        {mode === "score"
          ? "Saving frees the court and counts the result."
          : "The court frees up and all four go back in the queue. The game won't count."}
      </DialogDescription>

      {mode === "score" ? (
        <QuickScore
          sides={[
            { title: "Team A", names: names("A"), team: "A" },
            { title: "Team B", names: names("B"), team: "B" },
          ]}
          onChange={setScore}
        />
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
          disabled={busy || (mode === "score" && !score)}
          onClick={submit}
        >
          {busy ? "Saving…" : mode === "none" ? "End match" : score ? `Save ${score[0]}–${score[1]}` : "Save score"}
        </button>
      </div>
    </>
  );
}
