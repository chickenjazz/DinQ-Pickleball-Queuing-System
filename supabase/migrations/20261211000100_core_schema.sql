-- Dinq core schema: enums, tables, constraints, indexes (docs/SCHEMA.md §1–4).

create extension if not exists pgcrypto with schema extensions;

-- Internal helpers live here; this schema is not exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Enums
-- ---------------------------------------------------------------------------
create type public.session_status  as enum ('draft', 'live', 'paused', 'ended');
create type public.player_status   as enum ('ready', 'called', 'on_court', 'break', 'left');
create type public.match_status    as enum ('called', 'in_progress', 'completed', 'cancelled', 'disputed');
create type public.stack_kind      as enum ('group', 'pair');
create type public.stack_status    as enum ('forming', 'pending_approval', 'active', 'playing', 'completed', 'cancelled', 'declined');
create type public.staff_role      as enum ('owner', 'organizer');
create type public.matching_preset as enum ('fair', 'balanced', 'social', 'custom');
create type public.rating_mode     as enum ('internal', 'dupr');

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------
create table public.venues (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null,
  slug        text unique,
  timezone    text not null default 'UTC',
  rating_mode public.rating_mode not null default 'internal',
  settings    jsonb not null default '{}'::jsonb,
  venue_leaderboard_visibility text not null default 'on'
    check (venue_leaderboard_visibility in ('on', 'off', 'staff'))
);

create table public.venue_staff (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  venue_id   uuid not null references public.venues (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.staff_role not null default 'organizer',
  unique (venue_id, user_id)
);
create index venue_staff_user_idx on public.venue_staff (user_id);

create table public.courts (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  venue_id    uuid not null references public.venues (id) on delete cascade,
  label       text not null,
  sort_order  int not null default 0,
  default_tag text,
  active      boolean not null default true
);
create index courts_venue_idx on public.courts (venue_id, sort_order);

create table public.sessions (
  id                     uuid primary key default gen_random_uuid(),
  created_at             timestamptz not null default now(),
  venue_id               uuid not null references public.venues (id) on delete cascade,
  name                   text,
  status                 public.session_status not null default 'draft',
  preset                 public.matching_preset not null default 'fair',
  weights                jsonb not null default '{}'::jsonb,
  checkin_seconds        int not null default 120 check (checkin_seconds > 0),
  stacks_enabled         boolean not null default true,
  auto_approve_pairs     boolean not null default false,
  leaderboard_visibility text not null default 'on'
    check (leaderboard_visibility in ('on', 'off', 'staff')),
  tv_rotate_leaderboard  boolean not null default true,
  break_timeout_minutes  int default 45 check (break_timeout_minutes is null or break_timeout_minutes > 0),
  avg_game_seconds       int not null default 900,
  started_at             timestamptz,
  paused_at              timestamptz,
  ended_at               timestamptz
);
create unique index one_live_session_per_venue on public.sessions (venue_id)
  where status in ('live', 'paused');

create table public.session_courts (
  session_id uuid not null references public.sessions (id) on delete cascade,
  court_id   uuid not null references public.courts (id) on delete cascade,
  created_at timestamptz not null default now(),
  tag        text,
  active     boolean not null default true,
  primary key (session_id, court_id)
);

create table public.session_join_tokens (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz,
  revoked    boolean not null default false
);
create index session_join_tokens_token_hash_idx on public.session_join_tokens (token_hash);
create index session_join_tokens_session_idx on public.session_join_tokens (session_id);

create table public.players (
  id                     uuid primary key default gen_random_uuid(),
  created_at             timestamptz not null default now(),
  auth_user_id           uuid unique references auth.users (id) on delete set null,
  display_name           text not null check (char_length(btrim(display_name)) between 1 and 24),
  self_rating            numeric(2,1) check (self_rating between 2.0 and 5.0),
  dupr_rating            numeric(4,3) check (dupr_rating between 2.000 and 8.000),
  dupr_id                text,
  elo                    numeric,
  games_total            int not null default 0,
  is_walk_in             boolean not null default false,
  claim_code             text check (claim_code is null or claim_code ~ '^[A-HJ-NP-Z2-9]{4}$'),
  claimed_at             timestamptz,
  merged_into            uuid references public.players (id),
  hide_from_leaderboards boolean not null default false,
  constraint players_has_rating check (self_rating is not null or dupr_rating is not null)
);
create unique index players_claim_code on public.players (claim_code) where claim_code is not null;

create table public.session_players (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  session_id        uuid not null references public.sessions (id) on delete cascade,
  player_id         uuid not null references public.players (id) on delete cascade,
  status            public.player_status not null default 'ready',
  wait_since        timestamptz not null default now(),
  games_played      int not null default 0,
  sit_outs_in_a_row int not null default 0,
  break_started_at  timestamptz,
  idle_prompted_at  timestamptz,
  rating_changed_at timestamptz,
  court_tag_pref    text,
  no_show_count     int not null default 0,
  added_by_staff    boolean not null default false,
  joined_at         timestamptz not null default now(),
  left_at           timestamptz,
  -- Not in SCHEMA.md: set by staff_kick so join_session refuses a kicked player.
  kicked_at         timestamptz,
  unique (session_id, player_id)
);
create index session_players_queue_idx on public.session_players (session_id, status, wait_since);
create index session_players_player_idx on public.session_players (player_id);

create table public.matches (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  session_id   uuid not null references public.sessions (id) on delete cascade,
  court_id     uuid not null references public.courts (id),
  status       public.match_status not null default 'called',
  source       text not null default 'auto' check (source in ('auto', 'manual', 'stack')),
  engine_score numeric,
  called_at    timestamptz not null default now(),
  started_at   timestamptz,
  ended_at     timestamptz,
  score_a      smallint check (score_a >= 0),
  score_b      smallint check (score_b >= 0),
  reported_by  uuid references public.players (id),
  confirmed_by uuid references public.players (id)
);
create index matches_session_status_idx on public.matches (session_id, status);
create unique index one_active_match_per_court on public.matches (court_id)
  where status in ('called', 'in_progress');

create table public.match_players (
  match_id      uuid not null references public.matches (id) on delete cascade,
  player_id     uuid not null references public.players (id),
  created_at    timestamptz not null default now(),
  team          char(1) not null check (team in ('A', 'B')),
  checked_in_at timestamptz,
  primary key (match_id, player_id)
);
create index match_players_player_idx on public.match_players (player_id);

create table public.stacks (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  session_id   uuid not null references public.sessions (id) on delete cascade,
  kind         public.stack_kind not null,
  code         text not null check (code ~ '^[A-HJ-NP-Z2-9]{4}$'),
  created_by   uuid references public.players (id),
  status       public.stack_status not null default 'forming',
  approved_by  uuid references auth.users (id),
  approved_at  timestamptz,
  match_id     uuid references public.matches (id) on delete set null,
  games_played int not null default 0,
  ended_at     timestamptz
);
create index stacks_session_status_idx on public.stacks (session_id, status);
-- "4-char join code, unique per live session": unique among open stacks of a session.
create unique index stacks_open_code on public.stacks (session_id, code)
  where status in ('forming', 'pending_approval', 'active', 'playing');

create table public.stack_members (
  stack_id   uuid not null references public.stacks (id) on delete cascade,
  player_id  uuid not null references public.players (id),
  created_at timestamptz not null default now(),
  primary key (stack_id, player_id)
);
create index stack_members_player_idx on public.stack_members (player_id);

create table public.rating_events (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  player_id  uuid not null references public.players (id),
  match_id   uuid references public.matches (id) on delete set null,
  elo_before numeric,
  elo_after  numeric
);
create index rating_events_player_idx on public.rating_events (player_id);

create table public.audit_log (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  session_id uuid references public.sessions (id) on delete cascade,
  actor_id   uuid,  -- auth.users.id of the caller; null = system/engine
  action     text not null,
  payload    jsonb not null default '{}'::jsonb
);
create index audit_log_session_idx on public.audit_log (session_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, action, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Triggers
-- ---------------------------------------------------------------------------

-- Stack size and membership rules (SCHEMA §3 stack_members).
create or replace function private.stack_members_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_stack public.stacks;
  v_count int;
begin
  select * into v_stack from public.stacks where id = new.stack_id for update;

  select count(*) into v_count from public.stack_members where stack_id = new.stack_id;
  if v_count >= (case v_stack.kind when 'group' then 4 else 2 end) then
    raise exception 'stack is full' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.stack_members sm
    join public.stacks s on s.id = sm.stack_id
    where sm.player_id = new.player_id
      and s.session_id = v_stack.session_id
      and s.kind = v_stack.kind
      and s.id <> v_stack.id
      and s.status in ('forming', 'pending_approval', 'active', 'playing')
  ) then
    raise exception 'player is already in an open % stack in this session', v_stack.kind
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger stack_members_guard
  before insert on public.stack_members
  for each row execute function private.stack_members_guard();

-- Session lifecycle timestamps; claim codes of a session's walk-ins expire with it.
create or replace function private.sessions_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'live' and new.started_at is null then
      new.started_at := now();
    end if;
    if new.status = 'paused' then
      new.paused_at := now();
    elsif new.status = 'live' then
      new.paused_at := null;
    end if;
    if new.status = 'ended' then
      new.ended_at := coalesce(new.ended_at, now());
      update public.players p
         set claim_code = null
       where p.claim_code is not null
         and exists (select 1 from public.session_players sp
                      where sp.player_id = p.id and sp.session_id = new.id)
         and not exists (select 1 from public.session_players sp
                          join public.sessions s on s.id = sp.session_id
                         where sp.player_id = p.id and s.id <> new.id and s.status <> 'ended');
    end if;
  end if;
  return new;
end;
$$;

create trigger sessions_status_change
  before update of status on public.sessions
  for each row execute function private.sessions_status_change();
