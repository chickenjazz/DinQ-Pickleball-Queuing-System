"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { cn } from "@/lib/utils";

const ROTATE_MS = 10 * 60_000;
const RETRY_MS = 60_000;

type QrState =
  | { kind: "loading" }
  | { kind: "ready"; joinUrl: string; svg: string }
  | { kind: "unauthorized" }
  | { kind: "error"; message: string };

export interface JoinQrHandle {
  /** Show a join URL minted elsewhere (e.g. a `qr_rotated` broadcast carrying one). */
  showJoinUrl: (joinUrl: string) => void;
  /** Ask POST /qr for the current token now (another TV rotated it). */
  refresh: () => void;
}

/**
 * Join QR for the TV. The code lasts the whole session; on load, on a `qr_rotated`
 * broadcast (staff replaced it) and every 10 minutes as a backstop it POSTs /api/sessions/[id]/qr (staff
 * only) and renders the returned joinUrl. Without a staff login the board still works and
 * this box explains how to get the QR.
 */
export function JoinQr({
  sessionId,
  enabled = true,
  className,
  ref,
}: {
  sessionId: string;
  enabled?: boolean;
  className?: string;
  ref?: Ref<JoinQrHandle>;
}) {
  const [state, setState] = useState<QrState>({ kind: "loading" });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rotateNow = useRef<(() => void) | null>(null);

  const render = useCallback(async (joinUrl: string) => {
    const svg = await QRCode.toString(joinUrl, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
    setState({ kind: "ready", joinUrl, svg });
  }, []);

  useImperativeHandle(
    ref,
    () => ({ showJoinUrl: (url: string) => void render(url), refresh: () => rotateNow.current?.() }),
    [render],
  );

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const rotate = async () => {
      let next = ROTATE_MS;
      try {
        const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/qr`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
        });
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          setState({ kind: "unauthorized" });
          next = ROTATE_MS; // try again later in case someone signs in
        } else if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setState((s) => (s.kind === "ready" ? s : { kind: "error", message: body.error ?? `HTTP ${res.status}` }));
          next = RETRY_MS;
        } else {
          const body = (await res.json()) as { joinUrl?: string; token?: string };
          const url = body.joinUrl ?? (body.token ? `${window.location.origin}/j/${body.token}` : null);
          if (!url) throw new Error("No joinUrl in response");
          if (!cancelled) await render(url);
        }
      } catch (e) {
        if (cancelled) return;
        setState((s) => (s.kind === "ready" ? s : { kind: "error", message: e instanceof Error ? e.message : String(e) }));
        next = RETRY_MS;
      }
      if (!cancelled) timer.current = setTimeout(rotate, next);
    };

    rotateNow.current = () => {
      clearTimeout(timer.current);
      void rotate();
    };
    void rotate();
    return () => {
      cancelled = true;
      rotateNow.current = null;
      clearTimeout(timer.current);
    };
  }, [sessionId, enabled, render]);

  return (
    <div className={cn("flex flex-col items-center gap-[0.75em] text-center", className)} data-testid="join-qr">
      {state.kind === "ready" ? (
        <>
          <div
            className="aspect-square w-full rounded-[0.75em] bg-white p-[0.75em] text-ink [&>svg]:h-full [&>svg]:w-full"
            data-join-url={state.joinUrl}
            role="img"
            aria-label="QR code to join the queue"
            dangerouslySetInnerHTML={{ __html: state.svg }}
          />
          <p className="text-[2em] leading-tight font-bold">Scan to join</p>
        </>
      ) : state.kind === "loading" ? (
        <div className="aspect-square w-full animate-pulse rounded-[0.75em] bg-muted" aria-label="Loading join QR" />
      ) : (
        <div className="flex aspect-square w-full items-center justify-center rounded-[0.75em] border-2 border-dashed border-border p-[1em]">
          <p className="text-[1.25em] leading-snug font-semibold text-muted-foreground" data-testid="qr-message">
            {state.kind === "unauthorized"
              ? "Sign in as staff on this screen to show the join QR"
              : "Join QR unavailable right now. Retrying…"}
          </p>
        </div>
      )}
    </div>
  );
}
