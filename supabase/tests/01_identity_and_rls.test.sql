-- Identity, join, walk-in claim and RLS.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, aud, role, email, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'staff@test.local', false),
  ('a0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', null, true),
  ('a0000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', null, true),
  ('a0000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', null, true);

insert into public.venues (id, name) values ('b0000000-0000-4000-8000-000000000001', 'Test Venue');
insert into public.venue_staff (venue_id, user_id, role)
values ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner');
insert into public.sessions (id, venue_id, name, status)
values ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Test Session', 'live');

-- Raw token is returned once; keep it in a custom setting for the client roles.
select set_config('tests.token', public.rotate_join_token('b0000000-0000-4000-8000-000000000002'), true);

select ok(
  (select token_hash = encode(extensions.digest(current_setting('tests.token'), 'sha256'), 'hex')
     from public.session_join_tokens where session_id = 'b0000000-0000-4000-8000-000000000002'),
  'rotate_join_token stores only the sha256 of the raw token');

-- ---------------------------------------------------------------- join_session
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';

select throws_ok(
  $$ select public.join_session('not-a-token', 'P1', 3.0) $$,
  '28000', 'invalid or expired join token', 'join_session rejects a bad token');

select set_config('tests.sp1', (public.join_session(current_setting('tests.token'), 'P1', 3.0)).id::text, true);
select set_config('tests.p1', (select player_id::text from public.session_players
                                where id = current_setting('tests.sp1')::uuid), true);
select is(
  (public.join_session(current_setting('tests.token'), 'P1 again', 3.5)).id::text,
  current_setting('tests.sp1'),
  'join_session is idempotent: re-joining returns the same session_players row');

set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":true}';
select lives_ok(
  $$ select public.join_session(current_setting('tests.token'), 'P2', 4.0) $$,
  'a second device joins');

reset role;
select is(
  (select count(*)::int from public.session_players sp join public.players p on p.id = sp.player_id
    where p.auth_user_id = 'a0000000-0000-4000-8000-000000000001'),
  1, 'idempotent join leaves exactly one session_players row');
select is(
  (select display_name || ' ' || self_rating from public.players
    where auth_user_id = 'a0000000-0000-4000-8000-000000000001'),
  'P1 again 3.5', 'join upserts the players row by auth_user_id');

-- ---------------------------------------------------------------- RLS
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';

select throws_ok(
  $$ update public.session_players sp set status = 'break'
      where sp.player_id = (select p.id from public.players p join public.session_players sp on sp.player_id = p.id
                          where sp.session_id = 'b0000000-0000-4000-8000-000000000002' and p.display_name = 'P2') $$,
  '42501', null, 'a player cannot update another player''s session_players row');
select throws_ok(
  $$ update public.session_players set status = 'break' where id = current_setting('tests.sp1')::uuid $$,
  '42501', null, 'session_players is RPC-only even for the own row');
select throws_ok(
  $$ insert into public.matches (session_id, court_id) values ('b0000000-0000-4000-8000-000000000002', gen_random_uuid()) $$,
  '42501', null, 'clients cannot insert matches');
select throws_ok(
  $$ select claim_code from public.players $$,
  '42501', null, 'claim_code is not selectable by clients');
select is(
  (select count(*)::int from public.session_players where session_id = 'b0000000-0000-4000-8000-000000000002'),
  2, 'a member sees the session''s queue rows');

-- Updating someone else's players row silently matches nothing under RLS.
update public.players set display_name = 'hacked'
 where id = (select p.id from public.players p join public.session_players sp on sp.player_id = p.id
                          where sp.session_id = 'b0000000-0000-4000-8000-000000000002' and p.display_name = 'P2');

set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select is(
  (select count(*)::int from public.session_players), 0,
  'a non-member sees no session_players rows');

reset role;
select is(
  (select display_name from public.players where auth_user_id = 'a0000000-0000-4000-8000-000000000002'),
  'P2', 'another player''s display name is unchanged');

-- ---------------------------------------------------------------- walk-in + claim
set local role authenticated;
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}';
select throws_ok(
  $$ select * from public.staff_add_walk_in('b0000000-0000-4000-8000-000000000002', 'Nope', 3.0) $$,
  '42501', 'staff only', 'a non-staff user cannot add walk-ins');

set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","is_anonymous":false}';
select set_config('tests.walk_id', w.player_id::text, true), set_config('tests.walk_code', w.claim_code, true)
  from public.staff_add_walk_in('b0000000-0000-4000-8000-000000000002', 'Walky', 3.5) w;
select matches(current_setting('tests.walk_code'), '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$',
  'claim code uses the unambiguous alphabet');

-- P1's device claims the walk-in: P1's record merges into the walk-in record.
set local request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';
select is(
  (public.claim_walk_in(current_setting('tests.token'), 'ZZZZ')),
  null::public.session_players, 'a wrong claim code returns null');
select is(
  (public.claim_walk_in(current_setting('tests.token'), lower(current_setting('tests.walk_code')))).player_id::text,
  current_setting('tests.walk_id'), 'claim_walk_in keeps the walk-in players.id');

reset role;
select results_eq(
  $$ select auth_user_id, is_walk_in, claim_code, claimed_at is not null
       from public.players where id = current_setting('tests.walk_id')::uuid $$,
  $$ values ('a0000000-0000-4000-8000-000000000001'::uuid, false, null::text, true) $$,
  'claim links the auth user, clears the code and the walk-in flag');
select is(
  (select merged_into::text from public.players where id = current_setting('tests.p1')::uuid),
  current_setting('tests.walk_id'), 'the device''s previous player record is merged into the walk-in');
select is(
  (select count(*)::int from public.audit_log where action in ('claim_walk_in', 'claim_failed')
     and session_id = 'b0000000-0000-4000-8000-000000000002'),
  2, 'claim attempts are audited');

select * from finish();
rollback;
