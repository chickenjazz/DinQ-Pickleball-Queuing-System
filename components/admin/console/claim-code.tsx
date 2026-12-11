"use client";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/** Big, read-aloud claim code (DESIGN §4.2a). */
export function ClaimCodePanel({ name, code, position }: { name: string; code: string; position?: number | null }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center" data-testid="claim-code-panel">
      <p className="text-xl font-semibold">
        {position ? (
          <>
            {name} is <span className="tabular">#{position}</span> in line
          </>
        ) : (
          name
        )}
      </p>
      <p className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">Claim code</p>
      <p
        className="rounded-xl bg-ball px-6 py-3 font-mono text-6xl font-bold tracking-[0.35em] text-ink tabular"
        aria-label={`Claim code ${code.split("").join(" ")}`}
        data-testid="claim-code"
      >
        {code}
      </p>
      <p className="max-w-xs text-muted-foreground">
        “Scan the QR any time and enter this code to follow on your phone.”
      </p>
    </div>
  );
}

export function ClaimCodeDialog({
  player,
  onClose,
}: {
  player: { name: string; code: string } | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!player} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle className="sr-only">Claim code</DialogTitle>
        <DialogDescription className="sr-only">Read this code to the player.</DialogDescription>
        {player ? <ClaimCodePanel name={player.name} code={player.code} /> : null}
        <button className="mt-2 h-12 rounded-full bg-court font-semibold text-line" onClick={onClose}>
          Done
        </button>
      </DialogContent>
    </Dialog>
  );
}
