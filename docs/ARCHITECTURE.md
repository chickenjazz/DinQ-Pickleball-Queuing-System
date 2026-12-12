# Architecture — Dinq

> Status: Draft v0.1 · Last updated: 2026-12-11

## 1. Overview

| Layer | Choice | Why |
|---|---|---|
| Frontend + server | **Next.js (App Router, TypeScript)** on Vercel | SSR for fast QR landing, server actions and route handlers for privileged ops |
| Database | **Supabase Postgres** | Relational data, RLS, RPCs, advisory locks |
| Realtime | **Supabase Realtime** (Postgres Changes + Broadcast) | Live queue on every phone and the TV |
| Auth | **Supabase Auth**: anonymous sign-in for players, email magic link for staff | No-login join, upgradable identity |
| UI | Tailwind CSS + shadcn/ui | Fast, accessible components |
| Testing | Vitest (engine + utils), Playwright (E2E) | |

```mermaid
flowchart LR
  subgraph Clients
    P[Player phone<br/>/j, /s]
    O[Organizer tablet<br/>/admin]
    T[TV display<br/>/display]
  end
  subgraph Vercel
    N[Next.js App Router<br/>pages + route handlers]
    M[lib/matchmaking<br/>pure TS engine]
  end
  subgraph Supabase
    A[Auth<br/>anonymous + email]
    DB[(Postgres<br/>RLS + RPCs)]
    R["Realtime<br/>session:{id}"]
  end
  P -- scan / actions --> N
  O -- admin actions --> N
  N --> M
  N -- service role / user JWT --> DB
  P & O & T -- subscribe --> R
  DB -- changes --> R
  P -- signInAnonymously --> A
  O -- magic link --> A
```

## 2. Routes

| Route | Who | Purpose |
|---|---|---|
| `/j/[token]` | Player | QR landing. Ensures an anonymous session, then shows the join form, an "Added by the organizer? Enter your code" link, and a "Just watching" link. Redirects to `/s/[sessionId]` if the player has already joined. |
| `/watch/[sessionId]` | Anyone | Mobile read-only board: courts, queue, up next. No join. Reached from "Just watching" or a link on the TV. |
| `/s/[sessionId]` | Player | Queue view, court call, on-court view, score report, summary |
| `/s/[sessionId]/stack` | Player | Request a stack of 4 or 2, join one by code, unstack (phase 2) |
| `/me` | Player | Profile, claim account, history, "hide me from leaderboards" (phase 3) |
| `/s/[sessionId]/leaderboard` | Player | Session board, plus a venue board tab in phase 3 |
| `/leaderboard/[venueSlug]` | Public (if enabled) | Venue board: week / month / all-time (phase 3) |
| `/admin` | Staff | Venue dashboard, session list |
| `/admin/sessions/[id]` | Staff | Live console |
| `/display/[sessionId]` | Public (read-only) | TV court board + join QR |
| `/api/sessions/[id]/assign` | Server | Run the engine and fill a court |
| `/api/sessions/[id]/qr` | Server | Mint a new join token (TV rotation) |
| `/api/cron/no-shows` | Vercel Cron | Expire unchecked-in calls (backup to the client timers) |

## 3. Player identity: "your own session, no login"

1. A player scans the QR code, which opens `/j/{token}`.
2. The client checks for an existing Supabase session. If there is none, it calls `supabase.auth.signInAnonymously()`. This creates a real `auth.users` row with `is_anonymous = true`. The JWT is persisted by `@supabase/ssr` in cookies and localStorage.
3. The join form calls the RPC `join_session(token, display_name, self_rating)`, which:
   - Validates the token hash and its expiry, and that the session is `live` or `paused`.
   - Upserts `players` keyed on `auth_user_id = auth.uid()`. `players.id` is its own UUID, so players without an auth user (walk-ins) fit the same table.
   - Upserts `session_players` (unique per session + player), so re-scanning is idempotent.
4. Return visits on the same device reuse the JWT, so it is the same player with the same queue spot.
5. **Claim (phase 3):** `supabase.auth.updateUser({ email })` or `{ phone }` followed by OTP verification converts the anonymous user into a permanent one **with the same `auth.uid`**, so all history is kept. On a new device, signing in with that email or phone restores the player.
6. **Lost device or cleared storage:** the player rejoins as a new anonymous user. The organizer can **merge** the old record into the new one (an RPC that re-points `session_players`, `match_players` and `rating_events`).

### 3.1 Walk-ins (no phone)
- **Adding:** `staff_add_walk_in(session, name, rating)` inserts a `players` row with `auth_user_id = null` and `is_walk_in = true`, plus a `session_players` row. It generates a 4-character **claim code** (unambiguous alphabet, no 0/O/1/I), unique within the live session.
- **Calling:** the engine treats walk-ins like everyone else. The UI makes up for the missing phone: the TV puts walk-in names first with a 📢 marker, the console highlights the calling court, and the organizer checks walk-ins in through `staff_check_in(match, player)`. Walk-ins get `checkin_seconds × 1.5`.
- **Claiming later:** a walk-in with a phone opens `/j/{token}`, signs in anonymously, and calls `claim_walk_in(token, code)`. The RPC sets `players.auth_user_id = auth.uid()`, sets `is_walk_in = false` and clears the code. If that device had already joined as someone else, the records are merged into the walk-in one. Queue position and games played are unchanged, because the `players.id` stays the same.
- **Kiosk (phase 2):** a staff-authenticated tablet route `/admin/sessions/[id]/kiosk` shows a simplified join form. Each submit calls `staff_add_walk_in` and displays the claim code on screen.

### 3.2 Watchers
`/watch/[sessionId]` reads the same security-definer `public_session_board` view as the TV. It needs no auth, and creates no player row.

**Abuse controls:** anonymous sign-in rate limits (a Supabase setting), Cloudflare Turnstile / CAPTCHA on join if abused, join tokens that expire and rotate, and organizer kick.

## 4. Data flow: a court frees up

```mermaid
sequenceDiagram
  participant Ph as Player phone
  participant N as Next.js
  participant DB as Postgres
  participant RT as Realtime
  Ph->>DB: confirm_score(match) (RPC)
  DB->>DB: match → completed, players → ready, wait_since = now()
  DB-->>RT: changes (session_players, matches)
  Ph->>N: POST /api/sessions/:id/assign {courtId}  (or auto-trigger)
  N->>DB: begin; pg_advisory_xact_lock(session hash)
  N->>DB: load ready pool, stacks, session history
  N->>N: matchmaking.pickMatch(pool, history, weights)
  N->>DB: insert match + match_players; players → on_court; audit_log
  N->>DB: commit
  DB-->>RT: changes → all clients
  RT-->>Ph: "You're up — Court 3"
```

**Auto-fill triggers:**
- A match is completed: either a score is confirmed, or the organizer ends the match.
- A court is activated.
- A no-show cancels a call.
- The session is resumed.

The trigger calls the assign endpoint once per free court, in court order.

**Concurrency:** all assignment for a session is serialized by `pg_advisory_xact_lock(hashtext(session_id))` inside the `assign_court` RPC. The engine reads and writes inside that transaction, so no player can land on two courts. The engine runs in TypeScript, so the route handler uses a single Postgres connection (via `postgres.js` with the service role) to hold the transaction. The alternative is to port the engine to PL/pgSQL later if needed.

## 5. Matchmaking engine

The engine lives in `lib/matchmaking/` as pure, deterministic TypeScript with no I/O. It is fully unit-tested with fixtures and simulated sessions.

### 5.1 Inputs
```ts
type Candidate = {
  playerId: string;
  rating: number;          // normalized engine rating (internal Elo-lite, seeded by self-rating or DUPR)
  waitSince: number;       // epoch ms (joined, or last match ended)
  gamesPlayed: number;
  sitOutsInARow: number;   // rounds passed over while ready
  pairId?: string;         // active stack of 2 (persistent)
  groupId?: string;        // queued stack of 4 (one game)
  courtTagOk: (tag) => boolean;
};
type History = {
  partners: Map<pairKey, number>;   // times played on same team this session
  opponents: Map<pairKey, number>;  // times played against
};
type Weights = { wait: number; balance: number; spread: number; partner: number; opponent: number; sitout: number };
```

### 5.2 Algorithm (fill one court)
1. **Eligible pool.** Take players with status `ready`, not on a court, who match the court's tag. Sort by `waitSince` ascending (the longest wait first).
2. **Build queue units (phase 2).** The engine works on *units*, not raw players:
   - **Solo:** size 1, `unitWaitSince = player.waitSince`.
   - **Pair** (approved stack of 2): size 2, always on the same team.
   - **Group** (approved stack of 4): size 4, one unit fills the whole court.
   - **A stack's place in line is its latest member's turn:** `unitWaitSince = max(member.waitSince)`. That's the member who has waited the *least*. Members' own `waitSince` values are **not overwritten**. They are only hidden while the stack is active, so cancelling a stack restores everyone's original place.
   - A unit is *eligible* only when every member is `ready`. A paused stack (a member on break) keeps its place but is skipped, and its members can't be picked as solo players while the stack is active.
   - Sort the eligible units by `unitWaitSince` ascending.
3. **Anchor.** `anchor = units[0]`, the longest-waiting unit. **It is always included.** This is the fairness guarantee.
   - If the anchor is a **group**, it takes the court outright. The engine only chooses the team split, using the balance and variety terms.
   - If the anchor is a **pair** or **solo**, continue.
4. **Candidate window.** Take `W = units.slice(1)`, excluding groups, until the window holds N players. The default is `max(12, ceil(2 × eligible players ÷ free courts))`, plus 4 for skill-heavy presets (Balanced, or Custom with high balance/spread), then capped at 20. That is at most about 2.9k splits, roughly 2.5 ms per pick on a 50-player pool. Philippine open play runs 8–12 players per court, so the window has to look deep enough into a long queue to find balanced, varied foursomes. Enumeration is still under 5k options.
5. **Enumerate.** Fill the remaining slots (3 if the anchor is solo, 2 if it's a pair) with every combination of units from W whose sizes add up exactly. Then evaluate every team split that **keeps each pair on the same team**:
   - Solo anchor: choose 3 solos, or 1 pair + 1 solo. Up to 3 splits.
   - Pair anchor: choose 2 solos, or 1 pair. With 2 solos there is 1 split; with a pair it is pair vs pair.

   That is at most about 500 options, which takes well under 1 ms.
6. **Score each option:**
   ```
   score =  Ww · Σ waitNorm(p)                         // prefer longer waiters
          − Wb · |avg(teamA) − avg(teamB)|               // balanced teams
          − Ws · (max(rating) − min(rating))             // similar level on court
          − Wp · Σ partners(pair on same team)           // partner variety
          − Wo · Σ opponents(pair across teams)          // opponent variety
          + Wc · Σ sitOutsInARow(p)                      // pull in passed-over players
          − Wg · Σ (gamesPlayed(p) − min gamesPlayed in pool)   // even out games played
   ```
   - `waitNorm` = minutes waited divided by the pool's max wait, which keeps it in the range 0–1.
   - **Wait tolerance:** waits within `waitToleranceMs` of each other (default 60 s) count as equal *in the wait term only*. Players who finished the same game share a `waitSince`, so without this the engine would keep re-picking the same foursome. The anchor still follows strict queue order.
6a. **Last-partner re-split:** among splits of the same four players, a split where nobody partners the person they partnered in their last game is always preferred, when one exists. Deliberate pairs (stacks of 2) are exempt. This matters most when the only possible court is the same four who just finished, as with 16 players on 4 courts.
7. **Pick** the highest score. Ties go to the higher total wait, then to the lowest player-id hash, so the result is deterministic.
   - If the head unit can't complete a legal court (for example a solo followed only by a group), the next unit in queue order anchors instead. `null` is returned only when no legal court exists.
6b. **Never passed over twice in a row (hard rule, all presets):** a player who was already passed over is never passed over again, as long as a legal court can include them (`strictSitOuts`, on by default). Without this, Balanced and Social reach 2–3 passes in a row at 8–12 players per court. With it, Balanced's team gap rises slightly (from 0.04–0.085 to 0.07–0.10) and waits barely change.
8. **Side effects (caller):** increment `sitOutsInARow` for players in the window who were **passed over**, meaning skipped for someone who waited less *and* has played at least as many games (the engine returns them as `MatchPick.passedOverIds`). Reset it to 0 for the players who were picked.
   - A pair's members are skipped by the partner-repeat penalty (their partnership is chosen on purpose), but their opponents are still counted.
   - When a **group's** match completes, the group is marked `completed` and its members become solo players again, with `waitSince = ended_at`.
   - When a **pair's** match completes, both members get `waitSince = ended_at`, so they share the same turn again, and the pair stays active.

**Self-rating edits** (any time): `update_my_rating` changes the seed value. The engine uses the new value on the next fill. In phase 3, if the player has fewer than 5 rated games, Elo-lite is re-seeded from the new value; after that, the edit is saved and flagged to the organizer, but Elo-lite keeps adjusting from results.

**Fewer than 4 ready players:** leave the court empty and show "Waiting for players". The organizer can force-fill with 2 (singles) later.

### 5.3 Presets
| Preset | wait | balance | spread | partner | opponent | sitout | games |
|---|---|---|---|---|---|---|---|
| **Fair** (default) | 10 | 1 | 0.5 | 3 | 1 | 3 | 2 |
| **Balanced** | 4 | 6 | 4 | 1 | 0.5 | 3 | 0 |
| **Social** | 4 | 1 | 1 | 6 | 3 | 3 | 0 |
| **Custom** | organizer-set sliders | | | | | | |

These weights were tuned with the simulator (§5.5) at Philippine open-play density: 2-hour sessions with 15-min games, 15% late arrivals, 10% taking one break and 5% leaving early, over seeds 1–10. Wait is shown as median wait ÷ theoretical minimum, where minimum = (players − 4·courts) ÷ (4·courts) × game length. Medians come out below 1.0 because first-game waits and churn shrink the queue.

| Fair | 2 courts | 4 courts | 6 courts |
|---|---|---|---|
| 8 players/court: wait ratio · p95 · team gap | 0.91 · 17.8 min · 0.32 | 0.90 · 17.8 min · 0.22 | 0.89 · 17.0 min · 0.19 |
| 10 players/court | 0.75 · 29.6 min · 0.21 | 0.79 · 27.2 min · 0.21 | 0.83 · 26.7 min · 0.16 |
| 12 players/court | 0.93 · 33.5 min · 0.23 | 0.87 · 32.1 min · 0.18 | 0.88 · 32.4 min · 0.15 |

- **Every preset, every scenario:** nobody is passed over more than once in a row, and repeat partners stay at 0–3.5%.
- **Fair:** games-played spread ≤ 1 in 89 of 90 runs. The one exception (12 per court, 6 courts, seed 10) comes from a late-arrival edge case at the 2-hour cutoff, and is kept as a test to-do.
- **Balanced:** team gap 0.07–0.10, with wait p95 within 1.00–1.03× Fair.
- **Social:** repeat partners 0–0.3%, team gap 0.16–0.37.

### 5.4 Rating: Elo-lite, with Internal or DUPR-mapped mode (phase 3)
The venue setting `venues.rating_mode` is `internal` (default) or `dupr`. **The engine always runs on the internal Elo-lite number.** The mode only changes how the starting value is entered and how ratings are shown.

| | Internal | DUPR-mapped |
|---|---|---|
| Join form asks for | Self-rating 2.0–5.0 (0.5 steps, with descriptions) | DUPR rating 2.000–8.000 (optional DUPR ID). "I don't have one" falls back to a self-rating. |
| Seed | `elo = 1000 + (self − 3.0) × 400` | `elo = 1000 + (dupr − 3.0) × 400` (the same linear map, with DUPR treated as the more trusted prior: start K lower, at 24) |
| Display | Dinq rating on the 2.0–5.0 scale | Mapped back to the DUPR scale with 2 decimals, labelled "Dinq est." so it is never mistaken for an official DUPR rating |
| Sync to DUPR | — | None for now. Result submission needs official DUPR API partner access, and is a phase 4+ option. |

Rating updates:
- The prior is the self-rating or DUPR rating, mapped to an internal Elo as in the table above.
- Team Elo is the average of its two players. Expected score `E = 1 / (1 + 10^((Eb − Ea)/400))`.
- The result `S` is 1 for a win and 0 for a loss. An optional margin factor is `1 + min(diff, 8)/16`.
- `K = 40` for the first 10 games, then 24, then 16 after 30 games.
- Each player gets `Δ = K · margin · (S − E)`. A `rating_events` row is stored.
- The displayed rating maps back per the venue mode. The engine uses the Elo-lite rating once a player has played 5 or more games, and otherwise blends it with the seed.
- Phase 1–2 (before Elo-lite exists): the engine uses the seed value directly.

### 5.5 Simulator
`lib/matchmaking/sim.ts` simulates sessions: N players with random arrivals, breaks and departures, C courts, and game lengths drawn from a distribution. It reports these metrics, which CI checks:
- Wait p50/p95.
- Games-played spread.
- Repeat-partner rate.
- Average team-rating gap.

### 5.6 Leaderboard computation
- **Source of truth:** `matches` with `status = 'completed'` and both `score_a` and `score_b` set, joined with `match_players`. Matches ended early have no score, so they are excluded automatically.
- **Session board:** a SQL view `session_leaderboard(session_id)` aggregates wins, games, point difference, distinct partners and streaks for one session. It's small (dozens of players), so it is computed on read. Clients re-query when a `matches` row becomes `completed`, which arrives through realtime, debounced by 2 seconds.
- **Venue board (phase 3):** a materialized view `venue_leaderboard_stats` holds per-player, per-period rows (week / month / all-time) for claimed players only (`players.claimed_at is not null`). It's refreshed `concurrently` by:
  - Vercel Cron every 10 minutes while any session is live.
  - A refresh at session end.

  Rankings are computed at read time from this view with `rank() over (...)` for each category.
- **Streaks:** computed with a gaps-and-islands window query over each player's matches ordered by `ended_at`.
- **Periods** use the venue's timezone: weeks start on Monday, and months are calendar months.
- **Hidden players** (`players.hide_from_leaderboards`) are filtered out in the views, so they never reach the client.
- **Access** goes through security-definer functions `get_session_leaderboard(session, category)` and `get_venue_leaderboard(venue, period, category)`. These check the organizer's visibility setting (`on` / `off` / `staff`) and return only display names and stats.

## 6. Realtime

- Clients subscribe to Postgres Changes on `session_players`, `matches` and `stack_members`, filtered by `session_id=eq.{id}`. RLS ensures they only receive rows for sessions they belong to. The display is public, so it gets a read-only view.
- A **Broadcast** channel `session:{id}` carries ephemeral events: `court_call`, `qr_rotated` and `session_paused`.
- Clients keep a local store (Zustand), hydrated by an initial fetch and patched by events. A **reconnect banner** shows on disconnect, and the client refetches on reconnect.
- The court call is sent both as a DB row change (`matches.status = called`) and as a broadcast, so it is not missed.

## 7. Timers and background work
- **Check-in timer** (2 min, configurable). Every client shows a countdown. The authoritative expiry is `matches.called_at + checkin_seconds`, enforced by:
  - The organizer console client calling `expire_calls()` every 15 s while open.
  - Vercel Cron `/api/cron/no-shows` every minute as a backup.
- **Join QR:** one token for the whole session (24 h lifetime, the API's cap). It stops working when the session ends, because `join_session` refuses tokens of ended sessions, so a printed code is safe to leave up. Staff can replace it from the QR dialog ("New code" → POST /qr `{ reset: true }`): the old token expires at once with no grace, and the `qr_rotated` broadcast makes every TV fetch the new one. TVs still re-check every 10 minutes as a backstop.
- **Break timeout:** the same `expire_calls` sweep also finds players with `break_started_at` older than `sessions.break_timeout_minutes`. It sets `idle_prompted_at` and broadcasts "Still here?". If they haven't responded 5 minutes later, it sets their status to `left` (which also dissolves any stack they're in).

## 8. Security

| Concern | Control |
|---|---|
| Players editing others' data | RLS: players can `select` session rows for sessions they joined, and `update` only their own `session_players.status` via the RPC `set_my_status` |
| Assignment tampering | Assignment runs only server-side (service role) through `assign_court`. Clients cannot insert matches. |
| Organizer actions | RPCs check `is_venue_staff(venue_id)` |
| Remote joins | Hashed join tokens that die with the session; staff can replace a leaked code at once. Organizer can kick. Optional geofence check (phase 4). |
| Walk-in claim hijack | Claim codes are valid only while the session is live, rate-limited per device (5 tries/min), and single-use. The organizer sees "claimed by device" in the audit log and can undo it. |
| Spam joins | Supabase anon sign-in rate limit, a per-IP join rate limit in the route, optional Turnstile |
| Score fraud | Report and confirm by opposite teams. Disputes go to the organizer. Ratings update only on confirmed scores. |
| PII | Only a nickname by default. Claimed contact details are stored in Supabase Auth, not exposed to other players. |
| Audit | `audit_log` gets append-only inserts through RPCs |

## 9. Project structure (planned)
```
app/
  j/[token]/page.tsx
  s/[sessionId]/page.tsx
  admin/...
  display/[sessionId]/page.tsx
  watch/[sessionId]/page.tsx
  api/sessions/[id]/assign/route.ts
lib/
  supabase/{client,server,admin}.ts
  matchmaking/{engine.ts,presets.ts,rating.ts,sim.ts,types.ts}
  realtime/useSessionChannel.ts
components/ (ui/, queue/, court/, admin/)
supabase/
  migrations/*.sql
  seed.sql
tests/ (unit/, e2e/)
docs/
```

## 10. Environments
- **Local:** Supabase CLI (`supabase start`), `.env.local`.
- **Preview:** a Vercel preview for each PR, plus a Supabase branch or staging project.
- **Prod:** Vercel + the Supabase prod project. Migrations are applied through CI (`supabase db push`).
