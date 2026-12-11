-- Execute privileges. Supabase grants EXECUTE on new public functions to anon and
-- authenticated by default; reset that and grant each RPC to its intended callers.
-- (Anonymous sign-ins use the `authenticated` role; logged-out callers are `anon`.)

revoke execute on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

-- Helpers used inside RLS policies must be callable by every client role.
grant execute on function
  public.current_player_id(),
  public.is_venue_staff(uuid),
  public.is_venue_owner(uuid),
  public.is_session_member(uuid),
  public.session_venue(uuid),
  public.can_view_session(uuid),
  public.can_view_player(uuid)
to anon, authenticated;

-- Unauthenticated display (/display) and watch mode (/watch).
grant execute on function
  public.public_session_board(uuid),
  public.get_session_leaderboard(uuid, text)
to anon, authenticated;

-- Players (anonymous or claimed) and staff (non-anonymous logins checked inside).
grant execute on function
  public.get_my_player(),
  public.join_session(text, text, numeric, numeric),
  public.claim_walk_in(text, text),
  public.set_my_status(uuid, public.player_status),
  public.update_my_rating(uuid, numeric, numeric),
  public.decline_call(uuid),
  public.check_in(uuid),
  public.report_score(uuid, int, int),
  public.confirm_score(uuid, boolean),
  public.create_stack(uuid, public.stack_kind),
  public.join_stack(uuid, text),
  public.leave_stack(uuid),
  public.create_venue(text, text, text, public.rating_mode),
  public.staff_session_roster(uuid),
  public.expire_calls(uuid),
  public.staff_end_match(uuid, int, int),
  public.staff_substitute(uuid, uuid, uuid, public.player_status),
  public.staff_set_player_status(uuid, uuid, public.player_status),
  public.staff_undo_last(uuid),
  public.staff_add_walk_in(uuid, text, numeric, numeric),
  public.staff_check_in(uuid, uuid),
  public.staff_kick(uuid, uuid),
  public.staff_merge_players(uuid, uuid),
  public.rotate_join_token(uuid, int, int),
  public.staff_approve_stack(uuid),
  public.staff_decline_stack(uuid),
  public.staff_disband_stack(uuid)
to authenticated;

-- assign_court stays service_role only (granted above via "all functions").
