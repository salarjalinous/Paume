-- Courts catalog: what clients can see, nearby_courts, seasons, and the points gate.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, access, status, review_status, source_name, source_id, source_license, opted_out, season_open_md, season_close_md, source_record) values
  ('a0000000-0000-0000-0000-000000000001', 'Central Park Tennis Center', 'SRID=4326;POINT(-73.9621 40.7896)', 26, '{green_clay,hard}', 'permit', 'open', 'approved', 't', 'cp', 'test', false, 401, 1130, '{"raw": true}'),
  ('a0000000-0000-0000-0000-000000000002', 'Backyard court', 'SRID=4326;POINT(-73.9625 40.7900)', 1, '{hard}', 'private', 'open', 'approved', 't', 'yard', 'test', false, null, null, null),
  ('a0000000-0000-0000-0000-000000000003', 'Opted-out club', 'SRID=4326;POINT(-73.9630 40.7890)', 4, '{hard}', 'members', 'open', 'approved', 't', 'oo', 'test', true, null, null, null),
  ('a0000000-0000-0000-0000-000000000004', 'Removed courts', 'SRID=4326;POINT(-73.9600 40.7880)', 2, '{hard}', 'public', 'removed', 'approved', 't', 'gone', 'test', false, null, null, null),
  ('a0000000-0000-0000-0000-000000000005', 'Rejected import', 'SRID=4326;POINT(-73.9610 40.7885)', 2, '{hard}', 'public', 'open', 'rejected', 't', 'rej', 'test', false, null, null, null),
  ('a0000000-0000-0000-0000-000000000006', 'New OSM court', 'SRID=4326;POINT(-73.9615 40.7890)', 2, '{unknown}', 'unknown', 'unknown', 'needs_review', 't', 'osm', 'test', false, null, null, null),
  ('a0000000-0000-0000-0000-000000000007', 'Far away court', 'SRID=4326;POINT(-73.8000 40.7000)', 6, '{hard}', 'public', 'open', 'approved', 't', 'far', 'test', false, null, null, null),
  ('a0000000-0000-0000-0000-000000000008', 'School courts', 'SRID=4326;POINT(-73.9612 40.7893)', 3, '{hard}', 'school', 'open', 'approved', 't', 'school', 'test', false, null, null, null);

-- Seasons and the points gate -------------------------------------------------
do $$
begin
  assert public.court_in_season(401::smallint, 1130::smallint, '2027-06-01'), 'June is in an April to November season';
  assert not public.court_in_season(401::smallint, 1130::smallint, '2027-01-10'), 'January is outside an April to November season';
  assert public.court_in_season(1101::smallint, 331::smallint, '2027-01-10'), 'wrapping winter season (bubble) misses January';
  assert not public.court_in_season(1101::smallint, 331::smallint, '2027-07-01'), 'wrapping winter season includes July';
  assert public.court_in_season(null, null, '2027-01-10'), 'year-round court not in season';

  assert public.court_scores_points((select c from public.courts c where c.source_id = 'cp'), '2027-06-01'),
    'approved, open, in-season permit court should score';
  assert not public.court_scores_points((select c from public.courts c where c.source_id = 'cp'), '2027-01-10'),
    'out-of-season court scored (Rule 4)';
  assert not public.court_scores_points((select c from public.courts c where c.source_id = 'yard'), '2027-06-01'),
    'private court scored (Rule 4)';
  assert not public.court_scores_points((select c from public.courts c where c.source_id = 'osm'), '2027-06-01'),
    'needs_review court scored';
  assert not public.court_scores_points((select c from public.courts c where c.source_id = 'school'), '2027-06-01'),
    'school court scored without review to a public access value';

  begin
    insert into public.courts (name, location, source_name, source_id) values ('No license', 'SRID=4326;POINT(-73.9 40.7)', 't', 'nolic');
    raise exception 'court without a source license accepted';
  exception when not_null_violation then null;
  end;
  begin
    insert into public.courts (name, location, source_name, source_id, source_license, season_open_md)
      values ('Half season', 'SRID=4326;POINT(-73.9 40.7)', 't', 'half', 'test', 401);
    raise exception 'season with no close date accepted';
  exception when check_violation then null;
  end;
end $$;

-- Client visibility --------------------------------------------------------------
set local role anon;
do $$
declare ids text[];
begin
  select array_agg(source_id order by source_id) into ids from public.courts;
  assert ids = array['cp', 'far', 'osm', 'school'], format('anon sees courts: %s', ids);

  select array_agg(n.name order by n.distance_m) into ids from public.nearby_courts(40.790, -73.962, 3000) n;
  assert ids = array['Central Park Tennis Center', 'New OSM court', 'School courts']
      or ids = array['Central Park Tennis Center', 'School courts', 'New OSM court'],
    format('nearby_courts: %s', ids);

  -- Radius caps at 10 km: the far court (about 20 km) never shows.
  assert not exists (select 1 from public.nearby_courts(40.790, -73.962, 50000) n where n.name = 'Far away court'),
    'radius cap not applied';
  assert not exists (select 1 from public.nearby_courts(95, 0, 1000)), 'bad latitude accepted';

  begin
    perform source_record from public.courts;
    raise exception 'anon read source_record';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.courts set name = 'x';
    raise exception 'anon updated courts';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
\echo 'courts_catalog_test: all assertions passed'
rollback;
