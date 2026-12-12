# Design — Dinq

> Status: Draft v0.1 · Last updated: 2026-12-11

## 1. Principles
1. **Outdoor-readable.** Players use the app in sunlight, with sweaty hands. That means high contrast, a minimum 16px body size, 48px tap targets and no thin grey text.
2. **One glance, one action.** Each player screen answers one question ("When am I up?") and offers one primary button.
3. **Never miss your call.** The court call is unmissable: full screen, vibration, sound and colour. It must not rely on any single one of these.
4. **Calm by default.** The queue view is quiet while you wait. Motion is reserved for state changes.
5. **The organizer is in control.** Automation is visible and reversible: every auto action can be undone.

### 1.1 Designing for long queues (8–12 players per court)
Philippine open play puts 8–12 players on each court, so most people are waiting most of the time, and a venue can have 30–50 people in the queue.
- **Player queue view:** show the ETA both as **games** ("~2 games") and as minutes. Games stay accurate even when game length varies. The position number stays the hero.
- **"Up next":** show the next **3–4 foursomes**, not one. People want to know whether they're in the next wave.
- **Organizer queue list:** compact rows (about 40px), sticky search, and an on-break section that's collapsed by default. It has to stay usable with 50 rows on a tablet.
- **TV:** "Up next" lists 3 foursomes plus "N waiting". Courts stay the largest element.
- **Court call:** with long waits, people wander off, so the call must be impossible to miss (DESIGN §3.3). Web push (phase 4) matters more here than at low-density venues.

## 2. Visual language

| Token | Value | Use |
|---|---|---|
| `--court` | `#0F5132` (deep court green) | primary surfaces, headers |
| `--court-2` | `#1E7A4F` | hover, secondary |
| `--ball` | `#D9F24A` (pickleball yellow) | primary CTA, "You're up" |
| `--line` | `#FFFFFF` | court lines, high-contrast text on green |
| `--ink` | `#0B1210` | body text on light |
| `--paper` | `#F6F7F2` | light background |
| `--warn` | `#F59E0B` | break / check-in countdown |
| `--danger` | `#DC2626` | kick, no-show |
| `--team-a` | `#2B8FE0` (sky) | team A's side of the net |
| `--team-b` | `#E8487A` (rose) | team B's side of the net |

- **Teams and the net:** every surface that shows a match (console court card, TV, watch, phone, score pad) draws the two teams as tinted halves with a solid edge in the team colour, separated by a mesh band, the net (`components/ui/team.tsx`). Sky and rose stay apart for red-green colour blindness, and colour is never the only cue: teams always sit on opposite sides of the net. Text sits on the tints, never on the solid colours.
- **Icons, not emoji:** UI symbols are `lucide-react` icons (walk-in = phone-off, stack = link, calling = bell, call-out = megaphone, streak = flame). Leaderboard ranks are numbered discs, gold / silver / bronze for the podium (`components/ui/rank.tsx`).
- **Labels:** sentence case. No all-caps section labels.

- **Type:** Inter (UI) with tabular numerals for positions, timers and scores. Scale: 14 / 16 / 20 / 28 / 40 / 72 (TV).
- **Shape:** 12px radius on cards, pill buttons, and courts drawn as simple rectangles with a centre line.
- **Themes:** light (indoor) and dark/"night court". The TV display defaults to dark.
- **Components:** Tailwind + shadcn/ui (Button, Card, Sheet, Dialog, Slider, Toast, Badge, Tabs). Drag-and-drop uses `dnd-kit`.
- **Motion:** 150–250 ms ease-out for state changes. **Nothing flashes or pulses**: a calling court is marked by a steady ball-yellow ring and a bell icon, and the phone's court call is a steady yellow screen. Skeleton loaders are the only looping animation. Respect `prefers-reduced-motion`.

## 3. Player flows

### 3.1 Join (`/j/[token]`)
```
┌──────────────────────────┐
│  DINQ · Thursday Open    │
│                          │
│  Your name               │
│  [ Jess              ]   │
│                          │
│  Your level      3.5     │
│  ●───────●────────○      │
│  "Consistent dinks, can  │
│   sustain rallies"       │
│                          │
│  Playing with friends?   │
│  [ Have a stack code ]   │
│                          │
│  [   JOIN THE QUEUE   ]  │  ← ball yellow
│                          │
│  Added by the organizer? │
│  Enter your code →       │
│  Just watching →         │
└──────────────────────────┘
```
- **Internal mode:** the rating slider moves in 0.5 steps with a one-line description for each level.
- **DUPR mode:** a numeric DUPR field (for example 3.742) with an optional DUPR ID. An "I don't have a DUPR" link swaps in the self-rating slider.
- **"Enter your code":** a sheet with 4 large character boxes for the walk-in claim code. On success: "Welcome back, Rosa — you're #5".
- **"Just watching":** opens `/watch/[id]` with no join.
- The name is remembered on the device for next time, and the form is prefilled.
- Error states: expired QR ("Ask the organizer for the current code") and session ended.

### 3.2 Queue (`/s/[id]`, state: waiting)
```
┌──────────────────────────┐
│ Hi Jess          ⏸ Break │
│                          │
│        You're            │
│         #3               │
│      in line             │
│   ~6 min estimated       │
│                          │
│ Courts ─────────────────│
│ 1  Ana·Ben  vs Cy·Dee  8m│
│ 2  Eli·Fay  vs Gus·Hal 3m│
│ 3  ...                   │
│                          │
│ Next game for you: ~2    │
│ Up next: Ivy, Jo, Kai,…  │
│ Games today: 2           │
└──────────────────────────┘
```
- The status toggle sits top-right. While on break, the screen dims to amber with "On break — tap to return".
- **⋯ menu:** Edit my level, Stack with friends, Leave session (with a confirmation: "Leave Thursday Open? You'll go to the back of the line if you rejoin.").
- **My stack** card (phase 2):
  - **Stack of 4:** shows the members with ready ticks, the code to share, and the status (Forming 2/4 → Waiting for organizer → Queued). Once queued: "Your stack plays at Jess's turn — #4". Members who were further ahead see "Held for your stack" instead of their own position, with a [Cancel stack] button. If someone is on break: "Waiting on Ben".
  - **Stack of 2:** "Partnered with Ben", with the pair's position and an [Unstack] button.
- **Rating changed:** the edit sheet reuses the join-form rating input. After saving, a toast: "Level updated to 3.5".

### 3.2b Break and leave
- **On break:** the screen turns amber with "On break — your wait is paused", a running break timer and a big [I'm back] button.
- **Still here?** After the break timeout, a full-screen prompt with [I'm back] [I've left] and a 5-minute countdown.
- **Left:** the session summary is shown, with a [Rejoin] button (which puts them at the back of the line).

### 3.2a Watch mode (`/watch/[id]`)
- A phone-sized version of the TV board: courts, up next, queue list with names. A search box filters by name, so a parent or walk-in can find a player.
- A sticky footer offers [Join the queue] and [I was added by the organizer], which convert the watcher to a player.

### 3.3 Court call (state: called)
```
┌──────────────────────────┐
│██████████████████████████│  full-screen ball yellow
│      YOU'RE UP!          │
│                          │
│       COURT 3            │  72px
│                          │
│  You + Ben  vs  Cy + Dee │
│                          │
│  [   I'M HERE  ✓   ]     │
│      1:42 to check in    │
│                          │
│     Can't play now       │  ← text link, goes to break, no penalty
└──────────────────────────┘
```
- Vibration pattern, a chime (after the first user gesture unlocks audio), and a tab title "Court 3: you're up!".
- Phase 4: web push when the app is in the background.

### 3.4 On court (state: on_court)
- Shows "Your team" above the net and "Against" below it, in team colours, and a big "Report score" button.
- **Score pad** (shared by players and the organizer): tap who won, then tap the other side's points from a grid, then send. Three taps for a normal game. "Game to" (11 / 15 / 21, remembered per device) sets the winning score, and −/+ moves it for games won past it (12–10, 13–11).
- An opponent gets the "Confirm 11–7?" prompt with [Confirm] [Dispute].

### 3.4a Leaderboard (🏆 tab)
```
┌──────────────────────────┐
│ 🏆 Leaderboard           │
│ [ Today ] [ Venue ▾ ]    │  ← Venue: Week / Month / All time (phase 3)
│ Wins · Win% · +/- · 🔥 · │  ← category chips, scroll sideways
│ Games · Partners · ⭐    │
│──────────────────────────│
│ 1 🥇 Ana        5–1  +18 │
│ 2 🥈 Ben        4–1  +11 │
│ 3 🥉 Cy         4–2   +9 │
│ 4    Dee 🔥3    3–1   +7 │
│ ...                      │
│──────────────────────────│
│ 7  You (Jess)   3–1   +4 │  ← pinned row, highlighted
└──────────────────────────┘
```
- The "Win %" chip shows "min. 4 games" under the title, and players below the minimum are listed greyed out under "Not enough games yet".
- Tapping a row opens a mini profile: today's record and partners played with. A claimed player's profile also shows their venue rank.
- When the player moves up, a subtle "▲2" animation plays (reduced motion respected).
- When hidden: "You're hidden from leaderboards · Change" appears in place of the pinned row.

### 3.5 Session summary
- A card showing games played, W–L, partners played with, rating change (phase 3), and a "Save my stats" CTA that opens the claim flow.

## 4. Organizer flows

### 4.1 Session setup (`/admin`)
- Name, choose active courts (toggle chips), court tags, preset (Fair / Balanced / Social / Custom with sliders), check-in seconds, break timeout (default 45 min, or Off), stacks on/off, auto-approve pairs, leaderboard (On / Off / Staff only), and TV leaderboard rotation.
- [Start session] goes live and opens the console.

### 4.2 Live console (`/admin/sessions/[id]`, tablet landscape)
```
┌──────────────────────────────────────────────────────────────┐
│ ← Thursday Open  Fair     [QR] [Pause] [Undo call] [Settings] ⋯│
├───────────────────────────────────────┬──────────────────────┤
│ ┌─Court 1───── 8:12┐ ┌─Court 2 ─ 3:40┐│ Queue (14)  + Walk-in│
│ │▌Ana 3.5  Ben 3.0 │ │▌Eli  Fay      ││ 1 Ivy   3.5  12m  ⋮  │
│ │░░░░░░ net ░░░░░░░│ │░░░░ net ░░░░░░││ 2 Jo    3.0  10m  ⋮  │
│ │▌Cy 3.5   Dee 4.0 │ │▌Gus  Hal      ││ 3 Jess  3.5   9m  ⋮  │
│ │[Enter score]  [⋯]│ │[Enter score][⋯]││ 4 Kai+3 (stack)  7m  │
│ └──────────────────┘ └───────────────┘│ ...                  │
│ ┌─Court 3──────────┐ ┌─Court 4 ─ 1:15┐│ On break (2)         │
│ │ A slots ┆ B slots│ │▌(✓Lu) (○Max)  ││ Lu, Max              │
│ │ [Fill court]     │ │▌(✓Ana)(○Tom)  ││                      │
│ │                  │ │2/4 [Check in all]                     │
│ └──────────────────┘ └───────────────┘│                      │
└───────────────────────────────────────┴──────────────────────┘
```
- Drag a player from the queue onto a court slot to override. Drag between courts to swap.
- The **Fill court** preview shows the engine's pick and why ("waited longest; balanced 3.4 vs 3.5"), with [Accept] [Shuffle].
- The ⋮ menu on each player offers: move to front, send on break, mark as left, kick, edit rating, and merge. A small "New level" badge appears on players who changed their rating this session.
- **In play:** the card shows the elapsed time and an **Enter score** button, which opens the score pad and frees the court on save (it counts as confirmed). The ⋯ menu holds **Substitute** (pick a player, defaulting to the head of the queue) and **End without score**.
- **Calling:** the header counts down the check-in time. Each player is a chip: solid green with a check once they're in, dashed until then; tapping a chip checks that player in. "2/4" sits next to a **Check in all** button.
- **Header:** no status badge while the session runs (only "Paused" is shown). Join QR, Pause/Resume, Undo call and Settings stay visible; Kiosk mode, Audit log and End session sit in the ⋯ menu.
- **Scores to confirm:** a tray lists reported scores the other team hasn't answered, each with a one-tap **Confirm**. The court card's "Last" strip has the same button. Unanswered scores still count on their own after 10 minutes.
- **Stack requests:** a "Stack requests (2)" tray above the queue lists each request ("Stack of 4: Jess, Ben, Cy, Dee — plays at Jess's turn (#6)") with [Approve] [Decline]. Approved stacks appear in the queue as one row with a link icon. Pairs show as "Ana + Ben" with the same icon.
- **Calling a walk-in:** the court card shows a dark banner with a megaphone icon, "Call out Rosa, Tom", until they're checked in. Walk-ins carry a phone-off icon everywhere.

### 4.2a Add walk-in
```
┌─ Add walk-in ──────────────┐
│ Name   [ Rosa          ]   │
│ Level  3.0  ●──●─────○     │
│                            │
│        [ Add to queue ]    │
└────────────────────────────┘
        ↓ success
┌────────────────────────────┐
│ Rosa is #9 in line         │
│ Claim code:  K 7 Q M       │  ← big, readable aloud
│ "Scan the QR any time and  │
│  enter this code to follow │
│  on your phone."           │
└────────────────────────────┘
```
- The claim code can be shown again from the player's ⋮ menu.

### 4.2b Kiosk mode (phase 2)
- Full-screen tablet join form: name and level only. Each submit shows the claim code screen for 10 seconds, then resets. The organizer must be logged in to start it, and exiting needs a PIN.

### 4.3 Players tab
- Search, a list with status, games played and a 📵 walk-in badge, walk-in add, show claim code, and merge duplicates.

## 5. TV display (`/display/[id]`, 16:9, dark)
```
┌──────────────────────────────────────────────────────────────────┐
│ DINQ · Thursday Open Play                         7:42 PM        │
├────────────────────┬────────────────────┬───────────────┬────────┤
│ COURT 1     8:12   │ COURT 2     3:40   │ UP NEXT       │ ▓▓▓▓▓▓ │
│ Ana · Ben          │ Eli · Fay          │ 1 Ivy  Jo     │ ▓ QR ▓ │
│   vs               │   vs               │   Jess  Kai   │ ▓▓▓▓▓▓ │
│ Cy  · Dee          │ Gus · Hal          │ 2 Lu  Max     │ Scan to│
├────────────────────┼────────────────────┤   Ned  Oz     │  join  │
│ COURT 3  CALLING   │ COURT 4     0:45   │               │        │
│ ...                │                    │ 14 waiting    │        │
└────────────────────┴────────────────────┴───────────────┴────────┘
```
- Names use 40px+ type, each team on its side of the net. A court that is calling players gets a steady yellow border and a "Calling" label with a bell; nothing flashes. The join QR stays the same for the whole session.
- **Leaderboard rotation:** while no court is calling players, the TV alternates every 30 seconds between the court board and a full-screen "Today's leaders" board. It shows the top 5 in Most wins, Hot streak and Iron player side by side. Any court call immediately cuts back to the court board.
- **Walk-ins are called on the TV:** names on a calling court show at 1.5× size, with walk-ins listed first and marked 📢, so phoneless players can read their own call from across the courts.

## 6. States
| State | Treatment |
|---|---|
| Loading | Skeleton court cards. No spinners on the player's main view for more than 300 ms. |
| Empty queue | "Everyone's playing", with the join QR on the console |
| Offline / reconnecting | Sticky amber banner "Reconnecting…". Actions queue optimistically and retry. |
| Session paused | Grey overlay "Paused by organizer" with the queue still visible |
| Session ended | Redirect to the summary |
| Error | Inline message with a retry button. Never a dead end. |

## 7. Accessibility
- WCAG 2.2 AA contrast. Yellow-on-green is used only at large sizes; otherwise ink on yellow.
- The court call is conveyed through text, colour, vibration and sound together. It works with VoiceOver and TalkBack through an `aria-live="assertive"` region.
- All drag-and-drop actions have menu equivalents.
- Respects reduced motion and dynamic type up to 200%.

## 8. Copy tone
Friendly and short, with pickleball flavour used sparingly ("You're up!", "Dink break"). Use numbers, not words, for positions and courts.
