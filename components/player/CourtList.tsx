import type { CourtView } from "@/lib/player/deriveQueueView";
import { formatElapsedMinutes } from "@/lib/player/format";
import { cn } from "@/lib/utils";

const pair = (names: string[]) => (names.length ? names.join(" · ") : "—");

export function CourtList({ courts, now }: { courts: CourtView[]; now: number }) {
  if (courts.length === 0) {
    return <p className="text-base text-muted-foreground">No courts open yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {courts.map((c) => (
        <li
          key={c.courtId}
          className={cn(
            "flex min-h-14 items-center gap-3 rounded-xl border bg-card px-3 py-2",
            c.includesMe && "border-2 border-court",
            c.state === "called" && "bg-ball/25",
          )}
        >
          <span className="w-16 shrink-0 text-sm leading-tight font-bold">{c.label}</span>
          {c.state === "empty" ? (
            <span className="flex-1 text-base text-muted-foreground">Open</span>
          ) : (
            <span className="min-w-0 flex-1 text-base leading-snug font-medium">
              <span className="block truncate">{pair(c.teamA)}</span>
              <span className="block truncate">
                <span className="text-sm text-muted-foreground">vs </span>
                {pair(c.teamB)}
              </span>
            </span>
          )}
          <span className="shrink-0 text-sm font-semibold tabular">
            {c.state === "called" ? "Calling" : formatElapsedMinutes(c.since, now)}
          </span>
        </li>
      ))}
    </ul>
  );
}
