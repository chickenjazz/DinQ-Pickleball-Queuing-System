# Schema — Dinq (Supabase Postgres)

> Status: Draft v0.1 · Last updated: 2026-12-11
> Every table has `id uuid primary key default gen_random_uuid()` and `created_at timestamptz default now()` unless noted otherwise.

## 1. Enums

```sql
create type session_status as enum ('draft', 'live', 'paused', 'ended');
create type player_status  as enum ('ready', 'called', 'on_court', 'break', 'left');
create type match_status   as enum ('called', 'in_progress', 'completed', 'cancelled', 'disputed');
create type stack_kind     as enum ('group', 'pair');          -- group = 4 players, one game; pair = 2 players, until unstacked
create type stack_status   as enum ('forming', 'pending_approval', 'active', 'playing', 'completed', 'cancelled', 'declined');
create type staff_role     as enum ('owner', 'organizer');
create type matching_preset as enum ('fair', 'balanced', 'social', 'custom');
create type rating_mode    as enum ('internal', 'dupr');
```

## 2. Entity overview

```mermaid
erDiagram
  venues ||--o{ courts : has
  venues ||--o{ venue_staff : has
  venues ||--o{ sessions : hosts
  sessions ||--o{ session_join_tokens : issues
  sessions ||--o{ session_courts : uses
  sessions ||--o{ session_players : has
  sessions ||--o{ matches : has
  sessions ||--o{ stacks : has
  players ||--o{ session_players : joins
  stacks ||--o{ stack_members : has
  matches ||--|{ match_players : has
  players ||--o{ match_players : plays
  players ||--o{ rating_events : has
  sessions ||--o{ audit_log : logs
```

## 3. Tables

### venues
| column | type | notes |
|---|---|---|
| name | text not null | |
| slug | text unique | |
| timezone | text not null default 'UTC' | |
| rating_mode | rating_mode default 'internal' | `internal` = self-rating + Elo-lite. `dupr` = DUPR-seeded, shown on the DUPR scale. |
| settings | jsonb default '{}' | branding, default preset, check-in seconds |
| venue_leaderboard_visibility | text default 'on' check in ('on','off','staff') | phase 3 |

### venue_staff
| column | type | notes |
|---|---|---|
| venue_id | uuid fk → venues | |
| user_id | uuid fk → auth.users | a staff member uses a non-anonymous login |
| role | staff_role | |
| | | unique (venue_id, user_id) |

### courts
| column | type | notes |
|---|---|---|
| venue_id | uuid fk → venues | |
| label | text not null | "Court 1" |
| sort_order | int | |
| default_tag | text null | e.g. `beginner`, `competitive` |
| active | bool default true | |

### sessions
| column | type | notes |
|---|---|---|
| venue_id | uuid fk → venues | |
| name | text | "Thursday Night Open Play" |
| status | session_status default 'draft' | |
| preset | matching_preset default 'fair' | |
| weights | jsonb | resolved weights (custom or preset snapshot) |
| checkin_seconds | int default 120 | |
| stacks_enabled | bool default true | the organizer can turn stacks off |
| auto_fill | bool default true | when false, new courts start only on organizer Accept. Replacement fills still happen. |
| auto_approve_pairs | bool default false | skip organizer approval for stacks of 2 |
| leaderboard_visibility | text default 'on' check in ('on','off','staff') | session board |
| tv_rotate_leaderboard | bool default true | the TV alternates the court board and the leaderboard |
| break_timeout_minutes | int null default 45 | null = never auto-leave |
| avg_game_seconds | int default 900 | rolling, used for the ETA |
| started_at / paused_at / ended_at | timestamptz | |
| | | partial unique index: one `live`/`paused` session per venue |

### session_courts
Courts active in a session, with session-specific tags.
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| court_id | uuid fk | |
| tag | text null | overrides `courts.default_tag` |
| active | bool default true | |
| | | pk (session_id, court_id) |

### session_join_tokens
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| token_hash | text not null | sha256 of the random token. The raw token appears only in the QR. |
| expires_at | timestamptz | rotation: expiry plus a grace period |
| revoked | bool default false | |

### players
One row per person. A row is linked to an auth identity (anonymous or claimed), or not linked at all (a walk-in).
| column | type | notes |
|---|---|---|
| id | uuid pk default gen_random_uuid() | stable across a walk-in being claimed |
| auth_user_id | uuid null unique fk → auth.users | `null` for walk-ins. Set on join or claim. |
| display_name | text not null | 1–24 chars |
| self_rating | numeric(2,1) null check 2.0–5.0 | Internal mode, or the fallback in DUPR mode |
| dupr_rating | numeric(4,3) null check 2.000–8.000 | DUPR mode, self-reported |
| dupr_id | text null | optional, for a future DUPR sync |
| elo | numeric default null | internal engine rating (phase 3) |
| games_total | int default 0 | |
| is_walk_in | bool default false | |
| claim_code | text null | 4 chars, set for walk-ins. Partial unique index while not null. |
| claimed_at | timestamptz null | set when a walk-in is linked to a device, or an anonymous user is upgraded |
| merged_into | uuid null fk → players | for duplicate merges |
| hide_from_leaderboards | bool default false | opt-out. Their games still count for others' stats. |

> Check: `self_rating is not null or dupr_rating is not null`.

### session_players
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| player_id | uuid fk → players | |
| status | player_status default 'ready' | |
| wait_since | timestamptz default now() | reset when a match ends or the player returns from break (see rules) |
| games_played | int default 0 | |
| sit_outs_in_a_row | int default 0 | engine fairness input |
| break_started_at | timestamptz null | for the wait-credit freeze |
| idle_prompted_at | timestamptz null | "Still here?" sent after the break timeout |
| rating_changed_at | timestamptz null | for the organizer's "rating changed" flag |
| court_tag_pref | text null | e.g. a player only wants beginner courts |
| no_show_count | int default 0 | |
| added_by_staff | bool default false | walk-in or kiosk add |
| joined_at / left_at | timestamptz | |
| | | unique (session_id, player_id) |

**Wait-credit rules**
- Join: `wait_since = now()`.
- Match completed: `wait_since = match.ended_at`.
- Break: store `break_started_at`. On return, `wait_since += (now − break_started_at)`. This means wait time does not grow while on break, but earlier credit is kept.
- No-show (first time): `wait_since` is set to *just after the current head of the queue*, so the player is near the front. On repeat no-shows the player goes to `break`.
- Stack approved: **members' `wait_since` values are not changed.** The engine computes the stack's place in line as `max(member.wait_since)`, the latest member's turn, and the other members are held. If the stack is cancelled or declined, everyone returns at their own original `wait_since`.
- Stack of 4 plays: after the match, everyone gets `wait_since = ended_at`, and the stack becomes `completed`. Stack of 2 plays: both partners get `wait_since = ended_at`, and the pair stays `active`.
- Can't play now (declining a call): the player goes to break with no penalty, and the wait-credit freeze starts.
- Leave then rejoin: `wait_since = now()` (back of the line). `games_played` is kept.

### stacks (phase 2)
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| kind | stack_kind | `group` (4, one game) or `pair` (2, until unstacked) |
| code | text | 4-char join code, unique per live session |
| created_by | uuid fk → players | |
| status | stack_status default 'forming' | forming → pending_approval (when full) → active → playing → completed (group) or back to active (pair). Can also become cancelled or declined. |
| approved_by | uuid null | staff user |
| approved_at | timestamptz null | |
| match_id | uuid null fk → matches | the match a group played (groups get one) |
| games_played | int default 0 | |
| ended_at | timestamptz null | |

### stack_members
| column | type | notes |
|---|---|---|
| stack_id | uuid fk | |
| player_id | uuid fk | |
| | | pk (stack_id, player_id). Trigger: size ≤ 4 for a group and ≤ 2 for a pair. Each player can be in at most one open group and one open pair per session at a time. A pair inside a group stays on the same team. |

### matches
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| court_id | uuid fk | |
| status | match_status default 'called' | |
| source | text | `auto` / `manual` / `stack` |
| engine_score | numeric null | for debugging and tuning |
| called_at / started_at / ended_at | timestamptz | |
| score_a / score_b | smallint null | |
| reported_by / confirmed_by | uuid null fk → players | `confirmed_by` is the reporter for auto and staff confirmations |
| confirmed_at | timestamptz null | **set = the result counts** (leaderboards, ratings) |
| confirmed_via | text null check in ('opponent','auto','staff') | how it was confirmed |
| | | partial unique index: one active (`called`/`in_progress`) match per court |

### match_players
| column | type | notes |
|---|---|---|
| match_id | uuid fk | |
| player_id | uuid fk | |
| team | char(1) check in ('A','B') | |
| checked_in_at | timestamptz null | |
| | | pk (match_id, player_id) |

### rating_events (phase 3)
| column | type | notes |
|---|---|---|
| player_id | uuid fk | |
| match_id | uuid fk | |
| elo_before / elo_after | numeric | |

### audit_log
| column | type | notes |
|---|---|---|
| session_id | uuid fk | |
| actor_id | uuid null | null means system/engine |
| action | text | `assign`, `override_swap`, `undo`, `kick`, `merge`, `pause`, `score_dispute`, ... |
| payload | jsonb | |

### Leaderboard views
| Object | Kind | Columns / notes |
|---|---|---|
| `player_match_results` | view | One row per (player, completed + scored match): player_id, session_id, venue_id, ended_at, team, won bool, points_for, points_against, partner_id. This is the base for both boards. |
| `session_leaderboard` | view | Per (session_id, player_id): games, wins, win_pct, point_diff, distinct_partners, longest_streak, current_streak. Excludes `hide_from_leaderboards`. |
| `venue_leaderboard_stats` | materialized view (phase 3) | Per (venue_id, player_id, period ∈ week/month/all, period_start): the same stats plus elo_now and elo_gain. Claimed players only. Unique index on (venue_id, period, period_start, player_id) for `refresh concurrently`. |

## 4. Indexes
```sql
create index on session_players (session_id, status, wait_since);
create index on match_players (player_id);
create index on matches (session_id, status);
create unique index one_active_match_per_court on matches (court_id) where status in ('called','in_progress');
create unique index one_live_session_per_venue on sessions (venue_id) where status in ('live','paused');
create index on session_join_tokens (token_hash);
create unique index players_claim_code on players (claim_code) where claim_code is not null;
create index on audit_log (session_id, created_at desc);
```

## 5. Helper functions
```sql
current_player_id() returns uuid               -- players.id where auth_user_id = auth.uid()
is_venue_staff(venue uuid) returns bool        -- auth.uid() in venue_staff
is_session_member(session uuid) returns bool   -- auth.uid() has a session_players row
session_venue(session uuid) returns uuid
```

## 6. RLS policies (summary)

| Table | select | insert / update / delete |
|---|---|---|
| venues, courts | public read | staff only |
| venue_staff | staff of the venue | owner only |
| sessions | public read (name, status) | staff only |
| session_courts | public read | staff only |
| session_join_tokens | **none** (RPC only) | RPC / service role |
| players | members of a shared session see `id, display_name`, a rating and `is_walk_in`. The player sees their own full row (`auth_user_id = auth.uid()`). `claim_code` is visible to staff only. | own row update (display_name, ratings) |
| session_players | session members + staff + display (via the `public_queue` view) | RPCs only (`join_session`, `set_my_status`); staff via RPC |
| stacks, stack_members | session members | RPCs only |
| matches, match_players | session members + staff + display view | service role / RPCs only |
| rating_events | own rows | service role |
| audit_log | staff | RPC inserts only |

**Display and watch access:** the TV display (`/display`) and phone watch mode (`/watch`) are unauthenticated. They read a security-definer view `public_session_board(session_id)` that exposes only display names, the walk-in flag, court assignments (with court `tag`), queue order (with opaque `stack_key` / `stack_size`), and `settings: { leaderboardVisibility, tvRotateLeaderboard }`.

## 7. RPCs (Postgres functions, `security definer`)

| Function | Caller | Behaviour |
|---|---|---|
| `join_session(token text, display_name text, self_rating numeric?, dupr_rating numeric?) → session_players` | anon player | Validate the token, upsert `players` (by `auth_user_id`) and `session_players`. Idempotent. Which rating is required depends on `venues.rating_mode`. |
| `claim_walk_in(token text, code text) → session_players` | anon player | Validate the token and code, link the walk-in `players` row to `auth.uid()`, clear the code. Merges if the device already joined. Rate-limited. Audited. |
| `set_my_status(session uuid, status player_status)` | player | Allows ready ⇄ break, or → left. Applies the wait-credit rules. Going to `left` cancels any open group and unstacks any pair. |
| `update_my_rating(session uuid, self_rating numeric?, dupr_rating numeric?)` | player | Allowed any time. Sets `rating_changed_at` and writes to the audit log. Re-seeds Elo-lite if the player has fewer than 5 rated games. |
| `decline_call(match uuid)` | called player | "Can't play now": removes them from the called match, refills the slot from the queue, and sends them to break with no penalty |
| `create_stack(session uuid, kind stack_kind) → stacks` | player | Creates a stack with a code and adds the creator. Fails if `stacks_enabled = false`. |
| `join_stack(session uuid, code text)` | player | Enforces the size. When full, the status becomes `pending_approval` (or `active` straight away for a pair if `auto_approve_pairs`). |
| `leave_stack(stack uuid)` | player | Before it plays: cancels the stack, and members return at their own waits. For a pair: this is **Unstack**. |
| `staff_approve_stack(stack uuid)` / `staff_decline_stack(stack uuid)` | staff | Approval gate. Writes to the audit log. |
| `check_in(match uuid)` | player | Sets `checked_in_at`. When all 4 have checked in, the match becomes `in_progress`. |
| `report_score(match uuid, a int, b int)` | player in match | **Ends the match immediately**: status → completed, `ended_at = now()`, all 4 players → ready with `wait_since = ended_at`, court freed (a group stack completes; a pair stays active). The result stays unconfirmed. The caller then POSTs /fill. |
| `confirm_score(match uuid, agree bool)` | player on the opposing team | agree: sets `confirmed_at` / `confirmed_via = 'opponent'`. Disagree: status → `disputed`; players and court are unaffected. Unanswered reports auto-confirm 10 min after `ended_at` (in `expire_calls`). |
| `staff_resolve_dispute(match uuid, a int, b int)` | staff | Disputed → completed with that score, confirmed (`confirmed_via = 'staff'`) |
| `staff_void_match(match uuid)` | staff | Disputed or completed → cancelled, excluded from stats. No player state change. |
| `set_my_court_tag_pref(session uuid, tag text)` | player | null = any court |
| `get_my_stacks(session uuid) → jsonb` | player | My forming / pending / active stacks with members, ready flags and `playsAtPosition` |
| `staff_stack_requests(session uuid) → jsonb` | staff | Pending-approval stacks with members, ratings, positions and `playsAtPosition` |
| `assign_court(session uuid, court uuid, picks jsonb, source text)` | service role | Takes the advisory lock, re-verifies that the picks are still `ready`, then inserts the match and players, updates statuses, and writes the audit log |
| `expire_calls(session uuid)` | staff / cron | Cancels called matches past the check-in deadline and applies the no-show rules. Also runs the break timeout: sends "Still here?", then sets the player to `left`. |
| `staff_end_match(match uuid, a int?, b int?)` | staff | Force-completes a match. With a score, it counts as confirmed (`confirmed_via = 'staff'`). Without a score, it ends early: no rating change, and the remaining players return to the front of the queue. |
| `staff_undo_last(session uuid)` | staff | Cancels the most recent `called` match and restores player states |
| `staff_add_walk_in(session uuid, name text, rating numeric) → (player_id, claim_code)` | staff / kiosk | Creates an unlinked player with a claim code and joins them to the session |
| `staff_check_in(match uuid, player uuid)` | staff | Checks in on behalf of a walk-in or any player |
| `staff_check_in_all(match uuid)` | staff | Checks in every player of a called match who hasn't checked in, in one call (the match starts). Audited with the players it checked in. |
| `staff_confirm_score(match uuid)` | staff | A reported, unconfirmed score counts now (`confirmed_via = 'staff'`). |
| `staff_disband_stack(stack uuid)` | staff | Cancels a group or unstacks a pair |
| `staff_substitute(match uuid, out_player uuid, in_player uuid?)` | staff | Mid-game swap. If `in_player` is null, it takes the head of the queue. The player taken out goes to break or left. |
| `staff_set_player_status(session uuid, player uuid, status)` | staff | For example, marking a no-show as left |
| `staff_kick(session uuid, player uuid)` | staff | |
| `staff_merge_players(from uuid, into uuid)` | staff | Re-points all FKs and sets `merged_into` |
| `rotate_join_token(session uuid) → text` | staff / display server route | Returns the raw token once |
| `get_session_leaderboard(session uuid, category text)` | anyone (respects visibility) | Ranked rows: rank, display_name, stats, is_me. Applies the minimum-games rule for win %. |
| `get_venue_leaderboard(venue uuid, period text, category text)` | anyone (respects visibility) | Phase 3 |
| `set_leaderboard_visibility(...)` | staff | Session or venue setting |
| `refresh_venue_leaderboard()` | cron / service role | `refresh materialized view concurrently` |

## 8. Realtime publication
Add to `supabase_realtime`: `session_players`, `matches`, `match_players`, `stacks`, `stack_members`, `sessions`.
Broadcast channel `session:{id}` events: `court_call`, `qr_rotated`, `session_paused`, `session_ended`.

## 9. Seed data (`supabase/seed.sql`)
- 1 venue ("Dinq Test Club"), 6 courts, 1 owner staff user.
- 1 draft session.
- 24 walk-in players with ratings spread from 2.5 to 4.5, for local testing and the simulator.
