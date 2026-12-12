"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createStack, joinStack, leaveStack } from "@/lib/player/data";
import type { MyStackView } from "@/lib/player/deriveQueueView";
import { friendlyError } from "@/lib/player/format";
import type { StackKind } from "@/lib/player/types";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

import { usePlayerView } from "./hooks";
import { ballButton, bigButton, PlayerMessage, PlayerShell } from "./PlayerShell";
import { ReconnectBanner } from "./ReconnectBanner";
import { StackPanel } from "./stacks";

const errText = (err: unknown) => friendlyError(err instanceof Error ? err.message : String(err));
const cleanCode = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z2-9]/g, "")
    .slice(0, 4);

/** /s/[sessionId]/stack: create a stack of 4 or a pair, join one by code, cancel / unstack (F15, F15a). */
export function StackScreen({ sessionId, initialCode }: { sessionId: string; initialCode: string | null }) {
  const { view, loadError, notFound, signedOut, load, status } = usePlayerView(sessionId);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(() => cleanCode(initialCode ?? ""));
  const autoJoined = useRef(false);
  const id = useId();

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      return true;
    } catch (err) {
      toast.error(errText(err));
      return false;
    } finally {
      setBusy(false);
      await load();
    }
  }

  const supabase = () => createClient();
  const onCreate = (kind: StackKind) =>
    run(
      () => createStack(supabase(), sessionId, kind),
      kind === "group" ? "Stack created — share the code" : "Pair created — share the code",
    );
  const onJoin = async (value: string) => {
    if (value.length !== 4) {
      toast.error("Stack codes have 4 characters.");
      return;
    }
    const ok = await run(() => joinStack(supabase(), sessionId, value), "You're in the stack");
    if (ok) setCode("");
  };
  const onLeave = (st: MyStackView) =>
    run(
      () => leaveStack(supabase(), st.id),
      st.kind === "pair" && st.status === "active" ? "Unstacked — you're playing solo" : "Stack cancelled",
    );

  // "Have a stack code" on the join form lands here with ?code=XXXX: join it once.
  const member = view && view.screen !== "not_member";
  useEffect(() => {
    if (!member || autoJoined.current || !initialCode || cleanCode(initialCode).length !== 4) return;
    autoJoined.current = true;
    void onJoin(cleanCode(initialCode));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once when membership is known
  }, [member, initialCode]);

  if (signedOut || view?.screen === "not_member") {
    return (
      <PlayerMessage
        sessionTitle={view?.sessionName}
        title="You're not in this session yet"
        body="Scan the QR code at the venue to join the queue, then stack with friends."
      />
    );
  }
  if (notFound) return <PlayerMessage title="Session not found" body="Scan the QR code at the venue to join." />;
  if (!view) {
    return (
      <PlayerShell>
        {loadError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" role="alert">
            <p className="text-lg font-semibold">{loadError}</p>
            <Button onClick={() => void load()} className={ballButton}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-40 w-full animate-pulse rounded-2xl bg-muted" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-muted" />
          </div>
        )}
      </PlayerShell>
    );
  }

  const group = view.myStacks.find((st) => st.kind === "group");
  const pair = view.myStacks.find((st) => st.kind === "pair");
  const back = (
    <Link
      href={`/s/${sessionId}`}
      className="flex h-11 shrink-0 items-center rounded-full bg-line px-4 text-base font-bold whitespace-nowrap text-court"
    >
      <ArrowLeft aria-hidden className="mr-1 size-5" /> Queue
    </Link>
  );

  return (
    <>
      {status !== "live" && <ReconnectBanner />}
      <PlayerShell title={view.sessionName} right={back}>
        <h1 className="mb-1 text-[1.75rem] leading-tight font-bold">Stack with friends</h1>
        {!view.stacksEnabled ? (
          <p className="text-lg">The organizer has turned stacks off for this session.</p>
        ) : (
          <div className="flex flex-col gap-8">
            <p className="text-base text-muted-foreground">
              Stacks never jump the line: you play at the turn of whoever joined the queue last. The organizer approves
              each one.
            </p>

            {group && <StackPanel st={group} busy={busy} onLeave={() => void onLeave(group)} />}
            {pair && <StackPanel st={pair} busy={busy} onLeave={() => void onLeave(pair)} />}

            {(!group || !pair) && (
              <section aria-labelledby={`${id}-create`} className="flex flex-col gap-3">
                <h2 id={`${id}-create`} className="text-base font-bold">
                  Start one
                </h2>
                {!group && (
                  <Button
                    onClick={() => void onCreate("group")}
                    disabled={busy}
                    variant="outline"
                    className={cn(bigButton, "h-auto min-h-16 flex-col gap-0 border-2 py-2")}
                  >
                    <span>Stack of 4</span>
                    <span className="text-sm font-medium text-muted-foreground">One game with three friends</span>
                  </Button>
                )}
                {!pair && (
                  <Button
                    onClick={() => void onCreate("pair")}
                    disabled={busy}
                    variant="outline"
                    className={cn(bigButton, "h-auto min-h-16 flex-col gap-0 border-2 py-2")}
                  >
                    <span>Partner up (stack of 2)</span>
                    <span className="text-sm font-medium text-muted-foreground">Same team every game until you unstack</span>
                  </Button>
                )}
              </section>
            )}

            {(!group || !pair) && (
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  void onJoin(code);
                }}
                className="flex flex-col gap-3"
                noValidate
              >
                <Label htmlFor={`${id}-code`} className="text-base font-bold">
                  Have a stack code?
                </Label>
                <div className="flex gap-2">
                  <Input
                    id={`${id}-code`}
                    value={code}
                    onChange={(e) => setCode(cleanCode(e.target.value))}
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    maxLength={4}
                    placeholder="ABCD"
                    aria-label="Stack code"
                    className="h-14 flex-1 text-center font-mono text-2xl font-extrabold tracking-[0.3em] uppercase"
                  />
                  <Button type="submit" disabled={busy || code.length !== 4} className={cn(ballButton, "w-auto px-6")}>
                    Join
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </PlayerShell>
    </>
  );
}
