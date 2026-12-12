-- Join QR shared by several TVs. rotate_join_token() shortens every older token,
-- so two TVs rotating independently would keep invalidating each other.
-- current_join_token() hands staff the session's current raw token while it has
-- enough life left, and rotates only when it is about to lapse.
--
-- Raw tokens live in private.join_token_secrets: schema `private` is not exposed
-- through the Data API and clients have no privileges on the table, so the only
-- way to read one is this staff-checked security-definer function. Validation
-- still uses session_join_tokens.token_hash only. Raw tokens are never broadcast:
-- a rotation sends a bare `qr_rotated` event (no payload) on the public channel,
-- and each TV then asks POST /api/sessions/[id]/qr for the current token.

create table private.join_token_secrets (
  token_id   uuid primary key references public.session_join_tokens (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  raw_token  text not null,
  -- When TVs should move on to a newer token (created_at + ttl); the token itself
  -- stays valid until session_join_tokens.expires_at (rotate_at + grace).
  rotate_at  timestamptz not null
);
create index join_token_secrets_session_idx on private.join_token_secrets (session_id, rotate_at desc);
revoke all on private.join_token_secrets from public, anon, authenticated;

create or replace function public.current_join_token(
  session uuid, ttl_minutes int default 10, grace_minutes int default 2, min_remaining_minutes int default 2)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret private.join_token_secrets;
  v_raw text;
  v_token_id uuid;
begin
  perform private.assert_staff(public.session_venue(current_join_token.session));
  if min_remaining_minutes is null or min_remaining_minutes < 0 then
    raise exception 'invalid min_remaining_minutes' using errcode = '22023';
  end if;
  -- Two TVs asking at once must not both rotate.
  perform pg_advisory_xact_lock(hashtext('join_token:' || current_join_token.session::text));

  select js.* into v_secret
  from private.join_token_secrets js
  join public.session_join_tokens t on t.id = js.token_id
  where js.session_id = current_join_token.session
    and not t.revoked
    and (t.expires_at is null or t.expires_at > now())
    and js.rotate_at > now() + make_interval(mins => min_remaining_minutes)
  order by t.created_at desc
  limit 1;

  if v_secret.token_id is not null
     -- Only reuse the newest token; one minted directly by rotate_join_token wins.
     and v_secret.token_id = (select t.id from public.session_join_tokens t
                               where t.session_id = current_join_token.session and not t.revoked
                               order by t.created_at desc limit 1) then
    return jsonb_build_object('token', v_secret.raw_token, 'rotate_at', v_secret.rotate_at, 'rotated', false);
  end if;

  -- rotate_join_token validates the lifetimes and re-checks staff.
  v_raw := public.rotate_join_token(current_join_token.session, ttl_minutes, grace_minutes);
  select t.id into v_token_id from public.session_join_tokens t
   where t.session_id = current_join_token.session and t.token_hash = private.hash_token(v_raw);

  -- Secrets of tokens that can no longer be used are dropped.
  delete from private.join_token_secrets js
   using public.session_join_tokens t
   where t.id = js.token_id and js.session_id = current_join_token.session
     and (t.revoked or t.expires_at <= now() + make_interval(mins => grace_minutes));

  insert into private.join_token_secrets (token_id, session_id, raw_token, rotate_at)
  values (v_token_id, current_join_token.session, v_raw, now() + make_interval(mins => ttl_minutes));

  perform realtime.send('{}'::jsonb, 'qr_rotated', 'session:' || current_join_token.session::text, false);

  return jsonb_build_object('token', v_raw, 'rotate_at', now() + make_interval(mins => ttl_minutes), 'rotated', true);
end;
$$;

revoke execute on function public.current_join_token(uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.current_join_token(uuid, int, int, int) to authenticated, service_role;
