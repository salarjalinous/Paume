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

-- Review bombing and burst quarantine (docs/specs/ratings.md section 4) -----------------
reset role;
insert into public.courts (id, name, location, access, status, review_status, lit, indoor, source_name, source_id, source_license) values
  ('d1000000-0000-0000-0000-000000000007', 'Quiet courts', 'SRID=4326;POINT(-73.9200 40.8300)', 'public', 'open', 'approved', false, false, 't', 'r7', 'test'),
  ('d1000000-0000-0000-0000-000000000008', 'Busy courts', 'SRID=4326;POINT(-73.9100 40.8400)', 'public', 'open', 'approved', false, false, 't', 'r8', 'test'),
  ('d1000000-0000-0000-0000-000000000009', 'Shut today courts', 'SRID=4326;POINT(-73.9000 40.8500)', 'public', 'open', 'approved', false, false, 't', 'r9', 'test'),
  ('d1000000-0000-0000-0000-000000000010', 'Always open courts', 'SRID=4326;POINT(-73.8900 40.8600)', 'public', 'open', 'approved', false, false, 't', 'r10', 'test');
-- Raters: 01 veteran and 02 to 04 made yesterday (Bombed courts); 11 to 17 veterans (Quiet
-- courts); 21 to 27 made 5 days ago (Busy courts); 31 a veteran (opening hours).
insert into auth.users (id, created_at)
  select format('d7000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    now() - case when i between 2 and 4 then interval '1 day' when i between 21 and 27 then interval '5 days' else interval '1 year' end
  from unnest(array[1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 31]) i;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score, reasons)
  select format('d8000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    format('d7000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    case when i <= 4 then 'd1000000-0000-0000-0000-000000000006' when i <= 17 then 'd1000000-0000-0000-0000-000000000007'
      else 'd1000000-0000-0000-0000-000000000008' end::uuid,
    now() - interval '1 hour', current_date, 'verified', 0.9, '{}'
  from unnest(array[1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27]) i;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score, reasons) values
  -- A second verified check-in for 04 at the Bombed courts, yesterday.
  ('d8000000-0000-0000-0000-000000000099', 'd7000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000006',
    now() - interval '30 hours', current_date - 1, 'verified', 0.9, '{}'),
  -- Opening hours: one marked outside_hours by the points rules, one at a court shut today,
  -- one at a court open around the clock.
  ('d8000000-0000-0000-0000-000000000031', 'd7000000-0000-0000-0000-000000000031', 'd1000000-0000-0000-0000-000000000002',
    now() - interval '1 hour', current_date, 'verified', 0.9, '{inside_geofence,outside_hours}'),
  ('d8000000-0000-0000-0000-000000000032', 'd7000000-0000-0000-0000-000000000031', 'd1000000-0000-0000-0000-000000000009',
    now() - interval '1 hour', current_date, 'verified', 0.9, '{}'),
  ('d8000000-0000-0000-0000-000000000033', 'd7000000-0000-0000-0000-000000000031', 'd1000000-0000-0000-0000-000000000010',
    now() - interval '1 hour', current_date, 'verified', 0.9, '{}');
-- Busy courts baseline: 84 counted ratings over the 28 days before today (3 a day).
insert into auth.users (id, created_at)
  select format('d9000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 84) i;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('da000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    format('d9000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    'd1000000-0000-0000-0000-000000000008', now() - (i % 27 + 2) * interval '1 day', current_date - (i % 27 + 2), 'verified', 0.9
  from generate_series(1, 84) i;
insert into public.court_ratings (user_id, court_id, checkin_id, meters, created_at)
  select format('d9000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, 'd1000000-0000-0000-0000-000000000008',
    format('da000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, '{"surface": 4}', now() - (i % 27 + 2) * interval '1 day'
  from generate_series(1, 84) i;
-- Shut today courts open only on a day that is neither today nor yesterday in New York.
update public.courts set hours = jsonb_build_object(
    (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from (now() at time zone 'America/New_York') + interval '3 days')::int],
    '[["07:00", "22:00"]]'::jsonb)
  where id = 'd1000000-0000-0000-0000-000000000009';
update public.courts set hours = '{"mon": [["00:00", "24:00"]], "tue": [["00:00", "24:00"]], "wed": [["00:00", "24:00"]],
    "thu": [["00:00", "24:00"]], "fri": [["00:00", "24:00"]], "sat": [["00:00", "24:00"]], "sun": [["00:00", "24:00"]]}'
  where id = 'd1000000-0000-0000-0000-000000000010';

create function pg_temp.rate(p_n int, p_meters jsonb) returns uuid language plpgsql as $$
begin
  perform set_config('request.jwt.claims', format('{"sub": "d7000000-0000-0000-0000-0000000000%s"}', lpad(p_n::text, 2, '0')), true);
  return public.rate_court(format('d8000000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid, p_meters);
end $$;

-- Young accounts: two ratings from accounts under 48 hours old count like any other; the
-- third at the same court in 24 hours holds all three. The veteran's low rating stays.
set local role authenticated;
select pg_temp.rate(1, '{"surface": 1, "nets_lines": 1}') is not null as ok \gset
select pg_temp.rate(2, '{"surface": 5}') is not null as ok \gset
select pg_temp.rate(3, '{"surface": 1}') is not null as ok \gset
reset role;
do $$ begin
  assert not exists (select 1 from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006' and status <> 'counted'),
    'two young-account ratings were held';
  assert not exists (select 1 from public.review_queue where kind = 'rating_burst'), 'review item before any burst';
end $$;
set local role authenticated;
select pg_temp.rate(4, '{"surface": 2}') is not null as ok \gset
do $$ begin
  -- The held player's week at this court is used, whatever the rating's status (one per 7 days).
  begin perform public.rate_court('d8000000-0000-0000-0000-000000000099', '{"surface": 3}');
    raise exception 'rated again while the first rating was held'; exception when unique_violation then null; end;
end $$;
set local role anon;
do $$ begin
  assert (public.court_summary('d1000000-0000-0000-0000-000000000006') ->> 'ratings')::int = 1,
    'held ratings show in the public summary';
end $$;
reset role;
do $$
declare q record;
begin
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006'
    and status = 'quarantined' and hold_reason = 'young_accounts') = 3, 'three young-account ratings held';
  assert (select status from public.court_ratings where user_id = 'd7000000-0000-0000-0000-000000000001') = 'counted',
    'the veteran''s rating was held';
  select * into q from public.review_queue where kind = 'rating_burst' and court_id = 'd1000000-0000-0000-0000-000000000006';
  assert q.payload -> 'triggers' = '["young_accounts"]'::jsonb and (q.payload ->> 'young_24h')::int = 3, format('burst item: %s', q.payload);
  -- A reviewer removes them: kept as rows, never deleted, and still out of the summary.
  assert public.resolve_rating_hold('d1000000-0000-0000-0000-000000000006', false) = 3, 'resolve count';
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000006'
    and status = 'removed' and reviewed_at is not null) = 3, 'removed ratings were deleted';
  assert (select status from public.review_queue where kind = 'rating_burst' and court_id = 'd1000000-0000-0000-0000-000000000006') = 'resolved',
    'review item not resolved';
end $$;

-- Rater burst at a quiet court: five raters in a day count; the sixth holds all six.
set local role authenticated;
select pg_temp.rate(11, '{"surface": 5}') is not null as ok \gset
select pg_temp.rate(12, '{"surface": 5}') is not null as ok \gset
select pg_temp.rate(13, '{"surface": 4}') is not null as ok \gset
select pg_temp.rate(14, '{"surface": 5}') is not null as ok \gset
select pg_temp.rate(15, '{"surface": 5}') is not null as ok \gset
reset role;
do $$ begin
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000007' and status = 'counted') = 5,
    'five ratings in a day at a quiet court were held';
end $$;
set local role authenticated;
select pg_temp.rate(16, '{"surface": 5}') is not null as ok \gset
reset role;
do $$ begin
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000007'
    and status = 'quarantined' and hold_reason = 'rater_burst') = 6, 'sixth rater did not hold the burst';
  assert (select payload -> 'triggers' from public.review_queue where kind = 'rating_burst' and court_id = 'd1000000-0000-0000-0000-000000000007')
    = '["rater_burst"]'::jsonb, 'rater burst review item';
  -- A reviewer counts them; reviewed ratings are not held again, a later rating in the burst is.
  assert public.resolve_rating_hold('d1000000-0000-0000-0000-000000000007', true) = 6, 'resolve count';
end $$;
set local role authenticated;
select pg_temp.rate(17, '{"surface": 5}') is not null as ok \gset
reset role;
do $$ begin
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000007' and status = 'counted') = 6,
    'reviewed ratings were held again';
  assert (select status from public.court_ratings where user_id = 'd7000000-0000-0000-0000-000000000017') = 'quarantined',
    'a new rating in the burst was counted';
  assert (select count(*) from public.review_queue where kind = 'rating_burst' and court_id = 'd1000000-0000-0000-0000-000000000007'
    and status = 'open') = 1, 'one open review item';
end $$;

-- Busy court (3 ratings a day): six raters in a day is normal. More than five low ratings
-- from accounts under 14 days old still holds those, and only those.
set local role authenticated;
select pg_temp.rate(21, '{"surface": 1, "cleanliness": 2}') is not null as ok \gset
select pg_temp.rate(22, '{"surface": 1, "cleanliness": 2}') is not null as ok \gset
select pg_temp.rate(23, '{"surface": 1, "cleanliness": 2}') is not null as ok \gset
select pg_temp.rate(24, '{"surface": 1, "cleanliness": 2}') is not null as ok \gset
select pg_temp.rate(25, '{"surface": 1, "cleanliness": 2}') is not null as ok \gset
select pg_temp.rate(26, '{"surface": 5}') is not null as ok \gset
reset role;
do $$ begin
  assert not exists (select 1 from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000008' and status <> 'counted'),
    'six raters held at a busy court';
end $$;
set local role authenticated;
select pg_temp.rate(27, '{"surface": 2}') is not null as ok \gset
reset role;
do $$ begin
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000008'
    and status = 'quarantined' and hold_reason = 'low_new_accounts') = 6, 'six low new-account ratings not held';
  assert (select status from public.court_ratings where user_id = 'd7000000-0000-0000-0000-000000000026') = 'counted',
    'the high rating was held';
  assert (select count(*) from public.court_ratings where court_id = 'd1000000-0000-0000-0000-000000000008' and status = 'counted') = 85,
    'baseline ratings were held';
end $$;

-- Opening hours: a check-in outside them cannot rate (Rule 4); inside them it can.
set local role authenticated;
set local request.jwt.claims = '{"sub": "d7000000-0000-0000-0000-000000000031"}';
do $$ begin
  begin perform public.rate_court('d8000000-0000-0000-0000-000000000031', '{"surface": 3}');
    raise exception 'rated from an outside_hours check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.rate_court('d8000000-0000-0000-0000-000000000032', '{"surface": 3}');
    raise exception 'rated a court while it was shut'; exception when invalid_parameter_value then null; end;
  assert public.rate_court('d8000000-0000-0000-0000-000000000033', '{"surface": 3}') is not null, 'rating at an open court refused';
end $$;
reset role;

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
  -- Quarantined and removed ratings never show.
  s := public.court_summary('d1000000-0000-0000-0000-000000000006');
  assert (s ->> 'ratings')::int = 1, format('bombed court counts held or removed ratings: %s', s);
  -- Private courts have no summary.
  assert public.court_summary('d1000000-0000-0000-0000-000000000003') is null, 'private court summary';
  -- Signed-out clients still cannot read ratings.
  begin perform 1 from public.court_ratings; raise exception 'anon read court_ratings';
    exception when insufficient_privilege then null; end;
end $$;

\echo 'ratings_test: all assertions passed'
rollback;
