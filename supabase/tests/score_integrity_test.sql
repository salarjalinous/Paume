-- Score integrity (20261224200000_score_integrity.sql): opening hours, the 12 hour points
-- cooldown, the travel check, reason codes, the citywide threshold, and held ratings left
-- out of the nightly score. Normal play must still score. Run as a superuser (standing in
-- for the service role).
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at)
  select format('f0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 40) i;

-- Weekly hours 07:00 to 22:00, every day.
insert into public.courts (id, name, location, geofence_m, access, status, review_status, source_name, source_id, source_license, hours) values
  ('f1000000-0000-0000-0000-000000000001', 'Hours courts', 'SRID=4326;POINT(-73.9621 40.7896)', 120, 'pay_and_play', 'open', 'approved', 't', 'h1', 'test',
    '{"mon": [["07:00", "22:00"]], "tue": [["07:00", "22:00"]], "wed": [["07:00", "22:00"]], "thu": [["07:00", "22:00"]],
      "fri": [["07:00", "22:00"]], "sat": [["07:00", "22:00"]], "sun": [["07:00", "22:00"]]}'),
  ('f1000000-0000-0000-0000-000000000002', 'Central courts', 'SRID=4326;POINT(-73.9621 40.7700)', 100, 'public', 'open', 'approved', 't', 'h2', 'test', null),
  ('f1000000-0000-0000-0000-000000000003', 'Twin courts', 'SRID=4326;POINT(-73.9621 40.7745)', 100, 'public', 'open', 'approved', 't', 'h3', 'test', null),
  ('f1000000-0000-0000-0000-000000000004', 'Brooklyn courts', 'SRID=4326;POINT(-73.9760 40.6910)', 100, 'public', 'open', 'approved', 't', 'h4', 'test', null),
  ('f1000000-0000-0000-0000-000000000005', 'Queens courts', 'SRID=4326;POINT(-73.8458 40.7498)', 100, 'public', 'open', 'approved', 't', 'h5', 'test', null),
  ('f1000000-0000-0000-0000-000000000006', 'Bronx courts', 'SRID=4326;POINT(-73.8648 40.8448)', 100, 'public', 'open', 'approved', 't', 'h6', 'test', null);

-- Hours format and the open check ------------------------------------------------------
do $$
declare tue jsonb := '{"tue": [["07:00", "22:00"]]}';
        late jsonb := '{"mon": [["18:00", "24:00"]], "tue": [["00:00", "01:00"]]}';
begin
  assert public.court_hours_valid(null) and public.court_hours_valid('{"mon": []}') and public.court_hours_valid(tue)
    and public.court_hours_valid(late), 'valid hours refused';
  assert not public.court_hours_valid('{}'), 'empty hours accepted';
  assert not public.court_hours_valid('{"mon": [["22:00", "07:00"]]}'), 'close before open accepted';
  assert not public.court_hours_valid('{"funday": []}'), 'unknown day accepted';
  assert not public.court_hours_valid('{"mon": [["7:00", "22:00"]]}'), 'H:MM accepted';
  assert not public.court_hours_valid('{"mon": [["07:00", "24:30"]]}'), '24:30 accepted';
  assert not public.court_hours_valid('{"mon": "07:00-22:00"}'), 'string hours accepted';
  assert not public.court_hours_valid('[]'), 'array hours accepted';
  begin
    update public.courts set hours = '{"mon": [["22:00", "07:00"]]}' where id = 'f1000000-0000-0000-0000-000000000002';
    raise exception 'stored invalid hours';
  exception when check_violation then null;
  end;

  -- 2027-06-01 is a Tuesday. New York time, 30 minutes of grace after closing.
  assert public.court_open_at(null, '2027-06-01 03:00-04'), 'unknown hours closed';
  assert not public.court_open_at(tue, '2027-06-01 06:59-04'), 'open before opening';
  assert public.court_open_at(tue, '2027-06-01 07:00-04'), 'closed at opening';
  assert public.court_open_at(tue, '2027-06-01 22:29-04'), 'closed in the grace after closing';
  assert not public.court_open_at(tue, '2027-06-01 22:30-04'), 'open 30 minutes after closing';
  assert not public.court_open_at(tue, '2027-06-02 10:00-04'), 'open on a day with no hours';
  -- Winter time: 07:00 EST is 12:00 UTC.
  assert not public.court_open_at(tue, '2027-01-12 11:59Z') and public.court_open_at(tue, '2027-01-12 12:00Z'),
    'hours not read in New York winter time';
  -- Past midnight: listed on the next day, and the grace carries over midnight.
  assert public.court_open_at(late, '2027-05-31 23:59-04'), 'closed before midnight';
  assert public.court_open_at(late, '2027-06-01 01:29-04'), 'closed in the grace after a 01:00 close';
  assert not public.court_open_at(late, '2027-06-01 01:31-04'), 'open after the 01:00 grace';
  assert public.court_open_at('{"mon": [["18:00", "24:00"]]}', '2027-06-01 00:20-04'), 'no grace after a midnight close';
  assert not public.court_open_at('{"mon": [["18:00", "24:00"]]}', '2027-06-01 00:31-04'), 'open long after a midnight close';
end $$;

-- Opening hours and points --------------------------------------------------------------
do $$
declare x record;
begin
  -- Normal play inside the hours: full points, no reason code.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001', null,
    '2027-06-01 18:00-04', 'verified', 0.9, '{inside_geofence}', '{}', 40.7896, -73.9621, 8);
  assert x.status = 'verified' and x.points = 35 and x.points_reason is null and x.reasons = '{inside_geofence}',
    format('normal play: %s', row_to_json(x));
  -- The 30 minutes after closing still count.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000001', null,
    '2027-06-01 22:20-04', 'verified', 0.9, '{inside_geofence}', '{}', 40.7896, -73.9621, 8);
  assert x.points = 35, format('check-in right after closing: %s', x.points);
  -- Outside the hours: verified, recorded, zero points with a reason, and a status review.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000001', null,
    '2027-06-01 23:30-04', 'verified', 0.9, '{inside_geofence}', '{}', 40.7896, -73.9621, 8);
  assert x.status = 'verified' and x.points = 0 and x.points_reason = 'outside_hours', format('after hours: %s', row_to_json(x));
  assert x.reasons = '{inside_geofence,outside_hours}', format('reasons: %s', x.reasons);
  assert (select reasons from public.checkins where id = x.checkin_id) = '{inside_geofence,outside_hours}', 'reason not stored';
  assert not exists (select 1 from public.points_ledger where checkin_id = x.checkin_id), 'after-hours check-in in the ledger';
  assert (select payload ->> 'outside_hours' from public.review_queue where kind = 'court_status' and checkin_id = x.checkin_id) = 'true',
    'after-hours check-in not sent to status review';
  -- Closed courts keep their reason too.
  update public.courts set status = 'closed' where id = 'f1000000-0000-0000-0000-000000000006';
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000006', null,
    '2027-06-03 12:00-04', 'verified', 0.9, '{}', '{}', 40.8448, -73.8648, 8);
  assert x.points = 0 and x.points_reason = 'court_not_scoring', format('closed court: %s', row_to_json(x));
  update public.courts set status = 'open' where id = 'f1000000-0000-0000-0000-000000000006';
end $$;

-- Points cooldown ------------------------------------------------------------------------
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-01 23:50-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  assert x.points = 35, format('late check-in: %s', x.points);
  -- The midnight double: a new day, the same court, 20 minutes later. Recorded, no points.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-02 00:10-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  assert x.status = 'verified' and not x.repeat and x.points = 0 and x.points_reason = 'points_cooldown',
    format('midnight double: %s', row_to_json(x));
  -- It does not use one of the day's two scoring courts.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000003', null,
    '2027-06-02 09:00-04', 'verified', 0.9, '{}', '{}', 40.7745, -73.9621, 8);
  assert x.points = 35, format('first scoring court of the day: %s', x.points);
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000004', null,
    '2027-06-02 12:00-04', 'verified', 0.9, '{}', '{}', 40.6910, -73.9760, 8);
  assert x.points = 35, format('second scoring court of the day: %s', x.points);
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000005', null,
    '2027-06-02 16:00-04', 'verified', 0.9, '{}', '{}', 40.7498, -73.8458, 8);
  assert x.points = 0 and x.points_reason = 'daily_court_cap', format('third court: %s', row_to_json(x));
  -- 12 hours or more after the last scoring visit, the same court scores again.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-03 11:50-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  assert x.points = 10 and x.points_reason is null, format('next day visit: %s', row_to_json(x));
  -- Offline queue, out of order: a check-in 9 hours before a scoring one is in the cooldown too.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000003', null,
    '2027-06-01 23:59-04', 'verified', 0.9, '{}', '{}', 40.7745, -73.9621, 8);
  assert x.points = 0 and x.points_reason = 'points_cooldown', format('earlier queued check-in: %s', row_to_json(x));
end $$;

-- Travel check ---------------------------------------------------------------------------
do $$
declare x record; p int;
begin
  -- Normal play: Manhattan, then Brooklyn 40 minutes later (about 13 km, 20 km/h).
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-05 10:00-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  assert x.status = 'verified' and x.points = 35, 'first check-in';
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000004', null,
    '2027-06-05 10:40-04', 'verified', 0.9, '{}', '{}', 40.6910, -73.9760, 8);
  assert x.status = 'verified' and x.points = 35 and not ('fast_travel' = any (x.reasons)), format('20 km/h: %s', row_to_json(x));

  -- Queens 5 minutes after Brooklyn (about 12 km, over 80 km/h): pending for review, no points.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000005', null,
    '2027-06-05 10:45-04', 'verified', 0.9, '{inside_geofence}', '{}', 40.7498, -73.8458, 8);
  assert x.status = 'pending' and x.points = 0 and x.reasons = '{inside_geofence,fast_travel}', format('too fast: %s', row_to_json(x));
  assert (select status from public.checkins where id = x.checkin_id) = 'pending', 'fast check-in stored as verified';
  assert (select (payload ->> 'travel_kmh')::int > 80 and payload -> 'reasons' ? 'fast_travel'
          and not payload ? 'lat' and not payload ? 'location'
          from public.review_queue where kind = 'pending_checkin' and checkin_id = x.checkin_id),
    'fast check-in not queued with a speed and no place';
  -- A reviewer's yes runs the points rules; this was the day's third court, so the cap applies.
  p := public.confirm_checkin(x.checkin_id);
  assert p = 0 and (select reasons from public.checkins where id = x.checkin_id) @> '{daily_court_cap}',
    format('third court of the day scored after review: %s', p);

  -- Out of order (offline queue): a check-in stamped 10 minutes before the Brooklyn one, in the Bronx.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000006', null,
    '2027-06-05 10:30-04', 'verified', 0.9, '{}', '{}', 40.8448, -73.8648, 8);
  assert x.status = 'pending' and 'fast_travel' = any (x.reasons), format('out of order: %s', row_to_json(x));

  -- Under 1 km: neighboring courts 500 m apart a few seconds apart are not travel.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000006', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-05 10:00:00-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000006', 'f1000000-0000-0000-0000-000000000003', null,
    '2027-06-05 10:00:10-04', 'verified', 0.9, '{}', '{}', 40.7745, -73.9621, 8);
  assert x.status = 'verified' and x.points = 35, format('neighboring court: %s', row_to_json(x));

  -- Rejected attempts are not a starting point: a spoofed fix in Queens a minute earlier.
  perform public.record_checkin(
    'f0000000-0000-0000-0000-000000000007', null, null,
    '2027-06-05 09:59-04', 'rejected', 0, '{mock_location}', '{}', 40.7498, -73.8458, 8);
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000007', 'f1000000-0000-0000-0000-000000000002', null,
    '2027-06-05 10:00-04', 'verified', 0.9, '{}', '{}', 40.7700, -73.9621, 8);
  assert x.status = 'verified' and x.points = 35, format('after a rejected attempt: %s', row_to_json(x));

  -- More than 6 hours apart: no comparison.
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000007', 'f1000000-0000-0000-0000-000000000004', null,
    '2027-06-05 16:01-04', 'verified', 0.9, '{}', '{}', 40.6910, -73.9760, 8);
  assert x.status = 'verified', 'travel compared across more than 6 hours';

  -- Once the fix is purged (30 days), there is nothing to compare: the check runs on what retention keeps.
  delete from public.checkin_location l using public.checkins k
    where k.id = l.checkin_id and k.user_id = 'f0000000-0000-0000-0000-000000000007';
  select * into x from public.record_checkin(
    'f0000000-0000-0000-0000-000000000007', 'f1000000-0000-0000-0000-000000000005', null,
    '2027-06-05 16:05-04', 'verified', 0.9, '{}', '{}', 40.7498, -73.8458, 8);
  assert x.status = 'verified', 'travel compared against a purged fix';
end $$;

-- Clients cannot reach the travel check or the hours helpers.
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000005"}';
do $$ begin
  begin perform public.checkin_travel_kmh(auth.uid(), now(), 40.77, -73.96); raise exception 'client ran the travel check';
    exception when insufficient_privilege then null; end;
  begin perform public.resolve_rating_hold('f1000000-0000-0000-0000-000000000002', true); raise exception 'client resolved a hold';
    exception when insufficient_privilege then null; end;
  begin perform public.hold_rating_bursts('f1000000-0000-0000-0000-000000000002'); raise exception 'client ran burst holds';
    exception when insufficient_privilege then null; end;
  -- Hours are public venue facts.
  perform hours from public.courts limit 1;
end $$;
reset role;

-- Citywide list and the new flag --------------------------------------------------------
insert into public.court_scores (court_id, score, players, comparisons) values
  ('f1000000-0000-0000-0000-000000000002', 9.1, 9, 40),
  ('f1000000-0000-0000-0000-000000000003', 8.8, 10, 40),
  ('f1000000-0000-0000-0000-000000000004', 8.0, 24, 80),
  ('f1000000-0000-0000-0000-000000000005', 7.5, 25, 90),
  ('f1000000-0000-0000-0000-000000000006', 6.0, 120, 400);
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare s jsonb; ids uuid[];
begin
  select array_agg(t.court_id order by t.score desc) into ids from public.top_courts(20) t;
  assert ids = array['f1000000-0000-0000-0000-000000000005', 'f1000000-0000-0000-0000-000000000006']::uuid[],
    format('citywide list: %s', ids);
  assert (select count(*) from public.top_courts(1)) = 1, 'limit ignored';
  s := public.court_summary('f1000000-0000-0000-0000-000000000003');
  assert (s ->> 'score')::numeric = 8.8 and (s ->> 'score_new')::boolean, format('10 players: %s', s);
  s := public.court_summary('f1000000-0000-0000-0000-000000000004');
  assert (s ->> 'score')::numeric = 8.0 and (s ->> 'score_new')::boolean, format('24 players: %s', s);
  s := public.court_summary('f1000000-0000-0000-0000-000000000005');
  assert (s ->> 'score')::numeric = 7.5 and not (s ->> 'score_new')::boolean, format('25 players: %s', s);
  s := public.court_summary('f1000000-0000-0000-0000-000000000002');
  assert s -> 'score' = 'null'::jsonb and not (s ->> 'score_new')::boolean, format('9 players: %s', s);
end $$;
reset role;

-- Held ratings stay out of the nightly score ----------------------------------------------
-- 30 players say Brooklyn beats Queens. Players 11 to 40 rated Brooklyn; those of 21 to 40
-- are held for review, so only 10 comparisons count until a reviewer decides.
delete from public.court_scores;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('f2000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    format('f0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    'f1000000-0000-0000-0000-000000000004', now() - interval '1 day', current_date - 1, 'verified', 0.9
  from generate_series(11, 40) i;
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status, hold_reason)
  select format('f0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, 'f1000000-0000-0000-0000-000000000004',
    format('f2000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, '{"surface": 5}',
    case when i > 20 then 'quarantined' else 'counted' end::public.rating_status,
    case when i > 20 then 'rater_burst' end
  from generate_series(11, 40) i;
insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id)
  select format('f0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid,
    'f1000000-0000-0000-0000-000000000004', 'f1000000-0000-0000-0000-000000000005'
  from generate_series(11, 40) i;
do $$ begin
  perform public.compute_court_scores();
  assert (select players from public.court_scores where court_id = 'f1000000-0000-0000-0000-000000000004') = 10,
    'held raters moved the score';
  perform public.resolve_rating_hold('f1000000-0000-0000-0000-000000000004', true);
  perform public.compute_court_scores();
  assert (select players from public.court_scores where court_id = 'f1000000-0000-0000-0000-000000000004') = 30,
    'released raters still left out';
end $$;

\echo 'score_integrity_test: all assertions passed'
rollback;
