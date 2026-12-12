-- Realtime broadcast (ARCHITECTURE §6). Every write to session data emits one
-- `changed` event per affected session on the PUBLIC broadcast channel
-- `session:{id}`; clients (lib/realtime/useSessionChannel.ts) refetch through
-- their own RLS-checked queries. Payloads carry only the table name, never row
-- data, so a public channel leaks nothing personal and the TV / watch screens
-- (logged-out `anon` clients) can listen too.
--
-- Public channels (private = false) are not gated by RLS on realtime.messages,
-- so no policy is needed for anon/authenticated subscribers. realtime.messages
-- keeps RLS enabled with no policies, which keeps private channels closed.

-- ---------------------------------------------------------------------------
-- `changed`: statement-level, one message per session per statement, so an
-- assignment (1 match + 4 match_players + 4 session_players) sends a handful of
-- messages, not one per row.
-- ---------------------------------------------------------------------------
create or replace function private.broadcast_session_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_select text;
  v_rels text[] := '{}';
  v_sql text := '';
  v_rel text;
  v_session uuid;
begin
  -- How to find the session id of a transition-table row.
  v_select := case tg_table_name
    when 'sessions'      then 'select t.id as session_id from %I t'
    when 'match_players' then 'select m.session_id from %I t join public.matches m on m.id = t.match_id'
    when 'stack_members' then 'select s.session_id from %I t join public.stacks s on s.id = t.stack_id'
    else                      'select t.session_id from %I t'
  end;

  if tg_op in ('INSERT', 'UPDATE') then
    v_rels := v_rels || 'new_rows'::text;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    v_rels := v_rels || 'old_rows'::text;
  end if;

  foreach v_rel in array v_rels loop
    v_sql := v_sql || case when v_sql = '' then '' else ' union ' end || format(v_select, v_rel);
  end loop;

  for v_session in execute 'select distinct session_id from (' || v_sql || ') x where session_id is not null'
  loop
    perform realtime.send(
      jsonb_build_object('table', tg_table_name),
      'changed',
      'session:' || v_session::text,
      false);
  end loop;

  return null;
end;
$$;

-- Transition tables allow one event per trigger, hence three triggers per table.
do $$
declare
  t text;
begin
  foreach t in array array['sessions', 'session_players', 'matches', 'match_players', 'stacks', 'stack_members']
  loop
    execute format(
      'create trigger broadcast_%1$s_ins after insert on public.%1$I
         referencing new table as new_rows
         for each statement execute function private.broadcast_session_change()', t);
    execute format(
      'create trigger broadcast_%1$s_upd after update on public.%1$I
         referencing new table as new_rows old table as old_rows
         for each statement execute function private.broadcast_session_change()', t);
    execute format(
      'create trigger broadcast_%1$s_del after delete on public.%1$I
         referencing old table as old_rows
         for each statement execute function private.broadcast_session_change()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- `court_call`: a court was just called. Sent alongside the row change so a
-- phone that misses one still gets the other (ARCHITECTURE §6). Ids only.
-- ---------------------------------------------------------------------------
create or replace function private.broadcast_court_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('courtId', new.court_id, 'matchId', new.id),
    'court_call',
    'session:' || new.session_id::text,
    false);
  return null;
end;
$$;

create trigger broadcast_court_call
  after insert on public.matches
  for each row
  when (new.status = 'called')
  execute function private.broadcast_court_call();

revoke all on function private.broadcast_session_change() from public, anon, authenticated;
revoke all on function private.broadcast_court_call() from public, anon, authenticated;
