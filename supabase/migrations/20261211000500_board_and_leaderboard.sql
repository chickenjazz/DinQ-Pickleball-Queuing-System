-- Display board for /display and /watch, and the session leaderboard (ARCHITECTURE §5.6).

-- ---------------------------------------------------------------------------
-- public_session_board: unauthenticated, display-safe. Only display names, the
-- walk-in flag, court assignments and queue order — no player ids or ratings.
-- ---------------------------------------------------------------------------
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
           coalesce(st.unit_wait, sp.wait_since) as waiting_since,
           row_number() over (order by coalesce(st.unit_wait, sp.wait_since), sp.wait_since, sp.player_id) as pos
    from public.session_players sp
    join s on s.id = sp.session_id
    join public.players p on p.id = sp.player_id
    left join lateral (
      -- An approved stack queues at its latest member's turn.
      select st.id as stack_id,
             (select max(sp3.wait_since)
                from public.stack_members sm3
                join public.session_players sp3
                  on sp3.player_id = sm3.player_id and sp3.session_id = sp.session_id
               where sm3.stack_id = st.id) as unit_wait
      from public.stacks st
      join public.stack_members sm on sm.stack_id = st.id
      where sm.player_id = sp.player_id and st.session_id = sp.session_id and st.status = 'active'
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
          'in_stack', q.in_stack, 'waiting_since', q.waiting_since)
        order by q.pos)
      from queue q), '[]'::jsonb),
    'on_break_count', (select count(*) from public.session_players sp
                        where sp.session_id = public_session_board.session and sp.status = 'break'),
    'generated_at', now()
  ) end;
$$;

-- ---------------------------------------------------------------------------
-- Leaderboard views. Source of truth: completed matches with both scores set,
-- so matches ended early (no score) and cancelled calls never count.
-- security_invoker: a client querying these directly gets RLS on the base tables.
-- ---------------------------------------------------------------------------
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
where m.status = 'completed' and m.score_a is not null and m.score_b is not null;

create or replace view public.session_leaderboard
with (security_invoker = true)
as
with r as (
  select pmr.*,
         row_number() over (partition by pmr.session_id, pmr.player_id
                            order by pmr.ended_at, pmr.match_id) as rn,
         row_number() over (partition by pmr.session_id, pmr.player_id, pmr.won
                            order by pmr.ended_at, pmr.match_id) as rn_won
  from public.player_match_results pmr
),
runs as ( -- gaps-and-islands: consecutive results with the same outcome
  select session_id, player_id, won, count(*)::int as len, max(rn) as last_rn
  from r
  group by session_id, player_id, won, rn - rn_won
),
agg as (
  select session_id, player_id,
         count(*)::int as games,
         (count(*) filter (where won))::int as wins,
         sum(points_for)::int as points_for,
         sum(points_against)::int as points_against,
         (count(distinct partner_id))::int as distinct_partners,
         max(rn) as last_rn
  from r
  group by session_id, player_id
)
select
  a.session_id,
  a.player_id,
  p.display_name,
  p.is_walk_in,
  a.games,
  a.wins,
  a.games - a.wins as losses,
  round(a.wins::numeric / nullif(a.games, 0), 4) as win_pct,
  a.points_for,
  a.points_against,
  a.points_for - a.points_against as point_diff,
  a.distinct_partners,
  coalesce((select max(x.len) from runs x
             where x.session_id = a.session_id and x.player_id = a.player_id and x.won), 0) as longest_streak,
  coalesce((select x.len from runs x
             where x.session_id = a.session_id and x.player_id = a.player_id and x.won
               and x.last_rn = a.last_rn), 0) as current_streak
from agg a
join public.players p on p.id = a.player_id
where not p.hide_from_leaderboards;

revoke all on public.player_match_results, public.session_leaderboard from anon;
grant select on public.player_match_results, public.session_leaderboard to authenticated;

-- Ranked board for one category, honouring sessions.leaderboard_visibility:
-- 'on' = anyone (including the TV), 'staff' = venue staff only, 'off' = venue staff only
-- (the console still sees it; players and displays get no rows).
-- Categories: wins, win_pct (min 4 games), point_diff, streak, games, partners.
create or replace function public.get_session_leaderboard(session uuid, category text default 'wins')
returns table (
  rank bigint, display_name text, is_walk_in boolean, games int, wins int, losses int,
  win_pct numeric, point_diff int, distinct_partners int, longest_streak int,
  current_streak int, is_me boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_s public.sessions;
  v_cat text := lower(coalesce(get_session_leaderboard.category, 'wins'));
  v_me uuid := public.current_player_id();
begin
  if v_cat not in ('wins', 'win_pct', 'point_diff', 'streak', 'games', 'partners') then
    raise exception 'unknown leaderboard category %', v_cat using errcode = '22023';
  end if;
  select * into v_s from public.sessions s where s.id = get_session_leaderboard.session;
  if v_s.id is null then
    return;
  end if;
  if v_s.leaderboard_visibility <> 'on'
     and not (private.is_trusted_server() or public.is_venue_staff(v_s.venue_id)) then
    return;
  end if;

  return query
  select rank() over (order by k.k1 desc, k.k2 desc, k.k3 desc) as rank,
         k.display_name, k.is_walk_in, k.games, k.wins, k.losses, k.win_pct, k.point_diff,
         k.distinct_partners, k.longest_streak, k.current_streak,
         coalesce(k.player_id = v_me, false)
  from (
    select l.*,
           case v_cat when 'wins' then l.wins::numeric
                      when 'win_pct' then l.win_pct
                      when 'point_diff' then l.point_diff::numeric
                      when 'streak' then l.longest_streak::numeric
                      when 'games' then l.games::numeric
                      when 'partners' then l.distinct_partners::numeric end as k1,
           case v_cat when 'wins' then l.win_pct
                      when 'win_pct' then l.wins::numeric
                      when 'point_diff' then l.games::numeric
                      when 'streak' then l.current_streak::numeric
                      when 'games' then l.wins::numeric
                      when 'partners' then l.games::numeric end as k2,
           case v_cat when 'wins' then l.point_diff::numeric
                      when 'win_pct' then l.point_diff::numeric
                      when 'streak' then l.wins::numeric
                      else 0::numeric end as k3
    from public.session_leaderboard l
    where l.session_id = v_s.id
      and (v_cat <> 'win_pct' or l.games >= 4)
  ) k
  order by 1, k.display_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Realtime (SCHEMA §8)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  alter publication supabase_realtime add table
    public.session_players, public.matches, public.match_players,
    public.stacks, public.stack_members, public.sessions;
end;
$$;
