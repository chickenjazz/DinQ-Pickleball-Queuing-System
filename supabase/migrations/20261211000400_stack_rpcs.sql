-- Phase-2 stack RPCs (SCHEMA §7, PRD §7 rules 3–7). Members' wait_since values are
-- never changed by stacks; the engine queues a stack at max(member.wait_since).

create or replace function private.stack_size(p_kind public.stack_kind)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_kind when 'group' then 4 else 2 end;
$$;

create or replace function public.create_stack(session uuid, kind public.stack_kind)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_session public.sessions;
  v_code text;
  v_st public.stacks;
  i int := 0;
begin
  select * into v_session from public.sessions s where s.id = create_stack.session;
  if v_session.id is null then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if not v_session.stacks_enabled then
    raise exception 'stacks are turned off for this session' using errcode = 'P0001';
  end if;
  if v_session.status not in ('live', 'paused') then
    raise exception 'session is %', v_session.status using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.session_players sp
                  where sp.session_id = v_session.id and sp.player_id = v_pid and sp.status <> 'left') then
    raise exception 'you are not in this session' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_session.id);

  loop
    v_code := private.gen_code();
    exit when not exists (select 1 from public.stacks s
                           where s.session_id = v_session.id and s.code = v_code
                             and s.status in ('forming', 'pending_approval', 'active', 'playing'));
    i := i + 1;
    if i > 50 then
      raise exception 'could not allocate a stack code' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.stacks (session_id, kind, code, created_by)
  values (v_session.id, create_stack.kind, v_code, v_pid)
  returning * into v_st;
  insert into public.stack_members (stack_id, player_id) values (v_st.id, v_pid);

  perform private.audit(v_session.id, 'stack_create',
    jsonb_build_object('stack_id', v_st.id, 'kind', v_st.kind, 'player_id', v_pid));
  return v_st;
end;
$$;

create or replace function public.join_stack(session uuid, code text)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_session public.sessions;
  v_st public.stacks;
  v_count int;
begin
  select * into v_session from public.sessions s where s.id = join_stack.session;
  if v_session.id is null or not v_session.stacks_enabled then
    raise exception 'stacks are not available in this session' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.session_players sp
                  where sp.session_id = v_session.id and sp.player_id = v_pid and sp.status <> 'left') then
    raise exception 'you are not in this session' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_session.id);

  select * into v_st from public.stacks s
   where s.session_id = v_session.id and s.code = upper(btrim(coalesce(join_stack.code, '')))
     and s.status = 'forming'
   for update;
  if v_st.id is null then
    raise exception 'no open stack with that code' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.stack_members sm where sm.stack_id = v_st.id and sm.player_id = v_pid) then
    return v_st; -- idempotent
  end if;

  insert into public.stack_members (stack_id, player_id) values (v_st.id, v_pid); -- trigger enforces size

  select count(*) into v_count from public.stack_members sm where sm.stack_id = v_st.id;
  if v_count = private.stack_size(v_st.kind) then
    if v_st.kind = 'pair' and v_session.auto_approve_pairs then
      update public.stacks set status = 'active', approved_at = now()
       where id = v_st.id returning * into v_st;
    else
      update public.stacks set status = 'pending_approval'
       where id = v_st.id returning * into v_st;
    end if;
  end if;

  perform private.audit(v_session.id, 'stack_join',
    jsonb_build_object('stack_id', v_st.id, 'player_id', v_pid, 'status', v_st.status));
  return v_st;
end;
$$;

-- Before it plays: cancels the stack; members return at their own waits. For a pair: Unstack.
create or replace function public.leave_stack(stack uuid)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pid uuid := private.require_player();
  v_st public.stacks;
begin
  select * into v_st from public.stacks s where s.id = leave_stack.stack;
  if v_st.id is null or not exists (
       select 1 from public.stack_members sm where sm.stack_id = v_st.id and sm.player_id = v_pid) then
    raise exception 'you are not in this stack' using errcode = 'P0002';
  end if;
  perform private.lock_session(v_st.session_id);
  select * into v_st from public.stacks s where s.id = leave_stack.stack for update;

  if v_st.status = 'playing' then
    raise exception 'the stack is on a court' using errcode = 'P0001';
  end if;
  if v_st.status not in ('forming', 'pending_approval', 'active') then
    raise exception 'stack is already %', v_st.status using errcode = 'P0001';
  end if;

  update public.stacks set status = 'cancelled', ended_at = now()
   where id = v_st.id returning * into v_st;
  perform private.audit(v_st.session_id, 'stack_leave',
    jsonb_build_object('stack_id', v_st.id, 'player_id', v_pid));
  return v_st;
end;
$$;

create or replace function public.staff_approve_stack(stack uuid)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_st public.stacks;
begin
  select * into v_st from public.stacks s where s.id = staff_approve_stack.stack;
  perform private.assert_staff(public.session_venue(v_st.session_id));
  perform private.lock_session(v_st.session_id);

  update public.stacks s set status = 'active', approved_by = auth.uid(), approved_at = now()
   where s.id = v_st.id and s.status = 'pending_approval'
   returning * into v_st;
  if not found then
    raise exception 'stack is not waiting for approval' using errcode = 'P0001';
  end if;
  perform private.audit(v_st.session_id, 'stack_approve', jsonb_build_object('stack_id', v_st.id));
  return v_st;
end;
$$;

create or replace function public.staff_decline_stack(stack uuid)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_st public.stacks;
begin
  select * into v_st from public.stacks s where s.id = staff_decline_stack.stack;
  perform private.assert_staff(public.session_venue(v_st.session_id));
  perform private.lock_session(v_st.session_id);

  update public.stacks s set status = 'declined', ended_at = now()
   where s.id = v_st.id and s.status in ('forming', 'pending_approval')
   returning * into v_st;
  if not found then
    raise exception 'stack cannot be declined now' using errcode = 'P0001';
  end if;
  perform private.audit(v_st.session_id, 'stack_decline', jsonb_build_object('stack_id', v_st.id));
  return v_st;
end;
$$;

-- Cancels a group or unstacks a pair. A stack already on court keeps playing that
-- match; it is just no longer a stack afterwards.
create or replace function public.staff_disband_stack(stack uuid)
returns public.stacks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_st public.stacks;
begin
  select * into v_st from public.stacks s where s.id = staff_disband_stack.stack;
  perform private.assert_staff(public.session_venue(v_st.session_id));
  perform private.lock_session(v_st.session_id);

  update public.stacks s set status = 'cancelled', ended_at = now()
   where s.id = v_st.id and s.status in ('forming', 'pending_approval', 'active', 'playing')
   returning * into v_st;
  if not found then
    raise exception 'stack is already closed' using errcode = 'P0001';
  end if;
  perform private.audit(v_st.session_id, 'stack_disband', jsonb_build_object('stack_id', v_st.id));
  return v_st;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
