-- resolve_join_token: the join page resolves a raw token without the service role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into public.venues (id, name, rating_mode) values ('e8000000-0000-4000-8000-000000000001', 'Token Venue', 'dupr');
insert into public.sessions (id, venue_id, name, status)
values ('e8000000-0000-4000-8000-000000000002', 'e8000000-0000-4000-8000-000000000001', 'Token Session', 'live');
select set_config('tests.token', public.rotate_join_token('e8000000-0000-4000-8000-000000000002'), true);

select ok(has_function_privilege('anon', 'public.resolve_join_token(text)', 'execute'), 'anon can execute resolve_join_token');
select ok(has_function_privilege('authenticated', 'public.resolve_join_token(text)', 'execute'),
  'authenticated can execute resolve_join_token');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select results_eq(
  $$ select session_id, status::text, venue_rating_mode::text from public.resolve_join_token(current_setting('tests.token')) $$,
  $$ values ('e8000000-0000-4000-8000-000000000002'::uuid, 'live', 'dupr') $$,
  'a valid token resolves to its session, status and the venue rating mode');
select is((select count(*)::int from public.resolve_join_token('not-a-token')), 0, 'an unknown token returns no row');
select is((select count(*)::int from public.resolve_join_token(null)), 0, 'a null token returns no row');
reset role;

-- An ended session still resolves (the page says "ended"); a revoked token does not.
update public.sessions set status = 'ended' where id = 'e8000000-0000-4000-8000-000000000002';
select is((select status::text from public.resolve_join_token(current_setting('tests.token'))), 'ended',
  'a token of an ended session resolves with status ended');
update public.session_join_tokens set revoked = true where session_id = 'e8000000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.resolve_join_token(current_setting('tests.token'))), 0,
  'a revoked token returns no row');

select * from finish();
rollback;
