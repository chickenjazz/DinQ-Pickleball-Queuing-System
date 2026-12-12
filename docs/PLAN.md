# Plan — Dinq Roadmap

> Status: Draft v0.1 · Last updated: 2026-12-11
> Related: [PRD](./PRD.md) · [Architecture](./ARCHITECTURE.md) · [Schema](./SCHEMA.md) · [Design](./DESIGN.md)

## Overview

| Phase | Theme | Outcome | Est. |
|---|---|---|---|
| 0 | Foundations | Repo, stack, DB, auth, CI running | 1 week |
| 1 | MVP open play | A real session runs end-to-end with fair rotation | 2–3 weeks |
| 2 | Smart matching | Skill, variety, stacks, scores, no-shows | 2–3 weeks |
| 3 | Identity and stats | Claimed profiles, ratings, history | 2 weeks |
| 4 | Scale | PWA push, multi-venue, analytics | ongoing |

---

## Phase 0: Foundations
**Tasks**
- [ ] Scaffold Next.js (App Router, TS, ESLint, Tailwind, shadcn/ui).
- [ ] Set up the Supabase CLI and a local stack. Write the `supabase/migrations/0001_init.sql` migration from [SCHEMA](./SCHEMA.md) §1–4.
- [ ] Add RLS policies and helper functions (SCHEMA §5–6).
- [ ] Create the `lib/supabase/{client,server,admin}.ts` clients with `@supabase/ssr`.
- [ ] Enable anonymous sign-ins and email magic link for staff.
- [ ] Add a seed script (SCHEMA §9).
- [ ] Set up CI with lint, typecheck, Vitest and migration checks.
- [ ] Deploy Vercel + Supabase staging.

**Done when:** `supabase start && npm run dev` works locally, the seed loads, and CI is green on a PR.

## Phase 1: MVP open play
**Tasks**
- [ ] `join_session`, `set_my_status`, `update_my_rating`, `decline_call`, `assign_court`, `check_in`, `staff_end_match`, `staff_substitute`, `staff_set_player_status`, `staff_undo_last`, `staff_add_walk_in`, `staff_check_in`, `claim_walk_in`, `staff_kick` and `rotate_join_token` RPCs.
- [ ] Break and leave flows: wait-credit freeze, "Can't play now", Leave session, break timeout with "Still here?", rejoin at the back of the line.
- [ ] Walk-in flow: add dialog with claim code, 📵 badges, console "call out" banner, TV walk-in callouts, claim-by-code on `/j`.
- [ ] `/watch/[id]` mobile read-only board, and the "Just watching" link.
- [ ] `/j/[token]`: anonymous sign-in plus the join form (DESIGN §3.1).
- [ ] `/s/[id]`: queue view, court call and on-court view (DESIGN §3.2–3.4, with "End" handled by the organizer in the MVP).
- [ ] `lib/matchmaking`: anchor + window + **Fair** scoring (wait, sit-out, light partner penalty), with unit tests.
- [ ] `/api/sessions/[id]/assign` with an advisory lock, and auto-fill triggers.
- [ ] Realtime hook `useSessionChannel` with a reconnect banner.
- [ ] `/admin`: session setup. `/admin/sessions/[id]`: live console with Fill, End, Undo, Pause, Walk-in, Kick, and drag-to-assign.
- [ ] `/display/[id]`: TV board with the join QR.
- [ ] Check-in timer plus `expire_calls` (organizer client loop plus cron).
- [ ] Audit log writes.

**Acceptance**
- Simulated 2-hour sessions at **8, 10 and 12 players per court** on 2, 4 and 6 courts (Fair preset): the games-played spread is ≤ 1 for players present the whole session, nobody is passed over twice in a row, and median wait is ≤ 1.2× the theoretical minimum (see PRD §9).
- Two simultaneous "Fill" clicks never double-book a player (concurrency test).
- Refreshing or reopening a phone returns the same player and queue spot.
- A walk-in added by the organizer can be called, checked in and scored with no phone. Claiming with their code keeps their queue spot and games played.
- A real-device test at a venue with 8 or more people.

## Phase 2: Smart matching
**Tasks**
- [ ] Full scoring function and presets (ARCHITECTURE §5.2–5.3). Custom sliders in setup.
- [ ] Simulator `sim.ts` plus a CI metrics check.
- [ ] Stacks: `create_stack(kind)`, `join_stack`, `leave_stack`/Unstack, `staff_approve_stack`/`staff_decline_stack`/`staff_disband_stack`.
  - Stack of 4: plays at its latest member's turn, the others are held, one game only.
  - Stack of 2: persistent until unstacked, always on the same team.
  - Engine works on units (solo / pair / group). Organizer requests tray, and settings for stacks on/off and auto-approve pairs.
- [ ] Kiosk mode for self-serve walk-in adds.
- [ ] Session leaderboard: `player_match_results` and `session_leaderboard` views, `get_session_leaderboard`, 🏆 tab, watch-mode tab, TV rotation, visibility setting.
- [ ] Score report and confirm flow, with dispute handling in the console.
- [ ] No-show rules: re-queue near the front once, then send on break.
- [ ] Court tags and per-player tag preferences.
- [ ] ETA calculation from `avg_game_seconds`.
- [ ] Console "Fill preview" with an explanation and Shuffle.

**Acceptance**
- With the Balanced preset at 10 players per court, the average team-rating gap is under 0.3 in simulation, and wait p95 is no more than 1.3× that of Fair.
- With the Social preset, the repeat-partner rate is under 10% over a 2-hour session with 20 players.
- An approved stack is never placed ahead of its latest member's turn, so no solo player is ever passed over because of a stack.
- A stack of 4 dissolves after exactly one game. Cancelling a stack restores each member's original place.
- A pair is always on the same team. Unstacking returns both partners as solo players.
- The session leaderboard updates within 3 seconds of a confirmed score. Disputed, ended-early and cancelled matches never count. Hidden players never appear.

## Phase 3: Identity and stats
**Tasks**
- [ ] `/me` page: claim via email or phone OTP (`updateUser` + verify), keeping the `auth.uid`.
- [ ] Elo-lite rating on `confirm_score`, `rating_events`, and blending with the seed.
- [ ] Venue `rating_mode` setting: Internal (self-rating) or DUPR-mapped (DUPR entry, DUPR-scale display labelled "Dinq est.").
- [ ] History and the session summary card (including "You finished #2 in Most wins").
- [ ] Venue leaderboard: `venue_leaderboard_stats` materialized view plus refresh cron, week / month / all-time, Top rated and Most improved, `/leaderboard/[venueSlug]`, "Hide me from leaderboards".
- [ ] `staff_merge_players`.

**Acceptance:** a claimed player who logs in on a new phone sees their full history. Ratings converge in simulation with known true skill.

## Phase 4: Scale
- PWA manifest, service worker and web push for court calls.
- Optional: submit results to DUPR (requires DUPR API partner access).
- Multi-venue onboarding, staff invites and branding.
- Analytics dashboard (utilization, peak hours, retention).
- Kiosk mode and an optional geofence on join.

---

## Risks and mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Assignment race conditions | Double-booked players | Advisory lock per session, partial unique indexes, re-verification inside `assign_court` |
| Player clears storage or switches phone | Lost queue spot or identity | Organizer merge, "move to front", phase-3 claim |
| Spotty venue connectivity | Missed calls, stale UI | Broadcast plus row-change redundancy, reconnect refetch, the TV as a fallback, organizer can call out names |
| Self-rating inflation | Unbalanced games | Rating descriptions, organizer edit, Elo-lite in phase 3 |
| Fake or remote joins | Queue spam | Rotating hashed tokens, rate limits, kick, optional Turnstile |
| Stacks feel unfair to solo players | Complaints | Stacks queue at their latest member's turn (nobody jumps ahead), organizer approval, groups last one game, organizer can disable stacks |
| Players leave without telling anyone | Wasted calls, idle courts | No-show → back near the front → break → break timeout → left. The organizer can mark them left. |
| Walk-ins miss their call | Idle courts | TV callouts, console "call out" banner, longer check-in timer, organizer checks them in |
| Claim code guessed by someone else | Stolen queue spot | Single-use codes valid only during the live session, rate limits, audit and undo |
| Engine picks feel "random" | Distrust | Explanation in the console, deterministic tie-breaks, games-played shown to all |

## Open questions
1. Pair approval: always via the organizer, or auto-approve? (Default: organizer, with a session toggle.)
2. Break timeout default: is 45 min right for your club?
3. Branding name: "Dinq" is a placeholder.

## Decisions log
- 2026-12-11: **No player fees or billing** in-app for now.
- 2026-12-11: **Rating mode is a venue option:** Internal or DUPR-mapped. The engine always uses the internal rating, and nothing syncs to DUPR yet.
- 2026-12-11: **A stack queues at its latest member's turn.** The other members are held until then, and their original waits are restored if the stack is cancelled. No games-per-hour cap.
- 2026-12-11: **A stack of 4 lasts one game**, and a new one must be requested from the organizer. **A stack of 2 (partners)** lasts until unstacked. Both need organizer approval.
- 2026-12-11: **Players can edit their self-rating any time**, including after their first game. Changes are logged and flagged to the organizer.
- 2026-12-11: **Leaderboard:** a session board (phase 2) for everyone in the session, and a venue board (phase 3, claimed players only) for week, month and all time. Multiple categories, players can hide themselves, and the organizer controls visibility.
- 2026-12-12: **Reporting a score ends the match immediately** and frees the court. Confirmation only affects whether the result counts. It auto-confirms after 10 minutes, and disputes go to the organizer without blocking courts.
- 2026-12-12: **Auto-fill is a session setting**, on by default. Replacement calls always fill.
- 2026-12-11: **Breaks freeze wait credit.** "Can't play now" carries no penalty. The break timeout (default 45 min) turns into `left`. Rejoining after leaving goes to the back of the line.
- 2026-12-11: **No "winners stay" courts.**
- 2026-12-11: **Walk-ins are added by the organizer** (and by kiosk in phase 2). They get a claim code to link a phone later. Anyone can view the board in watch mode.
- 2026-12-12: **The join QR lasts the whole session.** Rotating every 10 minutes didn't stop much (joining already needs a live session, and the organizer can kick) but it broke printed codes. Staff can replace a leaked code; the old one dies at once.
- 2026-12-12: **UX pass.** Teams are shown on either side of a net in sky and rose everywhere. Icons replace emoji. Nothing flashes. The organizer gets Enter score on the card, Check in all, check-in chips with a count, and one-tap Confirm for reported scores. The score pad takes three taps.

## Definition of done (every phase)
- Unit tests for engine and RPC logic. Playwright E2E for the join → play → score loop.
- RLS verified with role-based tests (anonymous player, other player, staff, display).
- Docs in `docs/` updated when the schema or behaviour changes.
