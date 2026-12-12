# PRD — Dinq: Pickleball Open-Play Queueing

> Status: Draft v0.1 · Owner: Product · Last updated: 2026-12-11

## 1. Problem

Open-play pickleball runs on paddle stacks, whiteboards and shouting. Players lose track of their turn. The same people end up playing together. Beginners get mismatched against 4.5s. Courts sit idle while someone works out who is next. An organizer (queue master) spends the session refereeing the line instead of running the event.

## 2. Solution

Dinq is a web app with no login. Players scan a QR code at the venue, enter a nickname and a self-rating, and join a live queue on their own phone. A matchmaking engine fills each free court. It weighs fairness (how long each player has waited), skill balance and partner variety. Every phone and a courtside TV show the queue live. The organizer has a tablet console to override, pause and manage the session.

Each player gets **their own persistent session**. This is an anonymous device identity. It survives refreshes and closed tabs, and the player can optionally claim it with a phone number or email to keep their stats.

## 3. Personas

| Persona | Context | Needs |
|---|---|---|
| **Player** | Walks in with a paddle and a phone. Has varying skill. May arrive with friends. | Join in under 30 seconds. Know when they're up. Fair turns, good games, no account. |
| **Organizer / Queue master** | Club staff or a volunteer running a 2–4 hour open-play block on 2–12 courts. | Start a session fast. Hands-off auto-assignment. Override when needed. Settle disputes. |
| **Spectator / TV display** | A screen mounted at the courts. | Glanceable court status, "up next" and the join QR code. |
| **Walk-in without a phone** | Older players, kids, people who left their phone in the car. | Added by the organizer in seconds. Called by name on the TV and by the organizer. Can link to their own phone later with a short code. |
| **Watcher** | A parent, a friend, a walk-in who borrows a phone, someone deciding whether to join. | Sees the live board on a phone without joining the queue. |

## 4. Goals and non-goals

**Goals**
- Join time under 30 seconds from scan to "in queue".
- Measurably fair rotation: a small spread in games played per player.
- Courts idle under 60 seconds between games.
- Zero accounts required for players.

**Non-goals (for now)**
- Native iOS or Android apps. The web app is installable as a PWA in phase 4.
- Tournaments, brackets or leagues.
- Court booking or reservations.
- Social feed or chat.
- Player fees, payments or billing.
- "Winners stay" / challenge courts.

## 5. Core loop

```
Scan QR → nickname + self-rating → In queue (position, ETA)
   ↑                                          ↓
Back in queue ← report score ← Play ← "You're up — Court 3" (check in)
```

## 6. Features by phase

### Phase 1: MVP open play
| # | Feature | Notes |
|---|---|---|
| F1 | **QR join, no login** | `/j/{token}` creates an anonymous device identity and a session player. |
| F2 | **Persistent per-player session** | The same device returns to the same player, with the same queue spot after a refresh. |
| F3 | **Live queue view** | Position, estimated wait, who's on each court. |
| F4 | **Player status: break and leave** | Ready / On break / Left. A player on break is skipped but keeps the wait they've built up. "Leave session" removes them cleanly. A break that lasts too long turns into Left automatically. See [§7.3](#73-breaks-and-leaving-early). |
| F4a | **Edit my rating** | Players can change their self-rating (or DUPR rating) at any time, including after their first game. Each change is logged and shown to the organizer as a small "rating changed" flag. |
| F5 | **Organizer console** | Create the session, choose active courts, start, pause, resume, end. |
| F6 | **Auto + manual court fill** | Auto-fill when a court frees up. "Fill court" button. Manual drag-and-drop. |
| F7 | **Fair-rotation matching** | The longest-waiting player always plays next. Nobody sits out twice in a row. |
| F8 | **Court TV display** | Court grid, up next, join QR (one code for the whole session). |
| F9 | **Court call alert** | Full-screen "You're up on Court N" with vibration and sound, and a check-in button. |
| F10 | **Walk-in players** | The organizer adds a player by name and rating, no phone needed. The console marks walk-ins with a 📵 badge, and the organizer checks them in on their behalf. See [§7.1](#71-walk-ins-and-players-without-phones). |
| F10a | **Walk-in claim code** | Each walk-in gets a 4-character code, such as `K7QM`, printed on the console. If they later get a phone, they scan the QR code, tap "Added by the organizer?" and enter the code. Their queue spot and games carry over. |
| F10b | **Watch mode** | The QR landing page has a "Just watching" option, which opens a mobile view of courts and the queue without joining. Anyone can follow along. |
| F11 | **Audit log** | Every assignment, override and kick is recorded. |

### Phase 2: Smart matching
| # | Feature | Notes |
|---|---|---|
| F12 | **Skill-balanced matching** | Balance team averages. Avoid huge skill spreads on one court. |
| F13 | **Partner/opponent variety** | Penalize repeat partners and opponents within a session. |
| F14 | **Matching presets** | Fair / Balanced / Social / Custom weights, chosen by the organizer. |
| F15 | **Stacks of 4 (one game)** | A player creates a stack and shares a 4-letter code. Three friends join, and the request goes to the organizer to approve. The stack plays **when its most recent arrival's turn comes up**. The other members are held out of the queue until then. **A stack is good for one game only:** it dissolves after that game, and a new one must be requested again. See [§7](#7-matching-rules-summary). |
| F15a | **Stacks of 2 (partners)** | Two players request to play as partners, and the organizer approves. They always play on the same team, and the engine finds them two opponents. Like a stack of 4, they're placed in line at the later member's turn. A pair **lasts until either player taps "Unstack"** (or the organizer dissolves it). |
| F16 | **Score reporting** | Either team reports the score, which **ends the match immediately**: the court frees up and refills, and all four players go back into the queue. The other team then confirms or disputes. Confirmation only decides whether the result counts for leaderboards and ratings. **No response within 10 minutes counts as confirmed.** A dispute flags the organizer, who sets the score or voids the result, without ever blocking a court. |
| F16a | **Auto-fill toggle** | A session setting, on by default. When on, free courts fill automatically. When off, the organizer approves every court with Fill / Accept. Replacements for "Can't play now" always fill automatically. |
| F17 | **No-show handling** | A 2-minute check-in timer. A missed check-in means auto-skip, and the player is re-queued near the front once. |
| F18 | **Court tags / split queues** | For example "Beginner", "Competitive 4.0+". The queue is filtered per tag. (No "winners stay" courts: every court uses the normal rotation.) |
| F18a | **Kiosk mode** | A shared tablet at the entrance runs a locked-down join screen, so phoneless players can add themselves instead of waiting for the organizer. |
| F19 | **Wait-time ETA** | Based on queue position, active courts and the session's average game length. |
| F20a | **Session leaderboard** | A live board for today's session, built from confirmed scores. It's a tab in the player app, shown in watch mode, and rotated onto the TV. Everyone in the session appears, walk-ins included. The organizer can turn it on or off. See [§7.2](#72-leaderboard). |
| F20 | **Organizer overrides** | Lock a pair, swap players, undo the last assignment, pause the queue. |

### Phase 3: Identity and stats
| # | Feature | Notes |
|---|---|---|
| F21 | **Claim account** | Phone or email OTP links the anonymous identity, which keeps all history. |
| F22 | **Rating modes** | The venue chooses one. **Internal:** the self-rating (2.0–5.0) is the starting point, and the internal Elo-lite rating adjusts it from confirmed scores. **DUPR-mapped:** players enter their DUPR rating (2.000–8.000, optional DUPR ID). It seeds the internal Elo-lite rating, and ratings are displayed on the DUPR scale. Players without a DUPR rating fall back to a self-rating. In both modes, results stay inside Dinq. Submitting results to DUPR itself needs official DUPR API access and is a future option. |
| F23 | **Player history** | Past sessions, W/L, favourite partners. |
| F24 | **Session summary** | End-of-day recap card per player. |
| F25 | **Venue leaderboard** | Ranks players across visits: **This week / This month / All time**. Only **claimed** players appear (see F21), so the same person doesn't show up twice and nobody can take someone else's nickname. Includes a "Top rated" category, which uses the venue's rating mode. See [§7.2](#72-leaderboard). |
| F26 | **Duplicate merge** | The organizer merges two player records, for example when a phone was cleared. |

### Phase 4: Scale
| # | Feature | Notes |
|---|---|---|
| F27 | **PWA + web push** | Court-call push notifications when the tab is in the background. |
| F29 | **Multi-venue** | Venue onboarding, staff invites, per-venue branding. |
| F30 | **Analytics** | Utilization, peak hours, retention. |

## 7. Matching rules (summary)

The full algorithm is in [ARCHITECTURE.md §5](./ARCHITECTURE.md#5-matchmaking-engine).

1. **Fairness is a hard rule.** The longest-waiting ready player or stack is always on the next court filled.
2. Among candidate foursomes that include that player, the engine scores **wait**, **skill balance**, **skill spread** and **repeat partners/opponents** using the session preset's weights, then picks the best.
3. **Stacks queue at their latest member's turn.** Example stack: m1 has waited 3 min, m2 5 min, m3 7 min, m4 10 min. Once the organizer approves it:
   - The stack takes **m1's place in line**, because m1 has waited the least.
   - m2, m3 and m4 are held out of the queue ("Held for your stack") and give up their earlier spots.
   - When m1's turn arrives, the stack plays together.

   Because a stack always queues at its *least-waited* member's spot, it never jumps ahead of anyone. No extra limits are needed, and there is **no cap on games per hour**.
4. **Stacks of 4 last one game.** After that game the stack dissolves, and all 4 go back into the queue as solo players. To play together again, they request a new stack.
5. **Stacks of 2 (partners) last until they unstack.** A pair is one unit that fills one team: the engine adds two opponents, either two solo players or another pair. After each game, both partners re-enter the queue together.
6. **Cancelling a stack** (by a member or the organizer, before it plays) returns each member to the queue with **their own original wait**, so nobody is penalized for trying.
7. **Organizer approval** is required for every stack. The organizer can also turn stacks off for a session.
8. **No "winners stay".** Every court follows the same rotation.

### 7.1 Walk-ins and players without phones
The organizer adds them. This is the primary path, and it takes about 5 seconds: name, rating, Add.

1. **Adding:** the console's "+ Walk-in" button opens name and rating fields. In phase 2, a kiosk tablet at the entrance lets them add themselves.
2. **Being called:** walk-ins can't get a phone alert, so the system makes up for it:
   - The TV board flashes the court and names. Walk-in names are shown first, with a 📢 marker.
   - The console highlights a calling court that contains a walk-in, so the organizer knows to call the name out.
   - The organizer taps the walk-in's check-in dot on their behalf. Walk-ins get a longer check-in timer by default (3 min instead of 2).
3. **Scores:** the other players in the match report and confirm. If all four are walk-ins, the organizer enters the score.
4. **Switching to a phone later:** every walk-in has a 4-character **claim code**, shown on the console and readable aloud. They scan the venue QR code, tap "Added by the organizer? Enter your code", and the walk-in record becomes their own session, with the same queue spot and games played.
5. **Just watching:** anyone, including a walk-in using a friend's phone, can choose "Just watching" on the QR landing page to see the live board without joining.

### 7.2 Leaderboard

Open play mixes skill levels on purpose, so a plain "most wins" ranking would favour whoever got easy matchups. The leaderboard therefore has **several categories**, so different kinds of players can top one.

| Category | Ranked by | Rules | Session | Venue |
|---|---|---|---|---|
| 🏆 **Most wins** | Wins | Tie-break: win %, then point difference | ✓ | ✓ |
| 📈 **Best win %** | Wins ÷ games | **Minimum games:** 4 per session, 10 per week, 20 per month or all time | ✓ | ✓ |
| ➕ **Point difference** | Points scored minus points conceded | Tie-break: games played | ✓ | ✓ |
| 🔥 **Hot streak** | Longest run of consecutive wins | Current streak shown with a 🔥 | ✓ | ✓ |
| 💪 **Iron player** | Games played | Rewards showing up | ✓ | ✓ |
| 🤝 **Social butterfly** | Number of different partners | | ✓ | ✓ |
| ⭐ **Top rated** | Elo-lite rating (shown on the DUPR scale in DUPR mode, labelled "Dinq est.") | Minimum 10 rated games | — | ✓ (phase 3) |
| 🚀 **Most improved** | Rating gain over the period | Minimum 10 rated games in the period | — | ✓ (phase 3) |

**What counts:**
- Only **confirmed** scores count. Disputed matches count once the organizer resolves them. Matches ended early and cancelled calls never count.
- Each player gets the full win for a match played in a stack, whether a group or a pair.
- Walk-ins appear on the session board under their display name. They appear on the venue board only once they've claimed an account.

**Privacy and control:**
- Players can turn on **"Hide me from leaderboards"** in their profile. They're left out of the rankings, and their games still count for everyone else.
- The organizer sets each board, session and venue, to **On**, **Off** or **Staff only** (visible on the console but not to players).
- Only display names are shown, never contact details.

**Where it shows up:**
- A 🏆 tab in the player app, with a "You: #7 · 3–1" row pinned at the bottom.
- In watch mode (`/watch`).
- On the TV, where it rotates with the court board every 30 seconds while courts are full (organizer option).
- In the session summary, for example "You finished #2 in Most wins today".

### 7.3 Breaks and leaving early

| Situation | What the player does | What happens |
|---|---|---|
| **Taking a break** | Taps **⏸ Break** | Status → `break`. Skipped by the engine. **Their wait time stops** but the wait they've built up is kept. Tapping **Return** puts them back where they were. |
| **Long break** | Nothing | After `break_timeout` (default 45 min, organizer-set, can be off), the phone and console show "Still here?". With no response 5 min later, the status becomes `left`. |
| **Called, but not ready** | Taps **"Can't play now"** on the court-call screen | They're replaced by the next best player right away, and go to `break`, keeping their wait credit. No no-show penalty. |
| **Called and doesn't respond** | Nothing | Check-in timer expires. First time: replaced, and put back near the front. Second time: put on break. |
| **Leaving early** | Taps **Leave session** (with a confirmation) | Status → `left`. Removed from the queue. A session summary is shown. |
| **Leaves without telling anyone** | Nothing | They get called, miss the check-in, are put back near the front, miss again and go to break, then the break timeout turns it into `left`. The organizer can mark them left at any point. |
| **Has to stop mid-game** (injury, emergency) | Tells the organizer | The organizer uses **Substitute**, which swaps in the next player in line. Or **End match early**: no score, no rating change, and the remaining 3 go back to the front of the queue. |
| **Comes back after leaving** | Scans the QR code again | Rejoins as `ready`, with a **fresh wait time** (they go to the back of the line) and their games-played count kept. |

**Breaks and leaving inside stacks:**
- **Stack of 4, a member goes on break before it plays:** the stack is paused, still holding its place in line. The group screen shows "Waiting on Ben". If Ben isn't back when the stack's turn comes, the stack waits and solo players fill the court. The organizer or any member can cancel the stack.
- **Stack of 4, a member leaves:** the stack is cancelled, and the rest go back to the queue with their own waits.
- **Stack of 2, a partner goes on break:** the pair is skipped until both are ready. The other partner can tap **Unstack** to keep playing alone.
- **Stack of 2, a partner leaves:** the pair is automatically unstacked.

## 8. User stories

**Player**
- US1: As a player, I scan the QR code and join with just a nickname and rating, so I can start playing without signing up.
- US2: As a player, I can see my position and estimated wait, so I can grab water without missing my turn.
- US3: As a player, my phone alerts me with the court number when I'm up.
- US4: As a player, I can go on break and come back without losing my place.
- US5: As a player, I can request a stack of 4 with friends for one game, or a stack of 2 with a partner that lasts until we unstack.
- US4a: As a player, I can leave the session, or say "can't play now" when called, without being penalized.
- US4b: As a player, I can update my rating if I picked the wrong level.
- US6: As a player, I can report the score, and my opponents confirm it.
- US7: As a player, I can optionally claim my profile so my stats follow me.
- US8: As a player, I can see a summary of my session at the end.
- US8a: As a player, I can see where I rank today and at the venue across several categories, and I can hide myself from the rankings.
- US8b: As a spectator, I can see the leaderboard on the TV between games.

**Organizer**
- US9: As an organizer, I can start a session and choose which courts are active in under a minute.
- US10: As an organizer, courts fill automatically, but I can drag players to override.
- US11: As an organizer, I can pick a matching preset to suit the crowd.
- US12: As an organizer, I can add walk-ins, kick players and merge duplicates.
- US12d: As an organizer, I approve or decline stack requests, and can dissolve a stack.
- US12e: As an organizer, I can substitute a player mid-game or end a match early.
- US12a: As an organizer, I can see which called players are walk-ins, so I can call their names out and check them in.
- US12b: As a walk-in, I can enter my claim code on a phone later and keep my queue spot.
- US12c: As a watcher, I can see the live courts and queue on my phone without joining.
- US13: As an organizer, I can pause the queue, undo a bad assignment and see the audit log.

**Display**
- US14: As anyone at the venue, I can look at the TV and see who's on each court, who's up next and the QR code to join.

## 9. Success metrics

| Metric | Target (MVP) |
|---|---|
| Median scan-to-queued time | < 30 s |
| Median wait between games | ≤ 1.2 × the theoretical minimum, `(players − 4·courts) ÷ (4·courts) × average game length`. For example, 10 players per court gives a minimum of about 1.5 games (~22 min at 15-min games). |
| Games-played spread (max − min, among players present for the full session) | ≤ 1 |
| Court idle time between games | < 60 s median |
| Join completion rate (scan → queued) | > 90% |
| Organizer manual overrides per session | Trending down (a proxy for engine quality) |

## 10. Assumptions and constraints
- Doubles only (4 per court) for the MVP. Singles courts are a later option.
- **Crowd density (Philippines):** one court typically has **8–12 players**, so 4–8 people are waiting for every court in play. A venue with 4 courts may have 32–48 players. Most players are waiting at any moment, so the queue view, ETA, court-call alert and fairness rules matter more than anything else. Every simulator scenario and acceptance target uses 8, 10 and 12 players per court.
- Venue Wi-Fi or cellular can be patchy, so the app must tolerate reconnects.
- In Internal mode, self-ratings use the familiar 2.0–5.0 scale with descriptions to help players self-assess. In DUPR-mapped mode, players enter their DUPR rating.
- No player fees or billing are tracked in-app for now. Entry fees are handled outside Dinq.
- One live session per venue at a time for the MVP.

## 11. Open questions
- Should pair (stack of 2) requests be auto-approved, or always need the organizer? The default is organizer approval, with a session setting to auto-approve pairs.
