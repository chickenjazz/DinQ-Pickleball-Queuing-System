"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/admin/format";
import { createClient } from "@/lib/supabase/client";

/** Staff sign-in with an email magic link (locally the email lands in Mailpit, :54324). */
export function LoginForm({ wasAnonymous }: { wasAnonymous?: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setState("sending");
    const sb = createClient();
    // A player's anonymous session on this device would otherwise stick around.
    if (wasAnonymous) await sb.auth.signOut();
    const { error } = await sb.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/admin/auth/confirm?next=/admin`,
        shouldCreateUser: true,
      },
    });
    if (error) {
      setError(errorMessage(error));
      setState("idle");
    } else {
      setState("sent");
    }
  }

  return (
    <div className="mx-auto mt-6 w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
      <h1 className="text-[1.75rem] leading-tight font-bold">Organizer sign-in</h1>
      {wasAnonymous ? (
        <p className="mt-2 text-muted-foreground">
          You&apos;re signed in as a player on this device. Organizers sign in with their email.
        </p>
      ) : (
        <p className="mt-2 text-muted-foreground">We&apos;ll email you a link. No password needed.</p>
      )}

      {state === "sent" ? (
        <div role="status" className="mt-6 rounded-lg bg-ball/40 p-4 text-ink">
          <p className="font-semibold">Check your email</p>
          <p className="mt-1">
            We sent a sign-in link to <strong>{email}</strong>. Open it on this device.
          </p>
          <button className="mt-3 text-sm font-medium underline" onClick={() => setState("idle")}>
            Use a different email
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="admin-email" className="text-base">
              Email
            </Label>
            <Input
              id="admin-email"
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 text-base"
              placeholder="you@club.com"
            />
          </div>
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={state === "sending"}
            className="h-12 rounded-full bg-ball text-lg font-bold text-ink disabled:opacity-60"
          >
            {state === "sending" ? "Sending…" : "Email me a sign-in link"}
          </button>
        </form>
      )}
    </div>
  );
}
