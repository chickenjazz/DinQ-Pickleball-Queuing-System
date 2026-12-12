-- Phase-2: get_my_stacks / staff_stack_requests shapes, court-tag preference,
-- sessions.auto_fill, public_session_board settings, grants of the new RPCs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, aud, role, email, is_anonymous) values
  ('1a111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff10@test.local', false);
insert into auth.users (id, aud, role, is_anonymous)
select ('aa000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true
from generate_series(1, 9) n;

insert into public.venues (id, name) values ('ba000000-0000-4000-8000-000000000001', 'Stack Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('ba000000-0000-4000-8000-000000000001', '1a111111-1111-4111-8111-111111111111', 'organizer');
insert into public.sessions (id, venue_id, name, status)
values ('ba000000-0000-4000-8000-000000000002', 'ba000000-0000-4000-8000-000000000001', 'Stack Session', 'live');
insert into public.courts (id, venue_id, label, sort_order) values
  ('ca000000-0000-4000-8000-000000000001', 'ba000000-0000-4000-8000-000000000001', 'Court 1', 1),
  ('ca000000-0000-4000-8000-000000000002', 'ba000000-0000-4000-8000-000000000001', 'Court 2', 2),
  ('ca000000-0000-4000-8000-000000000003', 'ba000000-0000-4000-8000-000000000001', 'Court 3', 3),
  ('ca000000-0000-4000-8000-000000000004', 'ba000000-0000-4000-8000-000000000001', 'Court 4', 4);
insert into public.session_courts (session_id, court_id, tag, active) values
  ('ba000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-000000000001', 'Beginner', true),
  ('ba000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-000000000002', 'Competitive', true),
  ('ba000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-000000000003', null, true),
  ('ba000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-000000000004', 'Hidden', false);

insert into public.players (id, auth_user_id, display_name, self_rating)
select ('da000000-0000-4000-8000-00000000000' || n)::uuid,
       ('aa000000-0000-4000-8000-00000000000' || n)::uuid, 'sq' || n, 2.5 + n * 0.1
from generate_series(1, 9) n;
-- sq1 waited longest … sq8 least; sq9 is not in the session.
insert into public.session_players (session_id, player_id, wait_since)
select 'ba000000-0000-4000-8000-000000000002', ('da000000-0000-4000-8000-00000000000' || n)::uuid,
       now() - make_interval(mins => 60 - n)
from generate_series(1, 8) n;

create function pg_temp.as_player(n int) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub":"aa000000-0000-4000-8000-00000000000%s","role":"authenticated"}', n), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_staff() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"1a111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
  select set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_player(int), pg_temp.as_staff() to authenticated, anon;

-- ---------------------------------------------------------------- a group stack: sq2 + sq5..sq7
select pg_temp.as_player(2);
select set_config('tests.g', s.id::text, true), set_config('tests.gcode', s.code, true)
  from public.create_stack('ba000000-0000-4000-8000-000000000002', 'group') s;
select pg_temp.as_player(5);
select public.join_stack('ba000000-0000-4000-8000-000000000002', current_setting('tests.gcode'));
select pg_temp.as_player(6);
select public.join_stack('ba000000-0000-4000-8000-000000000002', current_setting('tests.gcode'));

select results_eq(
  $$ select x ->> 'status', (x ->> 'playsAtPosition') is null, jsonb_array_length(x -> 'members')
       from jsonb_array_elements(public.get_my_stacks('ba000000-0000-4000-8000-000000000002')) x $$,
  $$ values ('forming', true, 3) $$,
  'a forming stack: status forming, no position yet, members so far');

select pg_temp.as_player(7);
select public.join_stack('ba000000-0000-4000-8000-000000000002', current_setting('tests.gcode'));

select pg_temp.as_player(5);
select set_config('tests.mine', public.get_my_stacks('ba000000-0000-4000-8000-000000000002')::text, true);
reset role;
select is(jsonb_array_length(current_setting('tests.mine')::jsonb), 1, 'get_my_stacks lists the caller''s stack');
select results_eq(
  $$ select x ->> 'id', x ->> 'kind', x ->> 'code', x ->> 'status', (x ->> 'playsAtPosition')::int
       from jsonb_array_elements(current_setting('tests.mine')::jsonb) x $$,
  $$ values (current_setting('tests.g'), 'group', current_setting('tests.gcode'), 'pending_approval', 4) $$,
  'get_my_stacks: id, kind, code, status and the position it would play at (latest member''s turn)');
select results_eq(
  $$ select m ->> 'name', (m ->> 'ready')::boolean, (m ->> 'isMe')::boolean
       from jsonb_array_elements(current_setting('tests.mine')::jsonb -> 0 -> 'members') m $$,
  $$ values ('sq2', true, false), ('sq5', true, true), ('sq6', true, false), ('sq7', true, false) $$,
  'get_my_stacks members: name, ready, isMe (in join order)');

select pg_temp.as_player(8);
select is(public.get_my_stacks('ba000000-0000-4000-8000-000000000002'), '[]'::jsonb,
  'a player in no stack gets an empty array');
select pg_temp.as_staff();
select throws_ok($$ select public.get_my_stacks('ba000000-0000-4000-8000-000000000002') $$,
  'P0002', null, 'get_my_stacks needs a player');

-- ---------------------------------------------------------------- staff_stack_requests
select pg_temp.as_player(5);
select throws_ok($$ select public.staff_stack_requests('ba000000-0000-4000-8000-000000000002') $$,
  '42501', 'staff only', 'players cannot read the requests tray');
select pg_temp.as_staff();
select set_config('tests.req', public.staff_stack_requests('ba000000-0000-4000-8000-000000000002')::text, true);
reset role;
select results_eq(
  $$ select x ->> 'id', x ->> 'kind', (x ->> 'playsAtPosition')::int, jsonb_array_length(x -> 'members')
       from jsonb_array_elements(current_setting('tests.req')::jsonb) x $$,
  $$ values (current_setting('tests.g'), 'group', 4, 4) $$,
  'staff_stack_requests: the pending stack with its would-be position');
select results_eq(
  $$ select m ->> 'name', (m ->> 'rating')::numeric, (m ->> 'position')::int
       from jsonb_array_elements(current_setting('tests.req')::jsonb -> 0 -> 'members') m $$,
  $$ values ('sq2', 2.7, 2), ('sq5', 3.0, 5), ('sq6', 3.1, 6), ('sq7', 3.2, 7) $$,
  'staff_stack_requests members: name, rating, current queue position');

-- Approve: it queues exactly where the tray said it would.
select pg_temp.as_staff();
select public.staff_approve_stack(current_setting('tests.g')::uuid);
select is(public.staff_stack_requests('ba000000-0000-4000-8000-000000000002'), '[]'::jsonb,
  'an approved stack leaves the tray');
select pg_temp.as_player(2);
select results_eq(
  $$ select x ->> 'status', (x ->> 'playsAtPosition')::int
       from jsonb_array_elements(public.get_my_stacks('ba000000-0000-4000-8000-000000000002')) x $$,
  $$ values ('active', 4) $$,
  'once approved: active, same position');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(
  (select min((q ->> 'position')::int) from jsonb_array_elements(
     public.public_session_board('ba000000-0000-4000-8000-000000000002') -> 'queue') q
    where (q ->> 'in_stack')::boolean),
  4, 'the public board puts the stack at the same position');
select is(
  (select array_agg(q ->> 'display_name' order by (q ->> 'position')::int) from jsonb_array_elements(
     public.public_session_board('ba000000-0000-4000-8000-000000000002') -> 'queue') q),
  array['sq1', 'sq3', 'sq4', 'sq2', 'sq5', 'sq6', 'sq7', 'sq8'],
  'board order: the stack queues at its latest member''s turn');
reset role;

-- A cancelled stack disappears from get_my_stacks.
select pg_temp.as_player(6);
select public.leave_stack(current_setting('tests.g')::uuid);
select is(public.get_my_stacks('ba000000-0000-4000-8000-000000000002'), '[]'::jsonb,
  'a cancelled stack is not listed');
reset role;

-- ---------------------------------------------------------------- court tag preference
select pg_temp.as_player(3);
select is(public.set_my_court_tag_pref('ba000000-0000-4000-8000-000000000002', ' beginner '), 'Beginner',
  'a tag in use is accepted (case-insensitive) and stored as the court spells it');
reset role;
select is((select court_tag_pref from public.session_players
            where session_id = 'ba000000-0000-4000-8000-000000000002'
              and player_id = 'da000000-0000-4000-8000-000000000003'), 'Beginner',
  'session_players.court_tag_pref is set');
select pg_temp.as_player(3);
select throws_ok($$ select public.set_my_court_tag_pref('ba000000-0000-4000-8000-000000000002', 'Hidden') $$,
  '22023', null, 'a tag of an inactive court is refused');
select throws_ok($$ select public.set_my_court_tag_pref('ba000000-0000-4000-8000-000000000002', 'nope') $$,
  '22023', null, 'an unknown tag is refused');
select is(public.set_my_court_tag_pref('ba000000-0000-4000-8000-000000000002', null), null,
  'null clears the preference (any court)');
reset role;
select is((select court_tag_pref from public.session_players
            where session_id = 'ba000000-0000-4000-8000-000000000002'
              and player_id = 'da000000-0000-4000-8000-000000000003'), null,
  'the preference is cleared');
select pg_temp.as_player(9);
select throws_ok($$ select public.set_my_court_tag_pref('ba000000-0000-4000-8000-000000000002', 'Beginner') $$,
  'P0002', null, 'a player outside the session cannot set a preference');
reset role;

-- ---------------------------------------------------------------- auto_fill + board settings
select is((select auto_fill from public.sessions where id = 'ba000000-0000-4000-8000-000000000002'), true,
  'sessions.auto_fill defaults to true');
update public.sessions set leaderboard_visibility = 'staff', tv_rotate_leaderboard = false, auto_fill = false
 where id = 'ba000000-0000-4000-8000-000000000002';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.public_session_board('ba000000-0000-4000-8000-000000000002') -> 'settings',
  '{"leaderboardVisibility": "staff", "tvRotateLeaderboard": false, "autoFill": false, "stacksEnabled": true}'::jsonb,
  'public_session_board carries settings');
select is(
  (select array_agg(c ->> 'tag' order by (c ->> 'sort_order')::int) from jsonb_array_elements(
     public.public_session_board('ba000000-0000-4000-8000-000000000002') -> 'courts') c),
  array['Beginner', 'Competitive', null],
  'each active court carries its tag');
reset role;

-- ---------------------------------------------------------------- grants
select ok(
  has_function_privilege('authenticated', 'public.get_my_stacks(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.set_my_court_tag_pref(uuid,text)', 'execute')
  and has_function_privilege('authenticated', 'public.staff_stack_requests(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.staff_resolve_dispute(uuid,integer,integer)', 'execute')
  and has_function_privilege('authenticated', 'public.staff_void_match(uuid)', 'execute'),
  'the new client RPCs are granted to authenticated');
select ok(
  not has_function_privilege('anon', 'public.get_my_stacks(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.set_my_court_tag_pref(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.staff_stack_requests(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.staff_resolve_dispute(uuid,integer,integer)', 'execute')
  and not has_function_privilege('anon', 'public.staff_void_match(uuid)', 'execute'),
  'none of them is open to anon');
select ok(
  not has_function_privilege('authenticated', 'private.queue_order(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.finish_match(uuid,integer,integer,uuid,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'private.session_court_tags(uuid)', 'execute'),
  'the private helpers stay closed');

select * from finish();
rollback;
