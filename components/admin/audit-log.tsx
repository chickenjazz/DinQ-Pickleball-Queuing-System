"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { loadAudit } from "@/lib/admin/data";
import { describeAudit } from "@/lib/admin/audit";
import { errorMessage } from "@/lib/admin/format";
import type { AuditRow } from "@/lib/admin/types";

import { useStaff } from "./admin-gate";

/** /admin/sessions/[id]/audit: every assignment, override and kick, newest first (F11). */
export function AuditLog({ sessionId }: { sessionId: string }) {
  const { sb, userId } = useStaff();
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [title, setTitle] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [audit, roster, session] = await Promise.all([
        loadAudit(sb, sessionId),
        sb.rpc("staff_session_roster", { session: sessionId }),
        sb.from("sessions").select("name").eq("id", sessionId).single(),
      ]);
      setNames(new Map((roster.data ?? []).map((r) => [r.player_id, r.display_name])));
      setTitle(session.data?.name ?? "");
      setRows(audit);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [sb, sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin" className="flex h-11 items-center gap-1 text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="size-5" /> Sessions
        </Link>
        <h1 className="text-[1.75rem] font-bold">Audit log{title ? ` · ${title}` : ""}</h1>
        <div className="ml-auto flex gap-2">
          <button onClick={load} className="h-12 rounded-full border px-4 font-medium">
            Refresh
          </button>
          <Link
            href={`/admin/sessions/${sessionId}`}
            className="inline-flex h-12 items-center rounded-full bg-court px-4 font-semibold text-line"
          >
            Console
          </Link>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg bg-danger/10 p-3 text-danger">
          {error}
        </p>
      ) : null}

      {!rows ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-muted-foreground">Nothing has happened in this session yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-base">
            <thead className="border-b bg-muted/50 text-sm text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-semibold">Time</th>
                <th className="px-4 py-2 font-semibold">Action</th>
                <th className="px-4 py-2 font-semibold">Details</th>
                <th className="px-4 py-2 font-semibold">By</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const d = describeAudit(r, names);
                return (
                  <tr key={r.id} data-testid="audit-row">
                    <td className="px-4 py-2 whitespace-nowrap tabular">
                      {new Date(r.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}
                    </td>
                    <td className="px-4 py-2 font-medium whitespace-nowrap">{d.label}</td>
                    <td className="px-4 py-2">{d.details}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">
                      {r.actor_id == null ? "System" : r.actor_id === userId ? "You" : `Staff ${r.actor_id.slice(0, 6)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
