-- Courts by id, for court pages and lists that name courts the map has not loaded
-- (Ranked, Stadium, the ranking modal, check-ins, deep links).
--
-- Same columns as nearby_courts, without distance. SECURITY INVOKER, so the courts RLS
-- policy applies: private, removed, rejected and opted-out courts never come back
-- (Rule 1, Rule 4). The same filter is repeated in the query as defense in depth.
-- At most 200 ids per call; extra ids are ignored.

create function public.courts_by_id(p_ids uuid[])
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
  source_license text
)
language sql stable security invoker set search_path = ''
as $$
  select
    c.id, c.name,
    extensions.st_y(c.location::extensions.geometry) as latitude,
    extensions.st_x(c.location::extensions.geometry) as longitude,
    c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status, c.review_status,
    public.court_in_season(c.season_open_md, c.season_close_md, (now() at time zone 'America/New_York')::date),
    c.borough, c.booking_url, c.source_name, c.source_url, c.source_license
  from public.courts c
  where c.id in (select u.x from unnest(p_ids) with ordinality as u(x, n) where u.n <= 200)
    and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  order by c.id
$$;

revoke all on function public.courts_by_id(uuid[]) from public;
grant execute on function public.courts_by_id(uuid[]) to anon, authenticated;
