-- search_courts: the map's search box finds public courts anywhere in the catalog and
-- never private, removed, rejected or opted-out ones (Rule 1, Rule 4).
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, access, status, review_status, source_name, source_id, source_license, opted_out, borough, address) values
  ('c0000000-0000-0000-0000-000000000001', 'Central Park Tennis Center', 'SRID=4326;POINT(-73.9621 40.7896)', 26, '{clay}', 'permit', 'open', 'approved', 't', 's1', 'test', false, 'Manhattan', '93rd St and West Dr'),
  ('c0000000-0000-0000-0000-000000000002', 'McCarren Park Tennis', 'SRID=4326;POINT(-73.9510 40.7204)', 7, '{hard}', 'public', 'open', 'approved', 't', 's2', 'test', false, 'Brooklyn', null),
  ('c0000000-0000-0000-0000-000000000003', 'Park Slope private court', 'SRID=4326;POINT(-73.9800 40.6700)', 1, '{hard}', 'private', 'open', 'approved', 't', 's3', 'test', false, 'Brooklyn', null),
  ('c0000000-0000-0000-0000-000000000004', 'Opted-out Park club', 'SRID=4326;POINT(-73.9700 40.7600)', 4, '{hard}', 'members', 'open', 'approved', 't', 's4', 'test', true, 'Manhattan', null),
  ('c0000000-0000-0000-0000-000000000005', 'Removed Park courts', 'SRID=4326;POINT(-73.9600 40.7880)', 2, '{hard}', 'public', 'removed', 'approved', 't', 's5', 'test', false, 'Manhattan', null),
  ('c0000000-0000-0000-0000-000000000006', 'Rejected Park import', 'SRID=4326;POINT(-73.9610 40.7885)', 2, '{hard}', 'public', 'open', 'rejected', 't', 's6', 'test', false, 'Manhattan', null),
  ('c0000000-0000-0000-0000-000000000007', 'Riverside Park 96th St', 'SRID=4326;POINT(-73.9760 40.7960)', 10, '{clay}', 'permit', 'open', 'needs_review', 't', 's7', 'ODbL-1.0', false, 'Manhattan', null),
  ('c0000000-0000-0000-0000-000000000008', '100% Court_Club', 'SRID=4326;POINT(-73.9000 40.7000)', 2, '{hard}', 'pay_and_play', 'open', 'approved', 't', 's8', 'test', false, 'Queens', null);

do $$
declare p pg_proc;
begin
  select * into p from pg_proc where oid = 'public.search_courts(text, double precision, double precision)'::regprocedure;
  assert not p.prosecdef, 'search_courts must be security invoker, so courts RLS applies';
  assert p.provolatile = 's', 'search_courts must be stable';
  assert exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""'),
    format('search_courts search_path not pinned: %s', p.proconfig);
  assert has_function_privilege('anon', p.oid, 'execute'), 'anon cannot call search_courts';
  assert has_function_privilege('authenticated', p.oid, 'execute'), 'authenticated cannot call search_courts';
  assert not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0),
    'search_courts is still granted to public';
end $$;

set local role anon;
do $$
declare names text[]; r record;
begin
  -- "park" matches seven names; only the public ones come back (Rule 1, Rule 4).
  select array_agg(s.name order by s.name) into names from public.search_courts('park') s;
  assert names = array['Central Park Tennis Center', 'McCarren Park Tennis', 'Riverside Park 96th St'],
    format('search park returned: %s', names);

  -- Every word must appear, in any order, any case, across name, borough and address.
  select array_agg(s.name) into names from public.search_courts('  TENNIS   manhattan ') s;
  assert names = array['Central Park Tennis Center'], format('two words returned: %s', names);
  select array_agg(s.name) into names from public.search_courts('93rd') s;
  assert names = array['Central Park Tennis Center'], format('address search returned: %s', names);

  -- Names that start with the query come first; then nearest to the point.
  select array_agg(s.name) into names from public.search_courts('park', 40.72, -73.95) s;
  assert names[1] = 'McCarren Park Tennis', format('nearest not first: %s', names);
  select array_agg(s.name) into names from public.search_courts('riv', 40.72, -73.95) s;
  assert names = array['Riverside Park 96th St'], format('prefix search returned: %s', names);

  -- Distance only with a point; same columns as nearby_courts, OSM license intact.
  select * into r from public.search_courts('riverside');
  assert r.distance_m is null and r.source_license = 'ODbL-1.0', format('row without point: %s', r);
  select * into r from public.search_courts('riverside', 40.7960, -73.9760);
  assert r.distance_m < 1, format('distance wrong: %s', r);
  assert abs(r.latitude - 40.7960) < 1e-9 and abs(r.longitude - (-73.9760)) < 1e-9, format('location wrong: %s', r);

  -- % and _ are literal characters, not wildcards.
  assert (select count(*) from public.search_courts('100%')) = 1, '% not literal';
  assert not exists (select 1 from public.search_courts('%%')), '%% matched everything';
  assert not exists (select 1 from public.search_courts('__')), '__ matched everything';

  -- Too short, too long, null, blank: nothing.
  assert not exists (select 1 from public.search_courts('p')), 'one letter searched';
  assert not exists (select 1 from public.search_courts(repeat('a', 61))), 'long query searched';
  assert not exists (select 1 from public.search_courts(null)), 'null searched';
  assert not exists (select 1 from public.search_courts('     ')), 'blank searched';
end $$;

reset role;
\echo 'search_courts_test: all assertions passed'
rollback;
