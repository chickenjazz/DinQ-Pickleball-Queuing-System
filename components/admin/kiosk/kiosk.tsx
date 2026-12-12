"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { deriveConsoleView } from "@/lib/admin/console-view";
import { loadConsole, staffRpc } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import {
  clearPin,
  isValidPin,
  KIOSK_LEVELS,
  KIOSK_RESET_MS,
  pinSetupError,
  readPin,
  savePin,
} from "@/lib/admin/kiosk";
import { cn } from "@/lib/utils";

import { useStaff } from "../admin-gate";

type Phase = { kind: "pin" } | { kind: "form" } | { kind: "done"; name: string; code: string; position: number | null };

const storage = () => (typeof window === "undefined" ? null : window.sessionStorage);

/**
 * Kiosk mode (DESIGN §4.2b, F18a): a shared tablet at the entrance where
 * phoneless players add themselves. Name + level → staff_add_walk_in → claim
 * code for 10 s → reset. Starting it needs a logged-in organizer, who sets a
 * 4-digit PIN; leaving needs that PIN.
 */
export function Kiosk({ sessionId }: { sessionId: string }) {
  const { sb } = useStaff();
  const router = useRouter();
  const [pin, setPin] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "pin" });
  const [sessionName, setSessionName] = useState<string>("");
  const [sessionStatus, setSessionStatus] = useState<string | null>(null);
  const [exitOpen, setExitOpen] = useState(false);

  useEffect(() => {
    const saved = readPin(storage(), sessionId);
    // Restore a PIN set earlier in this tab, so a reload stays in kiosk mode.
    if (saved) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPin(saved);
      setPhase({ kind: "form" });
    }
    void sb
      .from("sessions")
      .select("name, status")
      .eq("id", sessionId)
      .single()
      .then(({ data }) => {
        setSessionName(data?.name ?? "");
        setSessionStatus(data?.status ?? null);
      });
  }, [sb, sessionId]);

  // Claim-code screen resets after 10 s.
  useEffect(() => {
    if (phase.kind !== "done") return;
    const t = setTimeout(() => setPhase({ kind: "form" }), KIOSK_RESET_MS);
    return () => clearTimeout(t);
  }, [phase]);

  function startKiosk(newPin: string) {
    savePin(storage(), sessionId, newPin);
    setPin(newPin);
    setPhase({ kind: "form" });
    // Best effort: browsers only allow this from a user gesture.
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  function exitKiosk() {
    clearPin(storage(), sessionId);
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    router.push(`/admin/sessions/${sessionId}`);
  }

  async function addWalkIn(name: string, rating: number) {
    const res = await staffRpc.addWalkIn(sb, sessionId, name, rating);
    let position: number | null = null;
    try {
      const d = await loadConsole(sb, sessionId);
      position =
        deriveConsoleView(d, Date.now()).queue.find((q) => q.players.some((p) => p.id === res.playerId))?.position ?? null;
    } catch {
      // position is a nicety; the claim code is what matters
    }
    setPhase({ kind: "done", name, code: res.claimCode, position });
  }

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-court text-line"
      data-testid="kiosk"
      data-phase={phase.kind}
    >
      <header className="flex items-center gap-4 px-6 py-4 sm:px-10">
        <p className="text-2xl font-bold tracking-tight sm:text-3xl">
          Dinq<span className="text-ball">.</span> <span className="font-medium opacity-90">{sessionName}</span>
        </p>
        {pin ? (
          <button
            onClick={() => setExitOpen(true)}
            className="ml-auto h-12 rounded-full border border-line/30 px-5 text-base font-medium opacity-70 hover:opacity-100"
          >
            Exit kiosk
          </button>
        ) : null}
      </header>

      <main className="flex flex-1 items-center justify-center px-6 pb-10 sm:px-10">
        {sessionStatus === "ended" ? (
          <p className="text-4xl font-bold">This session has ended.</p>
        ) : phase.kind === "pin" ? (
          <PinSetup onDone={startKiosk} onCancel={() => router.push(`/admin/sessions/${sessionId}`)} />
        ) : phase.kind === "form" ? (
          <JoinForm onSubmit={addWalkIn} />
        ) : (
          <ClaimScreen {...phase} onDone={() => setPhase({ kind: "form" })} />
        )}
      </main>

      {exitOpen && pin ? <ExitPrompt pin={pin} onExit={exitKiosk} onCancel={() => setExitOpen(false)} /> : null}
    </div>
  );
}

function PinSetup({ onDone, onCancel }: { onDone: (pin: string) => void; onCancel: () => void }) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      aria-label="Set kiosk PIN"
      className="w-full max-w-md rounded-3xl bg-paper p-8 text-ink shadow-2xl"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = pinSetupError(pin, confirm);
        if (problem) return setError(problem);
        onDone(pin);
      }}
    >
      <h1 className="text-3xl font-bold">Start kiosk mode</h1>
      <p className="mt-2 text-lg text-ink/70">Set a 4-digit PIN. You&apos;ll need it to leave kiosk mode.</p>
      <PinField label="New PIN" value={pin} onChange={setPin} autoFocus />
      <PinField label="Repeat PIN" value={confirm} onChange={setConfirm} />
      {error ? (
        <p role="alert" className="mt-3 text-lg font-semibold text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex gap-3">
        <button type="button" onClick={onCancel} className="h-14 rounded-full border border-ink/20 px-6 text-lg font-medium">
          Cancel
        </button>
        <button type="submit" className="h-14 flex-1 rounded-full bg-court text-xl font-bold text-line">
          Start kiosk
        </button>
      </div>
    </form>
  );
}

function PinField({
  label,
  value,
  onChange,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="mt-5 flex flex-col gap-2">
      <span className="text-lg font-semibold">{label}</span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="\d{4}"
        maxLength={4}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        className="h-16 rounded-2xl border-2 border-ink/20 bg-white px-5 text-center font-mono text-4xl tracking-[0.6em]"
      />
    </label>
  );
}

function JoinForm({ onSubmit }: { onSubmit: (name: string, rating: number) => Promise<void> }) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const ready = name.trim().length > 0 && rating != null && !busy;

  return (
    <form
      aria-label="Join the queue"
      className="flex w-full max-w-3xl flex-col gap-8"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) {
          if (!name.trim()) nameRef.current?.focus();
          else if (rating == null) setError("Pick your level");
          return;
        }
        setBusy(true);
        setError(null);
        try {
          await onSubmit(name.trim(), rating!);
        } catch (err) {
          setError(errorMessage(err));
          setBusy(false);
        }
      }}
    >
      <h1 className="text-center text-5xl font-bold sm:text-6xl">Join the queue</h1>
      <label className="flex flex-col gap-3">
        <span className="text-2xl font-semibold">Your name</span>
        <input
          ref={nameRef}
          autoFocus
          maxLength={24}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Your name"
          className="h-20 rounded-2xl border-2 border-line/30 bg-white px-6 text-4xl text-ink"
        />
      </label>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-2xl font-semibold">Your level</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="radiogroup" aria-label="Your level">
          {KIOSK_LEVELS.map((l) => (
            <button
              type="button"
              role="radio"
              aria-checked={rating === l.value}
              key={l.value}
              onClick={() => {
                setRating(l.value);
                setError(null);
              }}
              className={cn(
                "flex min-h-24 flex-col items-start justify-center rounded-2xl border-2 px-4 py-3 text-left",
                rating === l.value ? "border-ball bg-ball text-ink" : "border-line/30 bg-court-2",
              )}
            >
              <span className="text-3xl font-bold tabular">{l.value.toFixed(1)}</span>
              <span className="text-base leading-tight opacity-90">{l.label}</span>
            </button>
          ))}
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="rounded-xl bg-danger px-4 py-3 text-xl font-semibold text-white">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="h-20 rounded-full bg-ball text-3xl font-bold text-ink disabled:opacity-60"
      >
        {busy ? "Adding…" : "Join the queue"}
      </button>
    </form>
  );
}

function ClaimScreen({
  name,
  code,
  position,
  onDone,
}: {
  name: string;
  code: string;
  position: number | null;
  onDone: () => void;
}) {
  const [left, setLeft] = useState(Math.round(KIOSK_RESET_MS / 1000));
  useEffect(() => {
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex w-full max-w-3xl flex-col items-center gap-6 text-center" data-testid="kiosk-claim">
      <p className="text-4xl font-bold sm:text-5xl">
        {position ? (
          <>
            You&apos;re in, {name}! <span className="tabular">#{position}</span> in line
          </>
        ) : (
          <>You&apos;re in, {name}!</>
        )}
      </p>
      <p className="text-xl font-semibold tracking-wide uppercase opacity-80">Your claim code</p>
      <p
        className="rounded-3xl bg-ball px-10 py-6 font-mono text-8xl font-bold tracking-[0.35em] text-ink tabular sm:text-9xl"
        aria-label={`Claim code ${code.split("").join(" ")}`}
        data-testid="kiosk-claim-code"
      >
        {code}
      </p>
      <p className="max-w-xl text-2xl opacity-90">
        Watch the TV for your name. Got a phone? Scan the QR and enter this code to follow along.
      </p>
      <button onClick={onDone} className="h-16 rounded-full border-2 border-line/40 px-10 text-2xl font-semibold">
        Done <span className="ml-2 text-lg opacity-70 tabular">({left})</span>
      </button>
    </div>
  );
}

function ExitPrompt({ pin, onExit, onCancel }: { pin: string; onExit: () => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal aria-label="Exit kiosk">
      <form
        className="w-full max-w-sm rounded-3xl bg-paper p-8 text-ink shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isValidPin(value) || value !== pin) {
            setError("Wrong PIN");
            setValue("");
            return;
          }
          onExit();
        }}
      >
        <h2 className="text-2xl font-bold">Exit kiosk mode</h2>
        <PinField label="Organizer PIN" value={value} onChange={setValue} autoFocus />
        {error ? (
          <p role="alert" className="mt-3 text-lg font-semibold text-danger">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex gap-3">
          <button type="button" onClick={onCancel} className="h-14 flex-1 rounded-full border border-ink/20 text-lg font-medium">
            Cancel
          </button>
          <button type="submit" className="h-14 flex-1 rounded-full bg-court text-lg font-bold text-line">
            Exit
          </button>
        </div>
      </form>
    </div>
  );
}
