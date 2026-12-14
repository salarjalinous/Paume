-- Paume courts catalog v1 (proposed, pending founder review; docs/specs/courts-catalog.md).
--
-- A "court" in Paume is a court site: one place a player goes to play (a park's court
-- block, a club, a school yard), with a court count and surfaces. Ratings, rankings and
-- busyness attach to the site, not to court 4 of 12.
--
-- Rules enforced here:
--   Rule 1: private courts (residential, access = 'private') are never readable by
--     clients. Club locations are public businesses and may show; club member data never
--     enters this schema.
--   Rule 4: points need an approved, open, in-season court with public, permit,
--     pay-and-play or member access (see court_scores_points). New imports default to
--     review_status = 'needs_review', so nothing is gamified before a person checks access.
--   Operators can opt out (opted_out), and their court disappears from the map.

create schema if not exists extensions;
create extension if not exists postgis with schema extensions;

create type public.court_surface as enum (
  'hard', 'clay', 'green_clay', 'grass', 'artificial_grass', 'carpet', 'other', 'unknown'
);
create type public.court_access as enum (
  'public',        -- free and open to anyone
  'permit',        -- public, needs a season or single-play permit (NYC Parks)
  'pay_and_play',  -- public, pay by the hour
  'members',       -- club; guests by invitation
  'school',        -- school or university; public hours vary, often locked
  'private',       -- residential or otherwise not for the public. Never shown
  'unknown'
);
create type public.court_status as enum ('open', 'closed', 'removed', 'unknown');
create type public.review_status as enum ('needs_review', 'approved', 'rejected');

create table public.courts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  location extensions.geography(point, 4326) not null,
  geofence_m integer not null default 100 check (geofence_m between 25 and 500),
  court_count integer check (court_count is null or court_count between 1 and 200),
  surfaces public.court_surface[] not null default '{unknown}',
  indoor boolean,
  lit boolean,
  access public.court_access not null default 'unknown',
  status public.court_status not null default 'unknown',
  review_status public.review_status not null default 'needs_review',
  -- Outdoor season as month * 100 + day (401 = April 1). Null means year round.
  season_open_md smallint check (season_open_md is null or season_open_md between 101 and 1231),
  season_close_md smallint check (season_close_md is null or season_close_md between 101 and 1231),
  borough text,
  address text,
  operator text,
  booking_url text,
  -- Google Maps place id only, nothing else from Google (terms allow storing ids).
  google_place_id text,
  opted_out boolean not null default false,
  source_name text not null,
  source_id text not null,
  source_url text,
  -- License of the source record, e.g. 'ODbL-1.0' for OpenStreetMap. Required.
  source_license text not null,
  -- Raw source record, internal only.
  source_record jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_name, source_id),
  constraint season_both_or_neither check ((season_open_md is null) = (season_close_md is null))
);

create index courts_location_gix on public.courts using gist (location);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger courts_touch before update on public.courts
  for each row execute function public.touch_updated_at();

-- A court is shown to clients unless it is private, removed, rejected, or opted out.
create function public.court_is_public(c public.courts) returns boolean
language sql immutable set search_path = '' as $$
  select not c.opted_out and c.access <> 'private' and c.status <> 'removed'
    and c.review_status <> 'rejected'
$$;

-- Whether a court is in its outdoor season on a given local date.
create function public.court_in_season(p_open smallint, p_close smallint, p_on date) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_open is null or p_close is null then true
    when p_open <= p_close then
      (extract(month from p_on) * 100 + extract(day from p_on)) between p_open and p_close
    else
      (extract(month from p_on) * 100 + extract(day from p_on)) >= p_open
      or (extract(month from p_on) * 100 + extract(day from p_on)) <= p_close
  end
$$;

-- Rule 4: points only where playing is plainly allowed today.
create function public.court_scores_points(c public.courts, p_on date) returns boolean
language sql immutable set search_path = '' as $$
  select public.court_is_public(c)
    and c.review_status = 'approved'
    and c.status = 'open'
    and c.access in ('public', 'permit', 'pay_and_play', 'members')
    and public.court_in_season(c.season_open_md, c.season_close_md, p_on)
$$;

-- Row-level security: clients read public rows only; no client writes. The seed
-- pipeline uses the service role, which bypasses RLS.
alter table public.courts enable row level security;

create policy courts_public_read on public.courts
  for select to anon, authenticated
  using (not opted_out and access <> 'private' and status <> 'removed' and review_status <> 'rejected');

revoke all on public.courts from anon, authenticated;
grant select (
  id, name, location, geofence_m, court_count, surfaces, indoor, lit, access, status, review_status,
  season_open_md, season_close_md, borough, address, operator, booking_url, google_place_id,
  opted_out, source_name, source_id, source_url, source_license, created_at, updated_at
) on public.courts to anon, authenticated;

revoke all on function public.court_is_public(public.courts) from public;
revoke all on function public.court_scores_points(public.courts, date) from public;
grant execute on function public.court_is_public(public.courts) to anon, authenticated;
grant execute on function public.court_in_season(smallint, smallint, date) to anon, authenticated;

-- Nearby courts for the map. SECURITY INVOKER, so RLS above still applies.
-- Radius capped at 10 km and 300 rows: court sites are sparser than shops.
create function public.nearby_courts(lat double precision, lng double precision, radius_m double precision default 3000)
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
      extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography as pt,
      least(greatest(coalesce(radius_m, 3000), 0), 10000) as r
    where lat between -90 and 90 and lng between -180 and 180
  )
  select
    c.id, c.name,
    extensions.st_y(c.location::extensions.geometry) as latitude,
    extensions.st_x(c.location::extensions.geometry) as longitude,
    c.court_count, c.surfaces, c.indoor, c.lit, c.access, c.status, c.review_status,
    public.court_in_season(c.season_open_md, c.season_close_md, (now() at time zone 'America/New_York')::date),
    c.borough, c.booking_url, c.source_name, c.source_url, c.source_license,
    extensions.st_distance(c.location, q.pt) as distance_m
  from q
  join public.courts c on extensions.st_dwithin(c.location, q.pt, q.r)
  where not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  order by distance_m, c.id
  limit 300
$$;

revoke all on function public.nearby_courts(double precision, double precision, double precision) from public;
grant execute on function public.nearby_courts(double precision, double precision, double precision)
  to anon, authenticated;
