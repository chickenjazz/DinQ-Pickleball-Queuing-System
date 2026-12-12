-- Phase 2 server contracts (PRD F16, F16a, F15/F15a, F18; PLAN decisions 2026-12-12).
--
-- 1. Score flow: report_score ENDS the match at once (completed, players back in
--    the queue, court free). The opposite team then confirms or disputes; that
--    only decides whether the result counts. Unconfirmed reports auto-confirm
--    10 minutes after ended_at (expire_calls). Staff resolve or void disputes.
--    matches.confirmed_at is the "counts" flag; confirmed_via says how
--    ('opponent' | 'auto' | 'staff'). confirmed_by is the confirming player, or
--    the reporter for auto/staff confirmations, so for any reported match
--    "confirmed_by is null" still means "waiting for the other team".
-- 2. set_my_court_tag_pref, get_my_stacks, staff_stack_requests.
-- 3. sessions.auto_fill (the Next.js fill/tick code honours it).
-- 4. public_session_board gains `settings` (courts already carry `tag`).

-- ===========================================================================
-- Schema
-- ===========================================================================
alter table public.sessions
  add column auto_fill boolean not null default true;

alter table public.matches
  add column confirmed_at  timestamptz,
  add column confirmed_via text check (confirmed_via in ('opponent', 'auto', 'staff'));

-- Phase-1 rows: a completed match with a score was confirmed (or staff-entered).
update public.matches
   set confirmed_at = coalesce(ended_at, now()),
       confirmed_via = case when confirmed_by is not null then 'opponent' else 'staff' end
 where status = 'completed' and score_a is not null and score_b is not null;

-- Auto-confirm sweep: completed, reported, not yet confirmed.
create index matches_unconfirmed_idx on public.matches (session_id, ended_at)
  where status = 'completed' and reported_by is not null and confirmed_at is null;

-- ===========================================================================
-- finish_match: (reported_by, confirm) instead of confirmed_by
-- ===========================================================================
drop function private.finish_match(uuid, int, int, uuid);

-- Complete a match. A score (both a and b) makes it a played game; no score =
-- ended early. p_reported_by: the reporting player (report_score), or null.
-- p_confirm: staff entered/resolved the score, so it counts at once.
-- A disputed match is already released (players back in the queue), so only its
-- result changes here.
create function private.finish_match(
  p_match uuid, p_a int, p_b int, p_reported_by uuid, p_confirm boolean)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_was_disputed boolean;
  v_scored boolean := p_a is not null;
  v_confirm boolean := p_a is not null and coalesce(p_confirm, false);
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

  -- SET expressions read the row's old values (reported_by below = the old reporter).
  update public.matches
     set status = 'completed',
         score_a = p_a::smallint, score_b = p_b::smallint,
         ended_at = coalesce(case when v_was_disputed then ended_at end, now()),
         reported_by = coalesce(p_reported_by, reported_by),
         confirmed_by = case when v_confirm then reported_by end,
         confirmed_at = case when v_confirm then now() end,
         confirmed_via = case when v_confirm then 'staff' end
   where id = p_match
   returning * into v_m;

  if not v_was_disputed then
    perform private.release_match(p_match, v_scored);
    if v_scored and v_m.started_at is not null then
      update public.sessions
         set avg_game_seconds = round(avg_game_seconds * 0.8
               + extract(epoch from (v_m.ended_at - v_m.started_at)) * 0.2)::int
       where id = v_m.session_id;
    end if;
  end if;
  return v_m;
end;
$$;
revoke all on function private.finish_match(uuid, int, int, uuid, boolean) from public, anon, authenticated;

-- ===========================================================================
-- Player score RPCs
-- ===========================================================================

-- Either team reports; the match ends now. If the other team already reported
-- the same score, this report confirms it instead.
create or replace function public.report_score(match uuid, a int, b int)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_session uuid;
  v_m public.matches;
  v_my_team char(1);
  v_rep_team char(1);
begin
  if a is null or b is null or a < 0 or b < 0 or a = b then
    raise exception 'invalid score' using errcode = '22023';
  end if;
  select m.session_id into v_session from public.matches m where m.id = report_score.match;
  if v_session is null then
    raise exception 'you are not in this match' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_session);

  select * into v_m from public.matches m where m.id = report_score.match for update;
  select mp.team into v_my_team from public.match_players mp
   where mp.match_id = v_m.id and mp.player_id = v_pid;
  if v_my_team is null then
    raise exception 'you are not in this match' using errcode = 'P0002';
  end if;

  if v_m.status = 'completed' and v_m.reported_by is not null and v_m.confirmed_at is null
     and v_m.score_a = a and v_m.score_b = b then
    select mp.team into v_rep_team from public.match_players mp
     where mp.match_id = v_m.id and mp.player_id = v_m.reported_by;
    if v_rep_team is distinct from v_my_team then
      update public.matches m
         set confirmed_by = v_pid, confirmed_at = now(), confirmed_via = 'opponent'
       where m.id = v_m.id
       returning * into v_m;
      perform private.audit(v_m.session_id, 'confirm_score',
        jsonb_build_object('match_id', v_m.id, 'player_id', v_pid, 'via', 'matching_report'));
      return v_m;
    end if;
  end if;

  if v_m.status <> 'in_progress' then
    raise exception 'match is %', v_m.status using errcode = 'P0001';
  end if;

  v_m := private.finish_match(v_m.id, a, b, v_pid, false);
  perform private.audit(v_m.session_id, 'report_score',
    jsonb_build_object('match_id', v_m.id, 'player_id', v_pid, 'a', a, 'b', b,
                       'court_id', v_m.court_id));
  return v_m;
end;
$$;

-- The opposite team agrees (the result counts) or disputes (status 'disputed';
-- players and the court are untouched, the organizer decides).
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
  if v_m.status <> 'completed' or v_m.reported_by is null or v_m.confirmed_at is not null then
    raise exception 'no reported score to confirm' using errcode = 'P0001';
  end if;
  select mp.team into v_rep_team from public.match_players mp
   where mp.match_id = v_m.id and mp.player_id = v_m.reported_by;
  if v_rep_team is not distinct from v_my_team then
    raise exception 'the score must be confirmed by the opposite team' using errcode = '42501';
  end if;

  if coalesce(agree, false) then
    update public.matches m
       set confirmed_by = v_pid, confirmed_at = now(), confirmed_via = 'opponent'
     where m.id = v_m.id
     returning * into v_m;
    perform private.audit(v_m.session_id, 'confirm_score',
      jsonb_build_object('match_id', v_m.id, 'player_id', v_pid));
  else
    update public.matches m set status = 'disputed'
     where m.id = v_m.id
     returning * into v_m;
    perform private.audit(v_m.session_id, 'score_dispute',
      jsonb_build_object('match_id', v_m.id, 'player_id', v_pid,
                         'a', v_m.score_a, 'b', v_m.score_b));
  end if;
  return v_m;
end;
$$;

-- ===========================================================================
-- Staff score RPCs
-- ===========================================================================

-- With a score: the result counts at once (staff-entered = confirmed).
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
  v_m := private.finish_match(staff_end_match.match, a, b, null, true);
  perform private.audit(v_session, case when a is null then 'end_match_early' else 'end_match' end,
    jsonb_build_object('match_id', v_m.id, 'a', a, 'b', b));
  return v_m;
end;
$$;

-- A disputed match gets the organizer's score: completed and confirmed.
create or replace function public.staff_resolve_dispute(match uuid, a int, b int)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_m public.matches;
begin
  select m.session_id into v_session from public.matches m where m.id = staff_resolve_dispute.match;
  perform private.assert_staff(public.session_venue(v_session));
  perform private.lock_session(v_session);
  if a is null or b is null then
    raise exception 'give both scores' using errcode = '22023';
  end if;
  select * into v_m from public.matches m where m.id = staff_resolve_dispute.match for update;
  if v_m.status <> 'disputed' then
    raise exception 'match is not disputed (it is %)', v_m.status using errcode = 'P0001';
  end if;
  v_m := private.finish_match(v_m.id, a, b, null, true);
  perform private.audit(v_session, 'resolve_dispute',
    jsonb_build_object('match_id', v_m.id, 'a', a, 'b', b));
  return v_m;
end;
$$;

-- A disputed or completed result is thrown out: 'cancelled', never counted.
-- Players' state (queue, games played) is not touched.
create or replace function public.staff_void_match(match uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_m public.matches;
begin
  select m.session_id into v_session from public.matches m where m.id = staff_void_match.match;
  perform private.assert_staff(public.session_venue(v_session));
  perform private.lock_session(v_session);
  update public.matches m
     set status = 'cancelled', ended_at = coalesce(m.ended_at, now())
   where m.id = staff_void_match.match and m.status in ('disputed', 'completed')
   returning * into v_m;
  if v_m.id is null then
    raise exception 'only a disputed or completed match can be voided' using errcode = 'P0001';
  end if;
  perform private.audit(v_session, 'void_match',
    jsonb_build_object('match_id', v_m.id, 'a', v_m.score_a, 'b', v_m.score_b));
  return v_m;
end;
$$;

-- ===========================================================================
-- expire_calls: + auto-confirm reports older than 10 minutes
-- (otherwise unchanged from 20261211000300)
-- ===========================================================================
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
  v_confirmed uuid[] := '{}';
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

  -- No answer from the other team within 10 minutes: the reported score counts.
  with confirmed as (
    update public.matches m
       set confirmed_at = now(), confirmed_by = m.reported_by, confirmed_via = 'auto'
     where m.session_id = v_session.id and m.status = 'completed'
       and m.reported_by is not null and m.confirmed_at is null
       and m.ended_at < now() - interval '10 minutes'
    returning m.id
  )
  select coalesce(array_agg(id), '{}') into v_confirmed from confirmed;
  if cardinality(v_confirmed) > 0 then
    perform private.audit(v_session.id, 'auto_confirm', jsonb_build_object('matches', to_jsonb(v_confirmed)));
  end if;

  return jsonb_build_object(
    'cancelled_matches', to_jsonb(v_cancelled),
    'no_shows', to_jsonb(v_noshows),
    'still_here_prompted', to_jsonb(v_prompted),
    'left', to_jsonb(v_left),
    'auto_confirmed', to_jsonb(v_confirmed));
end;
$$;

-- ===========================================================================
-- Leaderboard: only confirmed results count (columns unchanged)
-- ===========================================================================
create or replace view public.player_match_results
with (security_invoker = true)
as
select
  mp.player_id,
  m.session_id,
  s.venue_id,
  m.id as match_id,
  m.ended_at,
  mp.team,
  case when mp.team = 'A' then m.score_a > m.score_b else m.score_b > m.score_a end as won,
  (case when mp.team = 'A' then m.score_a else m.score_b end)::int as points_for,
  (case when mp.team = 'A' then m.score_b else m.score_a end)::int as points_against,
  (select mp2.player_id from public.match_players mp2
    where mp2.match_id = m.id and mp2.team = mp.team and mp2.player_id <> mp.player_id
    limit 1) as partner_id
from public.matches m
join public.match_players mp on mp.match_id = m.id
join public.sessions s on s.id = m.session_id
where m.status = 'completed' and m.score_a is not null and m.score_b is not null
  and m.confirmed_at is not null;

-- ===========================================================================
-- Court tags
-- ===========================================================================

-- Tags in use: distinct non-empty tags of the session's active courts (the same
-- court set and tag rule as public_session_board).
create or replace function private.session_court_tags(p_session uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct t.tag order by t.tag), '{}')
  from (
    select btrim(coalesce(sc.tag, c.default_tag)) as tag
    from public.sessions s
    join public.courts c on c.venue_id = s.venue_id and c.active
    left join public.session_courts sc on sc.session_id = s.id and sc.court_id = c.id
    where s.id = p_session and coalesce(sc.active, true)
  ) t
  where t.tag is not null and t.tag <> '';
$$;

-- null (or blank) = any court. Otherwise one of the session's court tags
-- (matched case-insensitively, stored as the court spells it).
create or replace function public.set_my_court_tag_pref(session uuid, tag text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_tag text := nullif(btrim(coalesce(set_my_court_tag_pref.tag, '')), '');
  v_canon text;
begin
  if not exists (select 1 from public.session_players sp
                  where sp.session_id = set_my_court_tag_pref.session and sp.player_id = v_pid
                    and sp.status <> 'left' and sp.kicked_at is null) then
    raise exception 'you are not in this session' using errcode = 'P0002';
  end if;
  if v_tag is not null then
    select t into v_canon
      from unnest(private.session_court_tags(set_my_court_tag_pref.session)) as t
     where lower(t) = lower(v_tag)
     order by t limit 1;
    if v_canon is null then
      raise exception 'no court in this session has the tag %', v_tag using errcode = '22023';
    end if;
  end if;

  update public.session_players sp set court_tag_pref = v_canon
   where sp.session_id = set_my_court_tag_pref.session and sp.player_id = v_pid;
  perform private.audit(set_my_court_tag_pref.session, 'court_tag_pref',
    jsonb_build_object('player_id', v_pid, 'tag', v_canon));
  return v_canon;
end;
$$;

-- ===========================================================================
-- Queue order (one definition for the board and the stack queries)
-- ===========================================================================

-- Ready players in board order. An approved stack queues at its latest member's
-- turn; p_extra_stack is treated as approved too (for "where would this stack
-- play?"). A member of both a group and a pair queues with the group.
create or replace function private.queue_order(p_session uuid, p_extra_stack uuid default null)
returns table (player_id uuid, pos bigint, stack_id uuid, stack_kind public.stack_kind,
               waiting_since timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select sp.player_id,
         row_number() over (order by coalesce(st.unit_wait, sp.wait_since), sp.wait_since, sp.player_id),
         st.stack_id, st.kind,
         coalesce(st.unit_wait, sp.wait_since)
  from public.session_players sp
  left join lateral (
    select st.id as stack_id, st.kind,
           (select max(sp3.wait_since)
              from public.stack_members sm3
              join public.session_players sp3
                on sp3.player_id = sm3.player_id and sp3.session_id = sp.session_id
             where sm3.stack_id = st.id) as unit_wait
    from public.stacks st
    join public.stack_members sm on sm.stack_id = st.id
    where sm.player_id = sp.player_id and st.session_id = sp.session_id
      and (st.status = 'active' or st.id = p_extra_stack)
    order by (st.kind = 'group') desc, st.id
    limit 1
  ) st on true
  where sp.session_id = p_session and sp.status = 'ready';
$$;
revoke all on function private.queue_order(uuid, uuid) from public, anon, authenticated;
revoke all on function private.session_court_tags(uuid) from public, anon, authenticated;

-- ===========================================================================
-- Stack queries
-- ===========================================================================

-- The caller's open stacks (forming / pending_approval / active) for the
-- "My stack" card. playsAtPosition: the board position the stack occupies
-- (active) or would occupy once approved (pending); null while forming or when
-- no member is in the queue.
create or replace function public.get_my_stacks(session uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', s.id, 'kind', s.kind, 'code', s.code, 'status', s.status,
        'size', private.stack_size(s.kind),
        'createdAt', s.created_at,
        'members', (
          select coalesce(jsonb_agg(jsonb_build_object(
              'name', p.display_name,
              'ready', coalesce(sp.status = 'ready', false),
              'isMe', p.id = v_pid)
            order by sm.created_at, p.display_name), '[]'::jsonb)
          from public.stack_members sm
          join public.players p on p.id = sm.player_id
          left join public.session_players sp on sp.session_id = s.session_id and sp.player_id = sm.player_id
          where sm.stack_id = s.id),
        'playsAtPosition', case when s.status = 'forming' then null else (
          select min(q.pos)
          from private.queue_order(s.session_id, case when s.status = 'pending_approval' then s.id end) q
          where q.stack_id = s.id) end)
      order by s.created_at, s.id)
    from public.stacks s
    where s.session_id = get_my_stacks.session
      and s.status in ('forming', 'pending_approval', 'active')
      and exists (select 1 from public.stack_members sm
                   where sm.stack_id = s.id and sm.player_id = v_pid)
  ), '[]'::jsonb);
end;
$$;

-- Console requests tray: stacks waiting for approval. members[].position = the
-- member's own queue position now (null if not in the queue); playsAtPosition =
-- where the stack would queue once approved (its latest member's turn).
create or replace function public.staff_stack_requests(session uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode public.rating_mode;
begin
  perform private.assert_staff(public.session_venue(staff_stack_requests.session));
  select v.rating_mode into v_mode
    from public.sessions s join public.venues v on v.id = s.venue_id
   where s.id = staff_stack_requests.session;

  return coalesce((
    with now_q as (select * from private.queue_order(staff_stack_requests.session))
    select jsonb_agg(jsonb_build_object(
        'id', s.id, 'kind', s.kind, 'code', s.code, 'createdAt', s.created_at,
        'members', (
          select coalesce(jsonb_agg(jsonb_build_object(
              'name', p.display_name,
              'rating', case when v_mode = 'dupr' then coalesce(p.dupr_rating, p.self_rating)
                             else coalesce(p.self_rating, p.dupr_rating) end,
              'position', q.pos)
            order by sm.created_at, p.display_name), '[]'::jsonb)
          from public.stack_members sm
          join public.players p on p.id = sm.player_id
          left join now_q q on q.player_id = sm.player_id
          where sm.stack_id = s.id),
        'playsAtPosition', (
          select min(q2.pos) from private.queue_order(s.session_id, s.id) q2 where q2.stack_id = s.id))
      order by s.created_at, s.id)
    from public.stacks s
    where s.session_id = staff_stack_requests.session and s.status = 'pending_approval'
  ), '[]'::jsonb);
end;
$$;

-- ===========================================================================
-- public_session_board: + settings; queue via private.queue_order
-- (otherwise unchanged from 20261211001000)
-- ===========================================================================
create or replace function public.public_session_board(session uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select s.*, v.name as venue_name
    from public.sessions s join public.venues v on v.id = s.venue_id
    where s.id = public_session_board.session
  ),
  queue as (
    select p.display_name, p.is_walk_in, q.stack_id is not null as in_stack,
           case when q.stack_id is not null then md5('stack:' || q.stack_id::text) end as stack_key,
           case q.stack_kind when 'pair' then 2 when 'group' then 4 end as stack_size,
           q.waiting_since, q.pos
    from private.queue_order(public_session_board.session) q
    join public.players p on p.id = q.player_id
  )
  select case when not exists (select 1 from s) then null else jsonb_build_object(
    'session', (select jsonb_build_object(
        'id', s.id, 'name', s.name, 'venue_name', s.venue_name, 'status', s.status,
        'checkin_seconds', s.checkin_seconds, 'avg_game_seconds', s.avg_game_seconds,
        'tv_rotate_leaderboard', s.tv_rotate_leaderboard,
        'leaderboard_visibility', s.leaderboard_visibility,
        'stacks_enabled', s.stacks_enabled,
        'auto_fill', s.auto_fill) from s),
    'settings', (select jsonb_build_object(
        'leaderboardVisibility', s.leaderboard_visibility,
        'tvRotateLeaderboard', s.tv_rotate_leaderboard,
        'autoFill', s.auto_fill,
        'stacksEnabled', s.stacks_enabled) from s),
    'courts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'court_id', c.id, 'label', c.label, 'sort_order', c.sort_order,
          'tag', coalesce(sc.tag, c.default_tag),
          'match', (
            select jsonb_build_object(
              'match_id', m.id, 'status', m.status, 'called_at', m.called_at,
              'started_at', m.started_at,
              'checkin_deadline', m.called_at + make_interval(secs => s.checkin_seconds),
              'has_walk_in', bool_or(p.is_walk_in),
              -- Walk-ins first so the TV can call their names out.
              'players', jsonb_agg(jsonb_build_object(
                  'display_name', p.display_name, 'is_walk_in', p.is_walk_in,
                  'team', mp.team, 'checked_in', mp.checked_in_at is not null)
                order by mp.team, p.is_walk_in desc, p.display_name))
            from public.matches m
            join public.match_players mp on mp.match_id = m.id
            join public.players p on p.id = mp.player_id
            where m.session_id = s.id and m.court_id = c.id and m.status in ('called', 'in_progress')
            group by m.id))
        order by c.sort_order, c.label)
      from s
      join public.courts c on c.venue_id = s.venue_id and c.active
      left join public.session_courts sc on sc.session_id = s.id and sc.court_id = c.id
      where coalesce(sc.active, true)), '[]'::jsonb),
    'queue', coalesce((
      select jsonb_agg(jsonb_build_object(
          'position', q.pos, 'display_name', q.display_name, 'is_walk_in', q.is_walk_in,
          'in_stack', q.in_stack, 'stack_key', q.stack_key, 'stack_size', q.stack_size,
          'waiting_since', q.waiting_since)
        order by q.pos)
      from queue q), '[]'::jsonb),
    'on_break_count', (select count(*) from public.session_players sp
                        where sp.session_id = public_session_board.session and sp.status = 'break'),
    'generated_at', now()
  ) end;
$$;

-- ===========================================================================
-- Grants (new functions are service_role-only by default; see 20261211000800)
-- ===========================================================================
grant execute on function
  public.get_my_stacks(uuid),
  public.set_my_court_tag_pref(uuid, text)
to authenticated;

grant execute on function
  public.staff_stack_requests(uuid),
  public.staff_resolve_dispute(uuid, int, int),
  public.staff_void_match(uuid)
to authenticated;
