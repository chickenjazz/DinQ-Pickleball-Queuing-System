"use client";

import { ArrowLeft, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { addCourt, listCourts, loadSessionSetup, saveSession } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import {
  defaultSessionForm,
  formFromSession,
  selectPreset,
  setWeight,
  validateSessionForm,
  type SessionForm,
} from "@/lib/admin/setup";
import type { CourtRow } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

import { useStaff } from "./admin-gate";
import { CourtTagInput, PresetPicker, Section, Segmented, Toggle, WeightsEditor } from "./controls";
import { useCurrentVenue } from "./venue-picker";

/** Session setup (DESIGN §4.1). Creates a draft, or edits one; [Start session] takes it live. */
export function SessionSetup({ sessionId }: { sessionId?: string }) {
  const { sb } = useStaff();
  const { venue } = useCurrentVenue();
  const router = useRouter();
  const [venueId, setVenueId] = useState<string | null>(sessionId ? null : venue.id);
  const [courts, setCourts] = useState<CourtRow[] | null>(null);
  const [form, setForm] = useState<SessionForm | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "start" | "court" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      if (sessionId) {
        const { session, courts, sessionCourts } = await loadSessionSetup(sb, sessionId);
        setVenueId(session.venue_id);
        setCourts(courts);
        setForm(formFromSession(session, courts, sessionCourts));
        if (session.status !== "draft") setLocked(session.status);
      } else {
        const courts = await listCourts(sb, venue.id);
        setVenueId(venue.id);
        setCourts(courts);
        setForm(defaultSessionForm(courts));
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [sb, sessionId, venue.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (error && !form) {
    return (
      <div role="alert" className="rounded-xl border bg-card p-6">
        <p className="text-danger">{error}</p>
        <button className="mt-2 font-medium underline" onClick={load}>
          Retry
        </button>
      </div>
    );
  }
  if (!form || !courts || !venueId) {
    return <div className="h-96 animate-pulse rounded-xl bg-muted" aria-label="Loading" />;
  }
  if (locked) {
    return (
      <div className="rounded-xl border bg-card p-6">
        <p className="text-lg font-semibold">This session is {locked}.</p>
        <Link href={locked === "ended" ? "/admin" : `/admin/sessions/${sessionId}`} className="mt-2 inline-block underline">
          {locked === "ended" ? "Back to sessions" : "Open the live console"}
        </Link>
      </div>
    );
  }

  const set = <K extends keyof SessionForm>(k: K, v: SessionForm[K]) => setForm({ ...form, [k]: v });
  const activeCourts = courts.filter((c) => c.active);

  function toggleCourt(id: string) {
    const on = form!.activeCourtIds.includes(id);
    set(
      "activeCourtIds",
      on ? form!.activeCourtIds.filter((x) => x !== id) : activeCourts.filter((c) => c.id === id || form!.activeCourtIds.includes(c.id)).map((c) => c.id),
    );
  }

  async function onAddCourt() {
    setBusy("court");
    try {
      const c = await addCourt(sb, venueId!, courts!);
      setCourts([...courts!, c]);
      setForm({
        ...form!,
        activeCourtIds: [...form!.activeCourtIds, c.id],
        courtTags: { ...form!.courtTags, [c.id]: "" },
      });
      toast.success(`${c.label} added`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit(start: boolean) {
    const problem = validateSessionForm(form!, { starting: start });
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(start ? "start" : "save");
    try {
      const id = await saveSession(sb, { venueId: venueId!, sessionId, form: form!, courts: courts!, start });
      if (start) {
        router.push(`/admin/sessions/${id}`);
      } else {
        toast.success("Draft saved");
        if (!sessionId) router.replace(`/admin/sessions/${id}/setup`);
        setBusy(null);
      }
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(true);
      }}
      aria-label="Session setup"
    >
      <div className="flex items-center gap-3">
        <Link href="/admin" className="flex h-11 items-center gap-1 text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="size-5" /> Sessions
        </Link>
        <h1 className="text-[1.75rem] font-bold">{sessionId ? "Session setup" : "New session"}</h1>
      </div>

      <Section title="Name">
        <Input
          aria-label="Session name"
          value={form.name}
          maxLength={80}
          onChange={(e) => set("name", e.target.value)}
          className="h-12 max-w-lg text-lg"
        />
      </Section>

      <Section title="Courts" hint="Tap to turn a court on or off for this session.">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Active courts">
          {activeCourts.map((c) => {
            const on = form.activeCourtIds.includes(c.id);
            return (
              <button
                type="button"
                key={c.id}
                aria-pressed={on}
                onClick={() => toggleCourt(c.id)}
                className={cn(
                  "h-12 rounded-full border-2 px-5 text-base font-semibold transition-colors",
                  on ? "border-court bg-court text-line" : "border-border bg-card text-muted-foreground",
                )}
              >
                <span className="flex items-center gap-1.5">
                  {on ? <Check aria-hidden className="size-4" /> : null}
                  {c.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={onAddCourt}
            disabled={busy === "court"}
            className="h-12 rounded-full border-2 border-dashed px-5 font-medium disabled:opacity-60"
          >
            + Add court
          </button>
        </div>
        {form.activeCourtIds.length > 0 ? (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label="Court tags">
            {activeCourts
              .filter((c) => form.activeCourtIds.includes(c.id))
              .map((c) => (
                <CourtTagInput
                  key={c.id}
                  label={c.label}
                  value={form.courtTags[c.id] ?? ""}
                  onChange={(v) => set("courtTags", { ...form.courtTags, [c.id]: v })}
                />
              ))}
          </div>
        ) : null}
        <div className="mt-2">
          <Toggle
            label="Auto-fill courts"
            hint="Free courts call the next players on their own. Off: you approve every court."
            checked={form.autoFill}
            onChange={(v) => set("autoFill", v)}
          />
        </div>
      </Section>

      <Section title="Matching preset">
        <PresetPicker value={form.preset} onChange={(p) => setForm(selectPreset(form, p))} />
        {form.preset === "custom" ? (
          <WeightsEditor weights={form.weights} onChange={(k, v) => setForm(setWeight(form, k, v))} />
        ) : null}
      </Section>

      <div className="grid gap-6 md:grid-cols-2">
        <Section title="Check-in time" hint="Walk-ins get 1.5× this.">
          <div className="flex items-center gap-2">
            <Input
              type="number"
              aria-label="Check-in seconds"
              min={30}
              max={600}
              step={15}
              value={form.checkinSeconds}
              onChange={(e) => set("checkinSeconds", Number(e.target.value))}
              className="h-12 w-28 text-lg tabular"
            />
            <span className="text-muted-foreground">seconds</span>
          </div>
        </Section>

        <Section title="Break timeout" hint="Players on break this long get “Still here?”.">
          <Segmented
            label="Break timeout"
            value={form.breakTimeoutMinutes == null ? "off" : String(form.breakTimeoutMinutes)}
            options={[
              { value: "45", label: "45 min" },
              { value: "off", label: "Off" },
            ]}
            onChange={(v) => set("breakTimeoutMinutes", v === "off" ? null : Number(v))}
          />
        </Section>

        <Section title="Stacks">
          <div className="flex flex-col gap-3">
            <Toggle label="Allow stacks (play with friends)" checked={form.stacksEnabled} onChange={(v) => set("stacksEnabled", v)} />
            <Toggle
              label="Auto-approve pairs"
              checked={form.autoApprovePairs}
              disabled={!form.stacksEnabled}
              onChange={(v) => set("autoApprovePairs", v)}
            />
          </div>
        </Section>

        <Section title="Leaderboard">
          <div className="flex flex-col gap-3">
            <Segmented
              label="Leaderboard visibility"
              value={form.leaderboardVisibility}
              options={[
                { value: "on", label: "On" },
                { value: "staff", label: "Staff only" },
                { value: "off", label: "Off" },
              ]}
              onChange={(v) => set("leaderboardVisibility", v as SessionForm["leaderboardVisibility"])}
            />
            <Toggle
              label="TV shows leaderboard"
              checked={form.tvRotateLeaderboard}
              disabled={form.leaderboardVisibility !== "on"}
              onChange={(v) => set("tvRotateLeaderboard", v)}
            />
          </div>
        </Section>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg bg-danger/10 p-3 font-medium text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3 border-t pt-4">
        <button
          type="button"
          onClick={() => submit(false)}
          disabled={!!busy}
          className="h-12 rounded-full border px-6 text-base font-semibold disabled:opacity-60"
        >
          {busy === "save" ? "Saving…" : "Save draft"}
        </button>
        <button
          type="submit"
          disabled={!!busy}
          className="h-12 rounded-full bg-ball px-8 text-lg font-bold text-ink disabled:opacity-60"
        >
          {busy === "start" ? "Starting…" : "Start session"}
        </button>
      </div>
    </form>
  );
}
