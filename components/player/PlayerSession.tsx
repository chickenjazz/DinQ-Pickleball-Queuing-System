"use client";

import { Check, ChevronRight, Ellipsis, Pause } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  checkIn,
  confirmScore,
  declineCall,
  getSessionLeaderboard,
  joinSession,
  leaveStack,
  reportScore,
  requestFill,
  requestTick,
  setMyCourtTagPref,
  setMyStatus,
  updateMyRating,
} from "@/lib/player/data";
import type { MyStackView } from "@/lib/player/deriveQueueView";
import { friendlyError } from "@/lib/player/format";
import { DEFAULT_SELF_RATING, snapSelfRating } from "@/lib/player/levels";
import { toTeamScores } from "@/lib/player/scores";
import { acknowledgeDeclined, isDeclinedAcknowledged, rememberedToken, rememberToken } from "@/lib/player/storage";
import type { PlayerStatus } from "@/lib/player/types";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

import { useAudioUnlock, useCourtCallAlerts, useNow, usePlayerView } from "./hooks";
import { ballButton, bigButton, PlayerMessage, PlayerShell } from "./PlayerShell";
import { RatingInput, ratingPayload, type RatingValue } from "./RatingInput";
import { ReconnectBanner } from "./ReconnectBanner";
import { ConfirmScoreCard, RecentGames, ScoreSheet } from "./scores";
import {
  BreakScreen,
  CalledScreen,
  OnCourtScreen,
  QueueLinks,
  StillHereScreen,
  SummaryScreen,
  WaitingScreen,
} from "./screens";
import { MyStackCard } from "./stacks";

const errText = (err: unknown) => friendlyError(err instanceof Error ? err.message : String(err));

export function PlayerSession({ sessionId, welcome }: { sessionId: string; welcome: boolean }) {
  const { view, me, loadError, notFound, signedOut, load, status } = usePlayerView(sessionId);
  const [busy, setBusy] = useState(false);
  const [scoreOpen, setScoreOpen] = useState(false);
  const [prefOpen, setPrefOpen] = useState(false);
  const [answered, setAnswered] = useState<string[]>([]);
  const [winsRank, setWinsRank] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [levelOpen, setLevelOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [rating, setRating] = useState<RatingValue>({
    selfRating: DEFAULT_SELF_RATING,
    duprText: "",
    duprId: "",
    noDupr: false,
  });
  const [canRejoin, setCanRejoin] = useState(false);
  const welcomed = useRef(false);
  const now = useNow(1000);
  useAudioUnlock();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only
    setCanRejoin(!!rememberedToken(sessionId));
  }, [sessionId]);

  // Explain a declined stack once (F15).
  const declinedKey = view?.declinedStackIds.join(",") ?? "";
  useEffect(() => {
    if (!declinedKey) return;
    for (const id of declinedKey.split(",")) {
      if (isDeclinedAcknowledged(id)) continue;
      acknowledgeDeclined(id);
      toast("The organizer declined your stack", {
        description: "No change to your place in line — you're queued on your own.",
      });
    }
  }, [declinedKey]);

  // Session summary: "You finished #N in Most wins today".
  const summary = view?.screen === "left" || view?.screen === "ended" || view?.screen === "kicked";
  useEffect(() => {
    if (!summary) return;
    let cancelled = false;
    getSessionLeaderboard(createClient(), sessionId, "wins")
      .then((rows) => {
        if (!cancelled) setWinsRank(rows.find((r) => r.is_me)?.rank ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [summary, sessionId]);

  // "Welcome back, Rosa — you're #5" after claiming a walk-in code.
  useEffect(() => {
    if (!welcome || welcomed.current || !view || view.screen === "not_member") return;
    welcomed.current = true;
    toast.success(
      `Welcome back, ${view.myName ?? "player"}${view.position ? ` — you're #${view.position}` : ""}`,
    );
  }, [welcome, view]);

  const calling = view?.screen === "called" && !!view.myMatch && !view.myMatch.checkedIn;
  useCourtCallAlerts(calling, view?.myMatch?.matchId ?? null, view?.myMatch?.courtLabel ?? null);

  // Check-in window over: ask the server to expire the call (the console and cron do too).
  const tickedFor = useRef<string | null>(null);
  const deadline = view?.screen === "called" ? view.myMatch?.checkinDeadline ?? null : null;
  const matchId = view?.myMatch?.matchId ?? null;
  useEffect(() => {
    if (!deadline || !matchId || now < deadline + 2000 || tickedFor.current === matchId) return;
    tickedFor.current = matchId;
    requestTick(sessionId)
      .catch(() => undefined)
      .finally(() => void load());
  }, [deadline, matchId, now, sessionId, load]);

  async function run(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    try {
      await action();
      if (success) toast.success(success);
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
      await load();
    }
  }

  const supabase = () => createClient();
  const setStatus = (s: PlayerStatus) => run(() => setMyStatus(supabase(), sessionId, s));

  const onDecline = () =>
    run(async () => {
      if (!view?.myMatch) return;
      await declineCall(supabase(), view.myMatch.matchId);
      // decline_call already swapped in the next player; ask the server to fill anything left open.
      await requestFill(sessionId).catch(() => undefined);
    }, "No problem — you're on break, your wait is kept.");

  const onReportScore = (ours: number, theirs: number) => {
    const m = view?.myMatch;
    if (!m) return;
    setScoreOpen(false);
    return run(async () => {
      const { a, b } = toTeamScores(m.myTeam, ours, theirs);
      await reportScore(supabase(), m.matchId, a, b);
      // Reporting ends the match and frees the court: ask the server to refill it.
      await requestFill(sessionId).catch(() => undefined);
    }, "Score sent — you're back in line");
  };

  const onConfirm = (matchId: string, agree: boolean) => {
    setAnswered((a) => [...a, matchId]);
    return run(
      () => confirmScore(supabase(), matchId, agree),
      agree ? "Score confirmed" : "Disputed. The organizer will settle it.",
    );
  };

  const onLeaveStack = (st: MyStackView) =>
    run(
      () => leaveStack(supabase(), st.id),
      st.kind === "pair" && st.status === "active" ? "Unstacked — you're playing solo" : "Stack cancelled — you keep your own place",
    );

  const onCourtPref = (tag: string | null) => {
    setPrefOpen(false);
    return run(
      () => setMyCourtTagPref(supabase(), sessionId, tag),
      tag ? `You'll be called for ${tag} courts` : "Any court is fine",
    );
  };

  const onRejoin = () =>
    run(async () => {
      const token = rememberedToken(sessionId);
      if (!token || !view?.myName) throw new Error("Scan the QR code to rejoin.");
      const row = await joinSession(supabase(), { token, displayName: view.myName });
      rememberToken(row.session_id, token);
    }, "You're back in line.");

  function openLevel() {
    setMenuOpen(false);
    setRating({
      selfRating: snapSelfRating(me?.self_rating ?? DEFAULT_SELF_RATING),
      duprText: me?.dupr_rating != null ? Number(me.dupr_rating).toFixed(3) : "",
      duprId: me?.dupr_id ?? "",
      noDupr: view?.ratingMode === "dupr" && me?.dupr_rating == null && me?.self_rating != null,
    });
    setLevelOpen(true);
  }

  async function saveLevel() {
    if (!view) return;
    const payload = ratingPayload(view.ratingMode, rating);
    if ("error" in payload) {
      toast.error(payload.error);
      return;
    }
    setLevelOpen(false);
    const shown = payload.duprRating !== undefined ? payload.duprRating.toFixed(3) : payload.selfRating?.toFixed(1);
    await run(() => updateMyRating(supabase(), sessionId, payload), `Level updated to ${shown}`);
  }

  // -------------------------------------------------------------------------
  if (signedOut || view?.screen === "not_member") {
    return (
      <PlayerMessage
        sessionTitle={view?.sessionName}
        title="You're not in this session yet"
        body="Scan the QR code at the venue to join the queue."
        action={
          <Link href={`/watch/${sessionId}`} className="text-lg font-semibold text-court underline dark:text-ball">
            Just watching <ChevronRight aria-hidden className="inline size-5 align-[-0.2em]" />
          </Link>
        }
      />
    );
  }
  if (notFound) {
    return <PlayerMessage title="Session not found" body="Scan the QR code at the venue to join." />;
  }
  if (!view) {
    return (
      <PlayerShell>
        {loadError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" role="alert">
            <p className="text-lg font-semibold">{loadError}</p>
            <Button onClick={() => void load()} className={ballButton}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center gap-4 py-8" aria-busy="true">
            <div className="h-36 w-40 animate-pulse rounded-2xl bg-muted" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-muted" />
            <div className="h-14 w-full animate-pulse rounded-xl bg-muted" />
          </div>
        )}
      </PlayerShell>
    );
  }

  const showBanner = status !== "live";
  const waiting = view.screen === "waiting";
  const prompts = view.confirmPrompts.filter((p) => p.expiresAt > now && !answered.includes(p.matchId));

  const headerRight = waiting ? (
    <div className="flex items-center gap-2">
      <Button
        onClick={() => void setStatus("break")}
        disabled={busy}
        className="h-11 rounded-full bg-line px-4 text-base font-bold text-court hover:bg-line/85"
      >
        <Pause aria-hidden className="size-4" /> Break
      </Button>
      <Button
        onClick={() => setMenuOpen(true)}
        aria-label="More options"
        className="h-11 w-11 rounded-full bg-court-2 text-2xl leading-none text-line hover:bg-court-2/80"
      >
        <Ellipsis className="size-6" />
      </Button>
    </div>
  ) : null;

  return (
    <>
      {showBanner && <ReconnectBanner />}
      <PlayerShell title={view.sessionName} right={headerRight}>
        {waiting && <p className="mb-2 text-xl font-bold">Hi {view.myName}</p>}

        {waiting && <QueueLinks sessionId={sessionId} stacksVisible={view.stacksEnabled && view.myStacks.length === 0} />}
        {view.screen === "waiting" && (
          <WaitingScreen
            view={view}
            now={now}
            cards={
              (prompts.length > 0 || view.myStacks.length > 0) && (
                <div className="flex flex-col gap-3">
                  {prompts.map((p) => (
                    <ConfirmScoreCard
                      key={p.matchId}
                      prompt={p}
                      busy={busy}
                      onAnswer={(agree) => void onConfirm(p.matchId, agree)}
                    />
                  ))}
                  {view.myStacks.map((st) => (
                    <MyStackCard
                      key={st.id}
                      st={st}
                      sessionId={sessionId}
                      busy={busy}
                      onLeave={() => void onLeaveStack(st)}
                    />
                  ))}
                </div>
              )
            }
            footer={<RecentGames games={view.recentGames} />}
          />
        )}
        {view.screen === "called" && view.myMatch && (
          <CalledScreen
            view={view}
            now={now}
            busy={busy}
            onCheckIn={() => void run(() => checkIn(supabase(), view.myMatch!.matchId))}
            onDecline={() => void onDecline()}
          />
        )}
        {view.screen === "on_court" && (
          <OnCourtScreen view={view} now={now} busy={busy} onReport={() => setScoreOpen(true)} />
        )}
        {view.screen === "break" && (
          <BreakScreen view={view} now={now} busy={busy} onBack={() => void setStatus("ready")} />
        )}
        {view.screen === "still_here" && (
          <StillHereScreen
            view={view}
            now={now}
            busy={busy}
            onBack={() => void setStatus("ready")}
            onLeave={() => void setStatus("left")}
          />
        )}
        {(view.screen === "left" || view.screen === "ended" || view.screen === "kicked") && (
          <SummaryScreen
            view={view}
            busy={busy}
            canRejoin={canRejoin}
            onRejoin={() => void onRejoin()}
            winsRank={winsRank}
          />
        )}
      </PlayerShell>

      {/* ⋯ menu */}
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-2xl px-5 pb-8">
          <SheetHeader className="px-0">
            <SheetTitle className="text-xl font-bold">Options</SheetTitle>
            <SheetDescription className="sr-only">Edit your level, stack with friends or leave the session</SheetDescription>
          </SheetHeader>
          <Button onClick={openLevel} variant="outline" className={cn(bigButton, "border-2")}>
            Edit my level
          </Button>
          {view.stacksEnabled && (
            <Button asChild variant="outline" className={cn(bigButton, "border-2")}>
              <Link href={`/s/${sessionId}/stack`}>Stack with friends</Link>
            </Button>
          )}
          {view.courtTags.length > 0 && (
            <Button
              onClick={() => {
                setMenuOpen(false);
                setPrefOpen(true);
              }}
              variant="outline"
              className={cn(bigButton, "border-2")}
            >
              Court preference{view.courtTagPref ? ` · ${view.courtTagPref}` : ""}
            </Button>
          )}
          <Button
            onClick={() => {
              setMenuOpen(false);
              setLeaveOpen(true);
            }}
            variant="outline"
            className={cn(bigButton, "border-2 border-danger text-danger")}
          >
            Leave session
          </Button>
        </SheetContent>
      </Sheet>

      {/* Report score */}
      {view.myMatch && (
        <ScoreSheet
          open={scoreOpen}
          onOpenChange={setScoreOpen}
          myTeam={view.myMatch.myTeam}
          teammates={view.myMatch.teammates}
          opponents={view.myMatch.opponents}
          busy={busy}
          onSubmit={(ours, theirs) => void onReportScore(ours, theirs)}
        />
      )}

      {/* Court preference (F18) */}
      <Sheet open={prefOpen} onOpenChange={setPrefOpen}>
        <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-2xl px-5 pb-8">
          <SheetHeader className="px-0">
            <SheetTitle className="text-xl font-bold">Court preference</SheetTitle>
            <SheetDescription className="text-base text-muted-foreground">
              We&apos;ll call you to courts with this tag.
            </SheetDescription>
          </SheetHeader>
          <div role="radiogroup" aria-label="Court preference" className="flex flex-col gap-2">
            {[null, ...view.courtTags].map((tag) => {
              const selected = (view.courtTagPref ?? null) === tag;
              return (
                <Button
                  key={tag ?? "any"}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => void onCourtPref(tag)}
                  disabled={busy}
                  variant="outline"
                  className={cn(bigButton, "justify-between border-2 px-6", selected && "border-court bg-court text-line hover:bg-court-2 hover:text-line")}
                >
                  <span>{tag ?? "Any court"}</span>
                  {selected && <Check aria-hidden className="size-5" />}
                </Button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>

      {/* Edit my level */}
      <Sheet open={levelOpen} onOpenChange={setLevelOpen}>
        <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-2xl px-5 pb-8">
          <SheetHeader className="px-0">
            <SheetTitle className="text-xl font-bold">Edit my level</SheetTitle>
            <SheetDescription className="text-base text-muted-foreground">
              The organizer sees that you changed it.
            </SheetDescription>
          </SheetHeader>
          <RatingInput mode={view.ratingMode} value={rating} onChange={setRating} />
          <Button onClick={() => void saveLevel()} disabled={busy} className={ballButton}>
            Save
          </Button>
        </SheetContent>
      </Sheet>

      {/* Leave confirmation */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent className="p-6">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Leave {view.sessionName}?</DialogTitle>
            <DialogDescription className="text-base text-foreground">
              You&apos;ll go to the back of the line if you rejoin.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col gap-3 sm:flex-col">
            <Button
              onClick={() => {
                setLeaveOpen(false);
                void setStatus("left");
              }}
              disabled={busy}
              className={cn(bigButton, "bg-danger text-line hover:bg-danger/85")}
            >
              Leave session
            </Button>
            <Button onClick={() => setLeaveOpen(false)} variant="outline" className={cn(bigButton, "border-2")}>
              Stay in line
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
