-- Ratings v2 (20261225000000_ratings_v2.sql): the meters allowed per venue type and access,
-- the members "paid" answer, surface attribution at a multi-surface venue, the lead time
-- aggregate threshold, the caller's own rating and entries, venue_summary's new flag, and
-- venue-aware points.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at)
  select format('b0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 20) i;

insert into public.venues (id, name, borough, centroid) values
  ('b9000000-0000-0000-0000-000000000001', 'Riverbank', 'Manhattan', 'SRID=4326;POINT(-73.9600 40.8000)'),
  ('b9000000-0000-0000-0000-000000000002', 'Points Park', 'Queens', 'SRID=4326;POINT(-73.8500 40.7500)');

-- b1..01 to 07: one row of each type. 11 and 12: a venue with outdoor hard courts and a clay
-- bubble. 21 and 22: a venue for the points rules (both rows open year round). 31 and 32: two
-- unrelated courts.
insert into public.courts (id, name, location, access, status, review_status, lit, indoor, surfaces,
    season_open_md, season_close_md, venue_id, source_name, source_id, source_license) values
  ('b1000000-0000-0000-0000-000000000001', 'Free park', 'SRID=4326;POINT(-73.9900 40.7000)', 'public', 'open', 'approved', false, false, '{hard}', null, null, null, 't', 'v1', 'test'),
  ('b1000000-0000-0000-0000-000000000002', 'Permit park', 'SRID=4326;POINT(-73.9800 40.7000)', 'permit', 'open', 'approved', true, false, '{hard}', 407, 1124, null, 't', 'v2', 'test'),
  ('b1000000-0000-0000-0000-000000000003', 'Pay hall', 'SRID=4326;POINT(-73.9700 40.7000)', 'pay_and_play', 'open', 'approved', true, true, '{hard}', null, null, null, 't', 'v3', 'test'),
  ('b1000000-0000-0000-0000-000000000004', 'Pay bubble', 'SRID=4326;POINT(-73.9600 40.7000)', 'pay_and_play', 'open', 'approved', true, true, '{hard}', 1101, 331, null, 't', 'v4', 'test'),
  ('b1000000-0000-0000-0000-000000000005', 'Members club', 'SRID=4326;POINT(-73.9500 40.7000)', 'members', 'open', 'approved', true, false, '{clay}', null, null, null, 't', 'v5', 'test'),
  ('b1000000-0000-0000-0000-000000000006', 'School yard', 'SRID=4326;POINT(-73.9400 40.7000)', 'school', 'open', 'approved', null, false, '{hard}', null, null, null, 't', 'v6', 'test'),
  ('b1000000-0000-0000-0000-000000000007', 'Two surface club', 'SRID=4326;POINT(-73.9300 40.7000)', 'pay_and_play', 'open', 'approved', false, false, '{hard,clay}', null, null, null, 't', 'v7', 'test'),
  ('b1000000-0000-0000-0000-000000000011', 'Riverbank outdoor', 'SRID=4326;POINT(-73.9600 40.8000)', 'permit', 'open', 'approved', true, false, '{hard}', 407, 1124, 'b9000000-0000-0000-0000-000000000001', 't', 'v11', 'test'),
  ('b1000000-0000-0000-0000-000000000012', 'Riverbank bubble', 'SRID=4326;POINT(-73.9601 40.8001)', 'pay_and_play', 'open', 'approved', true, true, '{clay}', 1101, 331, 'b9000000-0000-0000-0000-000000000001', 't', 'v12', 'test'),
  ('b1000000-0000-0000-0000-000000000021', 'Points Park outdoor', 'SRID=4326;POINT(-73.8500 40.7500)', 'public', 'open', 'approved', false, false, '{hard}', null, null, 'b9000000-0000-0000-0000-000000000002', 't', 'v21', 'test'),
  ('b1000000-0000-0000-0000-000000000022', 'Points Park bubble', 'SRID=4326;POINT(-73.8501 40.7501)', 'pay_and_play', 'open', 'approved', true, true, '{hard}', null, null, 'b9000000-0000-0000-0000-000000000002', 't', 'v22', 'test'),
  ('b1000000-0000-0000-0000-000000000031', 'Lone courts A', 'SRID=4326;POINT(-73.9000 40.7200)', 'public', 'open', 'approved', false, false, '{hard}', null, null, null, 't', 'v31', 'test'),
  ('b1000000-0000-0000-0000-000000000032', 'Lone courts B', 'SRID=4326;POINT(-73.9100 40.7300)', 'public', 'open', 'approved', false, false, '{hard}', null, null, null, 't', 'v32', 'test');

-- Allowed meters per type ----------------------------------------------------------------
create function pg_temp.allowed(p_id text, p_paid boolean default null) returns text
language sql as $$
  select array_to_string(public.rating_meters_allowed(c, p_paid), ',') from public.courts c where c.id = p_id::uuid
$$;
do $$ begin
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000001') = 'wait,surface,nets_lines,cleanliness,amenities,wind,shade',
    format('free outdoor: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000001'));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000002')
    = 'wait,surface,nets_lines,cleanliness,amenities,lighting,wind,shade,booking,value,lead_time',
    format('permit outdoor: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000002'));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000003')
    = 'surface,nets_lines,cleanliness,amenities,lighting,booking,value,lead_time',
    format('indoor pay and play: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000003'));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000004')
    = 'surface,nets_lines,cleanliness,amenities,lighting,air,temperature,booking,value,lead_time',
    format('bubble: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000004'));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000005')
    = 'surface,nets_lines,cleanliness,amenities,lighting,wind,shade,paid',
    format('members club, guest: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000005'));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000005', true)
    = 'surface,nets_lines,cleanliness,amenities,lighting,wind,shade,booking,value,lead_time,paid',
    format('members club, paid: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000005', true));
  assert pg_temp.allowed('b1000000-0000-0000-0000-000000000006') = 'wait,surface,nets_lines,cleanliness,amenities,wind,shade',
    format('school: %s', pg_temp.allowed('b1000000-0000-0000-0000-000000000006'));
  -- Surfaces to choose from: the venue's known surfaces, or the row's own.
  assert (select public.rating_surface_choices(c) from public.courts c where c.id = 'b1000000-0000-0000-0000-000000000011')
    = '{hard,clay}', 'venue surfaces';
  assert (select public.rating_surface_choices(c) from public.courts c where c.id = 'b1000000-0000-0000-0000-000000000007')
    = '{hard,clay}', 'two-surface row';
  assert (select public.rating_surface_choices(c) from public.courts c where c.id = 'b1000000-0000-0000-0000-000000000001')
    = '{hard}', 'one surface';
end $$;

-- rate_court keeps only what applies ----------------------------------------------------
-- Player 01 checks in once at each court, an hour ago.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('b2000000-0000-0000-0000-0000000000%s', right(c.id::text, 2))::uuid,
    'b0000000-0000-0000-0000-000000000001', c.id, now() - interval '1 hour',
    (now() at time zone 'America/New_York')::date, 'verified', 0.9
  from public.courts c where c.id::text like 'b1000000-%' and right(c.id::text, 2) in ('01', '03', '04', '05', '06', '07', '11', '12');
-- Player 02 at the members club and the bubble; player 03 at the bubble.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('b2000000-0000-0000-0000-000000000105', 'b0000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000005',
    now() - interval '1 hour', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('b2000000-0000-0000-0000-000000000112', 'b0000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000012',
    now() - interval '1 hour', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('b2000000-0000-0000-0000-000000000212', 'b0000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000012',
    now() - interval '1 hour', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  -- Player 03, three days ago at the outdoor row: rankable, too old to rate.
  ('b2000000-0000-0000-0000-000000000211', 'b0000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000011',
    now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9);

set local role authenticated;
set local request.jwt.claims = '{"sub": "b0000000-0000-0000-0000-000000000001"}';
do $$
declare rid uuid; m jsonb; f jsonb; s jsonb;
begin
  -- The rate screen's form: kind, access, lights, and surfaces only at a multi-surface venue.
  f := public.rating_form('b2000000-0000-0000-0000-000000000004');
  assert f = '{"court_id": "b1000000-0000-0000-0000-000000000004", "kind": "bubble", "access": "pay_and_play", "lit": true, "surfaces": []}'::jsonb,
    format('bubble form: %s', f);
  f := public.rating_form('b2000000-0000-0000-0000-000000000011');
  assert f ->> 'kind' = 'outdoor' and f -> 'surfaces' = '["hard", "clay"]'::jsonb, format('venue form: %s', f);
  assert public.rating_form('b2000000-0000-0000-0000-000000000105') is null, 'form for another player''s check-in';

  -- Free outdoor courts: no value, booking or lead time; wait, nets and wind stay.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000001',
    '{"wait": "under_15", "nets_lines": 2, "wind": 3, "value": 5, "booking": 4, "lead_time": "same_day", "air": 2}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"wait": "under_15", "nets_lines": 2, "wind": 3}'::jsonb, format('free court meters: %s', m);

  -- Indoor pay and play: no wait (you book), no wind; value and lead time stay.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000003',
    '{"wait": "over_45", "wind": 1, "value": 4, "lead_time": "1_2_days", "temperature": 2}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"value": 4, "lead_time": "1_2_days"}'::jsonb, format('indoor meters: %s', m);

  -- Bubble: air and temperature, no wind or shade.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000004',
    '{"air": 2, "temperature": 1, "shade": 3, "surface": 4}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"air": 2, "temperature": 1, "surface": 4}'::jsonb, format('bubble meters: %s', m);

  -- Members club, guest who did not pay: no booking, value or lead time.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000005',
    '{"paid": false, "booking": 2, "value": 1, "lead_time": "over_week", "surface": 5}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"paid": false, "surface": 5}'::jsonb, format('members guest meters: %s', m);

  -- "Paid" or "which surface" alone is nothing to save.
  begin perform public.rate_court('b2000000-0000-0000-0000-000000000007', '{"surface_played": "clay"}');
    raise exception 'saved only a surface choice'; exception when invalid_parameter_value then null; end;
  -- A surface the venue does not have is refused, not trimmed.
  begin perform public.rate_court('b2000000-0000-0000-0000-000000000007', '{"surface_played": "grass", "surface": 3}');
    raise exception 'accepted a surface the venue does not have'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('b2000000-0000-0000-0000-000000000007', '{"surface_played": "lava", "surface": 3}');
    raise exception 'accepted an unknown surface'; exception when invalid_parameter_value then null; end;
  -- One row with two surfaces: the surface stays on that row.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000007', '{"surface_played": "clay", "surface": 3}');
  assert (select surface_court_id from public.court_ratings where id = rid) = 'b1000000-0000-0000-0000-000000000007',
    'two-surface row attribution';

  -- Venue with outdoor hard and a clay bubble: checked in at the outdoor row (the pin), played
  -- on clay. The surface meter goes to the bubble row; the rest stays on the outdoor row.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000011', '{"surface_played": "clay", "surface": 2, "nets_lines": 4}');
  assert (select surface_court_id from public.court_ratings where id = rid) = 'b1000000-0000-0000-0000-000000000012',
    'surface attributed to the clay row';
  -- Players read their own attribution.
  assert (select surface_court_id from public.court_ratings where id = rid) is not null, 'own attribution unreadable';

  -- A single-surface court: a surface choice is dropped, the rating saved on the row.
  rid := public.rate_court('b2000000-0000-0000-0000-000000000006', '{"surface_played": "hard", "surface": 3}');
  assert (select meters = '{"surface": 3}'::jsonb and surface_court_id is null from public.court_ratings where id = rid),
    'surface choice kept at a single-surface court';

  -- Members club, paid: booking, value and lead time count (player 02).
  perform set_config('request.jwt.claims', '{"sub": "b0000000-0000-0000-0000-000000000002"}', true);
  rid := public.rate_court('b2000000-0000-0000-0000-000000000105', '{"paid": true, "booking": 2, "lead_time": "3_7_days"}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"paid": true, "booking": 2, "lead_time": "3_7_days"}'::jsonb, format('members paid meters: %s', m);
end $$;

-- The caller's own side of the court page ------------------------------------------------
do $$
declare r jsonb;
begin
  -- Player 02 at the venue: has rated nothing there, can rate the bubble check-in, can rank it.
  r := public.my_court_rating('b1000000-0000-0000-0000-000000000011');
  assert r -> 'rating' = 'null'::jsonb, format('player 02 sees a rating: %s', r);
  assert r -> 'rate' ->> 'checkin_id' = 'b2000000-0000-0000-0000-000000000112'
    and r -> 'rate' ->> 'court_id' = 'b1000000-0000-0000-0000-000000000012', format('rate entry: %s', r);
  assert r ->> 'rank_court_id' = 'b1000000-0000-0000-0000-000000000012', format('rank entry: %s', r);
  -- At the members club: rated already, so the rating shows and the rate entry is gone.
  r := public.my_court_rating('b1000000-0000-0000-0000-000000000005');
  assert r -> 'rating' -> 'meters' = '{"paid": true, "booking": 2, "lead_time": "3_7_days"}'::jsonb
    and r -> 'rate' = 'null'::jsonb and r ->> 'rank_court_id' = 'b1000000-0000-0000-0000-000000000005',
    format('members club side: %s', r);
  -- Nowhere played: nothing.
  r := public.my_court_rating('b1000000-0000-0000-0000-000000000001');
  assert r = '{"rate": null, "rating": null, "rank_court_id": null}'::jsonb, format('unplayed court: %s', r);
  -- A private or missing court: null.
  assert public.my_court_rating('b1000000-0000-0000-0000-000000000099') is null, 'missing court';
end $$;

set local request.jwt.claims = '{"sub": "b0000000-0000-0000-0000-000000000001"}';
do $$
declare r jsonb;
begin
  -- Player 01 rated the outdoor row: the venue page shows it, private to them.
  r := public.my_court_rating('b1000000-0000-0000-0000-000000000012');
  assert r -> 'rating' ->> 'court_id' = 'b1000000-0000-0000-0000-000000000011'
    and r -> 'rating' -> 'meters' = '{"surface_played": "clay", "surface": 2, "nets_lines": 4}'::jsonb
    and r -> 'rating' ->> 'rated_on' = ((now() at time zone 'America/New_York')::date)::text, format('own rating: %s', r);
  -- The bubble check-in is still unrated and rateable.
  assert r -> 'rate' ->> 'checkin_id' = 'b2000000-0000-0000-0000-000000000012', format('rate the sibling: %s', r);
  -- The court page's own rank entry prefers the page's court.
  assert r ->> 'rank_court_id' = 'b1000000-0000-0000-0000-000000000012', format('rank prefers this court: %s', r);
end $$;

-- Player 03: a check-in three days old can be ranked, not rated.
set local request.jwt.claims = '{"sub": "b0000000-0000-0000-0000-000000000003"}';
do $$
declare r jsonb;
begin
  r := public.my_court_rating('b1000000-0000-0000-0000-000000000011');
  assert r ->> 'rank_court_id' = 'b1000000-0000-0000-0000-000000000011', format('rank old check-in: %s', r);
  assert r -> 'rate' ->> 'checkin_id' = 'b2000000-0000-0000-0000-000000000212', format('rate the fresh bubble one: %s', r);
end $$;

-- Signed out: no form, no own side.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform public.my_court_rating('b1000000-0000-0000-0000-000000000011'); raise exception 'anon called my_court_rating';
    exception when insufficient_privilege then null; end;
  begin perform public.rating_form('b2000000-0000-0000-0000-000000000011'); raise exception 'anon called rating_form';
    exception when insufficient_privilege then null; end;
  begin perform public.ratings_aggregate(array['b1000000-0000-0000-0000-000000000011'::uuid]);
    raise exception 'anon called ratings_aggregate'; exception when insufficient_privilege then null; end;
end $$;
set local role authenticated;
do $$ begin
  begin perform public.ratings_aggregate(array['b1000000-0000-0000-0000-000000000011'::uuid]);
    raise exception 'client called ratings_aggregate'; exception when insufficient_privilege then null; end;
  begin perform public.rating_meters_allowed(c, true) from public.courts c limit 1;
    raise exception 'client called rating_meters_allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Summaries: surface attribution, per-surface means, lead time threshold -----------------
-- Written directly (as the service) to set counts.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('b3000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    format('b0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    case when i <= 10 then 'b1000000-0000-0000-0000-000000000011' else 'b1000000-0000-0000-0000-000000000003' end::uuid,
    now() - interval '5 days', (now() at time zone 'America/New_York')::date - 5, 'verified', 0.9
  from generate_series(4, 13) i;
-- Players 04 to 06 at the outdoor row said they played the clay bubble (surface 4, 4, 5);
-- 07 and 08 rated the outdoor hard courts (surface 2, 3); 09 and 10 said hard (surface 3, 3).
insert into public.court_ratings (user_id, court_id, checkin_id, meters, surface_court_id, created_at)
  select format('b0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, 'b1000000-0000-0000-0000-000000000011',
    format('b3000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    case i
      when 4 then '{"surface_played": "clay", "surface": 4, "lead_time": "same_day"}'
      when 5 then '{"surface_played": "clay", "surface": 4, "lead_time": "same_day"}'
      when 6 then '{"surface_played": "clay", "surface": 5}'
      when 7 then '{"surface": 2}'
      when 8 then '{"surface": 3}'
      when 9 then '{"surface_played": "hard", "surface": 3}'
      else '{"surface_played": "hard", "surface": 3}'
    end::jsonb,
    case when i <= 6 then 'b1000000-0000-0000-0000-000000000012' when i >= 9 then 'b1000000-0000-0000-0000-000000000011' end::uuid,
    now() - interval '5 days'
  from generate_series(4, 10) i;
-- Indoor pay hall: two lead time answers from 11 and 12 (player 01's 1_2_days makes three).
insert into public.court_ratings (user_id, court_id, checkin_id, meters, created_at)
  select format('b0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, 'b1000000-0000-0000-0000-000000000003',
    format('b3000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    '{"lead_time": "1_2_days"}', now() - interval '5 days'
  from generate_series(11, 12) i;

set local role anon;
do $$
declare s jsonb;
begin
  -- Outdoor row: surface from 07, 08, 09, 10 and player 01's clay answer moved away
  -- (2, 3, 3, 3 = 2.8); nets from one rating only, not shown.
  s := public.court_summary('b1000000-0000-0000-0000-000000000011');
  assert s -> 'meters' = '[{"id": "surface", "mean": 2.8, "n": 4}]'::jsonb, format('outdoor meters: %s', s -> 'meters');
  assert (s ->> 'ratings')::int = 8, format('outdoor ratings: %s', s ->> 'ratings');
  -- Per-surface means from 3 answers: hard has 2 (09, 10), not shown.
  assert s -> 'surfaces' = '[]'::jsonb, format('outdoor surfaces: %s', s -> 'surfaces');
  -- Lead time: 2 answers, withheld.
  assert s -> 'lead_time' = 'null'::jsonb, format('two lead time answers shown: %s', s -> 'lead_time');

  -- Bubble row: the clay answers from 04, 05, 06 and player 01 (4, 4, 5, 2 = 3.8), though
  -- none of those ratings is the bubble's own.
  s := public.court_summary('b1000000-0000-0000-0000-000000000012');
  assert s -> 'meters' = '[{"id": "surface", "mean": 3.8, "n": 4}]'::jsonb, format('bubble meters: %s', s -> 'meters');
  assert s -> 'surfaces' = '[{"surface": "clay", "mean": 3.8, "n": 4}]'::jsonb, format('bubble surfaces: %s', s -> 'surfaces');
  assert (s ->> 'ratings')::int = 0, format('bubble counts sibling ratings as its own: %s', s);

  -- Venue: every surface answer once, and the per-surface split from 3 answers.
  s := public.venue_summary('b9000000-0000-0000-0000-000000000001');
  assert s -> 'meters' = '[{"id": "surface", "mean": 3.3, "n": 8}]'::jsonb, format('venue meters: %s', s -> 'meters');
  assert s -> 'surfaces' = '[{"surface": "clay", "mean": 3.8, "n": 4}]'::jsonb, format('venue surfaces: %s', s -> 'surfaces');

  -- Pay hall: 3 lead time answers, shown with counts.
  s := public.court_summary('b1000000-0000-0000-0000-000000000003');
  assert s -> 'lead_time' = '{"1_2_days": 3, "n": 3}'::jsonb, format('lead time: %s', s -> 'lead_time');
end $$;
reset role;

-- venue_summary carries the new flag ------------------------------------------------------
insert into public.court_scores (court_id, score, players, comparisons) values
  ('b1000000-0000-0000-0000-000000000011', 7.9, 12, 40),
  ('b1000000-0000-0000-0000-000000000021', 8.4, 30, 90);
set local role anon;
do $$
declare s jsonb;
begin
  s := public.venue_summary('b9000000-0000-0000-0000-000000000001');
  assert (s ->> 'score')::numeric = 7.9 and (s ->> 'score_new')::boolean, format('12 players is new: %s', s);
  s := public.venue_summary('b9000000-0000-0000-0000-000000000002');
  assert (s ->> 'score')::numeric = 8.4 and not (s ->> 'score_new')::boolean, format('30 players is not new: %s', s);
end $$;
reset role;
update public.court_scores set players = 9 where court_id = 'b1000000-0000-0000-0000-000000000011';
set local role anon;
do $$
declare s jsonb;
begin
  s := public.venue_summary('b9000000-0000-0000-0000-000000000001');
  assert s -> 'score' = 'null'::jsonb and not (s ->> 'score_new')::boolean, format('9 players: %s', s);
end $$;
reset role;

-- Venue-aware points (run as the service) -------------------------------------------------
do $$
declare x record;
begin
  -- Player 14: the outdoor row, then the bubble an hour later. One venue: the cooldown applies.
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000014', 'b1000000-0000-0000-0000-000000000021',
    null, '2027-06-01 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35 and x.new_court, format('first visit: %s', row_to_json(x));
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000014', 'b1000000-0000-0000-0000-000000000022',
    null, '2027-06-01 11:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.status = 'verified' and not x.repeat and x.points = 0 and x.points_reason = 'points_cooldown',
    format('sibling within 12 hours: %s', row_to_json(x));

  -- Player 15: the outdoor row, then the bubble the next day. The bubble is not a new court.
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000015', 'b1000000-0000-0000-0000-000000000021',
    null, '2027-06-01 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35, format('first visit: %s', row_to_json(x));
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000015', 'b1000000-0000-0000-0000-000000000022',
    null, '2027-06-02 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 10 and not x.new_court and x.points_reason is null, format('sibling next day: %s', row_to_json(x));

  -- Player 16: the daily cap counts venues. The venue twice (13 hours apart) is one venue, so
  -- a lone court still scores; the next court is the third venue.
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000016', 'b1000000-0000-0000-0000-000000000021',
    null, '2027-06-03 08:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35, format('venue morning: %s', row_to_json(x));
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000016', 'b1000000-0000-0000-0000-000000000022',
    null, '2027-06-03 21:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 10 and not x.new_court, format('venue evening: %s', row_to_json(x));
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000016', 'b1000000-0000-0000-0000-000000000031',
    null, '2027-06-03 22:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35, format('second venue of the day: %s', row_to_json(x));
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000016', 'b1000000-0000-0000-0000-000000000032',
    null, '2027-06-03 23:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 0 and x.points_reason = 'daily_court_cap', format('third venue: %s', row_to_json(x));

  -- Courts without a venue behave as before: two lone courts are two places.
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000017', 'b1000000-0000-0000-0000-000000000031',
    null, '2027-06-04 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35, 'lone court A';
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000017', 'b1000000-0000-0000-0000-000000000032',
    null, '2027-06-04 11:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 35 and x.new_court, 'lone court B';

  -- Rule 4 still comes first: a closed sibling earns nothing, whatever the venue did.
  update public.courts set status = 'closed' where id = 'b1000000-0000-0000-0000-000000000022';
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000018', 'b1000000-0000-0000-0000-000000000022',
    null, '2027-06-05 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 0 and x.points_reason = 'court_not_scoring', format('closed sibling: %s', row_to_json(x));
  -- A visit to a closed row still makes the venue known: the open row is not new.
  select * into x from public.record_checkin('b0000000-0000-0000-0000-000000000018', 'b1000000-0000-0000-0000-000000000021',
    null, '2027-06-06 10:00-04', 'verified', 0.9, '{}', '{}', null, null, null);
  assert x.points = 10 and not x.new_court, format('open row after a closed sibling: %s', row_to_json(x));
end $$;

\echo 'ratings_v2_test: all assertions passed'
rollback;
