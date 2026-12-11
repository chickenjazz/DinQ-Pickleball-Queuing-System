import type { SessionStatus } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

const STYLES: Record<SessionStatus, { label: string; cls: string }> = {
  live: { label: "● LIVE", cls: "bg-court text-line" },
  paused: { label: "⏸ PAUSED", cls: "bg-warn text-ink" },
  draft: { label: "DRAFT", cls: "bg-muted text-foreground" },
  ended: { label: "ENDED", cls: "bg-secondary text-muted-foreground" },
};

export function StatusBadge({ status, className }: { status: SessionStatus; className?: string }) {
  const s = STYLES[status];
  return (
    <span
      data-testid="session-status"
      className={cn("inline-flex h-7 items-center rounded-full px-3 text-sm font-bold tracking-wide", s.cls, className)}
    >
      {s.label}
    </span>
  );
}
