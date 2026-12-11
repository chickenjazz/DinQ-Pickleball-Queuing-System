import type { AuditRow } from "./types";

const LABELS: Record<string, string> = {
  assign: "Court assigned",
  undo: "Undo",
  end_match: "Match ended",
  end_match_early: "Match ended early",
  substitute: "Substitute",
  kick: "Kick",
  merge: "Merge players",
  add_walk_in: "Walk-in added",
  claim_walk_in: "Walk-in claimed",
  claim_failed: "Claim code failed",
  join: "Joined",
  rejoin: "Rejoined",
  set_status: "Status change",
  staff_set_status: "Status set by staff",
  staff_check_in: "Checked in by staff",
  decline_call: "Declined call",
  no_show: "No-show",
  break_timeout: "Break timed out",
  rating_change: "Rating changed",
  report_score: "Score reported",
  confirm_score: "Score confirmed",
  score_dispute: "Score disputed",
  stack_create: "Stack created",
  stack_join: "Stack joined",
  stack_leave: "Stack left",
  stack_approve: "Stack approved",
  stack_decline: "Stack declined",
  stack_disband: "Stack disbanded",
};

type Payload = Record<string, unknown>;

/** Human-readable label + details for one audit_log row, resolving player ids to names. */
export function describeAudit(row: Pick<AuditRow, "action" | "payload">, names: Map<string, string>) {
  const p = (row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? row.payload : {}) as Payload;
  const name = (v: unknown) => (typeof v === "string" ? (names.get(v) ?? "a player") : "a player");
  const label = LABELS[row.action] ?? row.action.replace(/_/g, " ");
  let details = "";

  switch (row.action) {
    case "assign": {
      const picks = Array.isArray(p.picks) ? (p.picks as Payload[]) : [];
      const team = (t: string) =>
        picks
          .filter((x) => x.team === t)
          .map((x) => name(x.player_id))
          .join(" + ");
      details = picks.length ? `${team("A")} vs ${team("B")}` : "";
      if (p.source) details += `${details ? " · " : ""}${p.source === "manual" ? "manual" : p.source}`;
      break;
    }
    case "end_match":
      details = p.a != null && p.b != null ? `${p.a}–${p.b}` : "";
      break;
    case "substitute":
      details = `${name(p.out)} off, ${name(p.in)} on${p.out_status ? ` (${String(p.out_status)})` : ""}`;
      break;
    case "kick":
      details = name(p.player_id) + (p.replacement ? `, replaced by ${name(p.replacement)}` : "");
      break;
    case "merge":
      details = `${name(p.from)} into ${name(p.into)}`;
      break;
    case "staff_set_status":
    case "set_status":
      details = `${name(p.player_id)} → ${String(p.status ?? "")}`;
      break;
    default:
      if (typeof p.player_id === "string") details = name(p.player_id);
  }
  return { label, details };
}
