-- Function grants hardening: anon reaches only the public screens and RLS
-- helpers, assign_court is service_role only, new functions start closed.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

select ok(not has_function_privilege('anon', 'public.staff_kick(uuid,uuid)', 'execute'),
  'anon cannot execute staff_kick');
select ok(not has_function_privilege('anon', 'public.staff_end_match(uuid,integer,integer)', 'execute'),
  'anon cannot execute staff_end_match');
select ok(not has_function_privilege('anon', 'public.assign_court(uuid,uuid,jsonb,text,numeric,uuid[])', 'execute'),
  'anon cannot execute assign_court');
select ok(not has_function_privilege('authenticated', 'public.assign_court(uuid,uuid,jsonb,text,numeric,uuid[])', 'execute'),
  'authenticated cannot execute assign_court');
select ok(has_function_privilege('service_role', 'public.assign_court(uuid,uuid,jsonb,text,numeric,uuid[])', 'execute'),
  'service_role can execute assign_court');
select ok(has_function_privilege('anon', 'public.public_session_board(uuid)', 'execute'),
  'anon can execute public_session_board');
select ok(has_function_privilege('anon', 'public.get_session_leaderboard(uuid,text)', 'execute'),
  'anon can execute get_session_leaderboard');
select ok(not has_function_privilege('anon', 'public.join_session(text,text,numeric,numeric)', 'execute'),
  'anon (logged out) cannot join; players sign in anonymously first');
select ok(has_function_privilege('authenticated', 'public.join_session(text,text,numeric,numeric)', 'execute'),
  'authenticated (incl. anonymous users) can join');

-- Actually calling them as anon.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.staff_kick(gen_random_uuid(), gen_random_uuid()) $$, '42501', null,
  'calling staff_kick as anon is denied');
select lives_ok($$ select public.public_session_board(gen_random_uuid()) $$,
  'calling public_session_board as anon works');
reset role;

-- No client-facing privilege on anything else in public.
select is(
  (select coalesce(array_agg(p.proname::text order by p.proname), '{}')
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('current_player_id', 'is_venue_staff', 'is_venue_owner', 'is_session_member',
                            'session_venue', 'can_view_session', 'can_view_player',
                            'public_session_board', 'get_session_leaderboard', 'resolve_join_token')),
  '{}'::text[], 'anon can execute only the RLS helpers, the public board/leaderboard and resolve_join_token');

-- Default privileges: a brand-new function is closed to clients.
create function public.zz_grants_probe() returns int language sql as 'select 1';
select ok(not has_function_privilege('anon', 'public.zz_grants_probe()', 'execute')
          and not has_function_privilege('authenticated', 'public.zz_grants_probe()', 'execute')
          and has_function_privilege('service_role', 'public.zz_grants_probe()', 'execute'),
  'new functions in public are executable by service_role only');

select * from finish();
rollback;
