"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { teamLabel } from "@/lib/player/format";
import {
  andNames,
  SCORE_MAX,
  validateScore,
  type ConfirmPromptView,
  type RecentGameView,
  type ScoreState,
} from "@/lib/player/scores";
import { cn } from "@/lib/utils";

import { ballButton } from "./PlayerShell";

function Stepper({
  label,
  names,
  value,
  onChange,
  testId,
}: {
  label: string;
  names: string;
  value: number;
  onChange: (n: number) => void;
  testId: string;
}) {
  const set = (n: number) => onChange(Math.max(0, Math.min(SCORE_MAX, n)));
  return (
    <div className="flex flex-1 flex-col items-center gap-2 rounded-2xl bg-muted p-3 text-center" role="group" aria-label={label}>
      <p className="text-sm font-bold tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="line-clamp-2 min-h-12 text-base leading-tight font-semibold">{names}</p>
      <Button
        type="button"
        onClick={() => set(value + 1)}
        aria-label={`${label}: add a point`}
        className="h-14 w-full rounded-xl bg-court text-3xl font-bold text-line hover:bg-court-2"
      >
        +
      </Button>
      <output
        className="text-[3.5rem] leading-none font-extrabold tabular"
        aria-live="polite"
        data-testid={testId}
      >
        {value}
      </output>
      <Button
        type="button"
        onClick={() => set(value - 1)}
        disabled={value === 0}
        aria-label={`${label}: remove a point`}
        variant="outline"
        className="h-14 w-full rounded-xl border-2 text-3xl font-bold"
      >
        −
      </Button>
    </div>
  );
}

/** "Report score" sheet: two steppers, no ties (DESIGN §3.4). */
export function ScoreSheet({
  open,
  onOpenChange,
  teammates,
  opponents,
  busy,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teammates: string[];
  opponents: string[];
  busy: boolean;
  onSubmit: (ours: number, theirs: number) => void;
}) {
  const [ours, setOurs] = useState(0);
  const [theirs, setTheirs] = useState(0);
  const error = validateScore(ours, theirs);
  const touched = ours > 0 || theirs > 0;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setOurs(0);
          setTheirs(0);
        }
        onOpenChange(o);
      }}
    >
      <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-2xl px-5 pb-8">
        <SheetHeader className="px-0">
          <SheetTitle className="text-xl font-bold">Report score</SheetTitle>
          <SheetDescription className="text-base text-muted-foreground">
            Sending it ends the game and frees the court. The other team confirms.
          </SheetDescription>
        </SheetHeader>
        <div className="flex gap-3">
          <Stepper
            label="Your team"
            names={teamLabel(["You", ...teammates])}
            value={ours}
            onChange={setOurs}
            testId="score-ours"
          />
          <Stepper label="Them" names={teamLabel(opponents)} value={theirs} onChange={setTheirs} testId="score-theirs" />
        </div>
        <p
          className={cn("min-h-6 text-center text-base font-semibold", error && touched ? "text-danger" : "text-muted-foreground")}
          role={error && touched ? "alert" : undefined}
        >
          {error && touched ? error : !error ? `${ours > theirs ? "You won" : "You lost"} ${ours}–${theirs}` : "Tap + to enter the points"}
        </p>
        <Button onClick={() => onSubmit(ours, theirs)} disabled={busy || !!error} className={ballButton}>
          Send score
        </Button>
      </SheetContent>
    </Sheet>
  );
}

/** "Confirm 7–11 vs Ana & Ben?" on the opponents' queue screen. */
export function ConfirmScoreCard({
  prompt,
  busy,
  onAnswer,
}: {
  prompt: ConfirmPromptView;
  busy: boolean;
  onAnswer: (agree: boolean) => void;
}) {
  const won = prompt.myScore > prompt.theirScore;
  return (
    <section
      aria-label="Confirm score"
      data-testid="confirm-score"
      className="flex flex-col gap-3 rounded-2xl bg-ball p-4 text-ink"
    >
      <p className="text-xl leading-snug font-extrabold">
        Confirm {prompt.myScore}–{prompt.theirScore} vs {andNames(prompt.opponents)}?
      </p>
      <p className="text-base font-semibold">
        They reported that you {won ? "won" : "lost"}. It counts automatically in 10 minutes.
      </p>
      <div className="flex gap-2">
        <Button
          onClick={() => onAnswer(true)}
          disabled={busy}
          className="h-12 flex-1 rounded-full bg-court text-lg font-bold text-line hover:bg-court-2"
        >
          Confirm
        </Button>
        <Button
          onClick={() => onAnswer(false)}
          disabled={busy}
          variant="outline"
          className="h-12 flex-1 rounded-full border-2 border-ink bg-transparent text-lg font-bold text-ink"
        >
          Dispute
        </Button>
      </div>
    </section>
  );
}

const STATE_LABEL: Record<ScoreState, string> = {
  confirmed: "Score confirmed ✓",
  pending: "Score pending",
  disputed: "Score disputed",
  voided: "Voided by organizer",
  no_score: "No score",
};

export function RecentGames({ games }: { games: RecentGameView[] }) {
  if (games.length === 0) return null;
  return (
    <section aria-labelledby="recent-h" className="flex flex-col gap-2">
      <h2 id="recent-h" className="text-sm font-bold tracking-wide text-muted-foreground uppercase">
        Recent games
      </h2>
      <ul className="flex flex-col gap-1.5" data-testid="recent-games">
        {games.slice(0, 5).map((g) => (
          <li key={g.matchId} className="flex min-h-12 items-center gap-3 rounded-xl bg-card px-3 py-2">
            <span
              className={cn(
                "w-14 shrink-0 text-lg font-extrabold tabular",
                g.won === true && "text-court dark:text-ball",
                g.won === false && "text-muted-foreground",
              )}
            >
              {g.myScore !== null ? `${g.myScore}–${g.theirScore}` : "—"}
            </span>
            <span className="min-w-0 flex-1 truncate text-base">vs {andNames(g.opponents)}</span>
            <span
              className={cn(
                "shrink-0 text-sm font-bold",
                g.state === "confirmed" && "text-court dark:text-ball",
                g.state === "disputed" && "text-danger",
                g.state === "pending" && "text-warn",
              )}
            >
              {STATE_LABEL[g.state]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
