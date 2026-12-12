"use client";

import { PhoneOff } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ConsolePlayer, CourtView } from "@/lib/admin/console-view";
import { formatRating } from "@/lib/admin/format";
import type { PlayerStatus } from "@/lib/admin/types";

/** Court menu → Substitute: pick who comes off; the replacement defaults to the head of the queue. */
export function SubstituteDialog({
  court,
  candidates,
  onClose,
  onSubmit,
}: {
  court: CourtView | null;
  candidates: ConsolePlayer[];
  onClose: () => void;
  onSubmit: (out: string, inPlayer: string | null, outStatus: PlayerStatus) => Promise<void>;
}) {
  const players = court?.match ? [...court.match.teamA, ...court.match.teamB] : [];
  const [out, setOut] = useState<string | null>(null);
  const [inPlayer, setIn] = useState<string>("");
  const [outStatus, setOutStatus] = useState<PlayerStatus>("break");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOut(null);
    setIn("");
    setOutStatus("break");
    onClose();
  };

  return (
    <Dialog open={!!court} onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-lg">
        <DialogTitle className="text-xl font-bold">Substitute on {court?.label}</DialogTitle>
        <DialogDescription className="text-base">Who is coming off?</DialogDescription>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Player coming off">
          {players.map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={out === p.id}
              onClick={() => setOut(p.id)}
              className={
                out === p.id
                  ? "h-12 rounded-lg border-2 border-court bg-court/10 px-3 text-left font-semibold"
                  : "h-12 rounded-lg border-2 px-3 text-left"
              }
            >
              <span className="flex items-center gap-1.5">
                {p.isWalkIn ? <PhoneOff aria-label="No phone" className="size-4 text-muted-foreground" /> : null}
                {p.name}
              </span>
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-medium">Replacement</span>
          <select
            className="h-12 rounded-lg border bg-card px-3 text-base"
            value={inPlayer}
            onChange={(e) => setIn(e.target.value)}
          >
            <option value="">
              Next in line{candidates[0] ? ` (${candidates[0].name})` : " (nobody ready)"}
            </option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {formatRating(p.rating)}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-medium">The player coming off goes</span>
          <select
            className="h-12 rounded-lg border bg-card px-3 text-base"
            value={outStatus}
            onChange={(e) => setOutStatus(e.target.value as PlayerStatus)}
          >
            <option value="break">On break (keeps their wait)</option>
            <option value="ready">Back into the queue</option>
            <option value="left">Left the session</option>
          </select>
        </label>

        <div className="mt-2 flex justify-end gap-3">
          <button className="h-12 rounded-full border px-5 font-medium" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button
            className="h-12 rounded-full bg-court px-6 font-semibold text-line disabled:opacity-60"
            disabled={!out || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSubmit(out!, inPlayer || null, outStatus);
                close();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Swapping…" : "Substitute"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
