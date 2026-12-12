"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { setCourtTag, updateSessionSettings, type Sb } from "@/lib/admin/data";
import { errorMessage } from "@/lib/admin/format";
import { formFromSession, selectPreset, setWeight, weightsFor, type SessionForm } from "@/lib/admin/setup";
import type { ConsoleData, MatchingPreset } from "@/lib/admin/types";

import { CourtTagInput, PresetPicker, Segmented, Toggle, WeightsEditor } from "../controls";

/**
 * Live "Settings" sheet: every change is written straight away (no Save),
 * and the console refetches.
 */
export function SettingsSheet({
  open,
  onOpenChange,
  data,
  sb,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: ConsoleData;
  sb: Sb;
  onSaved: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetTitle className="px-4 pt-4 text-xl font-bold">Session settings</SheetTitle>
        <SheetDescription className="px-4 text-sm">Changes apply immediately.</SheetDescription>
        {open ? <Body data={data} sb={sb} onSaved={onSaved} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ data, sb, onSaved }: { data: ConsoleData; sb: Sb; onSaved: () => void }) {
  const { session } = data;
  const [form, setForm] = useState<SessionForm>(() => formFromSession(session, data.courts, data.sessionCourts));
  const [saving, setSaving] = useState(false);
  const sc = new Map(data.sessionCourts.map((s) => [s.court_id, s]));
  const courts = data.courts.filter((c) => c.active && (sc.get(c.id)?.active ?? true));

  async function save(cols: Record<string, unknown>, label: string) {
    setSaving(true);
    try {
      const { autoFillDropped } = await updateSessionSettings(sb, session.id, cols);
      if (autoFillDropped) toast.warning("Auto-fill setting isn't available on this server yet");
      else toast.success(label);
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function apply<K extends keyof SessionForm>(k: K, v: SessionForm[K], cols: Record<string, unknown>, label: string) {
    setForm((f) => ({ ...f, [k]: v }));
    void save(cols, label);
  }

  function choosePreset(p: MatchingPreset) {
    const next = selectPreset(form, p);
    setForm(next);
    void save({ preset: next.preset, weights: weightsFor(next.preset, next.weights) }, "Preset updated");
  }

  return (
    <div className="flex flex-col gap-6 p-4" aria-busy={saving}>
      <Group title="Courts">
        <Toggle
          label="Auto-fill courts"
          hint="Off: every court waits for you to Fill / Accept. Replacements still fill."
          checked={form.autoFill}
          onChange={(v) => apply("autoFill", v, { auto_fill: v }, v ? "Auto-fill on" : "Auto-fill off")}
        />
        <div className="flex flex-col gap-2">
          {courts.map((c) => (
            <CourtTagInput
              key={c.id}
              label={c.label}
              value={form.courtTags[c.id] ?? ""}
              onChange={(v) => setForm((f) => ({ ...f, courtTags: { ...f.courtTags, [c.id]: v } }))}
              onCommit={async (v) => {
                const prev = (sc.get(c.id)?.tag ?? c.default_tag ?? "").trim();
                if (v.trim() === prev) return;
                try {
                  await setCourtTag(sb, session.id, c.id, v);
                  toast.success(v.trim() ? `${c.label}: ${v.trim()}` : `${c.label}: tag cleared`);
                  onSaved();
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }}
            />
          ))}
        </div>
      </Group>

      <Group title="Matching preset">
        <PresetPicker compact value={form.preset} onChange={choosePreset} />
        {form.preset === "custom" ? (
          <WeightsEditor
            weights={form.weights}
            onChange={(k, v) => setForm((f) => setWeight(f, k, v))}
            onCommit={(k, v) => {
              const next = setWeight(form, k, v);
              void save({ preset: "custom", weights: weightsFor("custom", next.weights) }, "Weights updated");
            }}
          />
        ) : null}
      </Group>

      <Group title="Stacks">
        <Toggle
          label="Allow stacks (play with friends)"
          checked={form.stacksEnabled}
          onChange={(v) => apply("stacksEnabled", v, { stacks_enabled: v }, v ? "Stacks on" : "Stacks off")}
        />
        <Toggle
          label="Auto-approve pairs"
          checked={form.autoApprovePairs}
          disabled={!form.stacksEnabled}
          onChange={(v) => apply("autoApprovePairs", v, { auto_approve_pairs: v }, v ? "Pairs auto-approved" : "Pairs need approval")}
        />
      </Group>

      <Group title="Leaderboard">
        <Segmented
          label="Leaderboard visibility"
          value={form.leaderboardVisibility}
          options={[
            { value: "on", label: "On" },
            { value: "staff", label: "Staff only" },
            { value: "off", label: "Off" },
          ]}
          onChange={(v) =>
            apply(
              "leaderboardVisibility",
              v as SessionForm["leaderboardVisibility"],
              { leaderboard_visibility: v },
              "Leaderboard visibility updated",
            )
          }
        />
        <Toggle
          label="TV shows leaderboard"
          checked={form.tvRotateLeaderboard}
          disabled={form.leaderboardVisibility !== "on"}
          onChange={(v) => apply("tvRotateLeaderboard", v, { tv_rotate_leaderboard: v }, v ? "TV rotates the leaderboard" : "TV shows courts only")}
        />
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">{title}</h3>
      {children}
    </section>
  );
}
