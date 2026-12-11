-- Realtime broadcast triggers: one `changed` per session per statement on the
-- public channel session:{id}, a `court_call` on a called match, no personal data.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into public.venues (id, name) values ('e5000000-0000-4000-8000-000000000001', 'RT Venue');
insert into public.courts (id, venue_id, label, sort_order)
values ('e5000000-0000-4000-8000-0000000000c1', 'e5000000-0000-4000-8000-000000000001', 'Court 1', 1);
insert into public.sessions (id, venue_id, name, status)
values ('e5000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000001', 'RT Session', 'live');

select ok(
  exists (select 1 from realtime.messages
          where topic = 'session:e5000000-0000-4000-8000-000000000002'
            and event = 'changed' and payload->>'table' = 'sessions' and private = false),
  'insert into sessions broadcasts changed on the public session channel');

insert into public.players (id, display_name, self_rating)
select ('e5000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'rt' || n, 3.0
from generate_series(1, 4) n;
insert into public.session_players (session_id, player_id)
select 'e5000000-0000-4000-8000-000000000002', ('e5000000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid
from generate_series(1, 4) n;

select is(
  (select count(*)::int from realtime.messages
    where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'session_players'),
  1, 'a 4-row insert into session_players sends one message (statement-level)');

select is(
  (select count(*)::int from realtime.messages
    where topic = 'session:e5000000-0000-4000-8000-000000000002'
      and payload - 'id' <> jsonb_build_object('table', payload->>'table')
      and event = 'changed'),
  0, 'changed payloads carry only the table name');

select public.assign_court(
  'e5000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-0000000000c1',
  '[{"player_id":"e5000000-0000-4000-8000-000000000101","team":"A"},{"player_id":"e5000000-0000-4000-8000-000000000102","team":"A"},
    {"player_id":"e5000000-0000-4000-8000-000000000103","team":"B"},{"player_id":"e5000000-0000-4000-8000-000000000104","team":"B"}]');

select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'matches'),
  'match insert broadcasts changed');
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'match_players'),
  'match_players resolve their session through the match');
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and event = 'court_call'
                     and payload->>'courtId' = 'e5000000-0000-4000-8000-0000000000c1'
                     and payload->>'matchId' = (select id::text from public.matches
                                                 where session_id = 'e5000000-0000-4000-8000-000000000002')
                     and private = false),
  'a called match sends court_call with courtId and matchId');
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'session_players'
                     and inserted_at >= (select max(inserted_at) from realtime.messages where event = 'court_call'
                                          and topic = 'session:e5000000-0000-4000-8000-000000000002')),
  'status updates on session_players broadcast');

-- Stacks resolve via their parent.
insert into public.stacks (id, session_id, kind, code, status)
values ('e5000000-0000-4000-8000-0000000005a1', 'e5000000-0000-4000-8000-000000000002', 'pair', 'RTAB', 'forming');
insert into public.stack_members (stack_id, player_id)
values ('e5000000-0000-4000-8000-0000000005a1', 'e5000000-0000-4000-8000-000000000101');
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'stacks'),
  'stacks broadcast');
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'stack_members'),
  'stack_members resolve their session through the stack');

delete from realtime.messages where topic = 'session:e5000000-0000-4000-8000-000000000002';
delete from public.stack_members where stack_id = 'e5000000-0000-4000-8000-0000000005a1';
select ok(exists (select 1 from realtime.messages
                   where topic = 'session:e5000000-0000-4000-8000-000000000002' and payload->>'table' = 'stack_members'),
  'deletes broadcast too');

select is(
  (select count(*)::int from realtime.messages where topic not like 'session:%'
     and inserted_at >= now() and payload->>'table' in ('sessions','session_players','matches','match_players','stacks','stack_members')),
  0, 'nothing is sent outside session channels');

select * from finish();
rollback;
