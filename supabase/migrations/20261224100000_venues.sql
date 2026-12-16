-- Venues: one place for players, several court rows underneath (docs/specs/courts-catalog.md
-- section 5; founder decision 2026-12-16, "YES merge twin venues").
--
-- A NYC Parks outdoor court site and the winter bubble over it (and other same-place rows,
-- such as a club's indoor and outdoor rows) are one venue. Each row stays its own court
-- with its own season, surface, access and points rule (Rule 4 is still per row), so the
-- bubble scores in January and the outdoor row in July. The venue only groups them: lists
-- show one entry per venue, check-in prefers the row that is open today, and Stadium counts
-- the venue once.
--
-- Rules enforced here:
--   Rule 1: only public rows (court_is_public) are ever linked; a row that stops being
--     public is unlinked by link_venues. Clients read a venue only while at least one
--     visible court belongs to it (venues_public_read), so a venue never reveals a hidden row.
--   Rule 2: venue_summary returns opinions with counts and recency, the same thresholds as
--     court_summary (3 ratings per meter, 10 players for a score).

-- Table --------------------------------------------------------------------------------

create table public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  borough text,
  -- Center of the linked rows when the venue was made. Shown nowhere yet; kept for maps.
  centroid extensions.geography(point, 4326) not null,
  created_at timestamptz not null default now()
);

alter table public.courts add column venue_id uuid references public.venues (id) on delete set null;
-- Sibling lookups (court_venues, venue_summary) and the FK's on delete set null.
create index courts_venue_id_idx on public.courts (venue_id);

-- Clients may read which venue a visible court belongs to.
grant select (venue_id) on public.courts to anon, authenticated;

alter table public.venues enable row level security;
revoke all on public.venues from anon, authenticated;
grant select (id, name, borough, centroid, created_at) on public.venues to anon, authenticated;

-- A venue is readable only while a visible court belongs to it. The subquery runs under
-- the caller's role, so the courts RLS policy applies too; the filter is repeated anyway.
create policy venues_public_read on public.venues
  for select to anon, authenticated
  using (exists (
    select 1 from public.courts c
    where c.venue_id = venues.id
      and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  ));

-- Linking ------------------------------------------------------------------------------

-- Distinctive words of a court name, for "same park or site name": lower case, apostrophes
-- dropped, words of 3 letters or more, generic words removed. "Randall's Island Park" and
-- "SPORTIME Randall's Island" share randalls and island; "McCarren Park" and "McCarren
-- Tennis Center" share mccarren.
create function public.venue_name_words(p_name text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct w), '{}')
  from regexp_split_to_table(lower(replace(replace(coalesce(p_name, ''), '''', ''), U&'\2019', '')), '[^a-z0-9]+') w
  where char_length(w) >= 3
    and w not in (
      'the', 'and', 'for', 'park', 'parks', 'playground', 'tennis', 'center', 'centre', 'club', 'court',
      'courts', 'racquet', 'nyc', 'new', 'york', 'field', 'fields', 'oval', 'indoor', 'outdoor', 'bubble',
      'east', 'west', 'north', 'south', 'upper', 'lower', 'athletic', 'sports', 'recreation', 'family',
      'learning', 'memorial', 'house', 'houses', 'school', 'university', 'college'
    )
$$;

-- Links public court rows that are the same place into venues. Idempotent: run by the
-- migration below for rows already loaded, and by the seed after every load
-- (seed/src/load.ts), so new rows link too.
--
-- Two public rows are the same place when they are within 250 m and either
--   * within 60 m of each other (a bubble over the courts, a club's indoor and outdoor rows),
--   * their names share a distinctive word (venue_name_words), or
--   * one is a curated venue whose committed record names the other as its NYC Parks site
--     (source_record ->> 'parks_site', seed/data/nyc-indoor.json), for bubbles whose pin
--     sits farther from the Parks site point (Sutton East at Queensboro Oval, 79 m).
-- Same-place pairs join into groups (transitively). A group with 2 or more rows gets a
-- venue: an existing venue of one of its rows, else a new one named after the operator's
-- row (curated), else the NYC Parks row, else the shortest name.
--
-- A person's link is never undone: rows that already have a venue_id keep it, and venues
-- are never renamed or merged here. Rows that stopped being public lose their link (Rule 1),
-- and venues left with no rows are deleted.
create function public.link_venues() returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  changed integer;
  created integer := 0;
  unlinked integer;
  g record;
  v uuid;
begin
  -- One linker at a time (the seed runs once, but a manual run could overlap it).
  perform pg_advisory_xact_lock(hashtext('public.link_venues'));

  update public.courts c set venue_id = null
    where c.venue_id is not null and not public.court_is_public(c);
  get diagnostics unlinked = row_count;

  -- A second run in the same transaction starts clean.
  if to_regclass('pg_temp._venue_nodes') is not null then
    drop table pg_temp._venue_nodes, pg_temp._venue_edges;
  end if;
  create temp table _venue_nodes on commit drop as
    select c.id, c.id as grp from public.courts c where public.court_is_public(c);
  create temp table _venue_edges on commit drop as
    select a.id as a, b.id as b
    from public.courts a
    join public.courts b on a.id < b.id and extensions.st_dwithin(a.location, b.location, 250)
    where public.court_is_public(a) and public.court_is_public(b)
      and (
        extensions.st_dwithin(a.location, b.location, 60)
        or public.venue_name_words(a.name) && public.venue_name_words(b.name)
        or lower(a.source_record ->> 'parks_site') = lower(b.name)
        or lower(b.source_record ->> 'parks_site') = lower(a.name)
      );

  -- Connected groups: every row takes the smallest id it can reach.
  loop
    update _venue_nodes n set grp = m.grp
    from (
      select x.id, (array_agg(y.grp order by y.grp))[1] as grp
      from _venue_nodes x
      join (select a, b from _venue_edges union all select b, a from _venue_edges) e on e.a = x.id
      join _venue_nodes y on y.id = e.b
      group by x.id
    ) m
    where m.id = n.id and m.grp < n.grp;
    get diagnostics changed = row_count;
    exit when changed = 0;
  end loop;

  for g in
    select n.grp, array_agg(n.id) as ids from _venue_nodes n group by n.grp having count(*) >= 2
  loop
    select c.venue_id into v
      from public.courts c join public.venues vv on vv.id = c.venue_id
      where c.id = any (g.ids)
      order by vv.created_at, vv.id
      limit 1;
    if v is null then
      insert into public.venues (name, borough, centroid)
        select
          (array_agg(c.name order by (c.source_name = 'paume_curated') desc, (c.source_name = 'nyc_parks') desc,
            char_length(c.name), c.name))[1],
          (array_agg(c.borough order by (c.source_name = 'paume_curated') desc, (c.source_name = 'nyc_parks') desc,
            char_length(c.name), c.name) filter (where c.borough is not null))[1],
          extensions.st_centroid(extensions.st_collect(c.location::extensions.geometry))::extensions.geography
        from public.courts c where c.id = any (g.ids)
        returning id into v;
      created := created + 1;
    end if;
    update public.courts c set venue_id = v where c.id = any (g.ids) and c.venue_id is null;
  end loop;

  delete from public.venues vv where not exists (select 1 from public.courts c where c.venue_id = vv.id);

  return jsonb_build_object(
    'venues', (select count(distinct c.venue_id) from public.courts c where c.venue_id is not null),
    'linked_courts', (select count(*) from public.courts c where c.venue_id is not null),
    'created', created,
    'unlinked', unlinked
  );
end;
$$;

revoke all on function public.venue_name_words(text) from public, anon, authenticated;
revoke all on function public.link_venues() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_venues() to service_role;
  end if;
end $$;

-- Reading ------------------------------------------------------------------------------

-- Every visible row of the venues the given courts belong to, for lists that show one
-- entry per venue and court pages that show a venue's rows as sections. Courts without a
-- venue return nothing (they are their own entry). Same court columns as courts_by_id plus
-- the venue and the season (for "Outdoor closed until Apr 7, bubble open now").
-- SECURITY INVOKER, so the courts and venues RLS policies apply; the visibility filter is
-- repeated as defense in depth. At most 200 ids per call; extra ids are ignored.
create function public.court_venues(p_court_ids uuid[])
returns table (
  venue_id uuid,
  venue_name text,
  id uuid,
  name text,
  latitude double precision,
  longitude double precision,
  court_count integer,
  surfaces public.court_surface[],
  indoor boolean,
  lit boolean,
  access public.court_access,
  status public.court_status,
  review_status public.review_status,
  in_season boolean,
  season_open_md smallint,
  season_close_md smallint,
  borough text,
  booking_url text,
  source_name text,
  source_url text,
  source_license text
)
language sql stable security invoker set search_path = ''
as $$
  with asked as (
    select distinct c.venue_id
    from public.courts c
    where c.id in (select u.x from unnest(p_court_ids) with ordinality as u(x, n) where u.n <= 200)
      and c.venue_id is not null
      and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  )
  select
    v.id, v.name, c.id, c.name,
    extensions.st_y(c.location::extensions.geometry),
    extensions.st_x(c.location::extensions.geometry),
    c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status, c.review_status,
    public.court_in_season(c.season_open_md, c.season_close_md, (now() at time zone 'America/New_York')::date),
    c.season_open_md, c.season_close_md,
    c.borough, c.booking_url, c.source_name, c.source_url, c.source_license
  from asked
  join public.venues v on v.id = asked.venue_id
  join public.courts c on c.venue_id = v.id
  where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  order by v.id, c.id
$$;

revoke all on function public.court_venues(uuid[]) from public;
grant execute on function public.court_venues(uuid[]) to anon, authenticated;

-- What players say about a venue: court_summary over every visible row of the venue.
-- Opinions keep their counts and recency with court_summary's thresholds (Rule 2): a meter
-- from 3 ratings, the latest rating day once there are 3. The score is the row with the
-- most ranking players (scores are per row, from pairwise rankings), shown from 10 players.
-- SECURITY DEFINER to read ratings no client can read; returns aggregates only, null for a
-- venue with no visible row.
create function public.venue_summary(p_venue_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id from public.courts c where c.venue_id = p_venue_id and public.court_is_public(c)
  ),
  rows as (
    select r.meters, r.created_at from public.court_ratings r join court on court.id = r.court_id
    where r.status = 'counted' and r.created_at > now() - interval '12 months'
  ),
  meter as (
    select k.k, k.ord, round(avg((r.meters ->> k.k)::numeric), 1) as mean, count(*) as n
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value'])
      with ordinality k(k, ord)
    join rows r on r.meters ? k.k
    group by k.k, k.ord
    having count(*) >= 3
  ),
  wait as (
    select r.meters ->> 'wait' as w, count(*) as n from rows r where r.meters ? 'wait' group by 1
  ),
  amenity as (
    select a.key, count(*) filter (where a.value = 'true'::jsonb) as yes, count(*) as n
    from rows r cross join lateral jsonb_each(r.meters -> 'amenities') a
    where r.meters ? 'amenities'
    group by a.key
    having count(*) >= 3
  ),
  score as (
    select s.score, s.players from public.court_scores s join court on court.id = s.court_id
    order by s.players desc, s.score desc
    limit 1
  )
  select jsonb_build_object(
    'ratings', (select count(*) from rows),
    'last_rated_on', (
      select (max(created_at) at time zone 'America/New_York')::date from rows having count(*) >= 3
    ),
    'meters', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'mean', mean, 'n', n) order by ord) from meter), '[]'::jsonb
    ),
    'wait', (
      select jsonb_object_agg(w, n) || jsonb_build_object('n', sum(n)) from wait having sum(n) >= 3
    ),
    'amenities', coalesce(
      (select jsonb_object_agg(key, jsonb_build_object('yes', yes, 'n', n)) from amenity), '{}'::jsonb
    ),
    'score', (select score from score where players >= 10),
    'score_players', coalesce((select players from score), 0),
    'your_rank', (
      select min(cr.position) from public.court_rankings cr join court on court.id = cr.court_id
      where cr.user_id = auth.uid()
    ),
    'courts', (select count(*) from court)
  )
  where exists (select 1 from court)
$$;

revoke all on function public.venue_summary(uuid) from public;
grant execute on function public.venue_summary(uuid) to anon, authenticated;

-- Check-in candidates now carry the venue, so pickCourt can prefer the sibling row that is
-- open and in season today over a closed twin (supabase/functions/_shared/score.ts).
drop function public.checkin_candidates(double precision, double precision, double precision);
create function public.checkin_candidates(lat double precision, lng double precision, accuracy_m double precision)
returns table (
  court_id uuid,
  court_name text,
  distance_m double precision,
  radius_m double precision,
  scores_points boolean,
  venue_id uuid
)
language sql stable security definer set search_path = ''
as $$
  with q as (
    select
      extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography as pt,
      least(greatest(coalesce(accuracy_m, 1000), 1), 1000) as acc
    where lat between -90 and 90 and lng between -180 and 180
  )
  select
    c.id, c.name,
    extensions.st_distance(c.location, q.pt),
    c.geofence_m::double precision,
    public.court_scores_points(c, (now() at time zone 'America/New_York')::date),
    c.venue_id
  from q
  join public.courts c on extensions.st_dwithin(c.location, q.pt, 1000)
  where public.court_is_public(c)
    and extensions.st_distance(c.location, q.pt) <= c.geofence_m + least(2 * q.acc, 100)
  order by 3, c.id
  limit 20
$$;

revoke all on function public.checkin_candidates(double precision, double precision, double precision)
  from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.checkin_candidates(double precision, double precision, double precision)
      to service_role;
  end if;
end $$;

-- Link the rows already loaded.
select public.link_venues();
