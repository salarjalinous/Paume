-- Court search for the map's search box: finds public courts by name, borough or address
-- across the whole catalog, not only the area the map has loaded, so "Central Park" finds
-- Central Park from Brooklyn.
--
-- Same columns as nearby_courts. SECURITY INVOKER, so the courts RLS policy applies:
-- private, removed, rejected and opted-out courts never come back (Rule 1, Rule 4); the
-- same filter is repeated in the query as defense in depth. Every word of the query must
-- appear (case-insensitive, plain substring, so % and _ are literal). Queries shorter than
-- 2 or longer than 60 characters return nothing. At most 20 rows: names that start with
-- the query first, then nearest to the optional point (the app sends the coarsened map
-- center, never the player's position), then by name. distance_m is null without a point.

create function public.search_courts(p_query text, lat double precision default null, lng double precision default null)
returns table (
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
  borough text,
  booking_url text,
  source_name text,
  source_url text,
  source_license text,
  distance_m double precision
)
language sql stable security invoker set search_path = ''
as $$
  with q as (
    select
      lower(btrim(p_query)) as text,
      array_remove(regexp_split_to_array(lower(btrim(p_query)), '\s+'), '') as words,
      case
        when lat between -90 and 90 and lng between -180 and 180
          then extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography
      end as pt
    where char_length(btrim(coalesce(p_query, ''))) between 2 and 60
  )
  select
    c.id, c.name,
    extensions.st_y(c.location::extensions.geometry) as latitude,
    extensions.st_x(c.location::extensions.geometry) as longitude,
    c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status, c.review_status,
    public.court_in_season(c.season_open_md, c.season_close_md, (now() at time zone 'America/New_York')::date),
    c.borough, c.booking_url, c.source_name, c.source_url, c.source_license,
    case when q.pt is not null then extensions.st_distance(c.location, q.pt) end as distance_m
  from q
  join public.courts c on not exists (
    select 1 from unnest(q.words) w
    where strpos(lower(c.name || ' ' || coalesce(c.borough, '') || ' ' || coalesce(c.address, '')), w) = 0
  )
  where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  order by
    (strpos(lower(c.name), q.text) = 1) desc,
    case when q.pt is not null then extensions.st_distance(c.location, q.pt) end nulls last,
    c.name, c.id
  limit 20
$$;

revoke all on function public.search_courts(text, double precision, double precision) from public;
grant execute on function public.search_courts(text, double precision, double precision) to anon, authenticated;
