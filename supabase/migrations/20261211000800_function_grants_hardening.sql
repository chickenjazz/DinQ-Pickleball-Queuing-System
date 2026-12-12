-- Function execute privileges, hardened (ARCHITECTURE §8).
--
-- 1. Close every function in public to client roles, then re-open only the RPCs
--    meant for clients. (Re-asserts 20261211000600 so this file alone is the
--    complete allow-list.)
-- 2. Close future functions by default: a function added by a later migration
--    is executable by service_role only until it is granted here explicitly.
--
-- Roles: `anon` = logged-out (TV, watch mode); `authenticated` = any signed-in
-- user, including anonymous players (auth.users.is_anonymous). Staff RPCs are
-- granted to authenticated and check is_venue_staff() inside.

revoke execute on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

-- RLS helpers: policies call these, so every client role needs them.
grant execute on function
  public.current_player_id(),
  public.is_venue_staff(uuid),
  public.is_venue_owner(uuid),
  public.is_session_member(uuid),
  public.session_venue(uuid),
  public.can_view_session(uuid),
  public.can_view_player(uuid)
to anon, authenticated;

-- Public read-only screens (/display, /watch, session leaderboard).
grant execute on function
  public.public_session_board(uuid),
  public.get_session_leaderboard(uuid, text)
to anon, authenticated;

-- Player RPCs (anonymous or claimed players).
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
  public.leave_stack(uuid)
to authenticated;

-- Staff RPCs (staff membership is checked inside each function).
grant execute on function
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

-- assign_court: service_role only (the Next.js server, after running the engine).
revoke execute on function public.assign_court(uuid, uuid, jsonb, text, numeric, uuid[])
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Closed by default from now on. Postgres grants EXECUTE to PUBLIC globally,
-- and per-schema defaults cannot take away a global grant, so the PUBLIC
-- revoke is global (for functions created by the migration role, postgres).
-- ---------------------------------------------------------------------------
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to service_role;
