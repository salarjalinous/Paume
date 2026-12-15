-- Ratings: rate_court gating (Rule 3), meters, limits, review-bomb quarantine, the court
-- summary (counts, recency, k threshold), and client access.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at) values
  ('d0000000-0000-0000-0000-000000000001', now() - interval '90 days'),
  ('d0000000-0000-0000-0000-000000000002', now() - interval '90 days'),
  ('d0000000-0000-0000-0000-000000000003', now() - interval '90 days');

insert into public.courts (id, name, location, access, status, review_status, lit, indoor, source_name, source_id, source_license) values
  ('d1000000-0000-0000-0000-000000000001', 'Lit permit courts', 'SRID=4326;POINT(-73.9621 40.7896)', 'permit', 'open', 'approved', true, false, 't', 'r1', 'test'),
  ('d1000000-0000-0000-0000-000000000002', 'Free park courts', 'SRID=4326;POINT(-73.9850 40.7950)', 'public', 'open', 'approved', false, false, 't', 'r2', 'test'),
  ('d1000000-0000-0000-0000-000000000003', 'Backyard', 'SRID=4326;POINT(-73.9625 40.7900)', 'private', 'open', 'approved', null, null, 't', 'r3', 'test'),
  ('d1000000-0000-0000-0000-000000000004', 'Indoor bubble', 'SRID=4326;POINT(-73.9500 40.8000)', 'pay_and_play', 'open', 'approved', true, true, 't', 'r4', 'test'),
  ('d1000000-0000-0000-0000-000000000005', 'Summary courts', 'SRID=4326;POINT(-73.9400 40.8100)', 'public', 'open', 'approved', false, false, 't', 'r5', 'test'),
  ('d1000000-0000-0000-0000-000000000006', 'Bombed courts', 'SRID=4326;POINT(-73.9300 40.8200)', 'public', 'open', 'approved', false, false, 't', 'r6', 'test');

-- Check-ins for player 1.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('d2000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', now() - interval '1 hour', current_date, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', now() - interval '26 hours', current_date - 1, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000002', now() - interval '3 days', current_date - 3, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000002', now() - interval '2 hours', current_date, 'pending', 0.5),
  ('d2000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000003', now() - interval '2 hours', current_date, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000004', now() - interval '2 hours', current_date, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000007', 'd0000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', now() - interval '2 hours', current_date, 'verified', 0.9),
  ('d2000000-0000-0000-0000-000000000008', 'd0000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000002', now() - interval '2 hours', current_date, 'verified', 0.9);

-- rate_court ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-000000000001"}';

do $$
declare rid uuid; m jsonb;
begin
  -- Fresh verified check-in at a lit permit court: every meter applies.
  rid := public.rate_court('d2000000-0000-0000-0000-000000000001',
    '{"surface": 4, "nets_lines": 2, "lighting": 5, "wait": "15_to_45", "value": 3, "amenities": {"water": true, "parking": false}}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"surface": 4, "nets_lines": 2, "lighting": 5, "wait": "15_to_45", "value": 3, "amenities": {"water": true, "parking": false}}'::jsonb,
    format('stored meters: %s', m);

  -- One rating per check-in.
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000001', '{"surface": 3}');
    raise exception 'rated the same check-in twice'; exception when unique_violation then null; end;
  -- One counted rating per court in 7 days, even from another verified check-in.
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000002', '{"surface": 3}');
    raise exception 'rated the same court twice in a week'; exception when unique_violation then null; end;
  -- Older than 48 hours, pending, someone else's, or a private court: refused.
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000003', '{"surface": 3}');
    raise exception 'rated a check-in older than 48 hours'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000004', '{"surface": 3}');
    raise exception 'rated from a pending check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000007', '{"surface": 3}');
    raise exception 'rated from another player''s check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000005', '{"surface": 3}');
    raise exception 'rated a private court'; exception when invalid_parameter_value then null; end;

  -- Invalid meters are refused, not trimmed.
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"surface": 6}');
    raise exception 'accepted surface 6'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"surface": 2.5}');
    raise exception 'accepted surface 2.5'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"stars": 5}');
    raise exception 'accepted an unknown meter'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"wait": "forever"}');
    raise exception 'accepted an unknown wait'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"amenities": {"sauna": true}}');
    raise exception 'accepted an unknown amenity'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{}');
    raise exception 'accepted an empty rating'; exception when invalid_parameter_value then null; end;
  -- Indoors: wind and shade are dropped; only meters that apply are kept.
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000006', '{"wind": 2, "shade": 1}');
    raise exception 'saved a rating with only meters that do not apply'; exception when invalid_parameter_value then null; end;
  rid := public.rate_court('d2000000-0000-0000-0000-000000000006', '{"wind": 2, "cleanliness": 5, "booking": 4}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"cleanliness": 5, "booking": 4}'::jsonb, format('indoor meters: %s', m);
end $$;

-- Free, unlit court: booking, value and lighting do not apply.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-000000000002"}';
do $$
declare rid uuid; m jsonb;
begin
  rid := public.rate_court('d2000000-0000-0000-0000-000000000007', '{"surface": 3, "value": 5, "booking": 1, "lighting": 2}');
  select meters into m from public.court_ratings where id = rid;
  assert m = '{"surface": 3}'::jsonb, format('free court meters: %s', m);
  -- Players read only their own ratings, and never the moderation status.
  assert (select count(*) from public.court_ratings) = 1, 'player 2 sees other players'' ratings';
  begin perform status from public.court_ratings limit 1; raise exception 'status readable';
    exception when insufficient_privilege then null; end;
  begin
    insert into public.court_ratings (user_id, court_id, checkin_id, meters)
      values ('d0000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000007', '{"surface": 5}');
    raise exception 'client inserted a rating directly';
  exception when insufficient_privilege then null; end;
end $$;

-- Daily limit: 10 ratings a day.
reset role;
insert into public.rate_events (user_id, kind)
  select 'd0000000-0000-0000-0000-000000000003', 'rate_court' from generate_series(1, 10);
set local role authenticated;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-000000000003"}';
do $$ begin
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000008', '{"surface": 3}');
    raise exception 'passed the daily rating limit'; exception when program_limit_exceeded then null; end;
end $$;

-- Signed out: no rating.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform public.rate_court('d2000000-0000-0000-0000-000000000008', '{"surface": 3}');
    raise exception 'anon rated a court'; exception when insufficient_privilege then null; end;
end $$;

-- Review bombing ----------------------------------------------------------------------
reset role;
-- Seven accounts made yesterday, one veteran; all checked in at the bombed courts.
insert into auth.users (id, created_at)
  select ('d3000000-0000-0000-0000-00000000000' || i)::uuid, now() - interval '1 day' from generate_series(1, 7) i;
insert into auth.users (id, created_at) values ('d3000000-0000-0000-0000-000000000009', now() - interval '1 year');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select ('d4000000-0000-0000-0000-00000000000' || i)::uuid, ('d3000000-0000-0000-0000-00000000000' || i)::uuid,
    'd1000000-0000-0000-0000-000000000006', now() - interval '1 hour', current_date, 'verified', 0.9
  from generate_series(1, 9) i where i <> 8;

set local role authenticated;
do $$
declare i int;
begin
  -- The veteran's low rating is an opinion like any other.
  perform set_config('request.jwt.claims', '{"sub": "d3000000-0000-0000-0000-000000000009"}', true);
  perform public.rate_court('d4000000-0000-0000-0000-000000000009', '{"surface": 1, "nets_lines": 1}');
  -- One new account rates it well; five new accounts rate it low: still counted.
  perform set_config('request.jwt.claims', '{"sub": "d3000000-0000-0000-0000-000000000007"}', true);
  perform public.rate_court('d4000000-0000-0000-0000-000000000007', '{"surface": 5}');
  for i in 1..5 loop
    perform set_config('request.jwt.claims', format('{"sub": "d3000000-0000-0000-0000-00000000000%s"}', i), true);
    perform public.rate_court(format('d4000000-0000-0000-0000-00000000000%s', i)::uuid, '{"surface": 1, "cleanliness": 2}');
  end loop;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006' and status <> 'counted'),
    'five low ratings from new accounts were quarantined';
  assert not exists (select 1 from public.review_queue where kind = 'rating_burst'), 'review item before the burst';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "d3000000-0000-0000-0000-000000000006"}';
select public.rate_court('d4000000-0000-0000-0000-000000000006', '{"surface": 2}') is not null as rated \gset
reset role;
do $$
declare q int; c int;
begin
  select count(*) into q from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006' and status = 'quarantined';
  assert q = 6, format('quarantined after the sixth low rating: %s', q);
  select count(*) into c from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006' and status = 'counted';
  assert c = 2, format('veteran and high ratings should stay counted: %s', c);
  assert (select count(*) from public.review_queue where kind = 'rating_burst' and court_id = 'd1000000-0000-0000-0000-000000000006') = 1,
    'one review item for the burst';
end $$;

-- Court summary -----------------------------------------------------------------------
-- Ratings written directly (as the service) to set up counts and ages.
insert into auth.users (id, created_at)
  select ('d5000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, now() - interval '1 year' from generate_series(1, 6) i;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select ('d6000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    ('d5000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    'd1000000-0000-0000-0000-000000000005', now() - interval '1 day', current_date - 1, 'verified', 0.9
  from generate_series(1, 6) i;
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status, created_at) values
  ('d5000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000001',
    '{"surface": 4, "nets_lines": 3, "wait": "walked_on", "amenities": {"water": true}}', 'counted', '2026-12-10 12:00-05'),
  ('d5000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000002',
    '{"surface": 5, "nets_lines": 2, "wait": "walked_on", "amenities": {"water": false}}', 'counted', '2026-12-12 23:30-05'),
  ('d5000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000003',
    '{"surface": 4, "wait": "over_45", "amenities": {"water": true}}', 'counted', '2026-12-11 12:00-05'),
  -- Quarantined and older than 12 months: left out.
  ('d5000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000004',
    '{"surface": 1, "nets_lines": 1}', 'quarantined', now() - interval '1 day'),
  ('d5000000-0000-0000-0000-000000000005', 'd1000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000005',
    '{"surface": 1, "nets_lines": 1}', 'counted', now() - interval '13 months');

set local role anon;
set local request.jwt.claims = '{}';
do $$
declare s jsonb;
begin
  s := public.court_summary('d1000000-0000-0000-0000-000000000005');
  assert (s ->> 'ratings')::int = 3, format('ratings counted: %s', s);
  assert s ->> 'last_rated_on' = '2026-12-12', format('last rated is a New York day: %s', s ->> 'last_rated_on');
  -- Surface has 3 ratings and shows; nets and lines has 2 and does not.
  assert s -> 'meters' = '[{"id": "surface", "mean": 4.3, "n": 3}]'::jsonb, format('meters: %s', s -> 'meters');
  assert s -> 'wait' = '{"walked_on": 2, "over_45": 1, "n": 3}'::jsonb, format('wait: %s', s -> 'wait');
  assert s -> 'amenities' = '{"water": {"yes": 2, "n": 3}}'::jsonb, format('amenities: %s', s -> 'amenities');

  -- Under 3 ratings: counts only, no recency, no meters.
  s := public.court_summary('d1000000-0000-0000-0000-000000000002');
  assert (s ->> 'ratings')::int = 1 and s -> 'last_rated_on' = 'null'::jsonb and s -> 'meters' = '[]'::jsonb
    and s -> 'wait' = 'null'::jsonb, format('thin summary: %s', s);
  -- Quarantined ratings never show.
  s := public.court_summary('d1000000-0000-0000-0000-000000000006');
  assert (s ->> 'ratings')::int = 2, format('bombed court counts quarantined ratings: %s', s);
  -- Private courts have no summary.
  assert public.court_summary('d1000000-0000-0000-0000-000000000003') is null, 'private court summary';
  -- Signed-out clients still cannot read ratings.
  begin perform 1 from public.court_ratings; raise exception 'anon read court_ratings';
    exception when insufficient_privilege then null; end;
end $$;

\echo 'ratings_test: all assertions passed'
rollback;
