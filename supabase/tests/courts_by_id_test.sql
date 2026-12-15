-- courts_by_id: court pages and lists load courts the map has not loaded, and still
-- never see private, removed, rejected or opted-out courts (Rule 1, Rule 4).
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- Season windows relative to today in New York: one open only today, one open only tomorrow.
create temporary table season_md as
  select
    (extract(month from d) * 100 + extract(day from d))::smallint as today_md,
    (extract(month from d + 1) * 100 + extract(day from d + 1))::smallint as tomorrow_md
  from (select (now() at time zone 'America/New_York')::date as d) t;

insert into public.courts (id, name, location, court_count, surfaces, access, status, review_status, source_name, source_id, source_license, opted_out, season_open_md, season_close_md, source_record) values
  ('b0000000-0000-0000-0000-000000000001', 'Public courts', 'SRID=4326;POINT(-73.9621 40.7896)', 6, '{hard}', 'public', 'open', 'approved', 't', 'pub', 'test', false, null, null, '{"raw": true}'),
  ('b0000000-0000-0000-0000-000000000002', 'Backyard court', 'SRID=4326;POINT(-73.9625 40.7900)', 1, '{hard}', 'private', 'open', 'approved', 't', 'yard', 'test', false, null, null, null),
  ('b0000000-0000-0000-0000-000000000003', 'Opted-out club', 'SRID=4326;POINT(-73.9630 40.7890)', 4, '{hard}', 'members', 'open', 'approved', 't', 'oo', 'test', true, null, null, null),
  ('b0000000-0000-0000-0000-000000000004', 'Removed courts', 'SRID=4326;POINT(-73.9600 40.7880)', 2, '{hard}', 'public', 'removed', 'approved', 't', 'gone', 'test', false, null, null, null),
  ('b0000000-0000-0000-0000-000000000005', 'Rejected import', 'SRID=4326;POINT(-73.9610 40.7885)', 2, '{hard}', 'public', 'open', 'rejected', 't', 'rej', 'test', false, null, null, null),
  ('b0000000-0000-0000-0000-000000000006', 'New OSM court', 'SRID=4326;POINT(-73.9615 40.7890)', 2, '{unknown}', 'unknown', 'unknown', 'needs_review', 't', 'osm', 'ODbL-1.0', false, null, null, null),
  ('b0000000-0000-0000-0000-000000000007', 'Open today only', 'SRID=4326;POINT(-73.9612 40.7893)', 3, '{clay}', 'permit', 'open', 'approved', 't', 'today', 'test', false,
    (select today_md from season_md), (select today_md from season_md), null),
  ('b0000000-0000-0000-0000-000000000008', 'Open tomorrow only', 'SRID=4326;POINT(-73.9613 40.7894)', 3, '{clay}', 'permit', 'open', 'approved', 't', 'tomorrow', 'test', false,
    (select tomorrow_md from season_md), (select tomorrow_md from season_md), null);

-- The function itself: invoker rights, pinned search_path, callable by clients only.
do $$
declare p pg_proc;
begin
  select * into p from pg_proc where oid = 'public.courts_by_id(uuid[])'::regprocedure;
  assert not p.prosecdef, 'courts_by_id must be security invoker, so courts RLS applies';
  assert p.provolatile = 's', 'courts_by_id must be stable';
  assert exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""'),
    format('courts_by_id search_path not pinned: %s', p.proconfig);
  assert has_function_privilege('anon', p.oid, 'execute'), 'anon cannot call courts_by_id';
  assert has_function_privilege('authenticated', p.oid, 'execute'), 'authenticated cannot call courts_by_id';
  assert not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0),
    'courts_by_id is still granted to public';
end $$;

-- What clients get back ---------------------------------------------------------
set local role anon;
do $$
declare
  all_ids uuid[] := array[
    'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
    'b0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000004',
    'b0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000006',
    'b0000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000008'];
  names text[];
  r record;
  padded uuid[];
begin
  select array_agg(c.name order by c.name) into names from public.courts_by_id(all_ids) c;
  assert names = array['New OSM court', 'Open today only', 'Open tomorrow only', 'Public courts'],
    format('anon courts_by_id returned: %s', names);

  -- Hidden courts never come back, even asked for one by one.
  assert not exists (select 1 from public.courts_by_id(array['b0000000-0000-0000-0000-000000000002']::uuid[])),
    'private court returned (Rule 1)';
  assert not exists (select 1 from public.courts_by_id(array['b0000000-0000-0000-0000-000000000003']::uuid[])),
    'opted-out court returned';
  assert not exists (select 1 from public.courts_by_id(array['b0000000-0000-0000-0000-000000000004']::uuid[])),
    'removed court returned';
  assert not exists (select 1 from public.courts_by_id(array['b0000000-0000-0000-0000-000000000005']::uuid[])),
    'rejected court returned';

  -- Same columns as nearby_courts, with the location and license intact.
  select * into r from public.courts_by_id(array['b0000000-0000-0000-0000-000000000006']::uuid[]);
  assert r.name = 'New OSM court' and r.source_license = 'ODbL-1.0' and r.review_status = 'needs_review',
    format('OSM row mangled: %s', r);
  assert abs(r.latitude - 40.7890) < 1e-9 and abs(r.longitude - (-73.9615)) < 1e-9, format('location wrong: %s', r);

  -- in_season matches nearby_courts and court_in_season on today's New York date.
  assert (select in_season from public.courts_by_id(array['b0000000-0000-0000-0000-000000000001']::uuid[])),
    'year-round court out of season';
  assert (select in_season from public.courts_by_id(array['b0000000-0000-0000-0000-000000000007']::uuid[])),
    'court open today shown out of season';
  assert not (select in_season from public.courts_by_id(array['b0000000-0000-0000-0000-000000000008']::uuid[])),
    'court open only tomorrow shown in season';
  assert not exists (
    select 1 from public.courts_by_id(all_ids) b
    join public.nearby_courts(40.790, -73.962, 3000) n using (id)
    where b.in_season is distinct from n.in_season
  ), 'in_season differs from nearby_courts';

  -- Duplicates, nulls and empty input.
  assert (select count(*) from public.courts_by_id(array['b0000000-0000-0000-0000-000000000001',
    'b0000000-0000-0000-0000-000000000001', null]::uuid[])) = 1, 'duplicate ids returned twice';
  assert not exists (select 1 from public.courts_by_id(array[]::uuid[])), 'empty input returned rows';
  assert not exists (select 1 from public.courts_by_id(null)), 'null input returned rows';

  -- At most 200 ids are read: a court at position 200 comes back, at 201 it does not.
  select array_agg(gen_random_uuid()) into padded from generate_series(1, 199);
  assert (select count(*) from public.courts_by_id(padded || 'b0000000-0000-0000-0000-000000000001'::uuid)) = 1,
    'court at position 200 dropped';
  padded := padded || gen_random_uuid();
  assert not exists (select 1 from public.courts_by_id(padded || 'b0000000-0000-0000-0000-000000000001'::uuid)),
    'id cap of 200 not applied';
end $$;

reset role;
set local role authenticated;
do $$
declare names text[];
begin
  select array_agg(c.name order by c.name) into names from public.courts_by_id(array[
    'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
    'b0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000004',
    'b0000000-0000-0000-0000-000000000005']::uuid[]) c;
  assert names = array['Public courts'], format('authenticated courts_by_id returned: %s', names);
end $$;

reset role;
\echo 'courts_by_id_test: all assertions passed'
rollback;
