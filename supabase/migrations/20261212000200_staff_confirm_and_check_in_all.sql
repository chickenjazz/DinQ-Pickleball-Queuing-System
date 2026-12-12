-- Organizer shortcuts from the UX pass:
--   staff_confirm_score(match)   the organizer confirms a reported, unconfirmed
--                                score from the court card (confirmed_via = 'staff').
--   staff_check_in_all(match)    checks in every player of a called match in one
--                                call (one broadcast, no half-checked-in courts).

create or replace function public.staff_confirm_score(match uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
  v_m public.matches;
begin
  select m.session_id into v_session from public.matches m where m.id = staff_confirm_score.match;
  if v_session is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  perform private.assert_staff(public.session_venue(v_session));
  perform private.lock_session(v_session);

  select * into v_m from public.matches m where m.id = staff_confirm_score.match for update;
  if v_m.status <> 'completed' or v_m.score_a is null or v_m.confirmed_at is not null then
    raise exception 'no reported score to confirm' using errcode = 'P0001';
  end if;

  update public.matches m
     set confirmed_at = now(), confirmed_via = 'staff'
   where m.id = v_m.id
   returning * into v_m;
  perform private.audit(v_session, 'staff_confirm_score',
    jsonb_build_object('match_id', v_m.id, 'a', v_m.score_a, 'b', v_m.score_b));
  return v_m;
end;
$$;

create or replace function public.staff_check_in_all(match uuid)
returns public.matches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.matches;
  v_pid uuid;
  v_ids uuid[];
begin
  select * into v_m from public.matches m where m.id = staff_check_in_all.match;
  if v_m.id is null then
    raise exception 'match not found' using errcode = 'P0002';
  end if;
  perform private.assert_staff(public.session_venue(v_m.session_id));
  if v_m.status not in ('called', 'in_progress') then
    raise exception 'match is %', v_m.status using errcode = 'P0001';
  end if;

  select coalesce(array_agg(mp.player_id), '{}') into v_ids
    from public.match_players mp
   where mp.match_id = v_m.id and mp.checked_in_at is null;

  foreach v_pid in array v_ids loop
    v_m := private.do_check_in(v_m.id, v_pid);
  end loop;

  if cardinality(v_ids) > 0 then
    perform private.audit(v_m.session_id, 'staff_check_in_all',
      jsonb_build_object('match_id', v_m.id, 'players', to_jsonb(v_ids)));
  end if;
  return v_m;
end;
$$;

-- New functions are service_role-only by default (20261211000800); staff call these.
revoke all on function
  public.staff_confirm_score(uuid),
  public.staff_check_in_all(uuid)
from public, anon;
grant execute on function
  public.staff_confirm_score(uuid),
  public.staff_check_in_all(uuid)
to authenticated;
