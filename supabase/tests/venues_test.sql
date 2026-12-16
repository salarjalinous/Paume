-- Venues (supabase/migrations/20261224100000_venues.sql): linking twin rows, venue RLS,
-- court_venues, venue_summary and the venue on check-in candidates.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- Fixtures far from every other test's courts. Distances are approximate: 0.00001 deg of
-- latitude is about 1.1 m.
insert into public.courts (id, name, location, court_count, surfaces, indoor, access, status, review_status, source_name, source_id, source_license, season_open_md, season_close_md, borough, source_record) values
  -- A Parks site and the bubble 3 m away: linked by distance.
  ('e1000000-0000-0000-0000-000000000001', 'McCarren Park', 'SRID=4326;POINT(-73.6000 40.6000)', 7, '{hard}', false, 'permit', 'open', 'approved', 'nyc_parks', 'B058:1', 'NYC Open Data terms of use', 407, 1118, 'Brooklyn', null),
  ('e1000000-0000-0000-0000-000000000002', 'McCarren Tennis Center', 'SRID=4326;POINT(-73.6000 40.60003)', 6, '{hard}', true, 'pay_and_play', 'open', 'approved', 'paume_curated', 'mccarren-tennis-center', 'ODbL-1.0', 1015, 427, 'Brooklyn', '{"parks_site": "McCarren Park"}'),
  -- A Parks site and a curated bubble 79 m away that names it as its Parks site.
  ('e1000000-0000-0000-0000-000000000003', 'Queensboro Oval', 'SRID=4326;POINT(-73.6000 40.6100)', 6, '{hard}', false, 'permit', 'open', 'approved', 'nyc_parks', 'M070:1', 'NYC Open Data terms of use', 407, 1118, 'Manhattan', null),
  ('e1000000-0000-0000-0000-000000000004', 'Sutton East Tennis Club', 'SRID=4326;POINT(-73.6000 40.61071)', 8, '{clay}', true, 'pay_and_play', 'open', 'approved', 'paume_curated', 'sutton-east-tennis', 'facts', 1101, 331, 'Manhattan', '{"parks_site": "Queensboro Oval"}'),
  -- Same distinctive name word ("alley"), 200 m apart.
  ('e1000000-0000-0000-0000-000000000005', 'Alley Athletic Playground', 'SRID=4326;POINT(-73.6000 40.6200)', 16, '{hard}', false, 'permit', 'open', 'approved', 'nyc_parks', 'Q001A:1', 'NYC Open Data terms of use', 407, 1118, 'Queens', null),
  ('e1000000-0000-0000-0000-000000000006', 'Alley Pond Tennis Center', 'SRID=4326;POINT(-73.6000 40.6218)', 7, '{hard}', true, 'pay_and_play', 'open', 'approved', 'paume_curated', 'alley-pond-tennis-center', 'facts', 1101, 331, 'Queens', null),
  -- Not the same place: 150 m away with no shared name word.
  ('e1000000-0000-0000-0000-000000000007', 'Greenpoint Racquet Club', 'SRID=4326;POINT(-73.6000 40.60135)', 4, '{hard}', true, 'members', 'open', 'approved', 'paume_curated', 'greenpoint', 'facts', null, null, 'Brooklyn', null),
  -- Hidden rows are never linked (Rule 1): a private court and a rejected OSM duplicate.
  ('e1000000-0000-0000-0000-000000000008', 'Queensboro Oval residents court', 'SRID=4326;POINT(-73.6000 40.61005)', 1, '{hard}', false, 'private', 'open', 'approved', 'osm', 'w8', 'ODbL-1.0', null, null, 'Manhattan', null),
  ('e1000000-0000-0000-0000-000000000009', 'Tennis courts', 'SRID=4326;POINT(-73.6000 40.60001)', 2, '{unknown}', null, 'unknown', 'unknown', 'rejected', 'osm', 'w9', 'ODbL-1.0', null, null, null, null),
  -- Shares a name word with McCarren but is 400 m away.
  ('e1000000-0000-0000-0000-000000000010', 'McCarren Annex', 'SRID=4326;POINT(-73.6000 40.60360)', 2, '{hard}', false, 'public', 'open', 'approved', 'osm', 'w10', 'ODbL-1.0', null, null, 'Brooklyn', null),
  -- On its own.
  ('e1000000-0000-0000-0000-000000000011', 'Lone courts', 'SRID=4326;POINT(-73.6500 40.6500)', 2, '{hard}', false, 'public', 'open', 'approved', 'osm', 'w11', 'ODbL-1.0', null, null, 'Queens', null);

-- Name words ----------------------------------------------------------------------------
do $$
begin
  assert public.venue_name_words('Randall''s Island Park') = array['island', 'randalls'],
    format('words: %s', public.venue_name_words('Randall''s Island Park'));
  assert public.venue_name_words('McCarren Tennis Center') = array['mccarren'], 'generic words dropped';
  assert public.venue_name_words('Tennis courts') = '{}', 'only generic words';
end $$;

-- Linking ------------------------------------------------------------------------------
do $$
declare
  res jsonb;
  mc uuid; qo uuid; al uuid;
begin
  res := public.link_venues();
  assert res ->> 'venues' = '3' and res ->> 'linked_courts' = '6' and res ->> 'created' = '3',
    format('first link: %s', res);

  select venue_id into mc from public.courts where id = 'e1000000-0000-0000-0000-000000000001';
  select venue_id into qo from public.courts where id = 'e1000000-0000-0000-0000-000000000003';
  select venue_id into al from public.courts where id = 'e1000000-0000-0000-0000-000000000005';
  assert mc is not null and qo is not null and al is not null, 'twin sites linked';
  assert (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000002') = mc, 'bubble 3 m away';
  assert (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000004') = qo, 'parks_site link';
  assert (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000006') = al, 'name word link';
  assert (select count(distinct v) from unnest(array[mc, qo, al]) v) = 3, 'three different venues';
  assert (select count(*) from public.courts
          where id in ('e1000000-0000-0000-0000-000000000007', 'e1000000-0000-0000-0000-000000000008',
                       'e1000000-0000-0000-0000-000000000009', 'e1000000-0000-0000-0000-000000000010',
                       'e1000000-0000-0000-0000-000000000011')
            and venue_id is not null) = 0, 'unrelated, hidden, far and lone rows stay unlinked';

  -- Named after the operator's row, with its borough.
  assert (select name from public.venues where id = mc) = 'McCarren Tennis Center', 'venue name';
  assert (select borough from public.venues where id = qo) = 'Manhattan', 'venue borough';
  assert extensions.st_dwithin((select centroid from public.venues where id = mc), 'SRID=4326;POINT(-73.6000 40.600015)'::extensions.geography, 2),
    'centroid between the two rows';

  -- Idempotent.
  res := public.link_venues();
  assert res ->> 'venues' = '3' and res ->> 'linked_courts' = '6' and res ->> 'created' = '0', format('second link: %s', res);

  -- A person's link is kept: the lone court put by hand into the Alley venue stays there.
  update public.courts set venue_id = al where id = 'e1000000-0000-0000-0000-000000000011';
  res := public.link_venues();
  assert (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000011') = al, 'manual link undone';
  update public.courts set venue_id = null where id = 'e1000000-0000-0000-0000-000000000011';

  -- A row that becomes private loses its link (Rule 1); a venue left empty is deleted.
  update public.courts set access = 'private' where id = 'e1000000-0000-0000-0000-000000000006';
  res := public.link_venues();
  assert (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000006') is null, 'private row kept its venue';
  assert res ->> 'unlinked' = '1', format('unlinked: %s', res);
  update public.courts set access = 'pay_and_play', venue_id = al where id = 'e1000000-0000-0000-0000-000000000006';
end $$;

-- Grants -------------------------------------------------------------------------------
do $$
declare p pg_proc;
begin
  assert not has_function_privilege('anon', 'public.link_venues()', 'execute')
    and not has_function_privilege('authenticated', 'public.link_venues()', 'execute'), 'clients can link venues';
  assert not has_function_privilege('anon', 'public.checkin_candidates(double precision, double precision, double precision)', 'execute')
    and not has_function_privilege('authenticated', 'public.checkin_candidates(double precision, double precision, double precision)', 'execute'),
    'clients can call checkin_candidates';
  select * into p from pg_proc where oid = 'public.court_venues(uuid[])'::regprocedure;
  assert not p.prosecdef, 'court_venues must be security invoker, so RLS applies';
  assert has_function_privilege('anon', p.oid, 'execute'), 'anon cannot call court_venues';
  assert not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0), 'court_venues granted to public';
  assert not has_table_privilege('anon', 'public.venues', 'insert, update, delete')
    and not has_table_privilege('authenticated', 'public.venues', 'insert, update, delete'), 'clients can write venues';
  assert has_column_privilege('anon', 'public.courts', 'venue_id', 'select'), 'anon cannot read courts.venue_id';
  assert (select relrowsecurity from pg_class where oid = 'public.venues'::regclass), 'venues RLS off';
end $$;

-- What clients see ---------------------------------------------------------------------
set local role anon;
do $$
declare n integer; r record; names text[];
begin
  select count(*) into n from public.venues;
  assert n = 3, format('anon sees %s venues', n);

  select array_agg(c.name order by c.name) into names
    from public.court_venues(array['e1000000-0000-0000-0000-000000000001']::uuid[]) c;
  assert names = array['McCarren Park', 'McCarren Tennis Center'], format('court_venues: %s', names);
  select * into r from public.court_venues(array['e1000000-0000-0000-0000-000000000002']::uuid[]) c
    where c.id = 'e1000000-0000-0000-0000-000000000001';
  assert r.venue_name = 'McCarren Tennis Center' and r.season_open_md = 407 and r.season_close_md = 1118, 'sibling row fields';
  assert r.in_season = public.court_in_season(407::smallint, 1118::smallint, (now() at time zone 'America/New_York')::date), 'in_season';

  -- No venue, nothing back. Hidden rows never come back.
  assert not exists (select 1 from public.court_venues(array['e1000000-0000-0000-0000-000000000011']::uuid[])), 'lone court';
  assert not exists (select 1 from public.court_venues(array['e1000000-0000-0000-0000-000000000008']::uuid[])), 'private court';
  select array_agg(c.name order by c.name) into names
    from public.court_venues(array['e1000000-0000-0000-0000-000000000003']::uuid[]) c;
  assert names = array['Queensboro Oval', 'Sutton East Tennis Club'], format('private sibling leaked: %s', names);
end $$;
reset role;

-- A venue whose rows are all hidden is hidden too.
update public.courts set opted_out = true where id in ('e1000000-0000-0000-0000-000000000005', 'e1000000-0000-0000-0000-000000000006');
set local role anon;
do $$
declare n integer;
begin
  select count(*) into n from public.venues;
  assert n = 2, format('anon sees %s venues after the Alley rows opted out', n);
  assert public.venue_summary((select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000001')) is not null,
    'visible venue summary';
end $$;
reset role;
do $$
begin
  assert public.venue_summary((select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000005')) is null,
    'summary of a hidden venue';
end $$;

-- venue_summary: counts and recency across the rows (Rule 2) -----------------------------
insert into auth.users (id, created_at) values
  ('e0000000-0000-0000-0000-000000000001', now() - interval '90 days'),
  ('e0000000-0000-0000-0000-000000000002', now() - interval '90 days'),
  ('e0000000-0000-0000-0000-000000000003', now() - interval '90 days');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('e2000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', now() - interval '3 days', current_date - 3, 'verified', 0.9),
  ('e2000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001', now() - interval '2 days', current_date - 2, 'verified', 0.9),
  ('e2000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000002', now() - interval '1 day', current_date - 1, 'verified', 0.9);
insert into public.court_ratings (user_id, court_id, checkin_id, meters, created_at) values
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', '{"surface": 4}', now() - interval '3 days'),
  ('e0000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000002', '{"surface": 3}', now() - interval '2 days'),
  ('e0000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000003', '{"surface": 5}', now() - interval '1 day');
insert into public.court_scores (court_id, score, players, comparisons) values
  ('e1000000-0000-0000-0000-000000000001', 6.0, 4, 10),
  ('e1000000-0000-0000-0000-000000000002', 7.5, 12, 30);

set local role anon;
do $$
declare s jsonb; c jsonb;
begin
  s := public.venue_summary((select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000001'));
  -- Neither row has 3 ratings, the venue does.
  c := public.court_summary('e1000000-0000-0000-0000-000000000001');
  assert c -> 'meters' = '[]'::jsonb, format('court summary meters: %s', c);
  assert (s ->> 'ratings')::int = 3, format('venue ratings: %s', s);
  assert s -> 'meters' = '[{"id": "surface", "n": 3, "mean": 4.0}]'::jsonb, format('venue meters: %s', s -> 'meters');
  assert s ->> 'last_rated_on' is not null, 'recency shown from 3 ratings';
  -- The score of the row with the most players, from 10 players.
  assert (s ->> 'score')::numeric = 7.5 and (s ->> 'score_players')::int = 12, format('venue score: %s', s);
  assert (s ->> 'courts')::int = 2, 'visible rows counted';
end $$;
reset role;

-- Check-in candidates carry the venue (service role only) --------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in select * from public.checkin_candidates(40.60001, -73.6000, 10) loop
    n := n + 1;
    assert r.venue_id = (select venue_id from public.courts where id = 'e1000000-0000-0000-0000-000000000001'),
      format('candidate %s venue %s', r.court_name, r.venue_id);
  end loop;
  assert n = 2, format('%s candidates at McCarren', n);
end $$;

\echo 'venues_test: all assertions passed'
rollback;
