"use client";

import { useCallback, useEffect, useState } from "react";

import { fetchPlayerSnapshot } from "@/lib/player/data";
import { deriveQueueView, type QueueView } from "@/lib/player/deriveQueueView";
import { friendlyError } from "@/lib/player/format";
import type { MyPlayer } from "@/lib/player/types";
import { useSessionChannel } from "@/lib/realtime/useSessionChannel";
import { createClient } from "@/lib/supabase/client";

/** Current time, re-rendering every `intervalMs` (for countdowns and timers). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

// ---------------------------------------------------------------------------
// Court-call alerts: vibration, chime, flashing title (DESIGN §3.3, F9).
// ---------------------------------------------------------------------------

let audioCtx: AudioContext | null = null;

/** Browsers only allow audio after a user gesture: create/resume the context on the first tap. */
export function useAudioUnlock() {
  useEffect(() => {
    const unlock = () => {
      try {
        const Ctx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        audioCtx ??= new Ctx();
        if (audioCtx.state === "suspended") void audioCtx.resume();
      } catch {
        // no audio available
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
}

function playChime() {
  const ctx = audioCtx;
  if (!ctx || ctx.state !== "running") return;
  const start = ctx.currentTime;
  // Two bright notes, repeated: "ding-ding".
  [0, 0.18, 0.6, 0.78].forEach((offset, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = i % 2 === 0 ? 880 : 1318.5;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.4, start + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start + offset);
    osc.stop(start + offset + 0.4);
  });
}

/**
 * While `active`, vibrate + chime once per call (keyed by `callKey`) and flash the tab
 * title "🎾 Court N!". Restores the title afterwards.
 */
export function useCourtCallAlerts(active: boolean, callKey: string | null, courtLabel: string | null) {
  useEffect(() => {
    if (!active || !callKey) return;
    try {
      navigator.vibrate?.([400, 150, 400, 150, 800]);
    } catch {
      // unsupported
    }
    playChime();
    // Repeat the chime a few times in case the phone was in a pocket.
    let repeats = 0;
    const again = setInterval(() => {
      repeats += 1;
      if (repeats > 3) return clearInterval(again);
      try {
        navigator.vibrate?.([400, 150, 400]);
      } catch {
        // unsupported
      }
      playChime();
    }, 10_000);
    return () => clearInterval(again);
  }, [active, callKey]);

  useEffect(() => {
    if (!active) return;
    const original = document.title;
    const alert = `${courtLabel ?? "Court"}: you're up!`;
    let on = true;
    document.title = alert;
    const t = setInterval(() => {
      on = !on;
      document.title = on ? alert : "YOU'RE UP!";
    }, 1000);
    return () => {
      clearInterval(t);
      document.title = original;
    };
  }, [active, courtLabel]);
}

// ---------------------------------------------------------------------------
// The session snapshot, refetched on realtime changes (queue, stack pages).
// ---------------------------------------------------------------------------

export function usePlayerView(sessionId: string) {
  const [view, setView] = useState<QueueView | null>(null);
  const [me, setMe] = useState<MyPlayer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setSignedOut(true);
      return;
    }
    try {
      const snap = await fetchPlayerSnapshot(supabase, sessionId);
      if (!snap) {
        setNotFound(true);
        return;
      }
      setMe(snap.me);
      setView(deriveQueueView(snap));
      setLoadError(null);
    } catch (err) {
      setLoadError(friendlyError(err instanceof Error ? err.message : String(err)));
    }
  }, [sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const { status } = useSessionChannel(sessionId, { onChange: () => void load() });
  return { view, me, loadError, notFound, signedOut, load, status };
}
