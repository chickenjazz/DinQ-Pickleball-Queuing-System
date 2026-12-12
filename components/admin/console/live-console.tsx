"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  ArrowLeft,
  MoreHorizontal,
  Pause,
  Play,
  Power,
  QrCode,
  ScrollText,
  Settings,
  Tablet,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { createAdminApi } from "@/lib/admin/api";
import {
  describeRequest,
  deriveConsoleView,
  type ConsolePlayer,
  type CourtView,
  type DisputeView,
  type QueueEntry,
  type StackRequestView,
} from "@/lib/admin/console-view";
import { loadConsole, setSessionStatus, staffRpc } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import { PRESET_LABELS } from "@/lib/admin/setup";
import type { ConsoleData, PlayerStatus } from "@/lib/admin/types";
import { useSessionChannel } from "@/lib/realtime/useSessionChannel";

import { useStaff } from "../admin-gate";
import { Menu, MenuItem } from "../menu";
import { StatusBadge } from "../status-badge";
import { ClaimCodeDialog } from "./claim-code";
import { ConfirmDialog, type ConfirmRequest } from "./confirm-dialog";
import { CourtCard, type CourtActions } from "./court-card";
import { DisputesTray, PendingScoresTray } from "./disputes-tray";
import { EndMatchDialog } from "./end-match-dialog";
import { FillDialog } from "./fill-dialog";
import { QrDialog } from "./qr-dialog";
import { QueuePanel, type QueueActions } from "./queue-panel";
import { RequestsTray } from "./requests-tray";
import { SettingsSheet } from "./settings-sheet";
import { SubstituteDialog } from "./substitute-dialog";
import { WalkInDialog } from "./walk-in-dialog";

const TICK_MS = 15_000;
type Draft = (string | null)[];
const EMPTY_DRAFT: Draft = [null, null, null, null];

/** Live console (DESIGN §4.2): courts left, queue right, tablet landscape. */
export function LiveConsole({ sessionId }: { sessionId: string }) {
  const { sb } = useStaff();
  const router = useRouter();
  const api = useMemo(() => createAdminApi(), []);
  const [data, setData] = useState<ConsoleData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [dragging, setDragging] = useState<ConsolePlayer | null>(null);

  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [fillCourt, setFillCourt] = useState<{ id: string; label: string } | null>(null);
  const [subCourt, setSubCourt] = useState<CourtView | null>(null);
  const [endCourt, setEndCourt] = useState<{ court: CourtView; mode: "score" | "none" } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [claim, setClaim] = useState<{ name: string; code: string } | null>(null);

  // --- Data ------------------------------------------------------------------
  const loadSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const d = await loadConsole(sb, sessionId);
      if (seq !== loadSeq.current) return d; // a newer load is in flight
      setData(d);
      setLoadError(null);
      setNow(Date.now());
      return d;
    } catch (e) {
      if (seq === loadSeq.current) setLoadError(errorMessage(e));
      return null;
    }
  }, [sb, sessionId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const { status: channel } = useSessionChannel(sessionId, { onChange: () => void reload() });

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const live = data?.session.status === "live";
  // Tick loop: expire_calls + auto-fill while the console is open (backup: Vercel Cron).
  useEffect(() => {
    if (!live) return;
    const run = () => api.tick(sessionId).catch(() => undefined);
    void run();
    const t = setInterval(run, TICK_MS);
    return () => clearInterval(t);
  }, [api, live, sessionId]);

  const view = useMemo(() => (data ? deriveConsoleView(data, now) : null), [data, now]);

  useEffect(() => {
    if (data?.session.status === "ended") router.replace(`/admin/sessions/${sessionId}/audit`);
  }, [data?.session.status, router, sessionId]);

  // --- Helpers -----------------------------------------------------------------
  const autoFill = useCallback(async () => {
    if (data?.session.status !== "live") return;
    try {
      const res = await api.fill(sessionId);
      if (res.filled.length) toast.success(`Called ${res.filled.length} court${res.filled.length > 1 ? "s" : ""}`);
    } catch (e) {
      toast.warning(`Auto-fill didn't run: ${errorMessage(e)}`);
    }
  }, [api, data?.session.status, sessionId]);

  /** Run an action, then (optionally) POST /fill for freed courts, then refetch. */
  const run = useCallback(
    async (fn: () => Promise<unknown>, opts: { success?: string; fill?: boolean } = {}) => {
      setBusy(true);
      try {
        await fn();
        if (opts.success) toast.success(opts.success);
        if (opts.fill) await autoFill();
      } catch (e) {
        toast.error(errorMessage(e));
      } finally {
        setBusy(false);
        void reload();
      }
    },
    [autoFill, reload],
  );

  // Drafts only keep players who are still free to assign, on courts still empty.
  const players = useMemo(() => new Map(view?.assignable.map((p) => [p.id, p]) ?? []), [view]);
  const draftFor = (courtId: string): (ConsolePlayer | null)[] =>
    (drafts[courtId] ?? EMPTY_DRAFT).map((id) => (id ? (players.get(id) ?? null) : null));

  const placeOnCourt = useCallback((courtId: string, playerId: string, slot?: number) => {
    setDrafts((prev) => {
      const next: Record<string, Draft> = {};
      for (const [k, v] of Object.entries(prev)) next[k] = v.map((x) => (x === playerId ? null : x));
      const d = [...(next[courtId] ?? EMPTY_DRAFT)];
      const at = slot ?? d.findIndex((x) => x === null);
      if (at < 0) {
        toast.warning("That court already has 4 players");
        return prev;
      }
      d[at] = playerId;
      next[courtId] = d;
      return next;
    });
  }, []);

  // --- Actions -------------------------------------------------------------------
  const courtActions: CourtActions = {
    fill: (c) => setFillCourt({ id: c.courtId, label: c.label }),
    assign: (courtId) => {
      const d = draftFor(courtId);
      if (d.some((p) => !p)) return;
      const ids = d.map((p) => p!.id);
      void run(
        async () => {
          await api.assign(sessionId, courtId, [ids[0], ids[1]], [ids[2], ids[3]]);
          setDrafts((prev) => ({ ...prev, [courtId]: EMPTY_DRAFT }));
        },
        { success: "Court called" },
      );
    },
    clearDraft: (courtId) => setDrafts((prev) => ({ ...prev, [courtId]: EMPTY_DRAFT })),
    clearSlot: (courtId, slot) =>
      setDrafts((prev) => {
        const d = [...(prev[courtId] ?? EMPTY_DRAFT)];
        d[slot] = null;
        return { ...prev, [courtId]: d };
      }),
    endMatch: (c, mode) => setEndCourt({ court: c, mode }),
    substitute: (c) => setSubCourt(c),
    checkIn: (matchId, p) => void run(() => staffRpc.checkIn(sb, matchId, p.id), { success: `${p.name} checked in` }),
    checkInAll: (c) =>
      void run(() => staffRpc.checkInAll(sb, c.match!.id), { success: `${c.label}: everyone checked in` }),
    confirmScore: (c) =>
      void run(() => staffRpc.confirmScore(sb, c.lastScore!.matchId), {
        success: `${c.label}: ${c.lastScore!.a}–${c.lastScore!.b} confirmed`,
      }),
  };

  const setStatus = (p: ConsolePlayer, status: PlayerStatus, success: string) =>
    run(() => staffRpc.setPlayerStatus(sb, sessionId, p.id, status), { success });

  const queueActions: QueueActions = {
    addWalkIn: () => setWalkInOpen(true),
    putOnCourt: (courtId, p) => placeOnCourt(courtId, p.id),
    sendOnBreak: (p) => void setStatus(p, "break", `${p.name} is on break`),
    returnToQueue: (p) => void setStatus(p, "ready", `${p.name} is back in the queue`),
    markLeft: (p) => void setStatus(p, "left", `${p.name} has left`),
    kick: (p) =>
      setConfirm({
        title: `Kick ${p.name}?`,
        body: "They leave the session and can't rejoin it.",
        confirmLabel: "Kick",
        danger: true,
        onConfirm: () => run(() => staffRpc.kick(sb, sessionId, p.id), { success: `${p.name} was removed`, fill: true }),
      }),
    showClaimCode: (p) => p.claimCode && setClaim({ name: p.name, code: p.claimCode }),
    disbandStack: (e: QueueEntry) =>
      setConfirm({
        title: e.kind === "pair" ? `Unstack ${e.players.map((p) => p.name).join(" + ")}?` : "Disband this stack?",
        body:
          e.kind === "pair"
            ? "Both go back in the queue as solo players."
            : "Everyone goes back in the queue with their own wait.",
        confirmLabel: "Disband",
        danger: true,
        onConfirm: () => run(() => staffRpc.disbandStack(sb, e.stackId!), { success: "Stack disbanded" }),
      }),
  };

  const requestActions = {
    approve: (r: StackRequestView) =>
      void run(() => staffRpc.approveStack(sb, r.id), {
        success: r.kind === "pair" ? `${r.names.join(" + ")} approved` : "Stack approved",
      }),
    decline: (r: StackRequestView) =>
      setConfirm({
        title: "Decline this request?",
        body: describeRequest(r),
        confirmLabel: "Decline",
        danger: true,
        onConfirm: () => run(() => staffRpc.declineStack(sb, r.id), { success: "Request declined" }),
      }),
  };

  const confirmPending = (d: DisputeView) =>
    run(() => staffRpc.confirmScore(sb, d.matchId), { success: `${d.courtLabel}: ${d.scoreA}–${d.scoreB} confirmed` });

  const disputeActions = {
    resolve: (d: DisputeView, a: number, b: number) =>
      run(() => staffRpc.resolveDispute(sb, d.matchId, a, b), { success: `Score set to ${a}–${b}` }),
    void: (d: DisputeView) =>
      setConfirm({
        title: `Void the ${d.courtLabel} result?`,
        body: "The match won't count for anyone's stats. Players and courts aren't affected.",
        confirmLabel: "Void result",
        danger: true,
        onConfirm: () => run(() => staffRpc.voidMatch(sb, d.matchId), { success: "Result voided" }),
      }),
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const onDragStart = (e: DragStartEvent) => setDragging((e.active.data.current?.player as ConsolePlayer) ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const over = e.over?.data.current as { courtId?: string; slot?: number } | undefined;
    if (over?.courtId != null) placeOnCourt(over.courtId, String(e.active.id), over.slot);
  };

  // --- Render ---------------------------------------------------------------------
  if (!data || !view) {
    return loadError ? (
      <div role="alert" className="mx-auto mt-10 max-w-md rounded-xl border bg-card p-6">
        <p className="text-lg font-semibold">Couldn&apos;t load this session</p>
        <p className="mt-1 text-muted-foreground">{loadError}</p>
        <div className="mt-4 flex gap-3">
          <button className="h-12 rounded-full bg-court px-5 font-semibold text-line" onClick={() => void reload()}>
            Retry
          </button>
          <Link href="/admin" className="inline-flex h-12 items-center rounded-full border px-5">
            Sessions
          </Link>
        </div>
      </div>
    ) : (
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]" aria-label="Loading console">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-56 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  const { session } = data;
  const paused = session.status === "paused";
  const emptyCourts = view.courts.filter((c) => c.state === "empty").map((c) => ({ id: c.courtId, label: c.label }));
  const queuePosition = (playerId: string) => view.queue.find((q) => q.players.some((p) => p.id === playerId))?.position ?? null;

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
      {channel !== "live" ? (
        <div
          role="status"
          className="sticky top-0 z-30 -mx-4 -mt-4 mb-3 bg-warn px-4 py-2 text-center font-semibold text-ink"
        >
          Reconnecting… changes may be a few seconds late.
        </div>
      ) : null}

      <header className="mb-4 flex flex-wrap items-center gap-2">
        <Link href="/admin" aria-label="Sessions" className="-ml-2 grid size-11 place-items-center rounded-full hover:bg-muted">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="mr-1 text-2xl font-bold">{session.name || "Session"}</h1>
        {paused ? <StatusBadge status={session.status} /> : null}
        <span className="ml-1 text-base text-muted-foreground">
          {PRESET_LABELS[session.preset as "fair"]?.label ?? session.preset}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <HeaderButton onClick={() => setQrOpen(true)} icon={<QrCode className="size-5" />}>
            Join QR
          </HeaderButton>
          {paused ? (
            <HeaderButton
              disabled={busy}
              icon={<Play className="size-5" />}
              onClick={() =>
                run(async () => {
                  await setSessionStatus(sb, sessionId, "live");
                  setData((d) => (d ? { ...d, session: { ...d.session, status: "live" } } : d));
                }, { success: "Session resumed", fill: true })
              }
            >
              Resume
            </HeaderButton>
          ) : (
            <HeaderButton
              disabled={busy}
              icon={<Pause className="size-5" />}
              onClick={() => run(() => setSessionStatus(sb, sessionId, "paused"), { success: "Session paused" })}
            >
              Pause
            </HeaderButton>
          )}
          <HeaderButton
            disabled={busy}
            icon={<Undo2 className="size-5" />}
            onClick={() => run(() => staffRpc.undoLast(sb, sessionId), { success: "Last call undone", fill: true })}
          >
            Undo call
          </HeaderButton>
          <HeaderButton onClick={() => setSettingsOpen(true)} icon={<Settings className="size-5" />}>
            Settings
          </HeaderButton>
          <Menu
            label="More"
            trigger={
              <button className="grid size-12 place-items-center rounded-full border" aria-label="More">
                <MoreHorizontal className="size-5" />
              </button>
            }
          >
            <MenuItem onSelect={() => router.push(`/admin/sessions/${sessionId}/kiosk`)}>
              <Tablet aria-hidden className="size-4" /> Kiosk mode
            </MenuItem>
            <MenuItem onSelect={() => router.push(`/admin/sessions/${sessionId}/audit`)}>
              <ScrollText aria-hidden className="size-4" /> Audit log
            </MenuItem>
            <MenuItem
              danger
              disabled={busy}
              onSelect={() =>
                setConfirm({
                  title: `End ${session.name || "this session"}?`,
                  body: "Courts stop filling and players see their session summary. This can't be undone.",
                  confirmLabel: "End session",
                  danger: true,
                  onConfirm: () => run(() => setSessionStatus(sb, sessionId, "ended"), { success: "Session ended" }),
                })
              }
            >
              <Power aria-hidden className="size-4" /> End session…
            </MenuItem>
          </Menu>
        </div>
      </header>

      {paused ? (
        <p className="mb-3 rounded-lg bg-muted px-4 py-2 font-medium" role="status">
          Paused. Courts won&apos;t fill until you resume. Players still see the queue.
        </p>
      ) : null}

      {!view.autoFill && !paused ? (
        <p
          className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-ball bg-ball/15 px-4 py-2 font-medium"
          role="status"
          data-testid="auto-fill-off"
        >
          Auto-fill is off. Fill each court yourself.
          <button className="ml-auto text-sm underline" onClick={() => setSettingsOpen(true)}>
            Change
          </button>
        </p>
      ) : null}

      <DisputesTray
        disputes={view.disputes}
        busy={busy}
        onResolve={disputeActions.resolve}
        onVoid={disputeActions.void}
      />
      <PendingScoresTray scores={view.pendingScores} busy={busy} onConfirm={(d) => void confirmPending(d)} />

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section aria-label="Courts" className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {view.courts.length === 0 ? (
            <p className="rounded-xl border bg-card p-6">
              No active courts. <Link href={`/admin/sessions/${sessionId}/setup`} className="underline">Set up courts</Link>
            </p>
          ) : (
            view.courts.map((c) => (
              <CourtCard
                key={c.courtId}
                court={c}
                draft={draftFor(c.courtId)}
                actions={courtActions}
                paused={paused}
                busy={busy}
                autoFillOff={!view.autoFill}
              />
            ))
          )}
        </section>
        <div className="flex flex-col lg:sticky lg:top-4 lg:h-[calc(100dvh-10rem)] lg:self-start">
          <RequestsTray
            requests={view.requests}
            busy={busy}
            onApprove={requestActions.approve}
            onDecline={requestActions.decline}
          />
          <QueuePanel view={view} emptyCourts={emptyCourts} actions={queueActions} />
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <div className="rounded-lg bg-court px-3 py-2 font-semibold text-line shadow-xl">{dragging.name}</div>
        ) : null}
      </DragOverlay>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      <FillDialog
        court={fillCourt}
        sessionId={sessionId}
        api={api}
        onClose={() => setFillCourt(null)}
        onFilled={(msg) => {
          toast.success(msg);
          void reload();
        }}
      />
      <EndMatchDialog
        court={endCourt?.court ?? null}
        mode={endCourt?.mode ?? "score"}
        onClose={() => setEndCourt(null)}
        onEnd={async (c, score) => {
          // Errors surface inside the dialog; success frees the court and refills.
          await staffRpc.endMatch(sb, c.match!.id, score?.a, score?.b);
          toast.success(score ? `${c.label}: ${score.a}–${score.b}` : `${c.label} is free`);
          void autoFill().finally(() => void reload());
        }}
      />
      <SettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} data={data} sb={sb} onSaved={() => void reload()} />
      <SubstituteDialog
        court={subCourt}
        candidates={view.assignable}
        onClose={() => setSubCourt(null)}
        onSubmit={(out, inPlayer, outStatus) =>
          run(() => staffRpc.substitute(sb, subCourt!.match!.id, out, inPlayer ?? undefined, outStatus), {
            success: "Substituted",
          })
        }
      />
      <WalkInDialog
        open={walkInOpen}
        onOpenChange={setWalkInOpen}
        onAdd={async (name, rating) => {
          const res = await staffRpc.addWalkIn(sb, sessionId, name, rating);
          const d = await reload();
          const pos = d ? (deriveConsoleView(d, Date.now()).queue.find((q) => q.players.some((p) => p.id === res.playerId))?.position ?? null) : queuePosition(res.playerId);
          return { claimCode: res.claimCode, position: pos };
        }}
      />
      <QrDialog open={qrOpen} onClose={() => setQrOpen(false)} sessionId={sessionId} api={api} />
      <ClaimCodeDialog player={claim} onClose={() => setClaim(null)} />
    </DndContext>
  );
}

function HeaderButton({
  children,
  onClick,
  disabled,
  icon,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 items-center gap-2 rounded-full border px-4 font-medium disabled:opacity-50"
    >
      {icon}
      {children}
    </button>
  );
}
