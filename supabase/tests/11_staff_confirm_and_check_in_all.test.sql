-- UX pass: staff_check_in_all (one tap checks in a whole called court) and
-- staff_confirm_score (the organizer makes a reported score count).
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, aud, role, email, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff11@test.local', false);
insert into auth.users (id, aud, role, is_anonymous)
select ('a1100000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 4) n;

insert into public.venues (id, name) values ('b1100000-0000-4000-8000-000000000001', 'UX Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('b1100000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'organizer');
insert into public.sessions (id, venue_id, name, status)
values ('b1100000-0000-4000-8000-000000000002', 'b1100000-0000-4000-8000-000000000001', 'UX Session', 'live');
insert into public.courts (id, venue_id, label, sort_order)
values ('c1100000-0000-4000-8000-000000000001', 'b1100000-0000-4000-8000-000000000001', 'Court 1', 1);

insert into public.players (id, auth_user_id, display_name, self_rating)
select ('d1100000-0000-4000-8000-00000000000' || n)::uuid,
       ('a1100000-0000-4000-8000-00000000000' || n)::uuid, 'ux' || n, 3.0
from generate_series(1, 4) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'b1100000-0000-4000-8000-000000000002', ('d1100000-0000-4000-8000-00000000000' || n)::uuid,
       now() - make_interval(mins => 30 - n)
from generate_series(1, 4) n;

create function pg_temp.call_court() returns uuid language sql as $$
  select (public.assign_court('b1100000-0000-4000-8000-000000000002', 'c1100000-0000-4000-8000-000000000001',
    jsonb_build_array(
      jsonb_build_object('player_id', 'd1100000-0000-4000-8000-000000000001', 'team', 'A'),
      jsonb_build_object('player_id', 'd1100000-0000-4000-8000-000000000002', 'team', 'A'),
      jsonb_build_object('player_id', 'd1100000-0000-4000-8000-000000000003', 'team', 'B'),
      jsonb_build_object('player_id', 'd1100000-0000-4000-8000-000000000004', 'team', 'B')))).id;
$$;
create function pg_temp.as_player(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub":"a1100000-0000-4000-8000-00000000000%s","role":"authenticated"}', n), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_staff() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
  select set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_player(int), pg_temp.as_staff() to authenticated, anon;

select set_config('tests.m', pg_temp.call_court()::text, true);

-- ---------------------------------------------------------------- staff_check_in_all
-- One player is already in; the rest are checked in by the organizer in one call.
select pg_temp.as_player(1);
select lives_ok($$ select public.check_in(current_setting('tests.m')::uuid) $$, 'a player checks themselves in');
select throws_ok($$ select public.staff_check_in_all(current_setting('tests.m')::uuid) $$,
  '42501', null, 'a player cannot check in a whole court');

select pg_temp.as_staff();
select results_eq(
  $$ select status::text, started_at is not null from public.staff_check_in_all(current_setting('tests.m')::uuid) $$,
  $$ values ('in_progress', true) $$,
  'check in all starts the match');
reset role;
select is(
  (select count(*)::int from public.match_players
    where match_id = current_setting('tests.m')::uuid and checked_in_at is not null), 4,
  'all four are checked in');
select is(
  (select count(*)::int from public.session_players
    where session_id = 'b1100000-0000-4000-8000-000000000002' and status = 'on_court'), 4,
  'all four are on court');
select is(
  (select count(*)::int from public.audit_log
    where session_id = 'b1100000-0000-4000-8000-000000000002' and action = 'staff_check_in_all'
      and jsonb_array_length(payload -> 'players') = 3), 1,
  'the audit log names the three the organizer checked in');

select pg_temp.as_staff();
select lives_ok($$ select public.staff_check_in_all(current_setting('tests.m')::uuid) $$,
  'check in all on a started match is a no-op');
reset role;

-- ---------------------------------------------------------------- staff_confirm_score
select pg_temp.as_staff();
select throws_ok($$ select public.staff_confirm_score(current_setting('tests.m')::uuid) $$,
  'P0001', 'no reported score to confirm', 'nothing to confirm while the match is in play');

select pg_temp.as_player(1);
select lives_ok($$ select public.report_score(current_setting('tests.m')::uuid, 11, 6) $$, 'team A reports 11–6');
select throws_ok($$ select public.staff_confirm_score(current_setting('tests.m')::uuid) $$,
  '42501', null, 'a player cannot use the staff confirm');

select pg_temp.as_staff();
select results_eq(
  $$ select score_a, score_b, confirmed_at is not null, confirmed_via
       from public.staff_confirm_score(current_setting('tests.m')::uuid) $$,
  $$ values (11::smallint, 6::smallint, true, 'staff') $$,
  'the organizer confirms the reported score');
select throws_ok($$ select public.staff_confirm_score(current_setting('tests.m')::uuid) $$,
  'P0001', 'no reported score to confirm', 'a confirmed score cannot be confirmed twice');
reset role;

select is(
  (select count(*)::int from public.player_match_results where match_id = current_setting('tests.m')::uuid), 4,
  'a staff-confirmed score counts for all four');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.staff_confirm_score(current_setting('tests.m')::uuid) $$,
  '42501', null, 'anon cannot execute staff_confirm_score');
reset role;

select * from finish();
rollback;
