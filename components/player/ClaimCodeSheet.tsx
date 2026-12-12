"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ensureSignedIn } from "@/lib/player/auth";
import { claimWalkIn } from "@/lib/player/data";
import { friendlyError } from "@/lib/player/format";
import { rememberToken } from "@/lib/player/storage";
import { createClient } from "@/lib/supabase/client";

import { ballButton } from "./PlayerShell";

/** Claim codes use an unambiguous alphabet: no 0/O/1/I. */
const CODE_CHAR = /[A-HJ-NP-Z2-9]/;
const clean = (s: string) =>
  s
    .toUpperCase()
    .split("")
    .filter((c) => CODE_CHAR.test(c));

export function ClaimCodeSheet({
  token,
  open,
  onOpenChange,
}: {
  token: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [chars, setChars] = useState<string[]>(["", "", "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxes = useRef<Array<HTMLInputElement | null>>([]);

  const code = chars.join("");

  function put(index: number, value: string) {
    const typed = clean(value);
    setError(null);
    setChars((prev) => {
      const next = [...prev];
      if (typed.length === 0) {
        next[index] = "";
        return next;
      }
      typed.slice(0, 4 - index).forEach((c, i) => (next[index + i] = c));
      return next;
    });
    if (typed.length) boxes.current[Math.min(3, index + typed.length)]?.focus();
  }

  function onKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !chars[index] && index > 0) boxes.current[index - 1]?.focus();
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    put(0, e.clipboardData.getData("text"));
  }

  async function submit() {
    if (code.length !== 4) {
      setError("Enter all 4 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      await ensureSignedIn(supabase);
      const row = await claimWalkIn(supabase, token, code);
      if (!row) {
        setError("That code didn't match. Check it with the organizer.");
        setBusy(false);
        return;
      }
      rememberToken(row.session_id, token);
      router.replace(`/s/${row.session_id}?welcome=1`);
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : String(err)));
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-2xl px-5 pb-8">
        <SheetHeader className="px-0">
          <SheetTitle className="text-xl font-bold">Enter your code</SheetTitle>
          <SheetDescription className="text-base text-muted-foreground">
            The organizer gave you a 4-character code when they added you.
          </SheetDescription>
        </SheetHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex justify-center gap-3" role="group" aria-label="Claim code">
            {chars.map((c, i) => (
              <input
                key={i}
                ref={(el) => {
                  boxes.current[i] = el;
                }}
                aria-label={`Character ${i + 1}`}
                value={c}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="one-time-code"
                autoCorrect="off"
                spellCheck={false}
                maxLength={4}
                onChange={(e) => put(i, e.target.value)}
                onKeyDown={(e) => onKeyDown(i, e)}
                onPaste={onPaste}
                onFocus={(e) => e.target.select()}
                className="size-16 rounded-xl border-2 border-court bg-card text-center text-4xl font-bold uppercase tabular outline-none focus:border-ball focus:ring-4 focus:ring-ball/40"
              />
            ))}
          </div>
          {error && (
            <p role="alert" className="text-center text-base font-semibold text-danger">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy} className={ballButton}>
            {busy ? "Checking…" : "That's me"}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
