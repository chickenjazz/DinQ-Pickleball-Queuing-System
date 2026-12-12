"use client";

import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { errorMessage } from "@/lib/admin/format";

import { ClaimCodePanel } from "./claim-code";

const LEVELS: Record<string, string> = {
  "2": "New to the game",
  "2.5": "Learning the basics",
  "3": "Can rally, learning the kitchen",
  "3.5": "Consistent dinks, can sustain rallies",
  "4": "Placement and strategy",
  "4.5": "Strong all-court game",
  "5": "Tournament level",
};

/** "+ Walk-in" (DESIGN §4.2a): name + level → staff_add_walk_in → big claim code. */
export function WalkInDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Adds the walk-in and resolves with their claim code and queue position. */
  onAdd: (name: string, rating: number) => Promise<{ claimCode: string; position: number | null }>;
}) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; code: string; position: number | null } | null>(null);

  function reset() {
    setName("");
    setRating(3);
    setError(null);
    setDone(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onAdd(name.trim(), rating);
      setDone({ name: name.trim(), code: res.claimCode, position: res.position });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogTitle className="text-xl font-bold">{done ? "Walk-in added" : "Add walk-in"}</DialogTitle>
        <DialogDescription className="sr-only">Add a player who has no phone.</DialogDescription>
        {done ? (
          <div className="flex flex-col gap-4">
            <ClaimCodePanel name={done.name} code={done.code} position={done.position} />
            <div className="flex gap-3">
              <button className="h-12 flex-1 rounded-full border font-semibold" onClick={reset}>
                Add another
              </button>
              <button
                className="h-12 flex-1 rounded-full bg-court font-semibold text-line"
                onClick={() => {
                  onOpenChange(false);
                  reset();
                }}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <Label htmlFor="walkin-name" className="text-base">
                Name
              </Label>
              <Input
                id="walkin-name"
                autoFocus
                required
                maxLength={24}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-12 text-lg"
                placeholder="Rosa"
              />
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between">
                <Label className="text-base">Level</Label>
                <span className="text-2xl font-bold tabular" data-testid="walkin-level">
                  {rating.toFixed(1)}
                </span>
              </div>
              <Slider
                aria-label="Level"
                min={2}
                max={5}
                step={0.5}
                value={[rating]}
                onValueChange={(v) => setRating(v[0] ?? 3)}
              />
              <p className="text-sm text-muted-foreground">{LEVELS[String(rating)]}</p>
            </div>
            {error ? (
              <p role="alert" className="text-danger">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="h-12 rounded-full bg-ball text-lg font-bold text-ink disabled:opacity-60"
            >
              {busy ? "Adding…" : "Add to queue"}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
