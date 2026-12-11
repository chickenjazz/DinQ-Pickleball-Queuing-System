"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createVenue } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import { createClient } from "@/lib/supabase/client";

/** Signed in, but not staff anywhere: point them at the owner, or let them start a club. */
export function NotStaff({ email, onCreated }: { email: string | null; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createVenue(createClient(), name);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-6 w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
      <p className="text-5xl" aria-hidden>
        🎾
      </p>
      <h1 className="mt-3 text-[1.75rem] leading-tight font-bold">Ask the club owner to add you</h1>
      <p className="mt-2 text-muted-foreground">
        {email ? <strong className="text-foreground">{email}</strong> : "This account"} isn&apos;t an organizer at any
        venue yet. Once the owner adds you as staff, reload this page.
      </p>

      {!open ? (
        <button className="mt-6 text-base font-medium underline" onClick={() => setOpen(true)}>
          Starting a new club? Create a venue
        </button>
      ) : (
        <form onSubmit={create} className="mt-6 flex flex-col gap-3">
          <Label htmlFor="venue-name" className="text-base">
            Venue name
          </Label>
          <Input
            id="venue-name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-12 text-base"
            placeholder="Riverside Pickleball"
          />
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          <button
            disabled={busy || !name.trim()}
            className="h-12 rounded-full bg-court font-semibold text-line disabled:opacity-60"
          >
            {busy ? "Creating…" : "Create venue"}
          </button>
        </form>
      )}
    </div>
  );
}
