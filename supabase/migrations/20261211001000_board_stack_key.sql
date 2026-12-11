-- public_session_board: queue entries carry an opaque `stack_key` (md5 of the
-- stack id, so raw ids stay off the public board) and `stack_size` (2 = pair,
-- 4 = group), so /display and /watch can group stack members reliably instead
-- of guessing from consecutive rows. Null for solo players. Otherwise unchanged
-- from 20261211000500.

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
    select p.display_name, p.is_walk_in, st.stack_id is not null as in_stack,
           case when st.stack_id is not null then md5('stack:' || st.stack_id::text) end as stack_key,
           case st.kind when 'pair' then 2 when 'group' then 4 end as stack_size,
           coalesce(st.unit_wait, sp.wait_since) as waiting_since,
           row_number() over (order by coalesce(st.unit_wait, sp.wait_since), sp.wait_since, sp.player_id) as pos
    from public.session_players sp
    join s on s.id = sp.session_id
    join public.players p on p.id = sp.player_id
    left join lateral (
      -- An approved stack queues at its latest member's turn.
      select st.id as stack_id, st.kind,
             (select max(sp3.wait_since)
                from public.stack_members sm3
                join public.session_players sp3
                  on sp3.player_id = sm3.player_id and sp3.session_id = sp.session_id
               where sm3.stack_id = st.id) as unit_wait
      from public.stacks st
      join public.stack_members sm on sm.stack_id = st.id
      where sm.player_id = sp.player_id and st.session_id = sp.session_id and st.status = 'active'
      -- A pair inside an active group plays (and queues) with the group.
      order by (st.kind = 'group') desc, st.id
      limit 1
    ) st on true
    where sp.status = 'ready'
  )
  select case when not exists (select 1 from s) then null else jsonb_build_object(
    'session', (select jsonb_build_object(
        'id', s.id, 'name', s.name, 'venue_name', s.venue_name, 'status', s.status,
        'checkin_seconds', s.checkin_seconds, 'avg_game_seconds', s.avg_game_seconds,
        'tv_rotate_leaderboard', s.tv_rotate_leaderboard,
        'leaderboard_visibility', s.leaderboard_visibility,
        'stacks_enabled', s.stacks_enabled) from s),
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

grant execute on function public.public_session_board(uuid) to anon, authenticated;
