-- Discovery: server-side filters (find_courts) with the nearest-match fallback, the
-- neighborhoods table (RLS, seed, aliases), and search_courts place and typo matching.
-- Public courts only, everywhere (Rule 1, Rule 4).
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, indoor, lit, access, status, review_status,
                           season_open_md, season_close_md, source_name, source_id, source_license, opted_out, borough) values
  ('d0000000-0000-0000-0000-000000000001', 'Central Park Tennis Center', 'SRID=4326;POINT(-73.9621 40.7896)', 26, '{green_clay,hard}', false, false, 'permit', 'open', 'approved', 407, 1118, 'nyc_parks', 'd1', 'NYC Open Data', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000002', 'Sutton East Tennis', 'SRID=4326;POINT(-73.9590 40.7590)', 8, '{clay}', true, true, 'pay_and_play', 'open', 'approved', null, null, 'paume_curated', 'd2', 'ODbL-1.0', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000003', 'McCarren Park', 'SRID=4326;POINT(-73.9510 40.7204)', 7, '{hard}', false, true, 'permit', 'open', 'approved', 407, 1118, 'nyc_parks', 'd3', 'NYC Open Data', false, 'Brooklyn'),
  ('d0000000-0000-0000-0000-000000000004', 'McCarren Tennis Center', 'SRID=4326;POINT(-73.9511 40.7205)', 7, '{hard}', true, true, 'pay_and_play', 'open', 'approved', 1015, 427, 'paume_curated', 'd4', 'ODbL-1.0', false, 'Brooklyn'),
  ('d0000000-0000-0000-0000-000000000005', 'Slope Corner courts', 'SRID=4326;POINT(-73.9780 40.6720)', 2, '{hard}', false, false, 'public', 'unknown', 'needs_review', null, null, 'osm', 'd5', 'ODbL-1.0', false, null),
  ('d0000000-0000-0000-0000-000000000006', 'Queensboro Oval', 'SRID=4326;POINT(-73.9600 40.7590)', 4, '{hard}', true, false, 'pay_and_play', 'open', 'approved', null, null, 'paume_curated', 'd6', 'facts', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000007', 'Astoria Park Tennis', 'SRID=4326;POINT(-73.9220 40.7790)', 14, '{hard}', false, true, 'permit', 'open', 'approved', 407, 1118, 'nyc_parks', 'd7', 'NYC Open Data', false, 'Queens'),
  ('d0000000-0000-0000-0000-000000000008', 'West Side Tennis Club', 'SRID=4326;POINT(-73.8460 40.7190)', 10, '{grass,green_clay}', false, false, 'members', 'open', 'approved', null, null, 'paume_curated', 'd8', 'ODbL-1.0', false, 'Queens'),
  ('d0000000-0000-0000-0000-000000000009', 'Seward Park courts', 'SRID=4326;POINT(-73.9890 40.7145)', 3, '{hard}', false, true, 'public', 'open', 'approved', null, null, 'osm', 'd9', 'ODbL-1.0', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000010', 'Riverside Park 96th St', 'SRID=4326;POINT(-73.9760 40.7960)', 10, '{clay}', false, false, 'permit', 'closed', 'approved', null, null, 'nyc_parks', 'd10', 'NYC Open Data', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000011', 'Seasonal Hard courts', 'SRID=4326;POINT(-73.9700 40.7800)', 2, '{hard}', false, false, 'public', 'open', 'approved', 101, 102, 'osm', 'd11', 'ODbL-1.0', false, 'Manhattan'),
  -- Hidden rows, all grass and all close to the center, so any leak shows up in the grass search.
  ('d0000000-0000-0000-0000-000000000021', 'Park Slope private grass', 'SRID=4326;POINT(-73.9775 40.6725)', 1, '{grass}', false, true, 'private', 'open', 'approved', null, null, 't', 'd21', 'test', false, 'Brooklyn'),
  ('d0000000-0000-0000-0000-000000000022', 'Opted-out grass club', 'SRID=4326;POINT(-73.9660 40.7810)', 4, '{grass}', true, true, 'members', 'open', 'approved', null, null, 't', 'd22', 'test', true, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000023', 'Removed grass courts', 'SRID=4326;POINT(-73.9661 40.7811)', 2, '{grass}', false, true, 'public', 'removed', 'approved', null, null, 't', 'd23', 'test', false, 'Manhattan'),
  ('d0000000-0000-0000-0000-000000000024', 'Rejected grass import', 'SRID=4326;POINT(-73.9662 40.7812)', 2, '{grass}', false, true, 'public', 'open', 'rejected', null, null, 't', 'd24', 'test', false, 'Manhattan');

-- A season that is never today: it opens in 30 days and closes in 60 (it may wrap the year).
update public.courts set
  season_open_md = to_char((now() at time zone 'America/New_York') + interval '30 days', 'FMMMDD')::smallint,
  season_close_md = to_char((now() at time zone 'America/New_York') + interval '60 days', 'FMMMDD')::smallint
where id = 'd0000000-0000-0000-0000-000000000011';

do $$
declare p pg_proc; f text;
begin
  foreach f in array array[
    'public.find_courts(double precision, double precision, double precision, public.court_surface[], boolean, boolean, public.court_access[], boolean, integer)',
    'public.search_courts(text, double precision, double precision)',
    'public.search_key(text)'] loop
    select * into p from pg_proc where oid = f::regprocedure;
    assert not p.prosecdef, format('%s must be security invoker, so courts RLS applies', f);
    assert exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""'), format('%s search_path not pinned', f);
    assert has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute'),
      format('clients cannot call %s', f);
    assert not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0), format('%s still granted to public', f);
  end loop;

  -- Neighborhoods: RLS on, read-only for clients.
  assert (select relrowsecurity from pg_class where oid = 'public.neighborhoods'::regclass), 'neighborhoods without RLS';
  assert has_table_privilege('anon', 'public.neighborhoods', 'select'), 'anon cannot read neighborhoods';
  assert not has_table_privilege('anon', 'public.neighborhoods', 'insert, update, delete, truncate, references, trigger')
    and not has_table_privilege('authenticated', 'public.neighborhoods', 'insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.neighborhoods', 'insert, update')
    and not has_any_column_privilege('authenticated', 'public.neighborhoods', 'insert, update'),
    'clients can write neighborhoods';

  -- The seed: 262 NTAs from NYC Open Data, public domain, plus the five boroughs.
  assert (select count(*) from public.neighborhoods where source_name = 'nyc_open_data_nta_2020' and source_license = 'public-domain') = 262,
    'expected 262 NTAs';
  assert (select array_agg(name order by name) from public.neighborhoods where kind = 'borough')
    = array['Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island'], 'boroughs missing';
  -- Every alias is already a match key, or it could never match.
  assert not exists (select 1 from public.neighborhoods n, unnest(n.aliases) a where a <> public.search_key(a) or a = ''),
    'an alias is not in search_key form';
  assert public.search_key('  Hell''s   KITCHEN!') = 'hells kitchen', 'search_key';
  assert public.search_key('100% Court_Club') = '100 court club', 'search_key keeps no wildcards';
end $$;

set local role anon;

do $$
declare names text[]; r record; n int;
begin
  -- The seeded aliases anyone types.
  assert (select count(*) from public.neighborhoods where 'les' = any (aliases) and name = 'Lower East Side') = 1, 'les';
  assert (select count(*) from public.neighborhoods where 'uws' = any (aliases)) = 3, 'uws';
  assert (select count(*) from public.neighborhoods where 'ues' = any (aliases)) = 3, 'ues';
  assert exists (select 1 from public.neighborhoods where 'dumbo' = any (aliases)), 'dumbo';
  assert exists (select 1 from public.neighborhoods where 'fidi' = any (aliases)), 'fidi';
  assert (select count(*) from public.neighborhoods where 'astoria' = any (aliases)) >= 3, 'astoria';
  assert (select count(*) from public.neighborhoods where 'harlem' = any (aliases)) = 2, 'harlem';
  assert exists (select 1 from public.neighborhoods where 'williamsburg' = any (aliases)), 'williamsburg';
  assert exists (select 1 from public.neighborhoods where 'park slope' = any (aliases)), 'park slope';
  assert exists (select 1 from public.neighborhoods where 'midtown' = any (aliases)), 'midtown';
  assert exists (select 1 from public.neighborhoods where 'murray hill' = any (aliases)), 'murray hill';

  ---------------------------------------------------------------- find_courts
  -- No filters, from mid Central Park: public courts within 10 km, nearest first; never a
  -- hidden row; West Side (12.5 km) is outside.
  select array_agg(f.name order by f.distance_m) into names from public.find_courts(40.7812, -73.9665) f;
  assert names[1] = 'Seasonal Hard courts', format('nearest first: %s', names);
  assert not ('West Side Tennis Club' = any (names)), 'radius not applied';
  assert not exists (select 1 from public.find_courts(40.7812, -73.9665) f where f.name like '%grass%' or f.beyond_radius),
    format('hidden row or fallback with matches: %s', names);
  assert (select bool_and(f.distance_m <= 10000) from public.find_courts(40.7812, -73.9665, 50000) f), 'radius above 10 km';

  -- Indoor (bubbles are indoor rows): Queensboro Oval, Sutton East, McCarren TC. Indoor clay: Sutton East.
  select array_agg(f.name order by f.distance_m) into names from public.find_courts(40.7812, -73.9665, p_indoor => true) f;
  assert names = array['Queensboro Oval', 'Sutton East Tennis', 'McCarren Tennis Center'], format('indoor: %s', names);
  select array_agg(f.name) into names from public.find_courts(40.7812, -73.9665, p_indoor => true, p_surfaces => '{clay,green_clay}') f;
  assert names = array['Sutton East Tennis'], format('indoor clay: %s', names);
  -- Outdoor only.
  assert not exists (select 1 from public.find_courts(40.7812, -73.9665, p_indoor => false) f where f.indoor), 'outdoor filter';

  -- Lights; access (pay to play); public and permit together.
  assert (select bool_and(f.lit) from public.find_courts(40.7812, -73.9665, p_lit => true) f), 'lit filter';
  select array_agg(f.name order by f.name) into names from public.find_courts(40.7812, -73.9665, p_access => '{pay_and_play}') f;
  assert names = array['McCarren Tennis Center', 'Queensboro Oval', 'Sutton East Tennis'], format('pay and play: %s', names);
  assert (select bool_and(f.access in ('public', 'permit')) from public.find_courts(40.7812, -73.9665, p_access => '{public,permit}') f),
    'public filter';
  -- Empty arrays mean "any".
  assert (select count(*) from public.find_courts(40.7812, -73.9665, p_surfaces => '{}', p_access => '{}'))
       = (select count(*) from public.find_courts(40.7812, -73.9665)), 'empty filters';

  -- Open today: open and in season. Not closed Riverside, not the out-of-season court,
  -- not Slope Corner (status unknown).
  select array_agg(f.name) into names from public.find_courts(40.7812, -73.9665, p_open_today => true) f;
  assert not ('Riverside Park 96th St' = any (names)) and not ('Seasonal Hard courts' = any (names)),
    format('open today: %s', names);
  assert 'Sutton East Tennis' = any (names), format('year-round court missing from open today: %s', names);
  assert (select bool_and(f.in_season and f.status = 'open') from public.find_courts(40.7812, -73.9665, p_open_today => true) f),
    'open today let a closed court through';

  -- Season comes back for the list's open line.
  select * into r from public.find_courts(40.7812, -73.9665) f where f.name = 'Central Park Tennis Center';
  assert r.season_open_md = 407 and r.season_close_md = 1118, format('season columns: %s', r);

  -- Nothing grass within 10 km of Central Park: the nearest grass anywhere, marked beyond
  -- the radius, about 12.5 km. The hidden grass rows 100 m away never show (Rule 1, Rule 4).
  select array_agg(f.name), min(f.distance_m), bool_and(f.beyond_radius) into names, r.distance_m, r.beyond_radius
    from public.find_courts(40.7812, -73.9665, p_surfaces => '{grass,artificial_grass}') f;
  assert names = array['West Side Tennis Club'], format('grass fallback: %s', names);
  assert r.beyond_radius, 'fallback rows not marked beyond the radius';
  assert r.distance_m between 11000 and 13000, format('fallback distance: %s', r.distance_m);
  -- A match inside the radius means no fallback rows.
  assert not exists (select 1 from public.find_courts(40.72, -73.85, p_surfaces => '{grass}') f where f.beyond_radius),
    'fallback rows next to a match';
  -- Fallback returns at most 3.
  assert (select count(*) from public.find_courts(40.0, -75.0, 1000)) = 3, 'fallback size';

  -- The center is rounded to 3 decimals on the server too (about 110 m).
  select f.distance_m into r.distance_m from public.find_courts(40.78962, -73.96214) f where f.name = 'Central Park Tennis Center';
  assert r.distance_m between 30 and 60, format('center not rounded: %s', r.distance_m);

  -- Limit, and bad input.
  assert (select count(*) from public.find_courts(40.7812, -73.9665, p_limit => 2)) = 2, 'limit';
  assert not exists (select 1 from public.find_courts(91, 0)), 'bad latitude';
  assert not exists (select 1 from public.find_courts(null, null)), 'null center';

  ---------------------------------------------------------------- search_courts
  -- A neighborhood: courts near Park Slope, by distance from it, with the place named.
  -- Slope Corner is an OpenStreetMap row with no borough. The private court there never shows.
  select * into r from public.search_courts('Park Slope') s limit 1;
  assert r.name = 'Slope Corner courts' and r.place_name = 'Park Slope', format('park slope: %s', r);
  assert not exists (select 1 from public.search_courts('park slope') s where s.name like '%private%'), 'private court in place search';

  -- Aliases: LES and a typo of Williamsburg (pg_trgm).
  select * into r from public.search_courts('LES') s limit 1;
  assert r.name = 'Seward Park courts' and r.place_name = 'Lower East Side', format('les: %s', r);
  select array_agg(s.name order by s.name) into names from public.search_courts('williamsberg') s where s.place_name = 'Williamsburg';
  assert names = array['McCarren Park', 'McCarren Tennis Center'], format('williamsberg: %s', names);
  select array_agg(s.name order by s.name) into names from public.search_courts('Williamsburg') s;
  assert names[1:2] = array['McCarren Park', 'McCarren Tennis Center'], format('williamsburg: %s', names);
  -- UWS reaches Riverside (closed courts still list; the row says so).
  assert exists (select 1 from public.search_courts('uws') s where s.name = 'Riverside Park 96th St'), 'uws';

  -- A borough is a place: Queens courts first, nearest its center; Queensboro Oval
  -- (Manhattan) only after them.
  select array_agg(s.name) into names from public.search_courts('Queens') s;
  assert names[1:2] = array['West Side Tennis Club', 'Astoria Park Tennis'], format('queens: %s', names);
  assert array_position(names, 'Queensboro Oval') > 2, format('queens: %s', names);
  -- Brooklyn includes the borough-less OSM row in Park Slope (nearest neighborhood) and no Manhattan court.
  select array_agg(s.name order by s.name) into names from public.search_courts('brooklyn') s;
  assert names = array['McCarren Park', 'McCarren Tennis Center', 'Slope Corner courts'], format('brooklyn: %s', names);

  -- Whole-word name matches still lead: Central Park.
  select array_agg(s.name) into names from public.search_courts('central park') s;
  assert names[1] = 'Central Park Tennis Center', format('central park: %s', names);
  -- Typo in a court name.
  assert exists (select 1 from public.search_courts('mccaren') s where s.name = 'McCarren Park'), 'mccaren';
  -- "bubble" and "indoor" find indoor courts.
  select array_agg(s.name order by s.name) into names from public.search_courts('bubble') s;
  assert names = array['McCarren Tennis Center', 'Queensboro Oval', 'Sutton East Tennis'], format('bubble: %s', names);

  -- Season and place columns; distance only with a point, from the rounded point.
  select * into r from public.search_courts('central park tennis', 40.7896, -73.9621) s limit 1;
  assert r.season_open_md = 407 and r.season_close_md = 1118 and r.place_name is null
    and r.distance_m between 30 and 60,
    format('columns: %s', r);

  -- Hidden rows never come back from any query (Rule 1, Rule 4).
  select count(*) into n from (
    select s.id from public.search_courts('grass') s
    union all select s.id from public.search_courts('manhattan') s
    union all select s.id from public.search_courts('upper west side') s
  ) x where x.id in ('d0000000-0000-0000-0000-000000000021', 'd0000000-0000-0000-0000-000000000022',
                     'd0000000-0000-0000-0000-000000000023', 'd0000000-0000-0000-0000-000000000024');
  assert n = 0, 'a hidden court came back from search';

  -- Nonsense finds nothing; short and long queries find nothing.
  assert not exists (select 1 from public.search_courts('zzzz qqqq')), 'nonsense matched';
  assert not exists (select 1 from public.search_courts('p')), 'one letter searched';
  assert not exists (select 1 from public.search_courts(repeat('a', 61))), 'long query searched';
end $$;

reset role;
set local role authenticated;
do $$
begin
  assert (select count(*) from public.neighborhoods) = 267, 'authenticated cannot read neighborhoods';
  assert exists (select 1 from public.find_courts(40.7812, -73.9665)), 'authenticated cannot call find_courts';
end $$;

reset role;
\echo 'discovery_search_test: all assertions passed'
rollback;
