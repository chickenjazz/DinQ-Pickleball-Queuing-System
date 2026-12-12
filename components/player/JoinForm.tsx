"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ensureSignedIn } from "@/lib/player/auth";
import { joinSession, saveDuprId } from "@/lib/player/data";
import { friendlyError } from "@/lib/player/format";
import { DEFAULT_SELF_RATING } from "@/lib/player/levels";
import { rememberedName, rememberName, rememberToken } from "@/lib/player/storage";
import type { RatingMode } from "@/lib/player/types";
import { createClient } from "@/lib/supabase/client";

import { ClaimCodeSheet } from "./ClaimCodeSheet";
import { ballButton, PlayerShell } from "./PlayerShell";
import { RatingInput, ratingPayload, type RatingValue } from "./RatingInput";

export interface JoinSessionInfo {
  id: string;
  name: string;
  venueName: string;
  ratingMode: RatingMode;
  paused: boolean;
}

export function JoinForm({
  token,
  session,
  openClaim = false,
}: {
  token: string;
  session: JoinSessionInfo | null;
  /** /j/<token>?claim=1 (from /watch): open the claim-code sheet straight away. */
  openClaim?: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const mode: RatingMode = session?.ratingMode ?? "internal";

  const [name, setName] = useState("");
  const [rating, setRating] = useState<RatingValue>({
    selfRating: DEFAULT_SELF_RATING,
    duprText: "",
    duprId: "",
    noDupr: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimOpen, setClaimOpen] = useState(openClaim);
  const [stackOpen, setStackOpen] = useState(false);
  const [stackCode, setStackCode] = useState("");

  // Prefill the remembered name, and get this device an (anonymous) identity early so
  // joining is one round trip.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only
    setName((n) => n || rememberedName());
    ensureSignedIn(createClient()).catch(() => {
      /* retried on submit */
    });
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const displayName = name.trim();
    if (displayName.length < 1 || displayName.length > 24) {
      setError("Pick a name of 1–24 characters.");
      return;
    }
    const code = stackOpen ? stackCode : "";
    if (code && code.length !== 4) {
      setError("Stack codes have 4 characters.");
      return;
    }
    const payload = ratingPayload(mode, rating);
    if ("error" in payload) {
      setError(payload.error);
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      await ensureSignedIn(supabase);
      const row = await joinSession(supabase, { token, displayName, ...payload });
      rememberName(displayName);
      rememberToken(row.session_id, token);
      if (mode === "dupr" && !rating.noDupr && rating.duprId.trim()) {
        await saveDuprId(supabase, row.player_id, rating.duprId.trim()).catch(() => undefined);
      }
      // With a stack code, the stack page joins it (and shows the result).
      router.replace(code ? `/s/${row.session_id}/stack?code=${code}` : `/s/${row.session_id}`);
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : String(err)));
      setBusy(false);
    }
  }

  return (
    <PlayerShell title={session?.name}>
      <form onSubmit={onSubmit} className="flex flex-1 flex-col gap-6" noValidate>
        <div>
          <h1 className="text-[1.75rem] leading-tight font-bold">Join the queue</h1>
          {session && (
            <p className="text-base text-muted-foreground">
              {session.venueName}
              {session.paused && " · paused right now, you'll keep your place"}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`} className="text-base font-semibold">
            Your name
          </Label>
          <Input
            id={`${id}-name`}
            name="nickname"
            autoComplete="nickname"
            maxLength={24}
            placeholder="Nickname"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-14 text-xl font-semibold"
          />
        </div>

        <RatingInput mode={mode} value={rating} onChange={setRating} />

        <div className="flex flex-col gap-2">
          <p className="text-base font-semibold">Playing with friends?</p>
          {stackOpen ? (
            <Input
              aria-label="Stack code"
              value={stackCode}
              onChange={(e) =>
                setStackCode(
                  e.target.value
                    .toUpperCase()
                    .replace(/[^A-HJ-NP-Z2-9]/g, "")
                    .slice(0, 4),
                )
              }
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={4}
              placeholder="ABCD"
              className="h-14 text-center font-mono text-2xl font-extrabold tracking-[0.3em] uppercase"
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => setStackOpen(true)}
              className="h-12 w-full rounded-full border-2 text-base font-bold"
            >
              Have a stack code
            </Button>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-base font-semibold text-danger">
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className={ballButton}>
          {busy ? "Joining…" : "JOIN THE QUEUE"}
        </Button>

        <div className="mt-auto flex flex-col gap-1 border-t pt-4">
          <button
            type="button"
            onClick={() => setClaimOpen(true)}
            className="flex min-h-12 items-center justify-between text-left text-base font-semibold"
          >
            <span>
              Added by the organizer? <span className="text-court underline dark:text-ball">Enter your code</span>
            </span>
            <ChevronRight aria-hidden className="size-5 shrink-0" />
          </button>
          {session && (
            <Link href={`/watch/${session.id}`} className="flex min-h-12 items-center justify-between text-base font-semibold">
              <span>Just watching</span>
              <ChevronRight aria-hidden className="size-5 shrink-0" />
            </Link>
          )}
        </div>
      </form>

      <ClaimCodeSheet token={token} open={claimOpen} onOpenChange={setClaimOpen} />
    </PlayerShell>
  );
}
