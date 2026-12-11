# Dinq Studio: Pickleball Open-Play Queueing

Dinq is a web app for pickleball open play, with no login. Players scan a QR code at the venue, get their own persistent session on their phone, and join a live queue. A matchmaking engine fills courts fairly, weighing wait time, skill balance and partner variety, and supports organizer-approved stacks: groups of 4 for a single game, or partner pairs. Organizers run the session from a tablet console, and a courtside TV shows who's playing and who's up next.

**Stack:** Next.js (App Router) · Supabase (Postgres, Realtime, anonymous auth) · Tailwind + shadcn/ui · Vercel

## Docs
- [PRD](./docs/PRD.md): problem, personas, features by phase, user stories, metrics
- [Architecture](./docs/ARCHITECTURE.md): system design, identity, matchmaking algorithm, realtime, security
- [Schema](./docs/SCHEMA.md): tables, enums, RLS, RPCs
- [Design](./docs/DESIGN.md): screens, flows, visual language, accessibility
- [Plan](./docs/PLAN.md): phased roadmap, acceptance criteria, risks, open questions
