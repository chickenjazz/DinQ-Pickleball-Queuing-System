"use client";

import { Link2 } from "lucide-react";

import { describeRequest, type StackRequestView } from "@/lib/admin/console-view";

/**
 * "Requests (n)" above the queue (DESIGN §4.2): each pending stack with
 * [Approve] [Decline]. Hidden when nothing is waiting.
 */
export function RequestsTray({
  requests,
  busy,
  onApprove,
  onDecline,
}: {
  requests: StackRequestView[];
  busy: boolean;
  onApprove: (r: StackRequestView) => void;
  onDecline: (r: StackRequestView) => void;
}) {
  if (requests.length === 0) return null;
  return (
    <section
      aria-label="Stack requests"
      data-testid="requests-tray"
      className="mb-3 rounded-xl border-2 border-ball bg-card shadow-sm"
    >
      <h2 className="flex items-center gap-2 border-b px-3 py-2 text-lg font-bold">
        <Link2 aria-hidden className="size-5" /> Stack requests <span className="tabular">({requests.length})</span>
      </h2>
      <ul className="divide-y">
        {requests.map((r) => {
          const line = describeRequest(r);
          return (
            <li key={r.id} className="flex flex-col gap-2 px-3 py-2" data-testid="stack-request">
              <p className="text-base leading-snug font-medium">{line}</p>
              {r.kind === "pair" && r.playsAtPosition != null ? (
                <p className="-mt-1 text-sm text-muted-foreground">
                  Plays at {r.playsAtName ? `${r.playsAtName}'s turn ` : ""}(#{r.playsAtPosition})
                </p>
              ) : null}
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  onClick={() => onApprove(r)}
                  aria-label={`Approve ${line}`}
                  className="h-11 flex-1 rounded-full bg-court font-semibold text-line disabled:opacity-60"
                >
                  Approve
                </button>
                <button
                  disabled={busy}
                  onClick={() => onDecline(r)}
                  aria-label={`Decline ${line}`}
                  className="h-11 flex-1 rounded-full border font-semibold disabled:opacity-60"
                >
                  Decline
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
