-- Ratings count players, not ratings (20261229100000_ratings_count_players.sql): a meter's
-- "from N players" is N different players, each counted once with their latest answer, and
-- 3 ratings from fewer than 3 players never show a meter (Rules 2 and 3).
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at)
  select format('f6000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 3) i;

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('f6a00000-0000-0000-0000-000000000001', 'Count court', 'SRID=4326;POINT(-73.9500 40.7000)', 'public', 'open', 'approved', 't', 'f6a1', 'test');

-- Player 1 and 2 rate once (surface 4, wait none). Player 3 rates three times, 10 days
-- apart: surface 1, 1, then 5, and the wait answer changes from over 45 minutes to walked on.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('f6b00000-0000-0000-0000-0000000000%s%s', u, n)::uuid,
    format('f6000000-0000-0000-0000-0000000000%s', lpad(u::text, 2, '0'))::uuid,
    'f6a00000-0000-0000-0000-000000000001', now() - ((3 + 10 * (3 - n)) * interval '1 day'),
    current_date - (3 + 10 * (3 - n)), 'verified', 0.9
  from (values (1, 3), (2, 3), (3, 1), (3, 2), (3, 3)) v(u, n);
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status, created_at)
  select format('f6000000-0000-0000-0000-0000000000%s', lpad(u::text, 2, '0'))::uuid, 'f6a00000-0000-0000-0000-000000000001',
    format('f6b00000-0000-0000-0000-0000000000%s%s', u, n)::uuid, m::jsonb, 'counted',
    now() - ((3 + 10 * (3 - n)) * interval '1 day')
  from (values
    (1, 3, '{"surface": 4, "wait": "walked_on"}'),
    (2, 3, '{"surface": 4, "wait": "walked_on"}'),
    (3, 1, '{"surface": 1, "wait": "over_45"}'),
    (3, 2, '{"surface": 1, "wait": "over_45"}'),
    (3, 3, '{"surface": 5, "wait": "walked_on"}')) v(u, n, m);

set local role anon;
do $$
declare s jsonb; t jsonb;
begin
  s := public.court_summary('f6a00000-0000-0000-0000-000000000001');
  -- 5 ratings in all, but the meter is from 3 players: 4, 4 and player 3's latest 5.
  assert (s ->> 'ratings')::int = 5, format('ratings: %s', s ->> 'ratings');
  assert s -> 'meters' = '[{"id": "surface", "mean": 4.3, "n": 3}]'::jsonb, format('meters: %s', s -> 'meters');
  assert s -> 'wait' = '{"walked_on": 3, "n": 3}'::jsonb, format('wait: %s', s -> 'wait');
  t := public.court_rating_trust('f6a00000-0000-0000-0000-000000000001');
  assert t -> 'distribution' = '[{"id": "surface", "n": 3, "counts": [0, 0, 0, 2, 1]}]'::jsonb,
    format('distribution: %s', t -> 'distribution');
end $$;
reset role;

-- Without player 2, there are 4 ratings from 2 players: no meter, no wait, no spread.
delete from public.court_ratings where user_id = 'f6000000-0000-0000-0000-000000000002';
set local role anon;
do $$
declare s jsonb;
begin
  s := public.court_summary('f6a00000-0000-0000-0000-000000000001');
  assert (s ->> 'ratings')::int = 4, 'ratings without player 2';
  assert s -> 'meters' = '[]'::jsonb, format('one player''s three ratings made a meter: %s', s -> 'meters');
  assert s -> 'wait' = 'null'::jsonb, format('wait from two players: %s', s -> 'wait');
  assert public.court_rating_trust('f6a00000-0000-0000-0000-000000000001') -> 'distribution' = '[]'::jsonb, 'spread from two players';
end $$;
reset role;

rollback;
