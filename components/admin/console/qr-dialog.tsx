"use client";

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

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    api
      .qr(sessionId)
      .then(async (r) => {
        const dataUrl = await QRCode.toDataURL(r.joinUrl, { width: 640, margin: 1, errorCorrectionLevel: "M" });
        if (!cancelled) setQr({ ...r, dataUrl });
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [api, open, sessionId, nonce]);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setQr(null);
        }
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogTitle className="text-xl font-bold">Scan to join</DialogTitle>
        <DialogDescription className="sr-only">Players scan this code to join the queue.</DialogDescription>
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
            <p className="text-sm text-muted-foreground">
              Valid until {new Date(qr.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </p>
            <button className="h-12 rounded-full border px-5 font-medium" onClick={() => setNonce((n) => n + 1)}>
              New code
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
