-- resolve_join_token: the join page (/j/[token]) resolves a raw token to its
-- session without the service role. session_join_tokens has no client access;
-- this security-definer function returns only the session id, its status and
-- the venue's rating mode (display names come from sessions / venues, which are
-- publicly readable). Unlike private.session_from_token it does not raise for a
-- session that is not open: the page shows "This session has ended" for those.
-- No row = invalid, expired or revoked token.

create or replace function public.resolve_join_token(token text)
returns table (session_id uuid, status public.session_status, venue_rating_mode public.rating_mode)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.status, v.rating_mode
  from public.session_join_tokens t
  join public.sessions s on s.id = t.session_id
  join public.venues v on v.id = s.venue_id
  where t.token_hash = private.hash_token(coalesce(resolve_join_token.token, ''))
    and not t.revoked
    and (t.expires_at is null or t.expires_at > now())
  order by t.created_at desc
  limit 1;
$$;

revoke execute on function public.resolve_join_token(text) from public;
grant execute on function public.resolve_join_token(text) to anon, authenticated, service_role;
