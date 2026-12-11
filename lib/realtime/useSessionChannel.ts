"use client";

import { useEffect, useRef, useState } from "react";

import { createClient } from "@/lib/supabase/client";

/**
 * Live updates for one session (ARCHITECTURE §6).
 *
 * Every screen (player, organizer console, TV display, watch mode) uses this one hook.
 * It does not carry data: it tells the caller *when* to refetch, and the caller
 * refetches through its own RPC/query. That keeps RLS and display-safe views as the
 * only data paths, and works for unauthenticated screens (TV, watch).
 *
 * Signals:
 *  - Broadcast on channel `session:{id}`:
 *      - event `changed`: sent by Postgres triggers on session_players / matches /
 *        match_players / stacks / stack_members / sessions (see the realtime-broadcast migration)
 *      - events `court_call`, `qr_rotated`, `session_paused`, `session_ended`: ephemeral,
 *        forwarded to `onEvent`
 *  - Polling fallback every `pollMs` (default 15 s), and an immediate refetch on reconnect.
 *
 * `onChange` calls are debounced (default 250 ms) so a burst of row changes from one
 * assignment triggers a single refetch.
 */
export type SessionChannelStatus = "connecting" | "live" | "reconnecting";

export type SessionEvent =
  | "changed"
  | "court_call"
  | "qr_rotated"
  | "session_paused"
  | "session_ended";

export interface UseSessionChannelOptions {
  /** Called (debounced) whenever session data may have changed. Refetch here. */
  onChange: () => void;
  /** Ephemeral broadcast events other than `changed`. */
  onEvent?: (event: SessionEvent, payload: Record<string, unknown>) => void;
  pollMs?: number;
  debounceMs?: number;
}

export function useSessionChannel(
  sessionId: string | null | undefined,
  { onChange, onEvent, pollMs = 15_000, debounceMs = 250 }: UseSessionChannelOptions,
): { status: SessionChannelStatus } {
  const [status, setStatus] = useState<SessionChannelStatus>("connecting");

  // Keep the latest callbacks without resubscribing on every render.
  const onChangeRef = useRef(onChange);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onChangeRef.current = onChange;
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    if (!sessionId) return;

    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasLive = false;

    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onChangeRef.current(), debounceMs);
    };

    const channel = supabase
      .channel(`session:${sessionId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "*" }, ({ event, payload }) => {
        if (event === "changed") {
          fire();
          return;
        }
        onEventRef.current?.(event as SessionEvent, (payload ?? {}) as Record<string, unknown>);
        // Ephemeral events usually also mean state moved on.
        fire();
      })
      .subscribe((state) => {
        if (state === "SUBSCRIBED") {
          setStatus("live");
          if (wasLive) fire(); // catch up on anything missed while disconnected
          wasLive = true;
        } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") {
          setStatus(wasLive ? "reconnecting" : "connecting");
        }
      });

    const poll = setInterval(fire, pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") fire();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [sessionId, pollMs, debounceMs]);

  return { status };
}
