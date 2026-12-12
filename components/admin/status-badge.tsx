import type { SessionStatus } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

const STYLES: Record<SessionStatus, { label: string; cls: string }> = {
  live: { label: "In progress", cls: "bg-court/10 text-court dark:text-ball" },
  paused: { label: "Paused", cls: "bg-warn text-ink" },
  draft: { label: "Draft", cls: "bg-muted text-foreground" },
  ended: { label: "Ended", cls: "bg-secondary text-muted-foreground" },
};

export function StatusBadge({ status, className }: { status: SessionStatus; className?: string }) {
  const s = STYLES[status];
  return (
    <span
      data-testid="session-status"
      className={cn("inline-flex h-7 items-center rounded-full px-3 text-sm font-semibold", s.cls, className)}
    >
      {s.label}
    </span>
  );
}
