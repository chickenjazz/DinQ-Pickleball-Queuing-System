-- Phase-2 stacks: forming → approval → assignment rules → leaving.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, aud, role, email, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff@test.local', false);
insert into auth.users (id, aud, role, is_anonymous)
select ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 6) n;
insert into public.venues (id, name) values ('b0000000-0000-4000-8000-000000000001', 'Test Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner');
insert into public.sessions (id, venue_id, name, status, auto_approve_pairs)
values ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Test Session', 'live', true);
insert into public.courts (id, venue_id, label) values
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Court 1');
insert into public.players (id, auth_user_id, display_name, self_rating)
select ('d0000000-0000-4000-8000-00000000000' || n)::uuid, ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n, 3.0
from generate_series(1, 6) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'b0000000-0000-4000-8000-000000000002', ('d0000000-0000-4000-8000-00000000000' || n)::uuid,
       now() - make_interval(mins => 60 - n)
from generate_series(1, 6) n;

-- p1 creates a group; p2..p4 join with the code.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('tests.g', s.id::text, true), set_config('tests.gcode', s.code, true)
  from public.create_stack('b0000000-0000-4000-8000-000000000002', 'group') s;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}';
select public.join_stack('b0000000-0000-4000-8000-000000000002', current_setting('tests.gcode'));
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated"}';
select public.join_stack('b0000000-0000-4000-8000-000000000002', current_setting('tests.gcode'));
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((public.join_stack('b0000000-0000-4000-8000-000000000002', current_setting('tests.gcode'))).status::text,
  'pending_approval', 'a full group waits for approval');
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_like($$ select public.join_stack('b0000000-0000-4000-8000-000000000002', current_setting('tests.gcode')) $$,
  '%no open stack%', 'a full group takes no more members');
select throws_ok($$ select public.staff_approve_stack(current_setting('tests.g')::uuid) $$,
  '42501', 'staff only', 'players cannot approve stacks');

set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select is((public.staff_approve_stack(current_setting('tests.g')::uuid)).status::text, 'active', 'staff approve the group');
reset role;
set local request.jwt.claims = '';

select is(
  (select array_agg(wait_since order by player_id) from public.session_players
    where player_id in ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000004')),
  (select array[now() - interval '59 minutes', now() - interval '56 minutes']),
  'approving a stack does not change members'' wait_since');

select throws_like(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
       '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000005","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000002","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000006","team":"B"}]') $$,
  '%without the rest of the stack%', 'held stack members cannot be picked as solos');

select lives_ok(
  $$ select public.assign_court('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
       '[{"player_id":"d0000000-0000-4000-8000-000000000001","team":"A"},{"player_id":"d0000000-0000-4000-8000-000000000002","team":"A"},
         {"player_id":"d0000000-0000-4000-8000-000000000003","team":"B"},{"player_id":"d0000000-0000-4000-8000-000000000004","team":"B"}]', 'stack') $$,
  'the whole group is assigned together');
select public.staff_end_match((select id from public.matches where session_id = 'b0000000-0000-4000-8000-000000000002' limit 1), 11, 7);
select is((select status::text from public.stacks where id = current_setting('tests.g')::uuid), 'completed',
  'a group lasts one game');

-- Pairs: auto-approved here; a partner leaving the session unstacks the pair.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000005","role":"authenticated"}';
select set_config('tests.pcode', s.code, true), set_config('tests.p', s.id::text, true)
  from public.create_stack('b0000000-0000-4000-8000-000000000002', 'pair') s;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((public.join_stack('b0000000-0000-4000-8000-000000000002', current_setting('tests.pcode'))).status::text,
  'active', 'a pair is auto-approved when auto_approve_pairs is on');
select public.set_my_status('b0000000-0000-4000-8000-000000000002', 'left');
reset role;
select is((select status::text from public.stacks where id = current_setting('tests.p')::uuid), 'cancelled',
  'leaving the session unstacks the pair');

select * from finish();
rollback;
