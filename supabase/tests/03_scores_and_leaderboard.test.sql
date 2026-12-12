-- Score report/confirm, ending matches, leaderboard rules, public board.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, aud, role, email, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff@test.local', false);
insert into auth.users (id, aud, role, is_anonymous)
select ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 6) n;

insert into public.venues (id, name) values ('b0000000-0000-4000-8000-000000000001', 'Test Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'organizer');
insert into public.sessions (id, venue_id, name, status)
values ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Test Session', 'live');
insert into public.courts (id, venue_id, label, sort_order) values
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Court 1', 1);

insert into public.players (id, auth_user_id, display_name, self_rating)
select ('d0000000-0000-4000-8000-00000000000' || n)::uuid,
       ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n, 3.0
from generate_series(1, 6) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'b0000000-0000-4000-8000-000000000002', ('d0000000-0000-4000-8000-00000000000' || n)::uuid,
       now() - make_interval(mins => 60 - n)
from generate_series(1, 6) n;

-- ---------------------------------------------------------------- match 1: report + confirm
select set_config('tests.m1', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
  '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000002","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000003","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000004","team":"B"}]')).id::text, true);
select public.staff_check_in(current_setting('tests.m1')::uuid, ('d0000000-0000-4000-8000-00000000000' || n)::uuid)
  from generate_series(1, 4) n;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.report_score(current_setting('tests.m1')::uuid, 11, 5) $$, 'a player reports the score');
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.confirm_score(current_setting('tests.m1')::uuid, true) $$,
  '42501', 'the score must be confirmed by the opposite team', 'a teammate cannot confirm');
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((public.confirm_score(current_setting('tests.m1')::uuid, true)).status::text, 'completed',
  'the opposite team confirms: completed');
reset role;
set local request.jwt.claims = '';
select is(
  (select count(*)::int from public.session_players where status = 'ready' and games_played = 1
     and session_id = 'b0000000-0000-4000-8000-000000000002'), 4,
  'players are back in the queue with a game counted');

-- ---------------------------------------------------------------- match 2: ended early (no score)
select set_config('tests.m2', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
  '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000002","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000003","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000004","team":"B"}]')).id::text, true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$ select public.staff_end_match(current_setting('tests.m2')::uuid) $$,
  '42501', 'staff only', 'a player cannot end a match');
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select results_eq(
  $$ select status::text, score_a, score_b from public.staff_end_match(current_setting('tests.m2')::uuid) $$,
  $$ values ('completed', null::smallint, null::smallint) $$,
  'staff_end_match without a score completes the match with no score');
reset role;
set local request.jwt.claims = '';
select ok(
  (select max(wait_since) from public.session_players where player_id in
     ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002',
      'd0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000004'))
  < (select min(wait_since) from public.session_players where player_id in
     ('d0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000006')),
  'players of an ended-early match go to the front of the queue');
select is((select count(*)::int from public.player_match_results where match_id = current_setting('tests.m2')::uuid), 0,
  'an ended-early match is not in player_match_results');

-- ---------------------------------------------------------------- match 3: staff enters a score
select set_config('tests.m3', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
  '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000002","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000006","team":"B"}]')).id::text, true);
select public.staff_end_match(current_setting('tests.m3')::uuid, 11, 9);

select results_eq(
  $$ select games, wins, point_diff, distinct_partners, longest_streak, current_streak
       from public.session_leaderboard where player_id = 'd0000000-0000-4000-8000-000000000001' $$,
  $$ values (2, 2, 8, 2, 2, 2) $$,
  'p1: 2 scored games (the ended-early one excluded), 2 wins, +8, 2 partners, streak 2');

-- ---------------------------------------------------------------- hidden players
update public.players set hide_from_leaderboards = true where id = 'd0000000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.session_leaderboard where player_id = 'd0000000-0000-4000-8000-000000000002'), 0,
  'a hidden player is excluded from session_leaderboard');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(
  (select array_agg(display_name order by rank, display_name)
     from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002', 'wins')),
  array['p1', 'p5', 'p6', 'p3', 'p4'],
  'get_session_leaderboard ranks by wins and leaves the hidden player out');
select is(
  (select distinct_partners from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002', 'partners')
    where display_name = 'p1'),
  2, 'a hidden player''s games still count for others');
select is(
  (select count(*)::int from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002', 'win_pct')), 0,
  'win % needs at least 4 games');
select throws_ok($$ select * from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002', 'bogus') $$,
  '22023', null, 'unknown categories are rejected');

-- ---------------------------------------------------------------- visibility
reset role;
update public.sessions set leaderboard_visibility = 'staff' where id = 'b0000000-0000-4000-8000-000000000002';
set local role anon;
select is((select count(*)::int from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002')), 0,
  'staff-only board returns nothing to the public');
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select is((select count(*)::int from public.get_session_leaderboard('b0000000-0000-4000-8000-000000000002')), 5,
  'staff-only board is visible to staff');

-- ---------------------------------------------------------------- public board
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(
  jsonb_array_length(public.public_session_board('b0000000-0000-4000-8000-000000000002') -> 'queue'), 6,
  'the public board lists the queue');
select ok(
  public.public_session_board('b0000000-0000-4000-8000-000000000002')::text !~ '(player_id|claim_code|rating)',
  'the public board carries no player ids, claim codes or ratings');

select * from finish();
rollback;
