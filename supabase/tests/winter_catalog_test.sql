-- Winter catalog (docs/decisions.md, winter catalog entry): a NYC Parks bubble is its own
-- indoor seasonal row beside the park's outdoor row, and OSM sites the seed hides
-- (review_status 'rejected') never reach clients. No schema change: this pins the
-- behavior the seed relies on. Run after migrations, as a superuser.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, indoor, access, status, review_status, source_name, source_id, source_license, season_open_md, season_close_md) values
  ('b0000000-0000-0000-0000-000000000001', 'Mill Pond Park', 'SRID=4326;POINT(-73.9300 40.8200)', 16, '{hard}', false, 'permit', 'open', 'approved', 'nyc_parks', 'X999:1', 'NYC Open Data terms of use', 407, 1118),
  ('b0000000-0000-0000-0000-000000000002', 'Stadium Tennis Center at Mill Pond Park', 'SRID=4326;POINT(-73.9301 40.8201)', 12, '{hard}', true, 'pay_and_play', 'open', 'approved', 'paume_curated', 'stadium-tennis-center', 'ODbL-1.0', 1015, 427),
  ('b0000000-0000-0000-0000-000000000003', 'Indoor club, year round', 'SRID=4326;POINT(-73.9310 40.8210)', 5, '{hard}', true, 'members', 'open', 'approved', 'paume_curated', 'club', 'ODbL-1.0', null, null),
  ('b0000000-0000-0000-0000-000000000004', 'Tennis courts', 'SRID=4326;POINT(-73.9320 40.8190)', 2, '{unknown}', null, 'unknown', 'unknown', 'rejected', 'osm', 'w1', 'ODbL-1.0', null, null),
  ('b0000000-0000-0000-0000-000000000005', 'Unconfirmed bubble', 'SRID=4326;POINT(-73.9330 40.8180)', 6, '{unknown}', true, 'unknown', 'open', 'needs_review', 'paume_curated', 'maybe', 'facts', null, null);

do $$
declare
  outdoor public.courts := (select c from public.courts c where c.source_id = 'X999:1');
  bubble public.courts := (select c from public.courts c where c.source_id = 'stadium-tennis-center');
  club public.courts := (select c from public.courts c where c.source_id = 'club');
  maybe public.courts := (select c from public.courts c where c.source_id = 'maybe');
begin
  -- Launch day: the bubble scores, the outdoor courts under it do not.
  assert public.court_scores_points(bubble, '2027-01-10'), 'bubble should score on Jan 10';
  assert not public.court_scores_points(outdoor, '2027-01-10'), 'outdoor Parks row scored in January (Rule 4)';
  -- Summer: the reverse.
  assert not public.court_scores_points(bubble, '2027-07-01'), 'bubble scored in July';
  assert public.court_scores_points(outdoor, '2027-07-01'), 'outdoor Parks row should score in July';
  -- Season edges as stored (Oct 15 to Apr 27).
  assert public.court_scores_points(bubble, '2026-10-15') and public.court_scores_points(bubble, '2027-04-27'), 'bubble edges';
  assert not public.court_scores_points(bubble, '2026-10-14') and not public.court_scores_points(bubble, '2027-04-28'), 'bubble outside edges';
  assert public.court_scores_points(club, '2027-07-01') and public.court_scores_points(club, '2027-01-10'), 'year-round indoor club';
  assert not public.court_scores_points(maybe, '2027-01-10'), 'unconfirmed curated row scored';
end $$;

set local role anon;
do $$
declare ids text[];
begin
  select array_agg(source_id order by source_id collate "C") into ids from public.courts where source_name in ('nyc_parks', 'paume_curated', 'osm');
  assert ids = array['X999:1', 'club', 'maybe', 'stadium-tennis-center'], format('anon sees: %s', ids);

  select array_agg(n.source_id order by n.source_id collate "C") into ids
    from (select c.source_id from public.nearby_courts(40.820, -73.930, 1000) n join public.courts c on c.id = n.id) n;
  assert ids = array['X999:1', 'club', 'maybe', 'stadium-tennis-center'], format('nearby_courts: %s', ids);
end $$;

reset role;
\echo 'winter_catalog_test: all assertions passed'
rollback;
