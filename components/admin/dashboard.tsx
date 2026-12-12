"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { listSessions } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import type { SessionRow } from "@/lib/admin/types";

import { useStaff } from "./admin-gate";
import { StatusBadge } from "./status-badge";
import { useCurrentVenue, VenuePicker } from "./venue-picker";

const ORDER: Record<SessionRow["status"], number> = { live: 0, paused: 1, draft: 2, ended: 3 };

/** Venue dashboard: session list (draft / live / paused / ended) and [New session]. */
export function Dashboard() {
  const { sb } = useStaff();
  const { venue } = useCurrentVenue();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const rows = await listSessions(sb, venue.id);
      setSessions(rows.slice().sort((a, b) => ORDER[a.status] - ORDER[b.status]));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [sb, venue.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const hasLive = sessions?.some((s) => s.status === "live" || s.status === "paused");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <VenuePicker />
        <Link
          href="/admin/sessions/new"
          className="ml-auto inline-flex h-12 items-center rounded-full bg-ball px-6 text-lg font-bold text-ink"
        >
          + New session
        </Link>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-danger/40 bg-card p-4">
          <p className="text-danger">{error}</p>
          <button className="mt-2 font-medium underline" onClick={load}>
            Retry
          </button>
        </div>
      ) : null}

      {!sessions ? (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-xl font-semibold">No sessions yet</p>
          <p className="mt-1 text-muted-foreground">Create one to open the queue for tonight.</p>
        </div>
      ) : (
        <ul className="grid gap-3" aria-label="Sessions">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xl font-semibold">{s.name || "Untitled session"}</span>
                  <StatusBadge status={s.status} />
                </div>
                <p className="text-sm text-muted-foreground">
                  {s.preset[0].toUpperCase() + s.preset.slice(1)} ·{" "}
                  {new Date(s.started_at ?? s.created_at).toLocaleString([], {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
              </div>
              <div className="flex gap-2">
                {s.status === "draft" ? (
                  <Link
                    href={`/admin/sessions/${s.id}/setup`}
                    className="inline-flex h-12 items-center rounded-full bg-court px-5 font-semibold text-line"
                  >
                    {hasLive ? "Edit" : "Set up & start"}
                  </Link>
                ) : null}
                {s.status === "live" || s.status === "paused" ? (
                  <Link
                    href={`/admin/sessions/${s.id}`}
                    className="inline-flex h-12 items-center rounded-full bg-court px-5 font-semibold text-line"
                  >
                    Open console
                  </Link>
                ) : null}
                {s.status !== "draft" ? (
                  <Link
                    href={`/admin/sessions/${s.id}/audit`}
                    className="inline-flex h-12 items-center rounded-full border px-5 font-medium"
                  >
                    Audit log
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
