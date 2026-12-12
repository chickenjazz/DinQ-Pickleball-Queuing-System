"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { QuickScore } from "@/components/ui/quick-score";
import { teamLabel } from "@/lib/player/format";
import {
  andNames,
  validateScore,
  type ConfirmPromptView,
  type RecentGameView,
  type ScoreState,
} from "@/lib/player/scores";
import { cn } from "@/lib/utils";

import { ballButton } from "./PlayerShell";

/** "Report score" sheet (DESIGN §3.4): tap who won, tap the other side's points, send. */
export function ScoreSheet({
  open,
  onOpenChange,
  myTeam,
  teammates,
  opponents,
  busy,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  myTeam: "A" | "B";
  teammates: string[];
  opponents: string[];
  busy: boolean;
  onSubmit: (ours: number, theirs: number) => void;
}) {
  const [score, setScore] = useState<[number, number] | null>(null);
  const [round, setRound] = useState(0);
  const error = score ? validateScore(score[0], score[1]) : null;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setScore(null);
          setRound((r) => r + 1);
        }
        onOpenChange(o);
      }}
    >
      <SheetContent side="bottom" className="mx-auto max-h-[92dvh] max-w-md overflow-y-auto rounded-t-2xl px-5 pb-8">
        <SheetHeader className="px-0">
          <SheetTitle className="text-xl font-bold">Report score</SheetTitle>
          <SheetDescription className="text-base text-muted-foreground">
            The court frees up when you send it. The other team confirms.
          </SheetDescription>
        </SheetHeader>
        <QuickScore
          key={round}
          sides={[
            { title: "Your team", names: teamLabel(["You", ...teammates]), team: myTeam },
            { title: "Them", names: teamLabel(opponents), team: myTeam === "A" ? "B" : "A" },
          ]}
          onChange={setScore}
        />
        {error ? (
          <p className="text-center text-base font-semibold text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          onClick={() => score && onSubmit(score[0], score[1])}
          disabled={busy || !score || !!error}
          className={ballButton}
          data-testid="send-score"
        >
          {score ? `Send ${score[0]}–${score[1]}` : "Send score"}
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
  confirmed: "Confirmed",
  pending: "Score pending",
  disputed: "Score disputed",
  voided: "Voided by organizer",
  no_score: "No score",
};

export function RecentGames({ games }: { games: RecentGameView[] }) {
  if (games.length === 0) return null;
  return (
    <section aria-labelledby="recent-h" className="flex flex-col gap-2">
      <h2 id="recent-h" className="text-base font-bold">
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
