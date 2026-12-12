import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Two teams, one net. Every surface that shows a match (console court, TV, watch,
 * player phone, score pad) uses these so "who's with whom" reads the same way:
 * team A is sky, team B is rose, and a mesh band (the net) sits between them.
 * Colour is never the only cue: teams sit on opposite sides of the net.
 */
export type TeamId = "A" | "B";

const TINT: Record<TeamId, string> = {
  A: "bg-team-a/12 border-team-a",
  B: "bg-team-b/12 border-team-b",
};
const SOLID: Record<TeamId, string> = { A: "bg-team-a", B: "bg-team-b" };

/** One team's half: a tinted panel with a solid edge on the side away from the net. */
export function TeamSide({
  team,
  edge = "left",
  className,
  children,
  ...rest
}: {
  team: TeamId;
  /** Which side gets the solid colour edge. */
  edge?: "left" | "right" | "top" | "bottom";
  className?: string;
  children: ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  return (
    <div
      data-team={team}
      className={cn(
        TINT[team],
        edge === "left" && "border-l-4",
        edge === "right" && "border-r-4",
        edge === "top" && "border-t-4",
        edge === "bottom" && "border-b-4",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

/** The net: a thin mesh band between the two sides. Purely visual. */
export function Net({ orientation = "horizontal", className }: { orientation?: "horizontal" | "vertical"; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "net-mesh shrink-0 self-stretch opacity-35",
        orientation === "horizontal" ? "h-2 w-full" : "w-2",
        className,
      )}
    />
  );
}

/** A small round swatch for legends and score buttons. */
export function TeamDot({ team, className }: { team: TeamId; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", SOLID[team], className)} />;
}
