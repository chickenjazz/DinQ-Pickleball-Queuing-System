"use client";

import { Minus, Plus, Trophy } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

import { TeamDot, type TeamId } from "./team";

export interface ScoreSide {
  /** "Your team", "Them", "Team A"… */
  title: string;
  names: string;
  team: TeamId;
}

const GAME_TO = [11, 15, 21] as const;
const MAX = 30;
const STORAGE_KEY = "dinq.gameTo";

function storedGameTo(): number {
  if (typeof window === "undefined") return 11;
  const n = Number(window.localStorage.getItem(STORAGE_KEY));
  return Number.isInteger(n) && n >= 1 && n <= MAX ? n : 11;
}

/**
 * Score pad: tap who won, tap the other side's points, done. The winning score
 * defaults to the last "game to" used on this device (11, 15 or 21), and goes up
 * one at a time for games won past it (12–10, 13–11…).
 * Reports the score in `sides` order, or null until both taps are made.
 */
export function QuickScore({
  sides,
  initial,
  onChange,
}: {
  sides: [ScoreSide, ScoreSide];
  /** A score to start from (e.g. a disputed report), in `sides` order. */
  initial?: [number, number] | null;
  onChange: (score: [number, number] | null) => void;
}) {
  const start = initial && initial[0] !== initial[1] ? initial : null;
  const [winner, setWinner] = useState<0 | 1 | null>(start ? (start[0] > start[1] ? 0 : 1) : null);
  const [winScore, setWinScore] = useState(() => (start ? Math.max(...start) : storedGameTo()));
  const [loserScore, setLoserScore] = useState<number | null>(start ? Math.min(...start) : null);

  function emit(w: 0 | 1 | null, ws: number, ls: number | null) {
    if (w === null || ls === null || ls >= ws) return onChange(null);
    onChange(w === 0 ? [ws, ls] : [ls, ws]);
  }
  function pickWinner(w: 0 | 1) {
    setWinner(w);
    emit(w, winScore, loserScore);
  }
  function pickWinScore(n: number) {
    const ws = Math.max(1, Math.min(MAX, n));
    const ls = loserScore !== null && loserScore < ws ? loserScore : null;
    setWinScore(ws);
    setLoserScore(ls);
    if ((GAME_TO as readonly number[]).includes(ws)) window.localStorage.setItem(STORAGE_KEY, String(ws));
    emit(winner, ws, ls);
  }
  function pickLoserScore(n: number) {
    setLoserScore(n);
    emit(winner, winScore, n);
  }

  const loser = winner === null ? null : sides[winner === 0 ? 1 : 0];

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Who won?" className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-muted-foreground">Who won?</p>
        <div className="grid grid-cols-2 gap-2">
          {sides.map((s, i) => {
            const on = winner === i;
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => pickWinner(i as 0 | 1)}
                data-testid={`winner-${i}`}
                className={cn(
                  "relative flex min-h-20 flex-col items-start gap-1 rounded-xl border-2 p-3 text-left transition-colors",
                  s.team === "A" ? "border-team-a/40 bg-team-a/10" : "border-team-b/40 bg-team-b/10",
                  on && (s.team === "A" ? "border-team-a bg-team-a/25" : "border-team-b bg-team-b/25"),
                )}
              >
                <span className="flex items-center gap-1.5 text-base font-bold">
                  <TeamDot team={s.team} />
                  {s.title}
                </span>
                <span className="line-clamp-2 text-sm leading-snug">{s.names}</span>
                {on ? <Trophy aria-hidden className="absolute top-2.5 right-2.5 size-5" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm font-semibold text-muted-foreground">Game to</p>
        <div role="radiogroup" aria-label="Game to" className="inline-flex rounded-full border bg-card p-1">
          {GAME_TO.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={winScore === n}
              onClick={() => pickWinScore(n)}
              className={cn(
                "h-9 min-w-11 rounded-full px-3 font-semibold tabular",
                winScore === n ? "bg-foreground text-background" : "text-muted-foreground",
              )}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center rounded-full border bg-card">
          <button
            type="button"
            onClick={() => pickWinScore(winScore - 1)}
            aria-label="Winning score down"
            className="grid size-10 place-items-center rounded-full"
          >
            <Minus className="size-4" />
          </button>
          <output aria-label="Winning score" className="w-8 text-center text-lg font-bold tabular" data-testid="win-score">
            {winScore}
          </output>
          <button
            type="button"
            onClick={() => pickWinScore(winScore + 1)}
            aria-label="Winning score up"
            className="grid size-10 place-items-center rounded-full"
          >
            <Plus className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-muted-foreground">
          {loser ? `${loser.title} scored` : "Pick the winner, then the other side's points"}
        </p>
        <div role="radiogroup" aria-label="Losing score" className="grid grid-cols-6 gap-1.5">
          {Array.from({ length: winScore }, (_, n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={loserScore === n}
              disabled={winner === null}
              onClick={() => pickLoserScore(n)}
              data-testid={`loser-${n}`}
              className={cn(
                "h-11 rounded-lg border text-lg font-bold tabular disabled:opacity-40",
                loserScore === n ? "border-foreground bg-foreground text-background" : "bg-card",
              )}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
