-- Ratings count players, not ratings (counsel review 2026-12-16, docs/specs/ratings.md).
--
-- A meter reads "4.3 of 5 from 18 players", but the 18 counted ratings: one player can rate a
-- court every 7 days, so 18 could be one regular. Now each player counts once: a meter, a
-- per-surface mean, the wait and lead time counts, the amenity counts and the trust layer
-- use each player's latest counted answer (last 12 months) for that question. A newer
-- answer replaces the player's older one, so recency still shows (Rule 2), and 3 answers
-- now means 3 different players (Rule 3). `ratings` (all counted ratings) and
-- `last_rated_on` (newest rating day once there are 3 ratings) are unchanged.
--
-- Same signatures, grants and callers (court_summary, venue_summary); only the bodies change.

create or replace function public.ratings_aggregate(p_court_ids uuid[]) returns jsonb
language sql stable set search_path = '' as $$
  with rows as (
    select r.user_id, r.meters, r.created_at from public.court_ratings r
    where r.court_id = any (p_court_ids) and r.status = 'counted' and r.created_at > now() - interval '12 months'
  ),
  -- Each player's latest rating here: the wait, lead time and amenity answers come from it.
  latest as (
    select distinct on (r.user_id) r.user_id, r.meters from rows r order by r.user_id, r.created_at desc
  ),
  surf as (
    select r.user_id, r.created_at, (r.meters ->> 'surface')::numeric as v, r.meters ->> 'surface_played' as played
    from public.court_ratings r
    where r.court_id = any (p_court_ids) and r.surface_court_id is null
      and r.status = 'counted' and r.created_at > now() - interval '12 months' and r.meters ? 'surface'
    union all
    select r.user_id, r.created_at, (r.meters ->> 'surface')::numeric, r.meters ->> 'surface_played'
    from public.court_ratings r
    where r.surface_court_id = any (p_court_ids)
      and r.status = 'counted' and r.created_at > now() - interval '12 months' and r.meters ? 'surface'
  ),
  vals as (
    select r.user_id, r.created_at, k.k, (r.meters ->> k.k)::numeric as v
    from rows r cross join unnest(array['nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value']) k(k)
    where r.meters ? k.k
    union all
    select s.user_id, s.created_at, 'surface', s.v from surf s
  ),
  -- One answer per player per question: their latest.
  one_vote as (
    select distinct on (v.k, v.user_id) v.k, v.user_id, v.v from vals v order by v.k, v.user_id, v.created_at desc
  ),
  meter as (
    select k.k, k.ord, round(avg(v.v), 1) as mean, count(*) as n
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value'])
      with ordinality k(k, ord)
    join one_vote v on v.k = k.k
    group by k.k, k.ord
    having count(*) >= 3
  ),
  surf_vote as (
    select distinct on (s.user_id, s.played) s.played, s.v from surf s
    where s.played is not null
    order by s.user_id, s.played, s.created_at desc
  ),
  by_surface as (
    select s.played, round(avg(s.v), 1) as mean, count(*) as n
    from surf_vote s
    group by s.played
    having count(*) >= 3
  ),
  wait as (
    select l.meters ->> 'wait' as w, count(*) as n from latest l where l.meters ? 'wait' group by 1
  ),
  lead as (
    select l.meters ->> 'lead_time' as l, count(*) as n from latest l where l.meters ? 'lead_time' group by 1
  ),
  amenity as (
    select a.key, count(*) filter (where a.value = 'true'::jsonb) as yes, count(*) as n
    from latest l cross join lateral jsonb_each(l.meters -> 'amenities') a
    where l.meters ? 'amenities'
    group by a.key
    having count(*) >= 3
  )
  select jsonb_build_object(
    'ratings', (select count(*) from rows),
    'last_rated_on', (
      select (max(created_at) at time zone 'America/New_York')::date from rows having count(*) >= 3
    ),
    'meters', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'mean', mean, 'n', n) order by ord) from meter), '[]'::jsonb
    ),
    'surfaces', coalesce(
      (select jsonb_agg(jsonb_build_object('surface', played, 'mean', mean, 'n', n) order by n desc, played) from by_surface),
      '[]'::jsonb
    ),
    'wait', (
      select jsonb_object_agg(w, n) || jsonb_build_object('n', sum(n)) from wait having sum(n) >= 3
    ),
    'lead_time', (
      select jsonb_object_agg(l, n) || jsonb_build_object('n', sum(n)) from lead having sum(n) >= 3
    ),
    'amenities', coalesce(
      (select jsonb_object_agg(key, jsonb_build_object('yes', yes, 'n', n)) from amenity), '{}'::jsonb
    )
  )
$$;
revoke all on function public.ratings_aggregate(uuid[]) from public, anon, authenticated;

-- The trust layer counts players the same way: "3 players chose 5" is 3 players.
create or replace function public.court_rating_trust(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id, c.venue_id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  place as (
    select x.id from public.courts x join court
      on x.id = court.id or (court.venue_id is not null and x.venue_id = court.venue_id)
  ),
  rated as (
    select r.id, r.user_id, r.court_id, r.surface_court_id, r.meters, r.created_at,
      (select count(distinct k.played_on) from public.checkins k join place on place.id = k.court_id
        where k.user_id = r.user_id and k.status = 'verified' and k.checked_in_at <= r.created_at) as visits
    from public.court_ratings r
    where r.status = 'counted' and r.created_at > now() - interval '12 months'
      and (r.created_at at time zone 'America/New_York')::date <= (now() at time zone 'America/New_York')::date - 2
      and (r.court_id = p_court_id or r.surface_court_id = p_court_id)
      and exists (select 1 from court)
  ),
  all_vals as (
    select r.user_id, r.visits, r.created_at, k.k, (r.meters ->> k.k)::numeric as v
    from rated r
    cross join unnest(array['nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value']) k(k)
    where r.court_id = p_court_id and r.meters ? k.k
    union all
    select r.user_id, r.visits, r.created_at, 'surface', (r.meters ->> 'surface')::numeric
    from rated r
    where r.meters ? 'surface'
      and ((r.court_id = p_court_id and r.surface_court_id is null) or r.surface_court_id = p_court_id)
  ),
  -- One answer per player per question: their latest (with the visit count it came with).
  vals as (
    select distinct on (a.k, a.user_id) a.user_id, a.visits, a.k, a.v
    from all_vals a order by a.k, a.user_id, a.created_at desc
  ),
  ord as (
    select k, ord from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value'])
      with ordinality o(k, ord)
  ),
  dist as (
    select v.k, o.ord, count(*) as n,
      jsonb_build_array(
        count(*) filter (where v.v = 1), count(*) filter (where v.v = 2), count(*) filter (where v.v = 3),
        count(*) filter (where v.v = 4), count(*) filter (where v.v = 5)
      ) as counts
    from vals v join ord o on o.k = v.k
    group by v.k, o.ord
    having count(*) >= 3
  ),
  grouped as (
    select case when v.visits >= 3 then 'regulars' when v.visits <= 1 then 'first_visits' end as g, v.*
    from vals v
  ),
  group_meter as (
    select g.g, g.k, o.ord, round(avg(g.v), 1) as mean, count(*) as n
    from grouped g join ord o on o.k = g.k
    where g.g is not null
    group by g.g, g.k, o.ord
    having count(*) >= 3
  ),
  group_players as (
    select g, count(distinct r.user_id) as players
    from (
      select case when visits >= 3 then 'regulars' when visits <= 1 then 'first_visits' end as g, user_id from rated
    ) r
    where g is not null
    group by g
    having count(distinct r.user_id) >= 3
  )
  select jsonb_build_object(
    'distribution', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'n', n, 'counts', counts) order by ord) from dist), '[]'::jsonb
    ),
    'regulars', (
      select jsonb_build_object('players', gp.players, 'meters', coalesce(
        (select jsonb_agg(jsonb_build_object('id', m.k, 'mean', m.mean, 'n', m.n) order by m.ord)
          from group_meter m where m.g = 'regulars'), '[]'::jsonb))
      from group_players gp where gp.g = 'regulars'
    ),
    'first_visits', (
      select jsonb_build_object('players', gp.players, 'meters', coalesce(
        (select jsonb_agg(jsonb_build_object('id', m.k, 'mean', m.mean, 'n', m.n) order by m.ord)
          from group_meter m where m.g = 'first_visits'), '[]'::jsonb))
      from group_players gp where gp.g = 'first_visits'
    ),
    'regular_visits', 3
  )
  where exists (select 1 from court)
$$;
revoke all on function public.court_rating_trust(uuid) from public;
grant execute on function public.court_rating_trust(uuid) to anon, authenticated;
