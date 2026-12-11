"use client";

import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AdminApi } from "@/lib/admin/api";
import { errorMessage, formatRating } from "@/lib/admin/format";
import type { FillPreview, PreviewPlayer } from "@/lib/admin/types";

/**
 * [Fill court]: GET fill-preview → show the engine's pick and why → [Accept] = POST /fill {courtId}.
 * [Shuffle] is phase 2 and hidden.
 */
export function FillDialog({
  court,
  sessionId,
  api,
  onClose,
  onFilled,
}: {
  court: { id: string; label: string } | null;
  sessionId: string;
  api: AdminApi;
  onClose: () => void;
  onFilled: (message: string) => void;
}) {
  const [preview, setPreview] = useState<FillPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!court) return;
    let cancelled = false;
    // Reset for the newly opened court before fetching its preview.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview(null);
    setError(null);
    api
      .preview(sessionId, court.id)
      .then((p) => !cancelled && setPreview(p))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [api, court, sessionId]);

  async function accept() {
    if (!court) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.fill(sessionId, court.id);
      const filled = res.filled.find((f) => f.courtId === court.id) ?? res.filled[0];
      if (filled) {
        onFilled(`${court.label} called`);
        onClose();
      } else {
        setError(res.skipped[0]?.reason ?? "The engine couldn't fill this court");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!court} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle className="text-xl font-bold">Fill {court?.label}</DialogTitle>
        <DialogDescription className="sr-only">The engine&apos;s pick for this court.</DialogDescription>

        {!preview && !error ? (
          <div className="h-32 animate-pulse rounded-xl bg-muted" aria-label="Loading the engine's pick" />
        ) : null}

        {preview && !preview.pick ? (
          <p className="rounded-lg bg-muted p-4 text-base">Waiting for players: fewer than 4 are ready.</p>
        ) : null}

        {preview?.pick ? (
          <div className="flex flex-col gap-3" data-testid="fill-preview">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-court p-4 text-line">
              <Team players={preview.pick.teamA} />
              <span className="text-sm font-bold opacity-80">vs</span>
              <Team players={preview.pick.teamB} />
            </div>
            <p className="text-base">
              <span className="font-semibold">Why: </span>
              {preview.pick.explanation}
            </p>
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
          {preview?.pick || error ? (
            <button
              className="h-12 rounded-full bg-ball px-6 text-lg font-bold text-ink disabled:opacity-60"
              onClick={accept}
              disabled={busy}
            >
              {busy ? "Calling…" : preview?.pick ? "Accept" : "Fill with engine"}
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Team({ players }: { players: PreviewPlayer[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {players.map((p) => (
        <li key={p.id} className="flex items-baseline justify-between gap-2">
          <span className="truncate text-lg font-semibold">{p.name}</span>
          <span className="text-sm opacity-80 tabular">{formatRating(p.rating)}</span>
        </li>
      ))}
    </ul>
  );
}
