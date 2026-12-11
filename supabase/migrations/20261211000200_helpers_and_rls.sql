-- Helper functions (SCHEMA §5) and row level security (SCHEMA §6, ARCHITECTURE §8).

-- ---------------------------------------------------------------------------
-- Helper functions. Security definer so policies can call them without
-- recursing through RLS on the tables they read.
-- ---------------------------------------------------------------------------
create or replace function public.current_player_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.players p where p.auth_user_id = auth.uid() limit 1;
$$;

create or replace function public.is_venue_staff(venue uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.venue_staff vs
    where vs.venue_id = venue and vs.user_id = auth.uid()
  );
$$;

create or replace function public.is_venue_owner(venue uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.venue_staff vs
    where vs.venue_id = venue and vs.user_id = auth.uid() and vs.role = 'owner'
  );
$$;

create or replace function public.is_session_member(session uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.session_players sp
    join public.players p on p.id = sp.player_id
    where sp.session_id = session and p.auth_user_id = auth.uid()
  );
$$;

create or replace function public.session_venue(session uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.venue_id from public.sessions s where s.id = session;
$$;

-- Member or staff of the session's venue: the read rule for most session data.
create or replace function public.can_view_session(session uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_session_member(session)
      or public.is_venue_staff(public.session_venue(session));
$$;

-- True when the caller may see this player's public columns: the caller shares a
-- session with them, or is staff of a venue where they played.
create or replace function public.can_view_player(player uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.session_players sp
    join public.sessions s on s.id = sp.session_id
    where sp.player_id = player
      and (public.is_session_member(sp.session_id) or public.is_venue_staff(s.venue_id))
  );
$$;

-- Internal: raise unless the caller is staff of the venue (or a trusted server role).
create or replace function private.is_trusted_server()
returns boolean
language sql
stable
set search_path = ''
as $$
  -- service_role JWT (PostgREST), or a direct DB connection that has not switched
  -- to a client role (e.g. the Next.js server's postgres.js connection).
  select coalesce(auth.role(), '') = 'service_role'
      or coalesce(current_setting('role', true), 'none') in ('none', 'service_role', 'postgres');
$$;

create or replace function private.assert_staff(venue uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if venue is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not (private.is_trusted_server() or public.is_venue_staff(venue)) then
    raise exception 'staff only' using errcode = '42501';
  end if;
end;
$$;

grant usage on schema private to anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS: enable everywhere.
-- ---------------------------------------------------------------------------
alter table public.venues              enable row level security;
alter table public.venue_staff         enable row level security;
alter table public.courts              enable row level security;
alter table public.sessions            enable row level security;
alter table public.session_courts      enable row level security;
alter table public.session_join_tokens enable row level security;
alter table public.players             enable row level security;
alter table public.session_players     enable row level security;
alter table public.matches             enable row level security;
alter table public.match_players       enable row level security;
alter table public.stacks              enable row level security;
alter table public.stack_members       enable row level security;
alter table public.rating_events       enable row level security;
alter table public.audit_log           enable row level security;

-- venues: public read, staff write. Creating a venue goes through create_venue().
create policy venues_select on public.venues for select using (true);
create policy venues_update on public.venues for update
  using (public.is_venue_staff(id)) with check (public.is_venue_staff(id));
create policy venues_delete on public.venues for delete using (public.is_venue_owner(id));

-- courts: public read, staff write.
create policy courts_select on public.courts for select using (true);
create policy courts_insert on public.courts for insert
  to authenticated with check (public.is_venue_staff(venue_id));
create policy courts_update on public.courts for update
  to authenticated using (public.is_venue_staff(venue_id)) with check (public.is_venue_staff(venue_id));
create policy courts_delete on public.courts for delete
  to authenticated using (public.is_venue_staff(venue_id));

-- venue_staff: staff of the venue read; owners write.
create policy venue_staff_select on public.venue_staff for select
  to authenticated using (public.is_venue_staff(venue_id));
create policy venue_staff_insert on public.venue_staff for insert
  to authenticated with check (public.is_venue_owner(venue_id));
create policy venue_staff_update on public.venue_staff for update
  to authenticated using (public.is_venue_owner(venue_id)) with check (public.is_venue_owner(venue_id));
create policy venue_staff_delete on public.venue_staff for delete
  to authenticated using (public.is_venue_owner(venue_id));

-- sessions: public read, staff write.
create policy sessions_select on public.sessions for select using (true);
create policy sessions_insert on public.sessions for insert
  to authenticated with check (public.is_venue_staff(venue_id));
create policy sessions_update on public.sessions for update
  to authenticated using (public.is_venue_staff(venue_id)) with check (public.is_venue_staff(venue_id));
create policy sessions_delete on public.sessions for delete
  to authenticated using (public.is_venue_staff(venue_id));

-- session_courts: public read, staff write.
create policy session_courts_select on public.session_courts for select using (true);
create policy session_courts_insert on public.session_courts for insert
  to authenticated with check (public.is_venue_staff(public.session_venue(session_id)));
create policy session_courts_update on public.session_courts for update
  to authenticated using (public.is_venue_staff(public.session_venue(session_id)))
  with check (public.is_venue_staff(public.session_venue(session_id)));
create policy session_courts_delete on public.session_courts for delete
  to authenticated using (public.is_venue_staff(public.session_venue(session_id)));

-- session_join_tokens: no policies at all (RPC / service role only).
revoke all on public.session_join_tokens from anon, authenticated;

-- players: own full row, or the public columns of players in a shared session.
-- Column privileges keep auth_user_id, claim_code, dupr_id, elo, merged_into and
-- claimed_at away from clients; get_my_player() returns the caller's full row and
-- staff_session_roster() returns claim codes to staff.
create policy players_select on public.players for select
  to authenticated using (auth_user_id = auth.uid() or public.can_view_player(id));
create policy players_update_own on public.players for update
  to authenticated using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());

revoke all on public.players from anon, authenticated;
grant select (id, created_at, display_name, self_rating, dupr_rating, games_total,
              is_walk_in, hide_from_leaderboards)
  on public.players to authenticated;
-- Ratings change through update_my_rating() so rating_changed_at and the audit log stay correct.
grant update (display_name, hide_from_leaderboards, dupr_id) on public.players to authenticated;

-- session_players: members + staff read; writes through RPCs only.
create policy session_players_select on public.session_players for select
  to authenticated using (public.can_view_session(session_id));
revoke insert, update, delete on public.session_players from anon, authenticated;

-- matches / match_players: members + staff read; writes through RPCs only.
create policy matches_select on public.matches for select
  to authenticated using (public.can_view_session(session_id));
revoke insert, update, delete on public.matches from anon, authenticated;

create policy match_players_select on public.match_players for select
  to authenticated using (
    exists (select 1 from public.matches m
            where m.id = match_id and public.can_view_session(m.session_id))
  );
revoke insert, update, delete on public.match_players from anon, authenticated;

-- stacks / stack_members: members + staff read; writes through RPCs only.
create policy stacks_select on public.stacks for select
  to authenticated using (public.can_view_session(session_id));
revoke insert, update, delete on public.stacks from anon, authenticated;

create policy stack_members_select on public.stack_members for select
  to authenticated using (
    exists (select 1 from public.stacks s
            where s.id = stack_id and public.can_view_session(s.session_id))
  );
revoke insert, update, delete on public.stack_members from anon, authenticated;

-- rating_events: own rows; writes by the service role.
create policy rating_events_select on public.rating_events for select
  to authenticated using (player_id = public.current_player_id());
revoke insert, update, delete on public.rating_events from anon, authenticated;

-- audit_log: staff read; inserts happen inside RPCs only.
create policy audit_log_select on public.audit_log for select
  to authenticated using (public.is_venue_staff(public.session_venue(session_id)));
revoke insert, update, delete on public.audit_log from anon, authenticated;

-- Anonymous (logged-out) callers write nothing anywhere.
revoke insert, update, delete on public.venues, public.venue_staff, public.courts,
  public.sessions, public.session_courts from anon;
