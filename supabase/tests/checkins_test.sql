-- Check-ins: candidates, record_checkin, points rules, review queue, retention, access.
-- Run after migrations, as a superuser (standing in for the service role).
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at) values
  ('b0000000-0000-0000-0000-000000000001', now() - interval '30 days'),
  ('b0000000-0000-0000-0000-000000000002', now() - interval '30 days'),
  ('b0000000-0000-0000-0000-000000000003', now() - interval '30 days');

insert into public.courts (id, name, location, geofence_m, access, status, review_status, source_name, source_id, source_license, season_open_md, season_close_md) values
  ('c0000000-0000-0000-0000-000000000001', 'Central Park Tennis Center', 'SRID=4326;POINT(-73.9621 40.7896)', 120, 'permit', 'open', 'approved', 't', 'cp', 'test', 401, 1130),
  ('c0000000-0000-0000-0000-000000000002', 'Riverside Clay', 'SRID=4326;POINT(-73.9850 40.7950)', 80, 'permit', 'open', 'approved', 't', 'rs', 'test', null, null),
  ('c0000000-0000-0000-0000-000000000003', 'Fort Greene', 'SRID=4326;POINT(-73.9760 40.6910)', 80, 'public', 'open', 'approved', 't', 'fg', 'test', null, null),
  ('c0000000-0000-0000-0000-000000000004', 'Backyard court', 'SRID=4326;POINT(-73.9625 40.7900)', 50, 'private', 'open', 'approved', 't', 'yard', 'test', null, null),
  ('c0000000-0000-0000-0000-000000000005', 'Closed courts', 'SRID=4326;POINT(-73.9500 40.8000)', 80, 'public', 'closed', 'approved', 't', 'closed', 'test', null, null);

-- Candidates -----------------------------------------------------------------------
do $$
declare ids text[];
begin
  select array_agg(c.court_name order by c.distance_m) into ids from public.checkin_candidates(40.7897, -73.9622, 10) c;
  assert ids = array['Central Park Tennis Center'], format('candidates at Central Park: %s', ids);
  assert not exists (select 1 from public.checkin_candidates(40.7600, -73.9800, 10)), 'candidates far from any court';
  -- Poor accuracy widens the geofence by at most 100 m.
  assert not exists (select 1 from public.checkin_candidates(40.7990, -73.9621, 1000)),
    'poor accuracy turned the geofence into a neighborhood search';
  assert not exists (select 1 from public.checkin_candidates(40.7900, -73.9625, 5) c where c.court_name = 'Backyard court'),
    'private court is a candidate (Rule 1)';
end $$;

-- Points ---------------------------------------------------------------------------
create temp table r as select * from public.record_checkin(
  'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', null,
  '2027-06-01 15:00:00-04', 'verified', 0.9, '{inside_geofence}', '{}', 40.7897, -73.9622, 8);
do $$
begin
  assert (select points from r) = 35, format('first check-in at a new court: %s points', (select points from r));
  assert (select new_court from r), 'new_court flag missing';
  assert (select played_on from r) = '2027-06-01', 'played_on is not the New York date';
  assert exists (select 1 from public.checkin_location where checkin_id = (select checkin_id from r)), 'precise fix not stored';
  assert (select purge_after from public.checkin_location where checkin_id = (select checkin_id from r))
    = '2027-07-01 15:00:00-04'::timestamptz, 'precise fix not set to purge after 30 days';
end $$;

-- Same court, same day: the first check-in comes back, nothing new is written.
do $$
declare x record; n int;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', null,
    '2027-06-01 17:00:00-04', 'verified', 0.9, '{}', '{}', 40.7897, -73.9622, 8);
  assert x.repeat and x.points = 0 and x.checkin_id = (select checkin_id from r), 'same-day repeat wrote a new check-in';
  select count(*) into n from public.checkins where user_id = 'b0000000-0000-0000-0000-000000000001';
  assert n = 1, format('repeat stored a row: %s', n);
end $$;

-- Second court the same day scores; a third does not (at most 2 courts a day).
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', null,
    '2027-06-01 18:00:00-04', 'verified', 0.9, '{}', '{}', 40.7950, -73.9850, 8);
  assert x.points = 35, format('second court of the day: %s', x.points);
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', null,
    '2027-06-01 20:00:00-04', 'verified', 0.9, '{}', '{}', 40.6910, -73.9760, 8);
  assert x.points = 0 and x.status = 'verified', format('third court of the day scored: %s', x.points);
  -- Next day, a known court: played only.
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', null,
    '2027-06-02 09:00:00-04', 'verified', 0.9, '{}', '{}', 40.7897, -73.9622, 8);
  assert x.points = 10 and not x.new_court, format('return visit: %s', x.points);
end $$;

-- Out of season and closed courts: verified, zero points, and a status review item.
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', null,
    '2027-01-10 11:00:00-05', 'verified', 0.9, '{}', '{}', 40.7897, -73.9622, 8);
  assert x.points = 0, format('out-of-season check-in scored: %s (Rule 4)', x.points);
  assert exists (select 1 from public.review_queue q where q.kind = 'court_status' and q.checkin_id = x.checkin_id),
    'out-of-season check-in not sent to status review';
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000005', null,
    '2027-06-01 11:00:00-04', 'verified', 0.9, '{}', '{}', 40.8000, -73.9500, 8);
  assert x.points = 0, 'closed court scored (Rule 4)';
end $$;

-- Pending: no points until a reviewer confirms; then the visit rules apply.
do $$
declare x record; p int;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000002', null,
    '2027-06-05 10:00:00-04', 'pending', 0.6, '{low_accuracy}', '{}', 40.7950, -73.9850, 150);
  assert x.points = 0 and x.status = 'pending', 'pending check-in scored';
  assert exists (select 1 from public.review_queue q where q.kind = 'pending_checkin' and q.checkin_id = x.checkin_id),
    'pending check-in not queued';
  p := public.confirm_checkin(x.checkin_id);
  assert p = 35, format('confirmed check-in: %s', p);
  assert (select status from public.checkins where id = x.checkin_id) = 'verified', 'confirm did not verify';
end $$;

-- Rejected check-ins never score and need no court.
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000003', null, null,
    '2027-06-05 12:00:00-04', 'rejected', 0, '{mocked_location}', '{}', 40.0, -73.0, 5);
  assert x.points = 0 and x.status = 'rejected', 'rejected check-in scored';
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000003', null, null,
    '2027-06-05 12:05:00-04', 'verified', 0.9, '{}', '{}', 40.0, -73.0, 5);
  assert x.status = 'rejected', 'verified check-in with no court accepted';
end $$;

-- Hourly cap: 12 check-ins an hour, then rejected.
insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
  select 'b0000000-0000-0000-0000-000000000002', null, now(), current_date, 'rejected', 0 from generate_series(1, 12);
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003', null,
    '2027-06-03 10:00:00-04', 'verified', 0.95, '{}', '{}', 40.6910, -73.9760, 8);
  assert x.status = 'rejected' and x.points = 0, 'hourly cap not enforced';
end $$;

-- Retention ------------------------------------------------------------------------
update public.checkin_location set purge_after = now() - interval '1 minute'
  where checkin_id = (select checkin_id from r);
do $$
begin
  assert public.purge_checkin_locations() >= 1, 'nothing purged';
  assert not exists (select 1 from public.checkin_location where checkin_id = (select checkin_id from r)), 'fix survived purge';
  assert (select court_id from public.checkins where id = (select checkin_id from r)) = 'c0000000-0000-0000-0000-000000000001',
    'purge removed the court from the check-in';
end $$;

-- Client access --------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b0000000-0000-0000-0000-000000000003"}';
do $$
begin
  assert (select count(*) from public.checkins where user_id <> auth.uid()) = 0, 'user sees other check-ins';
  assert (select count(*) from public.checkins) = 3, 'user does not see own check-ins';
  assert (select sum(points) from public.points_ledger) = 35, 'own ledger total wrong';
  begin
    perform 1 from public.checkin_location;
    raise exception 'client read precise locations';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
      values (auth.uid(), 'c0000000-0000-0000-0000-000000000001', now(), current_date, 'verified', 1);
    raise exception 'client inserted a check-in';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_checkin(auth.uid(), 'c0000000-0000-0000-0000-000000000001', null, now(), 'verified', 1, '{}', '{}', 40.7897, -73.9622, 5);
    raise exception 'client called record_checkin';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.checkins set status = 'verified' where user_id = auth.uid();
    raise exception 'client changed a check-in status';
  exception when insufficient_privilege then null;
  end;
  update public.checkins set hide_from_activity = true where user_id = auth.uid();
end $$;

reset role;
\echo 'checkins_test: all assertions passed'
rollback;
