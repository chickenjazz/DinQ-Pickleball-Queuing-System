"use client";

import { useState, type ReactNode } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export interface ConfirmRequest {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

/** Controlled confirm dialog: pass a request to open it, null to close. */
export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        {request ? (
          <>
            <DialogTitle className="text-xl font-bold">{request.title}</DialogTitle>
            {request.body ? <DialogDescription className="text-base">{request.body}</DialogDescription> : null}
            <div className="mt-4 flex justify-end gap-3">
              <button
                className="h-12 rounded-full border px-5 font-medium"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                disabled={busy}
                className={
                  request.danger
                    ? "h-12 rounded-full bg-danger px-5 font-semibold text-white disabled:opacity-60"
                    : "h-12 rounded-full bg-court px-5 font-semibold text-line disabled:opacity-60"
                }
                onClick={async () => {
                  setBusy(true);
                  try {
                    await request.onConfirm();
                  } finally {
                    setBusy(false);
                    onClose();
                  }
                }}
              >
                {busy ? "Working…" : request.confirmLabel}
              </button>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
