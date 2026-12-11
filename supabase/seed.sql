-- Local seed data (SCHEMA §9). Applied by `supabase db reset` after the migrations.
--
-- Staff user: auth users can't be seeded cleanly here. Sign up locally (Studio →
-- Authentication → Add user, or supabase.auth.signUp with email), then make that user
-- the owner of the test venue with one statement (psql / Studio SQL editor):
--
--   insert into public.venue_staff (venue_id, user_id, role)
--   select '00000000-0000-4000-8000-000000000001', id, 'owner'
--   from auth.users where email = 'you@example.com';

insert into public.venues (id, name, slug, timezone, rating_mode, settings)
values ('00000000-0000-4000-8000-000000000001', 'Dinq Test Club', 'dinq-test-club', 'UTC', 'internal',
        '{"default_preset": "fair", "checkin_seconds": 120}'::jsonb);

insert into public.courts (venue_id, label, sort_order, default_tag)
select '00000000-0000-4000-8000-000000000001', 'Court ' || n, n,
       case when n <= 2 then 'beginner' when n >= 5 then 'competitive' end
from generate_series(1, 6) as n;

insert into public.sessions (id, venue_id, name, status, preset, weights)
values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001',
        'Thursday Night Open Play', 'draft', 'fair',
        '{"wait": 1.0, "balance": 0.6, "spread": 0.3, "partner": 0.4, "opponent": 0.2, "sitout": 0.3}'::jsonb);

insert into public.session_courts (session_id, court_id, tag)
select '00000000-0000-4000-8000-000000000002', c.id, c.default_tag
from public.courts c
where c.venue_id = '00000000-0000-4000-8000-000000000001';

-- 24 walk-ins rated 2.5 → 4.5, joined through the same RPC the console uses
-- (the seed runs as postgres, which the RPC treats as a trusted server caller).
-- Their join times are spread out so the queue has a stable order.
with names(n, name) as (
  select row_number() over (), name from unnest(array[
    'Ava', 'Ben', 'Cleo', 'Dev', 'Eli', 'Faye', 'Gus', 'Hana', 'Ivan', 'Jade', 'Kai', 'Lena',
    'Milo', 'Nia', 'Owen', 'Pia', 'Quinn', 'Rosa', 'Sam', 'Tess', 'Uma', 'Vic', 'Wren', 'Yuri'
  ]) as name
)
select w.player_id, w.claim_code, names.name
from names
cross join lateral public.staff_add_walk_in(
  '00000000-0000-4000-8000-000000000002', names.name, round(2.5 + (names.n - 1) * 2.0 / 23, 1)) as w
order by names.n;

update public.session_players sp
   set wait_since = now() - make_interval(mins => 25 - o.n::int),
       joined_at  = now() - make_interval(mins => 25 - o.n::int)
  from (select sp2.id, row_number() over (order by p.display_name) as n
          from public.session_players sp2
          join public.players p on p.id = sp2.player_id
         where sp2.session_id = '00000000-0000-4000-8000-000000000002') o
 where sp.id = o.id;
