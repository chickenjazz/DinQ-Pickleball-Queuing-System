-- Phase-1 RPCs (SCHEMA §7, ARCHITECTURE §3, §4, §7). All security definer with an
-- empty search_path and schema-qualified names. Execute grants are in a later migration.

-- ===========================================================================
-- Internal helpers (schema private, never exposed through the Data API)
-- ===========================================================================

create or replace function private.lock_session(p_session uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext(p_session::text));
$$;

create or replace function private.audit(p_session uuid, p_action text, p_payload jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (session_id, actor_id, action, payload)
  values (p_session, auth.uid(), p_action, coalesce(p_payload, '{}'::jsonb));
$$;

create or replace function private.hash_token(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');
$$;

-- 4 characters from an unambiguous alphabet (no 0/O/1/I).
create or replace function private.gen_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(b, i) % 32), 1), '' order by i)
  from (select extensions.gen_random_bytes(4) as b) r, generate_series(0, 3) as i;
$$;

-- Resolve a raw join token to its session. The session must be live or paused.
create or replace function private.session_from_token(p_token text)
returns public.sessions
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
begin
  select s.* into v_session
  from public.session_join_tokens t
  join public.sessions s on s.id = t.session_id
  where t.token_hash = private.hash_token(coalesce(p_token, ''))
    and not t.revoked
    and (t.expires_at is null or t.expires_at > now())
  order by t.created_at desc
  limit 1;

  if v_session.id is null then
    raise exception 'invalid or expired join token' using errcode = '28000';
  end if;
  if v_session.status not in ('live', 'paused') then
    raise exception 'session is not open for joining' using errcode = 'P0001';
  end if;
  return v_session;
end;
$$;

create or replace function private.require_player()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pid uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_pid := public.current_player_id();
  if v_pid is null then
    raise exception 'no player for this user; join a session first' using errcode = 'P0002';
  end if;
  return v_pid;
end;
$$;

-- True if the player is in a called / in-progress match of the session.
create or replace function private.in_active_match(p_session uuid, p_player uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.match_players mp
    join public.matches m on m.id = mp.match_id
    where m.session_id = p_session and mp.player_id = p_player
      and m.status in ('called', 'in_progress')
  );
$$;

-- Longest-waiting ready player who is free to be picked as a solo.
create or replace function private.queue_head(p_session uuid, p_exclude uuid[] default '{}')
returns uuid
language sql
stable
set search_path = ''
as $$
  select sp.player_id
  from public.session_players sp
  where sp.session_id = p_session
    and sp.status = 'ready'
    and sp.kicked_at is null
    and not (sp.player_id = any (coalesce(p_exclude, '{}')))
    and not private.in_active_match(p_session, sp.player_id)
    and not exists (
      select 1 from public.stack_members sm
      join public.stacks s on s.id = sm.stack_id
      where sm.player_id = sp.player_id and s.session_id = p_session
        and s.status in ('active', 'playing'))
  order by sp.wait_since, sp.player_id
  limit 1;
$$;

-- Earliest wait_since among ready players (the head of the line), excluding some.
create or replace function private.queue_front(p_session uuid, p_exclude uuid[] default '{}')
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select min(sp.wait_since)
  from public.session_players sp
  where sp.session_id = p_session and sp.status = 'ready'
    and not (sp.player_id = any (coalesce(p_exclude, '{}')));
$$;

-- Leaving cancels open groups and unstacks pairs the player is in.
create or replace function private.leave_stacks(p_session uuid, p_player uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.stacks s
     set status = 'cancelled', ended_at = now()
   where s.session_id = p_session
     and s.status in ('forming', 'pending_approval', 'active')
     and exists (select 1 from public.stack_members sm
                  where sm.stack_id = s.id and sm.player_id = p_player);
$$;

-- Status transitions shared by set_my_status and staff_set_player_status,
-- applying the wait-credit rules of SCHEMA §3.
create or replace function private.apply_status(
  p_session uuid, p_player uuid, p_status public.player_status, p_by_staff boolean)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sp public.session_players;
begin
  select * into v_sp from public.session_players
   where session_id = p_session and player_id = p_player
   for update;
  if not found then
    raise exception 'player is not in this session' using errcode = 'P0002';
  end if;

  if p_status in ('called', 'on_court') then
    raise exception 'status % is set by court assignment only', p_status using errcode = 'P0001';
  end if;
  if v_sp.status in ('called', 'on_court') then
    raise exception 'player is on a court; use decline_call, staff_substitute or staff_end_match'
      using errcode = 'P0001';
  end if;
  if v_sp.status = 'left' and p_status <> 'left' and not p_by_staff then
    raise exception 'player has left; rejoin with join_session' using errcode = 'P0001';
  end if;

  if p_status = 'break' then
    if v_sp.status = 'ready' then
      update public.session_players
         set status = 'break', break_started_at = now(), idle_prompted_at = null
       where id = v_sp.id returning * into v_sp;
    elsif v_sp.status = 'break' then
      -- "Still here?" acknowledged: bank the frozen time, restart the break clock.
      update public.session_players
         set wait_since = wait_since + (now() - coalesce(break_started_at, now())),
             break_started_at = now(), idle_prompted_at = null
       where id = v_sp.id returning * into v_sp;
    else -- left → break (staff only)
      update public.session_players
         set status = 'break', wait_since = now(), break_started_at = now(),
             idle_prompted_at = null, left_at = null
       where id = v_sp.id returning * into v_sp;
    end if;

  elsif p_status = 'ready' then
    if v_sp.status = 'break' then
      update public.session_players
         set status = 'ready',
             wait_since = wait_since + (now() - coalesce(break_started_at, now())),
             break_started_at = null, idle_prompted_at = null
       where id = v_sp.id returning * into v_sp;
    elsif v_sp.status = 'left' then -- staff re-admit: back of the line
      update public.session_players
         set status = 'ready', wait_since = now(), left_at = null,
             break_started_at = null, idle_prompted_at = null
       where id = v_sp.id returning * into v_sp;
    end if;

  elsif p_status = 'left' then
    if v_sp.status <> 'left' then
      update public.session_players
         set status = 'left', left_at = now(), break_started_at = null, idle_prompted_at = null
       where id = v_sp.id returning * into v_sp;
      perform private.leave_stacks(p_session, p_player);
    end if;
  end if;

  return v_sp;
end;
$$;

-- Return a cancelled call's players to the queue at their own waits; stacks go back to active.
create or replace function private.cancel_called_match(p_match uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
begin
  update public.matches set status = 'cancelled', ended_at = now()
   where id = p_match and status = 'called'
   returning * into v_m;
  if v_m.id is null then
    raise exception 'match is not in called state' using errcode = 'P0001';
  end if;

  update public.session_players sp
     set status = 'ready'
   where sp.session_id = v_m.session_id and sp.status = 'called'
     and sp.player_id in (select mp.player_id from public.match_players mp where mp.match_id = p_match);

  update public.stacks set status = 'active', match_id = null
   where match_id = p_match and status = 'playing';
  update public.stacks s set status = 'active'
   where s.session_id = v_m.session_id and s.kind = 'pair' and s.status = 'playing'
     and not exists (
       select 1 from public.stack_members sm
       where sm.stack_id = s.id
         and private.in_active_match(v_m.session_id, sm.player_id));
end;
$$;

-- Release a finished match's players back to the queue and settle stacks.
-- p_scored = the game was played to a result (completed with score or disputed).
create or replace function private.release_match(p_match uuid, p_scored boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_ids uuid[];
  v_front timestamptz;
begin
  select * into v_m from public.matches where id = p_match;
  select coalesce(array_agg(player_id), '{}') into v_ids
    from public.match_players where match_id = p_match;

  if p_scored then
    update public.session_players
       set status = 'ready', wait_since = coalesce(v_m.ended_at, now()),
           games_played = games_played + 1,
           break_started_at = null, idle_prompted_at = null
     where session_id = v_m.session_id and player_id = any (v_ids)
       and status in ('called', 'on_court');
    update public.players set games_total = games_total + 1 where id = any (v_ids);
  else
    -- Ended early: the remaining players go to the front of the queue.
    v_front := private.queue_front(v_m.session_id, v_ids);
    update public.session_players
       set status = 'ready',
           wait_since = least(wait_since, coalesce(v_front - interval '1 second', wait_since)),
           break_started_at = null, idle_prompted_at = null
     where session_id = v_m.session_id and player_id = any (v_ids)
       and status in ('called', 'on_court');
  end if;

  -- Group: one game, then dissolved. Pair: back to active.
  update public.stacks
     set status = 'completed', ended_at = now(),
         games_played = games_played + case when p_scored then 1 else 0 end
   where match_id = p_match and kind = 'group' and status = 'playing';
  update public.stacks s
     set status = 'active', games_played = s.games_played + case when p_scored then 1 else 0 end
   where s.session_id = v_m.session_id and s.kind = 'pair' and s.status = 'playing'
     and (select count(*) from public.stack_members sm
           where sm.stack_id = s.id and sm.player_id = any (v_ids)) = 2;
end;
$$;

-- Complete a match. A score (both a and b) makes it count; no score = ended early.
create or replace function private.finish_match(p_match uuid, p_a int, p_b int, p_confirmed_by uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_was_disputed boolean;
  v_scored boolean := p_a is not null;
begin
  if (p_a is null) <> (p_b is null) then
    raise exception 'give both scores or neither' using errcode = '22023';
  end if;
  if v_scored and (p_a < 0 or p_b < 0 or p_a = p_b) then
    raise exception 'invalid score % - %', p_a, p_b using errcode = '22023';
  end if;

  select * into v_m from public.matches where id = p_match for update;
  if v_m.id is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  if v_m.status not in ('called', 'in_progress', 'disputed') then
    raise exception 'match is already %', v_m.status using errcode = 'P0001';
  end if;
  v_was_disputed := v_m.status = 'disputed';

  update public.matches
     set status = 'completed',
         score_a = p_a::smallint, score_b = p_b::smallint,
         ended_at = coalesce(case when v_was_disputed then ended_at end, now()),
         confirmed_by = p_confirmed_by
   where id = p_match
   returning * into v_m;

  if not v_was_disputed then
    perform private.release_match(p_match, v_scored);
  end if;

  if v_scored and v_m.started_at is not null then
    update public.sessions
       set avg_game_seconds = round(avg_game_seconds * 0.8
             + extract(epoch from (v_m.ended_at - v_m.started_at)) * 0.2)::int
     where id = v_m.session_id;
  end if;
  return v_m;
end;
$$;

create or replace function private.do_check_in(p_match uuid, p_player uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
begin
  select * into v_m from public.matches where id = p_match for update;
  if v_m.id is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  if v_m.status not in ('called', 'in_progress') then
    raise exception 'match is %', v_m.status using errcode = 'P0001';
  end if;

  update public.match_players set checked_in_at = coalesce(checked_in_at, now())
   where match_id = p_match and player_id = p_player;
  if not found then
    raise exception 'player is not in this match' using errcode = 'P0002';
  end if;

  if v_m.status = 'called' and not exists (
       select 1 from public.match_players where match_id = p_match and checked_in_at is null) then
    update public.matches set status = 'in_progress', started_at = now()
     where id = p_match returning * into v_m;
    update public.session_players set status = 'on_court'
     where session_id = v_m.session_id
       and player_id in (select player_id from public.match_players where match_id = p_match);
  end if;
  return v_m;
end;
$$;

-- Swap a player out of an active match. p_in null = head of the queue.
create or replace function private.substitute(
  p_match uuid, p_out uuid, p_in uuid, p_out_status public.player_status)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_ids uuid[];
  v_in uuid := p_in;
begin
  select * into v_m from public.matches where id = p_match for update;
  if v_m.status not in ('called', 'in_progress') then
    raise exception 'match is not active' using errcode = 'P0001';
  end if;
  select array_agg(player_id) into v_ids from public.match_players where match_id = p_match;
  if not (p_out = any (v_ids)) then
    raise exception 'player is not in this match' using errcode = 'P0002';
  end if;
  if p_out_status not in ('ready', 'break', 'left') then
    raise exception 'invalid status for the player taken out' using errcode = '22023';
  end if;

  if v_in is null then
    v_in := private.queue_head(v_m.session_id, v_ids);
    if v_in is null then
      raise exception 'no ready player to substitute in' using errcode = 'P0001';
    end if;
  else
    if v_in = any (v_ids) then
      raise exception 'player is already in this match' using errcode = 'P0001';
    end if;
    perform 1 from public.session_players
     where session_id = v_m.session_id and player_id = v_in and status = 'ready'
     for update;
    if not found or private.in_active_match(v_m.session_id, v_in) then
      raise exception 'player % is not ready', v_in using errcode = 'P0001';
    end if;
  end if;

  update public.match_players
     set player_id = v_in,
         checked_in_at = case when v_m.status = 'in_progress' then now() end
   where match_id = p_match and player_id = p_out;

  update public.session_players
     set status = case when v_m.status = 'in_progress' then 'on_court' else 'called' end::public.player_status,
         sit_outs_in_a_row = 0
   where session_id = v_m.session_id and player_id = v_in;

  update public.session_players
     set status = p_out_status,
         break_started_at = case when p_out_status = 'break' then now() end,
         left_at = case when p_out_status = 'left' then now() else left_at end,
         idle_prompted_at = null
   where session_id = v_m.session_id and player_id = p_out;
  if p_out_status = 'left' then
    perform private.leave_stacks(v_m.session_id, p_out);
  end if;
  -- A group no longer plays intact once a member is swapped out.
  update public.stacks set status = 'cancelled', ended_at = now()
   where match_id = p_match and status = 'playing'
     and exists (select 1 from public.stack_members sm where sm.stack_id = stacks.id and sm.player_id = p_out);
  update public.stacks s set status = 'active'
   where s.session_id = v_m.session_id and s.kind = 'pair' and s.status = 'playing'
     and exists (select 1 from public.stack_members sm where sm.stack_id = s.id and sm.player_id = p_out);

  return v_in;
end;
$$;

-- Re-point every reference from one player to another and mark the source merged.
create or replace function private.merge_players(p_from uuid, p_into uuid, p_move_auth boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from public.players;
  v_into public.players;
  r public.session_players;
  t public.session_players;
  v_rank text[] := array['left', 'break', 'ready', 'called', 'on_court'];
  v_win public.session_players;
begin
  if p_from = p_into then
    raise exception 'cannot merge a player into itself' using errcode = '22023';
  end if;
  select * into v_from from public.players where id = p_from for update;
  select * into v_into from public.players where id = p_into for update;
  if v_from.id is null or v_into.id is null then
    raise exception 'player not found' using errcode = 'P0002';
  end if;
  if v_from.merged_into is not null or v_into.merged_into is not null then
    raise exception 'player was already merged' using errcode = 'P0001';
  end if;

  -- Free the unique auth link before anything else may take it.
  update public.players
     set auth_user_id = null, claim_code = null, merged_into = p_into
   where id = p_from;

  for r in select * from public.session_players where player_id = p_from for update loop
    select * into t from public.session_players
     where session_id = r.session_id and player_id = p_into for update;
    if t.id is null then
      update public.session_players set player_id = p_into where id = r.id;
    else
      if r.status in ('called', 'on_court') and t.status in ('called', 'on_court') then
        raise exception 'both players are on a court in the same session' using errcode = 'P0001';
      end if;
      v_win := case when array_position(v_rank, r.status::text) > array_position(v_rank, t.status::text)
                    then r else t end;
      update public.session_players
         set status = v_win.status,
             wait_since = case when r.status = t.status then least(r.wait_since, t.wait_since)
                               else v_win.wait_since end,
             break_started_at = v_win.break_started_at,
             left_at = v_win.left_at,
             games_played = r.games_played + t.games_played,
             no_show_count = r.no_show_count + t.no_show_count,
             joined_at = least(r.joined_at, t.joined_at)
       where id = t.id;
      delete from public.session_players where id = r.id;
    end if;
    t := null;
  end loop;

  update public.match_players mp set player_id = p_into
   where mp.player_id = p_from
     and not exists (select 1 from public.match_players x where x.match_id = mp.match_id and x.player_id = p_into);
  delete from public.match_players where player_id = p_from;

  update public.stack_members sm set player_id = p_into
   where sm.player_id = p_from
     and not exists (select 1 from public.stack_members x where x.stack_id = sm.stack_id and x.player_id = p_into);
  delete from public.stack_members where player_id = p_from;

  update public.stacks set created_by = p_into where created_by = p_from;
  update public.matches set reported_by = p_into where reported_by = p_from;
  update public.matches set confirmed_by = p_into where confirmed_by = p_from;
  update public.rating_events set player_id = p_into where player_id = p_from;
  update public.players set merged_into = p_into where merged_into = p_from and id <> p_from;

  update public.players
     set games_total = games_total + v_from.games_total,
         self_rating = coalesce(self_rating, v_from.self_rating),
         dupr_rating = coalesce(dupr_rating, v_from.dupr_rating),
         auth_user_id = case when p_move_auth and auth_user_id is null then v_from.auth_user_id
                             else auth_user_id end,
         claimed_at = case when p_move_auth and auth_user_id is null and v_from.auth_user_id is not null
                           then coalesce(claimed_at, now()) else claimed_at end,
         is_walk_in = case when p_move_auth and auth_user_id is null and v_from.auth_user_id is not null
                           then false else is_walk_in end
   where id = p_into;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;

-- ===========================================================================
-- Public RPCs: players
-- ===========================================================================

-- The caller's own full players row (column grants hide some columns from SELECT).
create or replace function public.get_my_player()
returns public.players
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.players where auth_user_id = auth.uid();
$$;

create or replace function public.join_session(
  token text, display_name text, self_rating numeric default null, dupr_rating numeric default null)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions;
  v_mode public.rating_mode;
  v_player public.players;
  v_name text := btrim(coalesce(display_name, ''));
  v_sp public.session_players;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_session := private.session_from_token(token);
  select v.rating_mode into v_mode from public.venues v where v.id = v_session.venue_id;

  if char_length(v_name) not between 1 and 24 then
    raise exception 'display name must be 1-24 characters' using errcode = '22023';
  end if;

  select * into v_player from public.players p where p.auth_user_id = v_uid;

  if v_mode = 'internal' and coalesce(self_rating, v_player.self_rating) is null then
    raise exception 'self_rating is required' using errcode = '22023';
  end if;
  if v_mode = 'dupr' and coalesce(dupr_rating, v_player.dupr_rating, self_rating, v_player.self_rating) is null then
    raise exception 'dupr_rating (or self_rating) is required' using errcode = '22023';
  end if;

  insert into public.players as p (auth_user_id, display_name, self_rating, dupr_rating)
  values (v_uid, v_name, join_session.self_rating, join_session.dupr_rating)
  on conflict (auth_user_id) do update
     set display_name = excluded.display_name,
         self_rating = coalesce(excluded.self_rating, p.self_rating),
         dupr_rating = coalesce(excluded.dupr_rating, p.dupr_rating)
  returning * into v_player;

  select * into v_sp from public.session_players sp
   where sp.session_id = v_session.id and sp.player_id = v_player.id
   for update;

  if v_sp.id is null then
    insert into public.session_players (session_id, player_id)
    values (v_session.id, v_player.id)
    returning * into v_sp;
    perform private.audit(v_session.id, 'join', jsonb_build_object('player_id', v_player.id));
  elsif v_sp.kicked_at is not null then
    raise exception 'you were removed from this session' using errcode = '42501';
  elsif v_sp.status = 'left' then
    -- Rejoin: back of the line, games_played kept.
    update public.session_players
       set status = 'ready', wait_since = now(), left_at = null,
           break_started_at = null, idle_prompted_at = null
     where id = v_sp.id
     returning * into v_sp;
    perform private.audit(v_session.id, 'rejoin', jsonb_build_object('player_id', v_player.id));
  end if;
  return v_sp;
end;
$$;

-- Returns null (and records the failure) when the code is wrong, so the failed
-- attempt survives for rate limiting; raises on rate limit and other errors.
create or replace function public.claim_walk_in(token text, code text)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions;
  v_walk public.players;
  v_mine public.players;
  v_sp public.session_players;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  v_session := private.session_from_token(token);

  if (select count(*) from public.audit_log a
       where a.actor_id = v_uid and a.action = 'claim_failed'
         and a.created_at > now() - interval '1 minute') >= 5 then
    raise exception 'too many claim attempts; wait a minute' using errcode = '54000';
  end if;

  select p.* into v_walk
  from public.players p
  join public.session_players sp on sp.player_id = p.id and sp.session_id = v_session.id
  where p.claim_code = upper(btrim(coalesce(code, '')))
    and p.is_walk_in and p.auth_user_id is null and p.merged_into is null
  for update of p;

  if v_walk.id is null then
    perform private.audit(v_session.id, 'claim_failed', jsonb_build_object('code', left(coalesce(code, ''), 8)));
    return null;
  end if;

  perform private.lock_session(v_session.id);

  select * into v_mine from public.players p where p.auth_user_id = v_uid;
  if v_mine.id is not null then
    perform private.merge_players(v_mine.id, v_walk.id, false);
  end if;

  update public.players
     set auth_user_id = v_uid, is_walk_in = false, claim_code = null, claimed_at = now()
   where id = v_walk.id;

  perform private.audit(v_session.id, 'claim_walk_in',
    jsonb_build_object('player_id', v_walk.id, 'merged_from', v_mine.id, 'auth_user_id', v_uid));

  select * into v_sp from public.session_players sp
   where sp.session_id = v_session.id and sp.player_id = v_walk.id;
  return v_sp;
end;
$$;

create or replace function public.set_my_status(session uuid, status public.player_status)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_sp public.session_players;
begin
  perform private.lock_session(set_my_status.session);
  v_sp := private.apply_status(set_my_status.session, v_pid, set_my_status.status, false);
  perform private.audit(set_my_status.session, 'set_status',
    jsonb_build_object('player_id', v_pid, 'status', set_my_status.status));
  return v_sp;
end;
$$;

create or replace function public.update_my_rating(
  session uuid, self_rating numeric default null, dupr_rating numeric default null)
returns public.players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_before public.players;
  v_p public.players;
begin
  if self_rating is null and dupr_rating is null then
    raise exception 'give a rating' using errcode = '22023';
  end if;
  if not exists (select 1 from public.session_players sp
                  where sp.session_id = update_my_rating.session and sp.player_id = v_pid) then
    raise exception 'player is not in this session' using errcode = 'P0002';
  end if;

  select * into v_before from public.players where id = v_pid;
  update public.players p
     set self_rating = coalesce(update_my_rating.self_rating, p.self_rating),
         dupr_rating = coalesce(update_my_rating.dupr_rating, p.dupr_rating),
         -- Fewer than 5 rated games: drop Elo-lite so it re-seeds from the new rating.
         elo = case when (select count(*) from public.rating_events re where re.player_id = p.id) < 5
                    then null else p.elo end
   where p.id = v_pid
   returning * into v_p;

  update public.session_players sp set rating_changed_at = now()
   where sp.session_id = update_my_rating.session and sp.player_id = v_pid;

  perform private.audit(update_my_rating.session, 'rating_change', jsonb_build_object(
    'player_id', v_pid,
    'self_rating_before', v_before.self_rating, 'self_rating_after', v_p.self_rating,
    'dupr_rating_before', v_before.dupr_rating, 'dupr_rating_after', v_p.dupr_rating));
  return v_p;
end;
$$;

-- "Can't play now": leave the call, refill from the queue, go to break with no penalty.
create or replace function public.decline_call(match uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_session uuid;
  v_m public.matches;
  v_team char(1);
  v_others uuid[];
  v_in uuid;
begin
  select m.session_id into v_session from public.matches m where m.id = decline_call.match;
  if v_session is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_session);

  select * into v_m from public.matches m where m.id = decline_call.match for update;
  if v_m.status <> 'called' then
    raise exception 'match is not waiting for check-in' using errcode = 'P0001';
  end if;
  delete from public.match_players mp
   where mp.match_id = v_m.id and mp.player_id = v_pid
   returning mp.team into v_team;
  if v_team is null then
    raise exception 'you are not in this match' using errcode = 'P0002';
  end if;

  update public.session_players
     set status = 'break', break_started_at = now(), idle_prompted_at = null
   where session_id = v_session and player_id = v_pid;
  update public.stacks set status = 'cancelled', ended_at = now()
   where match_id = v_m.id and status = 'playing';
  update public.stacks s set status = 'active'
   where s.session_id = v_session and s.kind = 'pair' and s.status = 'playing'
     and exists (select 1 from public.stack_members sm where sm.stack_id = s.id and sm.player_id = v_pid);

  select array_agg(mp.player_id) into v_others from public.match_players mp where mp.match_id = v_m.id;
  v_in := private.queue_head(v_session, v_others || v_pid);

  if v_in is not null then
    insert into public.match_players (match_id, player_id, team) values (v_m.id, v_in, v_team);
    update public.session_players set status = 'called', sit_outs_in_a_row = 0
     where session_id = v_session and player_id = v_in;
  else
    perform private.cancel_called_match(v_m.id);
  end if;

  perform private.audit(v_session, 'decline_call',
    jsonb_build_object('match_id', v_m.id, 'player_id', v_pid, 'replacement', v_in));
  select * into v_m from public.matches m where m.id = decline_call.match;
  return v_m;
end;
$$;

create or replace function public.check_in(match uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
begin
  return private.do_check_in(check_in.match, v_pid);
end;
$$;

create or replace function public.report_score(match uuid, a int, b int)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_m public.matches;
begin
  if a is null or b is null or a < 0 or b < 0 or a = b then
    raise exception 'invalid score' using errcode = '22023';
  end if;
  select * into v_m from public.matches m where m.id = report_score.match for update;
  if v_m.id is null or not exists (
       select 1 from public.match_players mp where mp.match_id = v_m.id and mp.player_id = v_pid) then
    raise exception 'you are not in this match' using errcode = 'P0002';
  end if;
  if v_m.status <> 'in_progress' then
    raise exception 'match is %', v_m.status using errcode = 'P0001';
  end if;

  update public.matches m
     set score_a = a::smallint, score_b = b::smallint, reported_by = v_pid, confirmed_by = null
   where m.id = v_m.id
   returning * into v_m;
  perform private.audit(v_m.session_id, 'report_score',
    jsonb_build_object('match_id', v_m.id, 'player_id', v_pid, 'a', a, 'b', b));
  return v_m;
end;
$$;

create or replace function public.confirm_score(match uuid, agree boolean)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_m public.matches;
  v_my_team char(1);
  v_rep_team char(1);
begin
  select m.* into v_m from public.matches m where m.id = confirm_score.match;
  if v_m.id is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_m.session_id);
  select * into v_m from public.matches m where m.id = confirm_score.match for update;

  select mp.team into v_my_team from public.match_players mp
   where mp.match_id = v_m.id and mp.player_id = v_pid;
  if v_my_team is null then
    raise exception 'you are not in this match' using errcode = 'P0002';
  end if;
  if v_m.status <> 'in_progress' or v_m.reported_by is null then
    raise exception 'no reported score to confirm' using errcode = 'P0001';
  end if;
  select mp.team into v_rep_team from public.match_players mp
   where mp.match_id = v_m.id and mp.player_id = v_m.reported_by;
  if v_rep_team is not distinct from v_my_team then
    raise exception 'the score must be confirmed by the opposite team' using errcode = '42501';
  end if;

  if agree then
    v_m := private.finish_match(v_m.id, v_m.score_a, v_m.score_b, v_pid);
    perform private.audit(v_m.session_id, 'confirm_score',
      jsonb_build_object('match_id', v_m.id, 'player_id', v_pid));
  else
    update public.matches m set status = 'disputed', ended_at = now()
     where m.id = v_m.id returning * into v_m;
    perform private.release_match(v_m.id, true);
    perform private.audit(v_m.session_id, 'score_dispute',
      jsonb_build_object('match_id', v_m.id, 'player_id', v_pid,
                         'a', v_m.score_a, 'b', v_m.score_b));
  end if;
  return v_m;
end;
$$;

-- ===========================================================================
-- Assignment (service role only) and the expiry sweep
-- ===========================================================================

-- picks: [{"player_id": uuid, "team": "A"|"B"}, ...] — 4 players (or 2 for a forced singles fill).
-- passed_over: ready players the engine considered but did not pick (sit_outs_in_a_row += 1).
create or replace function public.assign_court(
  session uuid, court uuid, picks jsonb, source text default 'auto',
  engine_score numeric default null, passed_over uuid[] default null)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
  v_n int;
  v_ids uuid[];
  v_bad uuid;
  v_m public.matches;
  v_before jsonb;
begin
  if not private.is_trusted_server() then
    raise exception 'assign_court is server-only' using errcode = '42501';
  end if;

  perform private.lock_session(assign_court.session);

  select * into v_session from public.sessions s where s.id = assign_court.session;
  if v_session.id is null then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if v_session.status <> 'live' then
    raise exception 'session is %', v_session.status using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.courts c
                  where c.id = assign_court.court and c.venue_id = v_session.venue_id and c.active)
     or exists (select 1 from public.session_courts sc
                 where sc.session_id = v_session.id and sc.court_id = assign_court.court and not sc.active) then
    raise exception 'court is not active in this session' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.matches m
              where m.court_id = assign_court.court and m.status in ('called', 'in_progress')) then
    raise exception 'court already has an active match' using errcode = 'P0001';
  end if;

  if picks is null or jsonb_typeof(picks) <> 'array' then
    raise exception 'picks must be a JSON array' using errcode = '22023';
  end if;

  select count(*), array_agg(x.player_id order by x.player_id)
    into v_n, v_ids
    from jsonb_to_recordset(picks) as x(player_id uuid, team text);
  if v_n not in (2, 4)
     or (select count(distinct x.player_id) from jsonb_to_recordset(picks) as x(player_id uuid, team text)) <> v_n
     or exists (select 1 from jsonb_to_recordset(picks) as x(player_id uuid, team text)
                 where x.player_id is null or x.team is null or x.team not in ('A', 'B'))
     or (select count(*) from jsonb_to_recordset(picks) as x(player_id uuid, team text) where x.team = 'A') <> v_n / 2 then
    raise exception 'picks must be 2 or 4 distinct players split evenly into teams A and B'
      using errcode = '22023';
  end if;

  -- Re-verify every pick under the lock: in the session, ready, not on a court.
  perform 1 from public.session_players sp
   where sp.session_id = v_session.id and sp.player_id = any (v_ids)
   order by sp.player_id
   for update;

  select u.id into v_bad
  from unnest(v_ids) as u(id)
  left join public.session_players sp on sp.session_id = v_session.id and sp.player_id = u.id
  where sp.id is null or sp.status <> 'ready' or sp.kicked_at is not null
     or private.in_active_match(v_session.id, u.id)
  limit 1;
  if v_bad is not null then
    raise exception 'player % is not ready (already on court, called, on break or not in session)', v_bad
      using errcode = 'P0001';
  end if;

  -- Stacks: an approved stack plays intact, and a pair stays on one team.
  if exists (
    select 1
    from public.stacks s
    join public.stack_members sm on sm.stack_id = s.id
    where s.session_id = v_session.id and s.status = 'active'
      and exists (select 1 from public.stack_members x where x.stack_id = s.id and x.player_id = any (v_ids))
      and not (sm.player_id = any (v_ids))
  ) then
    raise exception 'a stack member was picked without the rest of the stack' using errcode = 'P0001';
  end if;
  if exists (
    select 1
    from public.stacks s
    join public.stack_members sm on sm.stack_id = s.id
    join jsonb_to_recordset(picks) as x(player_id uuid, team text) on x.player_id = sm.player_id
    where s.session_id = v_session.id and s.status = 'active' and s.kind = 'pair'
    group by s.id
    having count(distinct x.team) > 1
  ) then
    raise exception 'a pair must be on the same team' using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object('player_id', x.player_id, 'team', x.team,
                                      'sit_outs_before', sp.sit_outs_in_a_row))
    into v_before
    from jsonb_to_recordset(picks) as x(player_id uuid, team text)
    join public.session_players sp on sp.session_id = v_session.id and sp.player_id = x.player_id;

  insert into public.matches (session_id, court_id, status, source, engine_score, called_at)
  values (v_session.id, assign_court.court, 'called', coalesce(assign_court.source, 'auto'),
          assign_court.engine_score, now())
  returning * into v_m;

  insert into public.match_players (match_id, player_id, team)
  select v_m.id, x.player_id, x.team
  from jsonb_to_recordset(picks) as x(player_id uuid, team text);

  update public.session_players sp
     set status = 'called', sit_outs_in_a_row = 0, idle_prompted_at = null
   where sp.session_id = v_session.id and sp.player_id = any (v_ids);

  if passed_over is not null then
    update public.session_players sp
       set sit_outs_in_a_row = sp.sit_outs_in_a_row + 1
     where sp.session_id = v_session.id and sp.status = 'ready'
       and sp.player_id = any (passed_over) and not (sp.player_id = any (v_ids));
  end if;

  -- Stacks in this match start playing; a group records its match.
  update public.stacks s
     set status = 'playing', match_id = case when s.kind = 'group' then v_m.id else s.match_id end
   where s.session_id = v_session.id and s.status = 'active'
     and exists (select 1 from public.stack_members sm where sm.stack_id = s.id and sm.player_id = any (v_ids));

  insert into public.audit_log (session_id, actor_id, action, payload)
  values (v_session.id, auth.uid(), 'assign', jsonb_build_object(
    'match_id', v_m.id, 'court_id', assign_court.court, 'source', v_m.source,
    'engine_score', assign_court.engine_score, 'picks', v_before,
    'passed_over', to_jsonb(coalesce(passed_over, '{}'::uuid[]))));

  return v_m;
end;
$$;

-- Check-in expiry + no-show rules + break timeout. Returns what changed so the
-- caller can broadcast ("Still here?" prompts, court re-fills).
create or replace function public.expire_calls(session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
  v_m public.matches;
  v_ids uuid[];
  v_noshow uuid[];
  v_front timestamptz;
  v_cancelled uuid[] := '{}';
  v_noshows uuid[] := '{}';
  v_prompted uuid[] := '{}';
  v_left uuid[] := '{}';
  v_p uuid;
begin
  select * into v_session from public.sessions s where s.id = expire_calls.session;
  perform private.assert_staff(v_session.venue_id);
  perform private.lock_session(v_session.id);

  for v_m in
    select m.* from public.matches m
     where m.session_id = v_session.id and m.status = 'called'
       and m.called_at + make_interval(secs => v_session.checkin_seconds *
             case when exists (select 1 from public.match_players mp
                                join public.players p on p.id = mp.player_id
                               where mp.match_id = m.id and mp.checked_in_at is null and p.is_walk_in)
                  then 1.5 else 1 end) < now()
     order by m.called_at
     for update
  loop
    select array_agg(mp.player_id),
           coalesce(array_agg(mp.player_id) filter (where mp.checked_in_at is null), '{}')
      into v_ids, v_noshow
      from public.match_players mp where mp.match_id = v_m.id;

    -- Checked-in players go back at their own wait; stacks go back to active.
    perform private.cancel_called_match(v_m.id);
    v_cancelled := v_cancelled || v_m.id;

    v_front := private.queue_front(v_session.id, v_ids);
    foreach v_p in array v_noshow loop
      update public.session_players sp
         set no_show_count = sp.no_show_count + 1,
             status = case when sp.no_show_count = 0 then 'ready' else 'break' end::public.player_status,
             wait_since = case when sp.no_show_count = 0 and v_front is not null
                               then v_front + interval '1 second' else sp.wait_since end,
             break_started_at = case when sp.no_show_count = 0 then null else now() end
       where sp.session_id = v_session.id and sp.player_id = v_p;
      v_noshows := v_noshows || v_p;
    end loop;

    perform private.audit(v_session.id, 'no_show',
      jsonb_build_object('match_id', v_m.id, 'players', to_jsonb(v_noshow)));
  end loop;

  if v_session.break_timeout_minutes is not null then
    -- No answer 5 minutes after "Still here?": the player has left.
    for v_p in
      select sp.player_id from public.session_players sp
       where sp.session_id = v_session.id and sp.status = 'break'
         and sp.idle_prompted_at < now() - interval '5 minutes'
    loop
      perform private.apply_status(v_session.id, v_p, 'left', true);
      v_left := v_left || v_p;
    end loop;
    if cardinality(v_left) > 0 then
      perform private.audit(v_session.id, 'break_timeout', jsonb_build_object('players', to_jsonb(v_left)));
    end if;

    with prompted as (
      update public.session_players sp
         set idle_prompted_at = now()
       where sp.session_id = v_session.id and sp.status = 'break'
         and sp.idle_prompted_at is null
         and sp.break_started_at < now() - make_interval(mins => v_session.break_timeout_minutes)
      returning sp.player_id
    )
    select coalesce(array_agg(player_id), '{}') into v_prompted from prompted;
  end if;

  return jsonb_build_object(
    'cancelled_matches', to_jsonb(v_cancelled),
    'no_shows', to_jsonb(v_noshows),
    'still_here_prompted', to_jsonb(v_prompted),
    'left', to_jsonb(v_left));
end;
$$;

-- ===========================================================================
-- Staff RPCs
-- ===========================================================================

-- Create a venue; the caller (a non-anonymous user) becomes its owner.
create or replace function public.create_venue(
  name text, slug text default null, timezone text default 'UTC',
  rating_mode public.rating_mode default 'internal')
returns public.venues
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.venues;
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'staff need a non-anonymous login' using errcode = '42501';
  end if;
  insert into public.venues (name, slug, timezone, rating_mode)
  values (create_venue.name, create_venue.slug, coalesce(create_venue.timezone, 'UTC'),
          coalesce(create_venue.rating_mode, 'internal'))
  returning * into v_v;
  insert into public.venue_staff (venue_id, user_id, role) values (v_v.id, auth.uid(), 'owner');
  return v_v;
end;
$$;

-- Console roster: everything staff need, including claim codes.
create or replace function public.staff_session_roster(session uuid)
returns table (
  player_id uuid, display_name text, is_walk_in boolean, claim_code text,
  self_rating numeric, dupr_rating numeric, status public.player_status, wait_since timestamptz,
  games_played int, sit_outs_in_a_row int, no_show_count int, break_started_at timestamptz,
  idle_prompted_at timestamptz, rating_changed_at timestamptz, added_by_staff boolean,
  claimed boolean, joined_at timestamptz, left_at timestamptz, kicked_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_staff(public.session_venue(staff_session_roster.session));
  return query
    select p.id, p.display_name, p.is_walk_in, p.claim_code, p.self_rating, p.dupr_rating,
           sp.status, sp.wait_since, sp.games_played, sp.sit_outs_in_a_row, sp.no_show_count,
           sp.break_started_at, sp.idle_prompted_at, sp.rating_changed_at, sp.added_by_staff,
           p.auth_user_id is not null, sp.joined_at, sp.left_at, sp.kicked_at
      from public.session_players sp
      join public.players p on p.id = sp.player_id
     where sp.session_id = staff_session_roster.session
     order by sp.wait_since;
end;
$$;

create or replace function public.staff_end_match(match uuid, a int default null, b int default null)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_m public.matches;
begin
  select m.session_id into v_session from public.matches m where m.id = staff_end_match.match;
  perform private.assert_staff(public.session_venue(v_session));
  perform private.lock_session(v_session);
  v_m := private.finish_match(staff_end_match.match, a, b, null);
  perform private.audit(v_session, case when a is null then 'end_match_early' else 'end_match' end,
    jsonb_build_object('match_id', v_m.id, 'a', a, 'b', b));
  return v_m;
end;
$$;

create or replace function public.staff_substitute(
  match uuid, out_player uuid, in_player uuid default null,
  out_status public.player_status default 'break')
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_in uuid;
  v_m public.matches;
begin
  select m.session_id into v_session from public.matches m where m.id = staff_substitute.match;
  perform private.assert_staff(public.session_venue(v_session));
  perform private.lock_session(v_session);
  v_in := private.substitute(staff_substitute.match, out_player, in_player, coalesce(out_status, 'break'));
  perform private.audit(v_session, 'substitute', jsonb_build_object(
    'match_id', staff_substitute.match, 'out', out_player, 'in', v_in, 'out_status', out_status));
  select * into v_m from public.matches m where m.id = staff_substitute.match;
  return v_m;
end;
$$;

create or replace function public.staff_set_player_status(session uuid, player uuid, status public.player_status)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sp public.session_players;
begin
  perform private.assert_staff(public.session_venue(staff_set_player_status.session));
  perform private.lock_session(staff_set_player_status.session);
  v_sp := private.apply_status(staff_set_player_status.session, player, staff_set_player_status.status, true);
  perform private.audit(staff_set_player_status.session, 'staff_set_status',
    jsonb_build_object('player_id', player, 'status', staff_set_player_status.status));
  return v_sp;
end;
$$;

create or replace function public.staff_undo_last(session uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_payload jsonb;
begin
  perform private.assert_staff(public.session_venue(staff_undo_last.session));
  perform private.lock_session(staff_undo_last.session);

  select * into v_m from public.matches m
   where m.session_id = staff_undo_last.session and m.status = 'called'
   order by m.called_at desc, m.created_at desc
   limit 1
   for update;
  if v_m.id is null then
    raise exception 'no called match to undo' using errcode = 'P0002';
  end if;

  perform private.cancel_called_match(v_m.id);

  -- Restore engine fairness counters recorded at assignment.
  select a.payload into v_payload from public.audit_log a
   where a.session_id = staff_undo_last.session and a.action = 'assign'
     and a.payload ->> 'match_id' = v_m.id::text
   order by a.created_at desc limit 1;
  if v_payload is not null then
    update public.session_players sp
       set sit_outs_in_a_row = (x ->> 'sit_outs_before')::int
      from jsonb_array_elements(v_payload -> 'picks') as x
     where sp.session_id = staff_undo_last.session
       and sp.player_id = (x ->> 'player_id')::uuid;
    update public.session_players sp
       set sit_outs_in_a_row = greatest(sp.sit_outs_in_a_row - 1, 0)
     where sp.session_id = staff_undo_last.session
       and sp.player_id in (select (jsonb_array_elements_text(v_payload -> 'passed_over'))::uuid);
  end if;

  perform private.audit(staff_undo_last.session, 'undo', jsonb_build_object('match_id', v_m.id));
  select * into v_m from public.matches m where m.id = v_m.id;
  return v_m;
end;
$$;

create or replace function public.staff_add_walk_in(
  session uuid, name text, rating numeric, dupr_rating numeric default null)
returns table (player_id uuid, claim_code text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.sessions;
  v_code text;
  v_pid uuid;
  i int := 0;
begin
  select * into v_session from public.sessions s where s.id = staff_add_walk_in.session;
  perform private.assert_staff(v_session.venue_id);
  if v_session.status = 'ended' then
    raise exception 'session has ended' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(name, ''))) not between 1 and 24 then
    raise exception 'name must be 1-24 characters' using errcode = '22023';
  end if;

  loop
    v_code := private.gen_code();
    exit when not exists (select 1 from public.players p where p.claim_code = v_code);
    i := i + 1;
    if i > 50 then
      raise exception 'could not allocate a claim code' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.players (display_name, self_rating, dupr_rating, is_walk_in, claim_code)
  values (btrim(name), rating, staff_add_walk_in.dupr_rating, true, v_code)
  returning id into v_pid;

  insert into public.session_players (session_id, player_id, added_by_staff)
  values (v_session.id, v_pid, true);

  perform private.audit(v_session.id, 'add_walk_in', jsonb_build_object('player_id', v_pid));

  player_id := v_pid;
  claim_code := v_code;
  return next;
end;
$$;

create or replace function public.staff_check_in(match uuid, player uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
begin
  select * into v_m from public.matches m where m.id = staff_check_in.match;
  perform private.assert_staff(public.session_venue(v_m.session_id));
  v_m := private.do_check_in(staff_check_in.match, player);
  perform private.audit(v_m.session_id, 'staff_check_in',
    jsonb_build_object('match_id', v_m.id, 'player_id', player));
  return v_m;
end;
$$;

create or replace function public.staff_kick(session uuid, player uuid)
returns public.session_players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_in uuid;
  v_sp public.session_players;
  v_ids uuid[];
begin
  perform private.assert_staff(public.session_venue(staff_kick.session));
  perform private.lock_session(staff_kick.session);

  select m.* into v_m from public.matches m
  join public.match_players mp on mp.match_id = m.id
  where m.session_id = staff_kick.session and mp.player_id = staff_kick.player
    and m.status in ('called', 'in_progress');

  if v_m.id is not null then
    select array_agg(mp.player_id) into v_ids from public.match_players mp where mp.match_id = v_m.id;
    v_in := private.queue_head(staff_kick.session, v_ids);
    if v_in is not null then
      perform private.substitute(v_m.id, staff_kick.player, v_in, 'left');
    elsif v_m.status = 'called' then
      perform private.cancel_called_match(v_m.id);
      perform private.apply_status(staff_kick.session, staff_kick.player, 'left', true);
    else
      update public.session_players sp set status = 'left', left_at = now()
       where sp.session_id = staff_kick.session and sp.player_id = staff_kick.player;
      perform private.leave_stacks(staff_kick.session, staff_kick.player);
    end if;
  else
    perform private.apply_status(staff_kick.session, staff_kick.player, 'left', true);
  end if;

  update public.session_players sp set kicked_at = now()
   where sp.session_id = staff_kick.session and sp.player_id = staff_kick.player
   returning * into v_sp;
  perform private.audit(staff_kick.session, 'kick',
    jsonb_build_object('player_id', staff_kick.player, 'replacement', v_in));
  return v_sp;
end;
$$;

-- Merge a duplicate (e.g. a lost-device record) into the record to keep.
create or replace function public.staff_merge_players(from_player uuid, into_player uuid)
returns public.players
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_p public.players;
begin
  if not private.is_trusted_server() then
    -- The caller must be staff where each player has played.
    if not exists (select 1 from public.session_players sp join public.sessions s on s.id = sp.session_id
                    where sp.player_id = from_player and public.is_venue_staff(s.venue_id))
       or not exists (select 1 from public.session_players sp join public.sessions s on s.id = sp.session_id
                       where sp.player_id = into_player and public.is_venue_staff(s.venue_id)) then
      raise exception 'staff only' using errcode = '42501';
    end if;
  end if;

  select sp.session_id into v_session
    from public.session_players sp join public.sessions s on s.id = sp.session_id
   where sp.player_id in (from_player, into_player)
   order by (s.status in ('live', 'paused')) desc, s.created_at desc
   limit 1;
  if v_session is not null then
    perform private.lock_session(v_session);
  end if;

  perform private.merge_players(from_player, into_player, true);
  perform private.audit(v_session, 'merge', jsonb_build_object('from', from_player, 'into', into_player));
  select * into v_p from public.players p where p.id = into_player;
  return v_p;
end;
$$;

-- New QR token: stores only its sha256; earlier tokens stay valid for the grace period.
create or replace function public.rotate_join_token(
  session uuid, ttl_minutes int default 10, grace_minutes int default 2)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw text;
begin
  perform private.assert_staff(public.session_venue(rotate_join_token.session));
  if ttl_minutes is null or ttl_minutes < 1 or grace_minutes is null or grace_minutes < 0 then
    raise exception 'invalid token lifetime' using errcode = '22023';
  end if;

  v_raw := rtrim(translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'), '=');

  update public.session_join_tokens t
     set expires_at = least(coalesce(t.expires_at, 'infinity'), now() + make_interval(mins => grace_minutes))
   where t.session_id = rotate_join_token.session and not t.revoked;

  insert into public.session_join_tokens (session_id, token_hash, expires_at)
  values (rotate_join_token.session, private.hash_token(v_raw),
          now() + make_interval(mins => ttl_minutes + grace_minutes));
  return v_raw;
end;
$$;
