"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useSessionChannel, type SessionEvent } from "@/lib/realtime/useSessionChannel";

import { fetchBoard } from "./fetchBoard";
import type { Board } from "./types";

export interface BoardState {
  board: Board | null;
  /** True once the first fetch has finished (successfully or not). */
  loaded: boolean;
  notFound: boolean;
  error: string | null;
}

/**
 * Board data for a public screen: fetches `public_session_board` and refetches whenever
 * the session channel says something changed (ARCHITECTURE §6).
 */
export function useBoard(
  sessionId: string,
  opts: { onEvent?: (event: SessionEvent, payload: Record<string, unknown>) => void } = {},
) {
  const [state, setState] = useState<BoardState>({ board: null, loaded: false, notFound: false, error: null });
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    try {
      const board = await fetchBoard(sessionId);
      if (id !== seq.current) return; // a newer fetch started; drop this result
      setState({ board, loaded: true, notFound: board === null, error: null });
    } catch (e) {
      if (id !== seq.current) return;
      // Keep showing the last good board; surface the error only if we have nothing.
      setState((s) => ({ ...s, loaded: true, error: e instanceof Error ? e.message : String(e) }));
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const { status } = useSessionChannel(sessionId, { onChange: load, onEvent: opts.onEvent });

  return { ...state, status, reload: load };
}

// ---------------------------------------------------------------------------
// A shared 1-second clock. Null during SSR/hydration so server and client markup match.
// ---------------------------------------------------------------------------
let now = 0;
const listeners = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | undefined;

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!ticker) {
    now = Date.now();
    ticker = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 1000);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && ticker) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
}

/** Current time in ms, updated every second; null until mounted on the client. */
export function useNow(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => now || null,
    () => null,
  );
}
