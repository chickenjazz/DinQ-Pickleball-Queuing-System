"use client";

import { RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AdminApi } from "@/lib/admin/api";
import { errorMessage } from "@/lib/admin/format";
import type { QrResult } from "@/lib/admin/types";

/** "Show join QR": rotates the join token (POST /qr) and shows a big QR + the link. */
export function QrDialog({
  open,
  onClose,
  sessionId,
  api,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  api: AdminApi;
}) {
  const [qr, setQr] = useState<(QrResult & { dataUrl: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // nonce > 0 after "New code": that fetch replaces the token.
  const [resetNonce, setResetNonce] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    api
      .qr(sessionId, { reset: resetNonce > 0 && resetNonce === nonce })
      .then(async (r) => {
        const dataUrl = await QRCode.toDataURL(r.joinUrl, { width: 640, margin: 1, errorCorrectionLevel: "M" });
        if (!cancelled) setQr({ ...r, dataUrl });
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [api, open, sessionId, nonce, resetNonce]);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setQr(null);
          setConfirmReset(false);
        }
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogTitle className="text-xl font-bold">Scan to join</DialogTitle>
        <DialogDescription className="text-base">
          Works for the whole session. Print it or leave it on a screen.
        </DialogDescription>
        {error ? (
          <div role="alert" className="rounded-lg bg-danger/10 p-3 text-danger">
            {error}
            <button className="ml-2 font-semibold underline" onClick={() => setNonce((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : !qr ? (
          <div className="mx-auto aspect-square w-full max-w-sm animate-pulse rounded-xl bg-muted" />
        ) : (
          <div className="flex flex-col items-center gap-3" data-testid="join-qr">
            {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
            <img src={qr.dataUrl} alt="Join QR code" className="aspect-square w-full max-w-sm rounded-xl bg-white p-3" />
            <p className="font-mono text-base break-all">{qr.joinUrl}</p>
            {confirmReset ? (
              <div className="flex w-full flex-col gap-2 rounded-xl border border-danger/40 bg-danger/5 p-3" role="alert">
                <p className="text-base">
                  The current code stops working right away. Players already in the session stay in.
                </p>
                <div className="flex gap-2">
                  <button
                    className="h-11 flex-1 rounded-full bg-danger px-4 font-semibold text-white"
                    onClick={() => {
                      setConfirmReset(false);
                      setQr(null);
                      const next = nonce + 1;
                      setResetNonce(next);
                      setNonce(next);
                    }}
                  >
                    Replace code
                  </button>
                  <button className="h-11 rounded-full border px-4 font-medium" onClick={() => setConfirmReset(false)}>
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="flex h-11 items-center gap-2 rounded-full border px-4 font-medium"
                onClick={() => setConfirmReset(true)}
              >
                <RefreshCw aria-hidden className="size-4" />
                New code
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
