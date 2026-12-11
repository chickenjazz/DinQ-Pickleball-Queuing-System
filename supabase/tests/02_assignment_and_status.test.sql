-- assign_court, wait credit, decline / no-show / undo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- ---------------------------------------------------------------- fixtures
insert into public.venues (id, name) values ('b0000000-0000-4000-8000-000000000001', 'Test Venue');
insert into public.sessions (id, venue_id, name, status)
values ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Test Session', 'live');
insert into public.courts (id, venue_id, label, sort_order) values
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Court 1', 1),
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Court 2', 2),
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Court 3', 3);

-- Ten players p1..p10 with an auth user each; p1 waited longest.
insert into auth.users (id, aud, role, is_anonymous)
select ('a0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 10) n;
insert into public.players (id, auth_user_id, display_name, self_rating)
select ('d0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       ('a0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'p' || n, 3.0
from generate_series(1, 10) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'b0000000-0000-4000-8000-000000000002',
       ('d0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       now() - make_interval(mins => 60 - n)
from generate_series(1, 10) n;

-- ---------------------------------------------------------------- assign_court
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
       '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000002","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000003","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000004","team":"B"}]') $$,
  '42501', null, 'clients cannot call assign_court');
reset role;
set local request.jwt.claims = '';

-- The server (direct connection / service role) assigns court 1.
select set_config('tests.m1', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
  '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000002","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000003","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000004","team":"B"}]',
  'auto', 1.5, array['d0000000-0000-4000-8000-000000000005']::uuid[])).id::text, true);

select ok(exists (
  select 1 from pg_locks
   where locktype = 'advisory' and pid = pg_backend_pid() and granted
     and objid = (hashtext('b0000000-0000-4000-8000-000000000002') & x'ffffffff'::bigint)::oid),
  'assign_court holds the session advisory lock until commit (serialises concurrent assigns)');
select is(
  (select array_agg(status::text order by player_id) from public.session_players
    where player_id in ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000004')),
  array['called', 'called'], 'picked players are called');
select is(
  (select count(*)::int from public.match_players where match_id = current_setting('tests.m1')::uuid and team = 'A'),
  2, 'match_players carry teams');
select is(
  (select sit_outs_in_a_row from public.session_players where player_id = 'd0000000-0000-4000-8000-000000000005'),
  1, 'passed-over players get a sit-out');
select is(
  (select count(*)::int from public.audit_log where action = 'assign' and session_id = 'b0000000-0000-4000-8000-000000000002'), 1, 'assignment is audited');

-- A second assign whose picks overlap the first fails.
select throws_like(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002',
       '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000006","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000007","team":"B"}]') $$,
  '%d0000000-0000-4000-8000-000000000001 is not ready%',
  'assign_court rejects a player who is already called / on court');
select throws_like(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
       '[{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000006","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000007","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000008","team":"B"}]') $$,
  '%court already has an active match%', 'one active match per court');
select throws_like(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002',
       '[{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000006","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000007","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000008","team":"B"}]') $$,
  '%split evenly%', 'teams must be balanced 2 v 2');

-- Check-in: when all 4 are in, the match starts.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.check_in(current_setting('tests.m1')::uuid)).status::text, 'called', 'one check-in keeps the match called');
reset role;
set local request.jwt.claims = '';
select public.staff_check_in(current_setting('tests.m1')::uuid, ('d0000000-0000-4000-8000-00000000000' || n)::uuid)
  from generate_series(2, 4) n;
select is(
  (select status::text from public.matches where id = current_setting('tests.m1')::uuid),
  'in_progress', 'all four checked in: match in progress');
select is(
  (select count(*)::int from public.session_players where status = 'on_court' and session_id = 'b0000000-0000-4000-8000-000000000002'), 4, 'players are on court');

-- ---------------------------------------------------------------- wait credit: break → ready
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000006","role":"authenticated"}';
select set_config('tests.w6', (select wait_since::text from public.session_players
                                where player_id = 'd0000000-0000-4000-8000-000000000006'), true);
select is((public.set_my_status('b0000000-0000-4000-8000-000000000002', 'break')).status::text, 'break', 'player goes on break');
reset role;
-- Pretend the break lasted 10 minutes.
update public.session_players set break_started_at = now() - interval '10 minutes'
 where player_id = 'd0000000-0000-4000-8000-000000000006';
set local role authenticated;
select is(
  (public.set_my_status('b0000000-0000-4000-8000-000000000002', 'ready')).wait_since,
  current_setting('tests.w6')::timestamptz + interval '10 minutes',
  'returning from break shifts wait_since by the break length (credit frozen, not lost)');
select throws_like(
  $$ select public.set_my_status('b0000000-0000-4000-8000-000000000002', 'on_court') $$,
  '%set by court assignment only%', 'players cannot set themselves on court');
reset role;
set local request.jwt.claims = '';

-- ---------------------------------------------------------------- decline_call refills the slot
select set_config('tests.m2', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002',
  '[{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000007","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000008","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000009","team":"B"}]')).id::text, true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000005","role":"authenticated"}';
select lives_ok($$ select public.decline_call(current_setting('tests.m2')::uuid) $$, 'a called player declines');
reset role;
set local request.jwt.claims = '';
select results_eq(
  $$ select player_id, team::text from public.match_players
      where match_id = current_setting('tests.m2')::uuid and team = 'A' order by player_id $$,
  $$ values ('d0000000-0000-4000-8000-000000000007'::uuid, 'A'), ('d0000000-0000-4000-8000-000000000010'::uuid, 'A') $$,
  'the head of the queue (p10; p6 lost 10 min to the break) takes the declined slot on the same team');
select is(
  (select status::text from public.session_players where player_id = 'd0000000-0000-4000-8000-000000000005'),
  'break', 'the decliner goes to break with no penalty');

-- ---------------------------------------------------------------- expire_calls: first no-show goes near the front
update public.matches set called_at = now() - interval '10 minutes' where id = current_setting('tests.m2')::uuid;
select public.expire_calls('b0000000-0000-4000-8000-000000000002');
select is(
  (select status::text || ':' || no_show_count from public.session_players
    where player_id = 'd0000000-0000-4000-8000-000000000007'),
  'ready:1', 'first no-show returns to the queue with a no-show recorded');

-- ---------------------------------------------------------------- staff_undo_last
select set_config('tests.m3', (public.assign_court(
  'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003',
  '[{"player_id":"d0000000-0000-4000-8000-000000000006","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000007","team":"A"},
    {"player_id":"d0000000-0000-4000-8000-000000000008","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000009","team":"B"}]')).id::text, true);
select is((public.staff_undo_last('b0000000-0000-4000-8000-000000000002')).status::text, 'cancelled',
  'staff_undo_last cancels the latest call');

select * from finish();
rollback;
