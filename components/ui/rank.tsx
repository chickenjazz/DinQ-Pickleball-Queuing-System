import { cn } from "@/lib/utils";

const PODIUM: Record<number, string> = {
  1: "bg-[#e3b53c] text-ink",
  2: "bg-[#c3cad1] text-ink",
  3: "bg-[#c98a55] text-ink",
};

/**
 * Leaderboard rank: a numbered disc, gold / silver / bronze for the podium and
 * plain for everyone else. Sized in em so it scales with the TV's root font.
 */
export function RankBadge({ rank, className }: { rank: number; className?: string }) {
  return (
    <span
      aria-label={`Rank ${rank}`}
      className={cn(
        "inline-grid size-[1.75em] shrink-0 place-items-center rounded-full text-[0.85em] font-bold tabular",
        PODIUM[rank] ?? "bg-muted text-muted-foreground",
        className,
      )}
    >
      {rank}
    </span>
  );
}
