-- Phase-2 score flow: a report ends the match at once (court free, players
-- ready); the opposite team confirms or disputes; auto-confirm after 10 min;
-- staff resolve / void; only confirmed results reach the leaderboard.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, aud, role, email, is_anonymous) values
  ('19111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff09@test.local', false);
insert into auth.users (id, aud, role, is_anonymous)
select ('a9000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 8) n;

insert into public.venues (id, name) values ('b9000000-0000-4000-8000-000000000001', 'Score Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('b9000000-0000-4000-8000-000000000001', '19111111-1111-4111-8111-111111111111', 'organizer');
insert into public.sessions (id, venue_id, name, status)
values ('b9000000-0000-4000-8000-000000000002', 'b9000000-0000-4000-8000-000000000001', 'Score Session', 'live');
insert into public.courts (id, venue_id, label, sort_order) values
  ('c9000000-0000-4000-8000-000000000001', 'b9000000-0000-4000-8000-000000000001', 'Court 1', 1),
  ('c9000000-0000-4000-8000-000000000002', 'b9000000-0000-4000-8000-000000000001', 'Court 2', 2);

insert into public.players (id, auth_user_id, display_name, self_rating)
select ('d9000000-0000-4000-8000-00000000000' || n)::uuid,
       ('a9000000-0000-4000-8000-00000000000' || n)::uuid, 'sf' || n, 3.0
from generate_series(1, 8) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'b9000000-0000-4000-8000-000000000002', ('d9000000-0000-4000-8000-00000000000' || n)::uuid,
       now() - make_interval(mins => 60 - n)
from generate_series(1, 8) n;

-- Assign players n1,n2 (team A) vs n3,n4 (team B) on a court and check everyone in.
create function pg_temp.play(p_court int, n1 int, n2 int, n3 int, n4 int)
returns uuid language plpgsql as $$
declare
  v_m uuid;
  pid text := 'd9000000-0000-4000-8000-00000000000';
begin
  v_m := (public.assign_court('b9000000-0000-4000-8000-000000000002',
            ('c9000000-0000-4000-8000-00000000000' || p_court)::uuid,
            jsonb_build_array(
              jsonb_build_object('player_id', pid || n1, 'team', 'A'),
              jsonb_build_object('player_id', pid || n2, 'team', 'A'),
              jsonb_build_object('player_id', pid || n3, 'team', 'B'),
              jsonb_build_object('player_id', pid || n4, 'team', 'B')))).id;
  perform public.staff_check_in(v_m, (pid || n)::uuid) from unnest(array[n1, n2, n3, n4]) n;
  return v_m;
end $$;

create function pg_temp.as_player(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub":"a9000000-0000-4000-8000-00000000000%s","role":"authenticated"}', n), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_staff() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"19111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
  select set_config('role', 'authenticated', true);
$$;

create function pg_temp.pmr(p_match text) returns int language sql as $$
  select count(*)::int from public.player_match_results where match_id = current_setting(p_match)::uuid;
$$;

grant execute on function pg_temp.as_player(int), pg_temp.as_staff(), pg_temp.pmr(text) to authenticated, anon;

-- ---------------------------------------------------------------- m1: report ends the match
select set_config('tests.m1', pg_temp.play(1, 1, 2, 3, 4)::text, true);

select pg_temp.as_player(1);
select results_eq(
  $$ select status::text, score_a, score_b, reported_by::text, confirmed_by is null, confirmed_at is null, ended_at is not null
       from public.report_score(current_setting('tests.m1')::uuid, 11, 7) $$,
  $$ values ('completed', 11::smallint, 7::smallint, 'd9000000-0000-4000-8000-000000000001', true, true, true) $$,
  'report_score ends the match at once: completed, ended, unconfirmed');
reset role;

select is(
  (select count(*)::int from public.matches
    where court_id = 'c9000000-0000-4000-8000-000000000001' and status in ('called', 'in_progress')), 0,
  'the court is free immediately after the report');
select is(
  (select count(*)::int from public.session_players sp
     join public.matches m on m.id = current_setting('tests.m1')::uuid
    where sp.session_id = m.session_id and sp.status = 'ready' and sp.games_played = 1
      and sp.wait_since = m.ended_at
      and sp.player_id in (select player_id from public.match_players where match_id = m.id)), 4,
  'all four players are back in the queue (wait_since = ended_at, game counted)');
select is(pg_temp.pmr('tests.m1'), 0, 'an unconfirmed report is not in player_match_results');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::int from public.get_session_leaderboard('b9000000-0000-4000-8000-000000000002', 'games')), 0,
  'an unconfirmed report is not on the leaderboard');
reset role;

-- The freed court takes the next four right away.
select lives_ok($$ select set_config('tests.m2', pg_temp.play(1, 5, 6, 7, 8)::text, true) $$,
  'the freed court can be filled again at once');

select pg_temp.as_player(2);
select throws_ok($$ select public.confirm_score(current_setting('tests.m1')::uuid, true) $$,
  '42501', 'the score must be confirmed by the opposite team', 'a teammate cannot confirm');
select pg_temp.as_player(5);
select throws_ok($$ select public.confirm_score(current_setting('tests.m1')::uuid, true) $$,
  'P0002', 'you are not in this match', 'a player from another match cannot confirm');
select pg_temp.as_player(3);
select results_eq(
  $$ select status::text, confirmed_by::text, confirmed_via from public.confirm_score(current_setting('tests.m1')::uuid, true) $$,
  $$ values ('completed', 'd9000000-0000-4000-8000-000000000003', 'opponent') $$,
  'the opposite team confirms: confirmed_by set');
select throws_ok($$ select public.confirm_score(current_setting('tests.m1')::uuid, false) $$,
  'P0001', 'no reported score to confirm', 'a confirmed score cannot be disputed afterwards');
reset role;
select is(pg_temp.pmr('tests.m1'), 4, 'a confirmed report is in player_match_results');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::int from public.get_session_leaderboard('b9000000-0000-4000-8000-000000000002', 'games')), 4,
  'a confirmed report is on the leaderboard');
reset role;

-- ---------------------------------------------------------------- m2: dispute, then staff resolve
select pg_temp.as_player(7);
select throws_ok($$ select public.confirm_score(current_setting('tests.m2')::uuid, true) $$,
  'P0001', 'no reported score to confirm', 'nothing to confirm before a report');
select pg_temp.as_player(5);
select lives_ok($$ select public.report_score(current_setting('tests.m2')::uuid, 11, 9) $$, 'team A reports m2');
select pg_temp.as_player(7);
select is((public.confirm_score(current_setting('tests.m2')::uuid, false)).status::text, 'disputed',
  'the opposite team disputes: disputed');
reset role;
select is(
  (select count(*)::int from public.session_players
    where session_id = 'b9000000-0000-4000-8000-000000000002' and status = 'ready' and games_played = 1
      and player_id in (select player_id from public.match_players where match_id = current_setting('tests.m2')::uuid)), 4,
  'a dispute leaves the players in the queue');
select is(
  (select count(*)::int from public.matches
    where court_id = 'c9000000-0000-4000-8000-000000000001' and status in ('called', 'in_progress')), 0,
  'a dispute does not block the court');
select is(pg_temp.pmr('tests.m2'), 0, 'a disputed match does not count');

select pg_temp.as_player(5);
select throws_ok($$ select public.staff_resolve_dispute(current_setting('tests.m2')::uuid, 11, 4) $$,
  '42501', 'staff only', 'a player cannot resolve a dispute');
select pg_temp.as_staff();
select throws_ok($$ select public.staff_resolve_dispute(current_setting('tests.m1')::uuid, 11, 4) $$,
  'P0001', null, 'only a disputed match can be resolved');
select results_eq(
  $$ select status::text, score_a, score_b, confirmed_at is not null, confirmed_via
       from public.staff_resolve_dispute(current_setting('tests.m2')::uuid, 11, 4) $$,
  $$ values ('completed', 11::smallint, 4::smallint, true, 'staff') $$,
  'staff_resolve_dispute completes and confirms with the organizer''s score');
reset role;
select is(pg_temp.pmr('tests.m2'), 4, 'a resolved dispute counts');
select is(
  (select count(*)::int from public.session_players
    where session_id = 'b9000000-0000-4000-8000-000000000002' and status = 'ready' and games_played = 1
      and player_id in (select player_id from public.match_players where match_id = current_setting('tests.m2')::uuid)), 4,
  'resolving a dispute does not count the game twice');

-- ---------------------------------------------------------------- m3/m4: auto-confirm after 10 minutes
select set_config('tests.m3', pg_temp.play(2, 1, 2, 3, 4)::text, true);
select set_config('tests.m4', pg_temp.play(1, 5, 6, 7, 8)::text, true);
select pg_temp.as_player(1);
select public.report_score(current_setting('tests.m3')::uuid, 11, 2);
select pg_temp.as_player(6);
select public.report_score(current_setting('tests.m4')::uuid, 11, 8);
reset role;
update public.matches set ended_at = now() - interval '11 minutes' where id = current_setting('tests.m3')::uuid;
update public.matches set ended_at = now() - interval '9 minutes' where id = current_setting('tests.m4')::uuid;

select pg_temp.as_staff();
select is(
  public.expire_calls('b9000000-0000-4000-8000-000000000002') -> 'auto_confirmed',
  jsonb_build_array(current_setting('tests.m3')),
  'expire_calls auto-confirms reports older than 10 minutes, and only those');
reset role;
select results_eq(
  $$ select confirmed_via, confirmed_by::text from public.matches where id = current_setting('tests.m3')::uuid $$,
  $$ values ('auto', 'd9000000-0000-4000-8000-000000000001') $$,
  'an auto-confirmed match is marked auto, attributed to the reporter');
select is(pg_temp.pmr('tests.m3'), 4, 'an auto-confirmed match counts');
select is(pg_temp.pmr('tests.m4'), 0, 'a 9-minute-old report still waits');

-- A matching report from the other team confirms instead of failing.
select pg_temp.as_player(8);
select throws_ok($$ select public.report_score(current_setting('tests.m4')::uuid, 9, 11) $$,
  'P0001', 'match is completed', 'a different second report is refused');
select results_eq(
  $$ select confirmed_by::text, confirmed_via from public.report_score(current_setting('tests.m4')::uuid, 11, 8) $$,
  $$ values ('d9000000-0000-4000-8000-000000000008', 'opponent') $$,
  'the same score reported by the other team confirms it');
reset role;

-- ---------------------------------------------------------------- void
select pg_temp.as_staff();
select is((public.staff_void_match(current_setting('tests.m4')::uuid)).status::text, 'cancelled',
  'staff_void_match cancels a completed result');
reset role;
select is(pg_temp.pmr('tests.m4'), 0, 'a voided match never counts');
select is(
  (select count(*)::int from public.session_players
    where session_id = 'b9000000-0000-4000-8000-000000000002' and status = 'ready'
      and player_id in (select player_id from public.match_players where match_id = current_setting('tests.m4')::uuid)), 4,
  'voiding does not change the players');
select set_config('tests.m5', pg_temp.play(1, 5, 6, 7, 8)::text, true);
select pg_temp.as_staff();
select throws_ok($$ select public.staff_void_match(current_setting('tests.m5')::uuid) $$,
  'P0001', null, 'a match on court cannot be voided');

-- ---------------------------------------------------------------- staff_end_match with a score counts
select results_eq(
  $$ select status::text, confirmed_at is not null, confirmed_via
       from public.staff_end_match(current_setting('tests.m5')::uuid, 11, 3) $$,
  $$ values ('completed', true, 'staff') $$,
  'staff_end_match with a score is confirmed');
reset role;
select is(pg_temp.pmr('tests.m5'), 4, 'a staff-entered score counts');

-- ---------------------------------------------------------------- stacks after a report
insert into public.stacks (id, session_id, kind, code, status) values
  ('e9000000-0000-4000-8000-000000000001', 'b9000000-0000-4000-8000-000000000002', 'group', 'GRPA', 'active'),
  ('e9000000-0000-4000-8000-000000000002', 'b9000000-0000-4000-8000-000000000002', 'pair', 'PARA', 'active');
insert into public.stack_members (stack_id, player_id)
select 'e9000000-0000-4000-8000-000000000001', ('d9000000-0000-4000-8000-00000000000' || n)::uuid from generate_series(1, 4) n;
insert into public.stack_members (stack_id, player_id)
select 'e9000000-0000-4000-8000-000000000002', ('d9000000-0000-4000-8000-00000000000' || n)::uuid from generate_series(5, 6) n;

select set_config('tests.m6', pg_temp.play(1, 1, 2, 3, 4)::text, true);
select set_config('tests.m7', pg_temp.play(2, 5, 6, 7, 8)::text, true);
select pg_temp.as_player(3);
select public.report_score(current_setting('tests.m6')::uuid, 11, 6);
select pg_temp.as_player(7);
select public.report_score(current_setting('tests.m7')::uuid, 5, 11);
reset role;
select is((select status::text from public.stacks where id = 'e9000000-0000-4000-8000-000000000001'), 'completed',
  'a group stack is completed after its reported game');
select is(
  (select s.status::text || ':' || count(*) filter (where sp.wait_since = m.ended_at and sp.status = 'ready')
     from public.stacks s
     join public.stack_members sm on sm.stack_id = s.id
     join public.session_players sp on sp.player_id = sm.player_id and sp.session_id = s.session_id
     join public.matches m on m.id = current_setting('tests.m7')::uuid
    where s.id = 'e9000000-0000-4000-8000-000000000002'
    group by s.status),
  'active:2', 'a pair stays active, both partners back at wait_since = ended_at');

select * from finish();
rollback;
