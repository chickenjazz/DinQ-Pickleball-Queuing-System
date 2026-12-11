-- current_join_token (several TVs share one QR) and stack_key / stack_size on the board.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into public.venues (id, name) values ('e7000000-0000-4000-8000-000000000001', 'QR Venue');
insert into public.sessions (id, venue_id, name, status)
values ('e7000000-0000-4000-8000-000000000002', 'e7000000-0000-4000-8000-000000000001', 'QR Session', 'live');
insert into auth.users (id, aud, role, email) values
  ('e7000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'qr-staff@example.test'),
  ('e7000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 'qr-other@example.test');
insert into public.venue_staff (venue_id, user_id, role)
values ('e7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-0000000000a1', 'organizer');

-- ------------------------------------------------------------ current_join_token
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7000000-0000-4000-8000-0000000000a2","role":"authenticated"}';
select throws_ok($$ select public.current_join_token('e7000000-0000-4000-8000-000000000002') $$, '42501', null,
  'non-staff cannot get the join token');
reset role;

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$ select public.current_join_token('e7000000-0000-4000-8000-000000000002') $$, '42501', null,
  'anon cannot execute current_join_token');
select throws_ok($$ select * from private.join_token_secrets $$, '42501', null,
  'anon cannot read raw tokens');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e7000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
create temp table t1 on commit drop as select public.current_join_token('e7000000-0000-4000-8000-000000000002') as r;
create temp table t2 on commit drop as select public.current_join_token('e7000000-0000-4000-8000-000000000002') as r;
select throws_ok($$ select * from private.join_token_secrets $$, '42501', null,
  'staff cannot read the secrets table directly either');
reset role;

select is((select (r->>'rotated')::boolean from t1), true, 'first call mints a token');
select is((select (r->>'rotated')::boolean from t2), false, 'second call (another TV) reuses it');
select is((select r->>'token' from t2), (select r->>'token' from t1), 'both TVs show the same token');
select is((select count(*)::int from public.session_join_tokens
            where session_id = 'e7000000-0000-4000-8000-000000000002'), 1, 'only one token was minted');
select ok(exists (select 1 from realtime.messages where topic = 'session:e7000000-0000-4000-8000-000000000002'
                    and event = 'qr_rotated' and payload - 'id' = '{}'::jsonb),
  'rotation broadcasts a bare qr_rotated (no token)');
select ok(not exists (select 1 from realtime.messages where topic = 'session:e7000000-0000-4000-8000-000000000002'
                        and payload::text like '%' || (select r->>'token' from t1) || '%'),
  'the raw token is never broadcast');

-- About to lapse: rotate.
update private.join_token_secrets set rotate_at = now() + interval '1 minute'
 where session_id = 'e7000000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"e7000000-0000-4000-8000-0000000000a1","role":"authenticated"}';
create temp table t3 on commit drop as select public.current_join_token('e7000000-0000-4000-8000-000000000002') as r;
reset role;
select ok((select (r->>'rotated')::boolean from t3) and (select r->>'token' from t3) <> (select r->>'token' from t1),
  'a token with under 2 minutes left is rotated');

-- ------------------------------------------------------------ board stack_key / stack_size
insert into public.players (id, display_name, self_rating)
select ('e7000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'qr' || n, 3.0
from generate_series(1, 3) n;
insert into public.session_players (session_id, player_id, wait_since)
select 'e7000000-0000-4000-8000-000000000002', ('e7000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid,
       now() - make_interval(mins => 10 - n)
from generate_series(1, 3) n;
insert into public.stacks (id, session_id, kind, code, status)
values ('e7000000-0000-4000-8000-0000000005a1', 'e7000000-0000-4000-8000-000000000002', 'pair', 'QRAB', 'forming');
insert into public.stack_members (stack_id, player_id) values
  ('e7000000-0000-4000-8000-0000000005a1', 'e7000000-0000-4000-8000-000000000101'),
  ('e7000000-0000-4000-8000-0000000005a1', 'e7000000-0000-4000-8000-000000000103');
update public.stacks set status = 'active' where id = 'e7000000-0000-4000-8000-0000000005a1';

create temp table q on commit drop as
select e from jsonb_array_elements(public.public_session_board('e7000000-0000-4000-8000-000000000002')->'queue') e;

select is((select count(distinct e->>'stack_key')::int from q where (e->>'in_stack')::boolean), 1,
  'both pair members share one stack_key');
select ok((select bool_and((e->>'stack_size')::int = 2 and e->>'stack_key' = md5('stack:e7000000-0000-4000-8000-0000000005a1')
                           and e->>'stack_key' not like '%e7000000%') from q where (e->>'in_stack')::boolean),
  'stack_size is 2 for a pair and the key is opaque (not the raw id)');
select ok((select bool_and(e->'stack_key' = 'null'::jsonb and e->'stack_size' = 'null'::jsonb)
             from q where not (e->>'in_stack')::boolean),
  'solo players have null stack_key and stack_size');

select * from finish();
rollback;
