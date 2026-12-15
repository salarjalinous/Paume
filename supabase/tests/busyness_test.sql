-- Busyness (docs/specs/busyness.md): report_busyness gating, the live value, freshness,
-- outliers and quarantine, court_busyness and courts_live, typical busyness (k = 5,
-- dedupe, window, busyness_since), retention, and client access.
\set ON_ERROR_STOP on
-- Fixture helpers return ids; keep them out of the log.
\o /dev/null
begin;

-- Helpers ------------------------------------------------------------------------------

-- Runs p_sql and asserts it fails with message p_code (report_busyness raises short codes).
create function pg_temp.expect_error(p_sql text, p_code text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected % from: %', p_code, p_sql using errcode = 'P0099';
exception when others then
  if sqlstate = 'P0099' then raise; end if;
  if sqlerrm <> p_code then
    raise exception 'expected %, got % (%) from: %', p_code, sqlerrm, sqlstate, p_sql;
  end if;
end;
$$;

-- A report written directly (as the service), on a verified check-in made just before it.
create function pg_temp.fixture_report(
  p_user uuid, p_court uuid, p_free integer, p_level text, p_age interval,
  p_status text default 'counted', p_waiting boolean default false
) returns uuid
language plpgsql as $$
declare k uuid; c public.courts; rid uuid;
begin
  select * into c from public.courts where id = p_court;
  insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
    values (p_user, p_court, now() - p_age - interval '5 minutes',
            ((now() - p_age) at time zone 'America/New_York')::date - (random() * 100000)::int, 'verified', 0.9)
    returning id into k;
  insert into public.busyness_reports (user_id, court_id, checkin_id, courts_free, level, court_count, waiting, status, reported_at)
    values (p_user, p_court, k, p_free, p_level, c.court_count, p_waiting, p_status, now() - p_age)
    returning id into rid;
  return rid;
end;
$$;

-- A check-in at a New York local time, for typical busyness.
create function pg_temp.visit(
  p_user uuid, p_court uuid, p_local timestamp, p_status public.checkin_status default 'verified',
  p_played_on date default null
) returns void
language sql as $$
  insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
    values (p_user, p_court, p_local at time zone 'America/New_York', coalesce(p_played_on, p_local::date), p_status, 0.9)
$$;

-- Fixtures -----------------------------------------------------------------------------

insert into auth.users (id, created_at)
  select ('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, now() - interval '90 days'
  from generate_series(1, 12) i;
insert into auth.users (id, created_at) values
  ('aa000000-0000-0000-0000-000000000013', now() - interval '1 hour'),   -- new account
  ('aa000000-0000-0000-0000-000000000014', now() - interval '90 days');  -- suspended
update public.profiles set suspended_at = now() where id = 'aa000000-0000-0000-0000-000000000014';

insert into public.courts (id, name, location, court_count, access, status, review_status, opted_out, source_name, source_id, source_license) values
  ('ab000000-0000-0000-0000-000000000001', 'Six public', 'SRID=4326;POINT(-73.95 40.72)', 6, 'public', 'open', 'approved', false, 't', 'b1', 'test'),
  ('ab000000-0000-0000-0000-000000000002', 'Twelve permit', 'SRID=4326;POINT(-73.96 40.79)', 12, 'permit', 'open', 'approved', false, 't', 'b2', 'test'),
  ('ab000000-0000-0000-0000-000000000003', 'Unknown count', 'SRID=4326;POINT(-73.97 40.70)', null, 'public', 'open', 'approved', false, 't', 'b3', 'test'),
  ('ab000000-0000-0000-0000-000000000004', 'Pay and play', 'SRID=4326;POINT(-73.94 40.75)', 4, 'pay_and_play', 'open', 'approved', false, 't', 'b4', 'test'),
  ('ab000000-0000-0000-0000-000000000005', 'Members club', 'SRID=4326;POINT(-73.93 40.76)', 4, 'members', 'open', 'approved', false, 't', 'b5', 'test'),
  ('ab000000-0000-0000-0000-000000000006', 'School', 'SRID=4326;POINT(-73.92 40.77)', 2, 'school', 'open', 'approved', false, 't', 'b6', 'test'),
  ('ab000000-0000-0000-0000-000000000007', 'Backyard', 'SRID=4326;POINT(-73.91 40.78)', 2, 'private', 'open', 'approved', false, 't', 'b7', 'test'),
  ('ab000000-0000-0000-0000-000000000008', 'Closed', 'SRID=4326;POINT(-73.90 40.79)', 2, 'public', 'closed', 'approved', false, 't', 'b8', 'test'),
  ('ab000000-0000-0000-0000-000000000009', 'Out of season', 'SRID=4326;POINT(-73.89 40.80)', 2, 'public', 'open', 'approved', false, 't', 'b9', 'test'),
  ('ab000000-0000-0000-0000-000000000010', 'Needs review', 'SRID=4326;POINT(-73.88 40.81)', 2, 'public', 'open', 'needs_review', false, 't', 'b10', 'test'),
  ('ab000000-0000-0000-0000-000000000011', 'Opted out', 'SRID=4326;POINT(-73.87 40.82)', 2, 'public', 'open', 'approved', true, 't', 'b11', 'test'),
  ('ab000000-0000-0000-0000-000000000012', 'Three reports', 'SRID=4326;POINT(-73.86 40.83)', 6, 'public', 'open', 'approved', false, 't', 'b12', 'test'),
  ('ab000000-0000-0000-0000-000000000013', 'Five reports', 'SRID=4326;POINT(-73.85 40.84)', 12, 'public', 'open', 'approved', false, 't', 'b13', 'test'),
  ('ab000000-0000-0000-0000-000000000014', 'Eight reports', 'SRID=4326;POINT(-73.84 40.85)', null, 'public', 'open', 'approved', false, 't', 'b14', 'test'),
  ('ab000000-0000-0000-0000-000000000015', 'Two reports', 'SRID=4326;POINT(-73.83 40.86)', 6, 'public', 'open', 'approved', false, 't', 'b15', 'test'),
  ('ab000000-0000-0000-0000-000000000016', 'Stale for the map', 'SRID=4326;POINT(-73.82 40.87)', 6, 'public', 'open', 'approved', false, 't', 'b16', 'test'),
  ('ab000000-0000-0000-0000-000000000017', 'Expired', 'SRID=4326;POINT(-73.81 40.88)', 6, 'public', 'open', 'approved', false, 't', 'b17', 'test'),
  ('ab000000-0000-0000-0000-000000000018', 'Count changes', 'SRID=4326;POINT(-73.80 40.89)', 6, 'public', 'open', 'approved', false, 't', 'b18', 'test'),
  ('ab000000-0000-0000-0000-000000000019', 'Typical park', 'SRID=4326;POINT(-73.79 40.90)', null, 'public', 'open', 'approved', false, 't', 'b19', 'test'),
  ('ab000000-0000-0000-0000-000000000020', 'Typical club', 'SRID=4326;POINT(-73.78 40.91)', 4, 'members', 'open', 'approved', false, 't', 'b20', 'test'),
  ('ab000000-0000-0000-0000-000000000021', 'Quarantine check', 'SRID=4326;POINT(-73.77 40.92)', 6, 'public', 'open', 'approved', false, 't', 'b21', 'test'),
  ('ab000000-0000-0000-0000-000000000022', 'Typical unknown access', 'SRID=4326;POINT(-73.76 40.93)', 4, 'unknown', 'open', 'approved', false, 't', 'b22', 'test');
-- Out of season: a one-day season three days from today.
update public.courts set
  season_open_md = to_char((now() at time zone 'America/New_York')::date + 3, 'MMDD')::smallint,
  season_close_md = to_char((now() at time zone 'America/New_York')::date + 3, 'MMDD')::smallint
  where id = 'ab000000-0000-0000-0000-000000000009';

-- Player 1's check-ins, 10 minutes ago unless noted, one per court.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select ('ac000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'aa000000-0000-0000-0000-000000000001',
    ('ab000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    now() - interval '10 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9
  from generate_series(1, 11) i;
update public.checkins set checked_in_at = now() - interval '2 hours 1 minute'
  where id = 'ac000000-0000-0000-0000-000000000002';
update public.checkins set status = 'rejected'
  where id = 'ac000000-0000-0000-0000-000000000010';
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  -- Player 1 at the twelve permit courts again, just inside 2 hours (a second day).
  ('ac000000-0000-0000-0000-000000000030', 'aa000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000002', now() - interval '1 hour 59 minutes', '2000-01-01', 'verified', 0.9),
  -- Player 2 pending, player 3 verified, the new account verified, the suspended account.
  ('ac000000-0000-0000-0000-000000000031', 'aa000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001', now() - interval '20 minutes', (now() at time zone 'America/New_York')::date, 'pending', 0.5),
  ('ac000000-0000-0000-0000-000000000032', 'aa000000-0000-0000-0000-000000000003', 'ab000000-0000-0000-0000-000000000001', now() - interval '20 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000033', 'aa000000-0000-0000-0000-000000000013', 'ab000000-0000-0000-0000-000000000001', now() - interval '20 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000034', 'aa000000-0000-0000-0000-000000000014', 'ab000000-0000-0000-0000-000000000001', now() - interval '20 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  -- Player 4 for the rate limit.
  ('ac000000-0000-0000-0000-000000000035', 'aa000000-0000-0000-0000-000000000004', 'ab000000-0000-0000-0000-000000000002', now() - interval '20 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9);

-- report_busyness: refusals (acceptance 1) ----------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000001"}';
do $$
begin
  -- Another player's check-in, and an unknown one.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000032', 3::smallint)$q$, 'not_your_checkin');
  perform pg_temp.expect_error($q$select public.report_busyness(gen_random_uuid(), 3::smallint)$q$, 'not_your_checkin');
  -- Over 2 hours old.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000002', 3::smallint)$q$, 'window_closed');
  -- A rejected check-in.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000010', 1::smallint)$q$, 'checkin_rejected');
  -- Pay and play, members club, school, private, closed, out of season, opted out.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000004', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000005', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000006', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000007', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000008', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000009', 1::smallint)$q$, 'no_live_here');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000011', 1::smallint)$q$, 'no_live_here');
  -- Values out of range or of the wrong kind.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001', 7::smallint)$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001', (-1)::smallint)$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001')$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001', null, 'some_free')$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001', 3::smallint, 'some_free')$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000003', 2::smallint)$q$, 'bad_value');
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000003', null, 'packed')$q$, 'bad_value');
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.rate_events), 'refused reports used up the rate limit';
  assert not exists (select 1 from public.busyness_reports), 'a refused report was stored';
end $$;
set local role authenticated;

-- Successful reports, spacing, and what comes back ---------------------------------------
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000001', 3::smallint, null, true);
  assert r = '{"status": "counted", "live": {"free": 3, "total": 6, "level": null, "waiting": true, "reports": 1, "latest_min": 0}}'::jsonb,
    format('first report: %s', r);
  -- A second report at the same court within 30 minutes.
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000001', 2::smallint)$q$, 'too_soon');
  -- Just inside 2 hours is allowed.
  r := public.report_busyness('ac000000-0000-0000-0000-000000000030', 12::smallint);
  assert r ->> 'status' = 'counted', format('report at 1 h 59: %s', r);
  -- Unknown court count: a level.
  r := public.report_busyness('ac000000-0000-0000-0000-000000000003', null, 'some_free');
  assert r -> 'live' = '{"free": null, "total": null, "level": "some_free", "waiting": false, "reports": 1, "latest_min": 0}'::jsonb,
    format('level report: %s', r);
  -- Clients cannot read or write reports directly.
  begin perform 1 from public.busyness_reports limit 1; raise exception 'reports readable';
    exception when insufficient_privilege then null; end;
  begin
    insert into public.busyness_reports (user_id, court_id, checkin_id, courts_free, court_count)
      values ('aa000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000001', 1, 6);
    raise exception 'client inserted a report';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.court_busyness_typical limit 1; raise exception 'typical table readable';
    exception when insufficient_privilege then null; end;
end $$;

-- Held: a pending check-in, and an account under 24 hours old. Never shown live.
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000002"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000031', 0::smallint);
  assert r ->> 'status' = 'held', format('pending check-in: %s', r);
  assert (r -> 'live' ->> 'reports')::int = 1 and (r -> 'live' ->> 'free')::int = 3, format('held report shown live: %s', r);
end $$;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000013"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000033', 0::smallint);
  assert r ->> 'status' = 'held', format('new account: %s', r);
  assert (r -> 'live' ->> 'reports')::int = 1, format('new account report shown live: %s', r);
end $$;
-- Suspended accounts cannot report.
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000014"}';
do $$ begin
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000034', 1::smallint)$q$, 'account_suspended');
end $$;
-- Signed out: no report.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform public.report_busyness('ac000000-0000-0000-0000-000000000001', 1::smallint);
    raise exception 'anon reported'; exception when insufficient_privilege then null; end;
end $$;

-- Rate limit: 6 an hour.
reset role;
insert into public.rate_events (user_id, kind)
  select 'aa000000-0000-0000-0000-000000000004', 'busyness' from generate_series(1, 6);
set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000004"}';
do $$ begin
  perform pg_temp.expect_error($q$select public.report_busyness('ac000000-0000-0000-0000-000000000035', 4::smallint)$q$, 'rate_limited');
end $$;

-- Reports earn nothing.
reset role;
do $$ begin
  assert not exists (select 1 from public.points_ledger), 'reports earned points';
  assert (select count(*) from public.busyness_reports where status = 'held') = 2, 'held reports not stored';
end $$;

-- The live value -----------------------------------------------------------------------
-- Two reports: median ties toward fewer free; waiting needs at least half.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000015', 0, null, '5 minutes', 'counted', true);
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000015', 6, null, '6 minutes');
-- Stale for the map: newest 37 minutes old. An older report is dropped from latest_min.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000016', 2, null, '37 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000016', 4, null, '44 minutes');
-- Expired: only a report 46 minutes old.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000017', 2, null, '46 minutes');
-- Freshness: an old report is ignored once one is under 15 minutes.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000002', 0, null, '40 minutes');
-- Count changes: a 5 of 6 report, then the catalog says 4 courts.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000018', 5, null, '12 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000018', 1, null, '22 minutes');
update public.courts set court_count = 4 where id = 'ab000000-0000-0000-0000-000000000018';
-- Level ties toward fewer free; held, outlier and quarantined reports never count.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000003', null, 'none_free', '3 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000003', null, 'all_free', '4 minutes', 'held');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000007', 'ab000000-0000-0000-0000-000000000003', null, 'all_free', '4 minutes', 'outlier');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000003', null, 'all_free', '4 minutes', 'quarantined');

set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000009"}';
do $$
declare b jsonb;
begin
  b := public.court_busyness('ab000000-0000-0000-0000-000000000015');
  assert b -> 'live' = '{"free": 0, "total": 6, "level": null, "waiting": true, "reports": 2, "latest_min": 5}'::jsonb,
    format('two reports: %s', b -> 'live');
  b := public.court_busyness('ab000000-0000-0000-0000-000000000016');
  assert b -> 'live' = '{"free": 2, "total": 6, "level": null, "waiting": false, "reports": 2, "latest_min": 35}'::jsonb,
    format('stale: %s', b -> 'live');
  b := public.court_busyness('ab000000-0000-0000-0000-000000000017');
  assert b ? 'live' and b -> 'live' = 'null'::jsonb and (b ->> 'live_supported')::boolean, format('expired: %s', b);
  b := public.court_busyness('ab000000-0000-0000-0000-000000000002');
  assert b -> 'live' = '{"free": 12, "total": 12, "level": null, "waiting": false, "reports": 1, "latest_min": 0}'::jsonb,
    format('freshness: %s', b -> 'live');
  b := public.court_busyness('ab000000-0000-0000-0000-000000000018');
  assert b -> 'live' = '{"free": 1, "total": 4, "level": null, "waiting": false, "reports": 1, "latest_min": 20}'::jsonb,
    format('count change: %s', b -> 'live');
  b := public.court_busyness('ab000000-0000-0000-0000-000000000003');
  assert b -> 'live' = '{"free": null, "total": null, "level": "none_free", "waiting": false, "reports": 2, "latest_min": 0}'::jsonb,
    format('level tie: %s', b -> 'live');

  -- Exact keys, never a reporter or a time (acceptance 2).
  b := public.court_busyness('ab000000-0000-0000-0000-000000000001');
  assert (select array_agg(k order by k) from jsonb_object_keys(b) k)
    = array['in_season', 'live', 'live_supported', 'typical', 'typical_checkins', 'typical_players', 'typical_weeks'],
    format('court_busyness keys: %s', b);
  assert (select array_agg(k order by k) from jsonb_object_keys(b -> 'live') k)
    = array['free', 'latest_min', 'level', 'reports', 'total', 'waiting'],
    format('live keys: %s', b -> 'live');
  assert b::text !~ '(aa000000|user|reported_at|checkin_id|"at")', format('court_busyness leaks: %s', b);
end $$;

-- Every live value any function returns has latest_min as a multiple of 5 from 0 to 45.
do $$
declare v record;
begin
  for v in select * from public.courts_live(array(select id from public.courts)) loop
    assert v.latest_min % 5 = 0 and v.latest_min between 0 and 25, format('courts_live latest_min: %s', v.latest_min);
  end loop;
end $$;

-- Map: courts_live ---------------------------------------------------------------------
do $$
declare ids uuid[]; got uuid[];
begin
  select array_agg(c.court_id order by c.court_id) into got from public.courts_live(array[
    'ab000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000016', 'ab000000-0000-0000-0000-000000000017',
    'ab000000-0000-0000-0000-000000000004', 'ab000000-0000-0000-0000-000000000003'
  ]::uuid[]) c;
  -- The stale court (newest at 37 min) and the expired one get no badge.
  assert got = array['ab000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000003']::uuid[],
    format('courts_live: %s', got);
  assert (select row(free, total, level, latest_min)::text from public.courts_live(array['ab000000-0000-0000-0000-000000000001']::uuid[]))
    = '(3,6,,0)', 'courts_live row';
  -- At most 200 ids: the 201st is ignored.
  ids := array(select gen_random_uuid() from generate_series(1, 200)) || 'ab000000-0000-0000-0000-000000000001'::uuid;
  assert not exists (select 1 from public.courts_live(ids)), 'courts_live read past 200 ids';
end $$;

-- Display rules by court ---------------------------------------------------------------
do $$
declare b jsonb;
begin
  -- Members club and school: no busyness at all.
  b := public.court_busyness('ab000000-0000-0000-0000-000000000005');
  assert b -> 'live' = 'null' and b -> 'typical' = 'null' and not (b ->> 'live_supported')::boolean, format('members club: %s', b);
  b := public.court_busyness('ab000000-0000-0000-0000-000000000006');
  assert b -> 'live' = 'null' and b -> 'typical' = 'null' and not (b ->> 'live_supported')::boolean, format('school: %s', b);
  -- Pay and play: typical only.
  b := public.court_busyness('ab000000-0000-0000-0000-000000000004');
  assert b -> 'live' = 'null' and b -> 'typical' = '[]' and not (b ->> 'live_supported')::boolean, format('pay and play: %s', b);
  -- Out of season: nothing, and says so.
  b := public.court_busyness('ab000000-0000-0000-0000-000000000009');
  assert b -> 'live' = 'null' and b -> 'typical' = 'null' and not (b ->> 'in_season')::boolean, format('out of season: %s', b);
  -- Private and opted out: nothing at all.
  assert public.court_busyness('ab000000-0000-0000-0000-000000000007') is null, 'private court busyness';
  assert public.court_busyness('ab000000-0000-0000-0000-000000000011') is null, 'opted-out court busyness';
  assert public.court_busyness(gen_random_uuid()) is null, 'unknown court busyness';
end $$;

-- A court that opts out after reports disappears from both readers.
reset role;
update public.courts set opted_out = true where id = 'ab000000-0000-0000-0000-000000000015';
set local role authenticated;
do $$ begin
  assert public.court_busyness('ab000000-0000-0000-0000-000000000015') is null, 'opted out after reports';
  assert not exists (select 1 from public.courts_live(array['ab000000-0000-0000-0000-000000000015']::uuid[])), 'opted out on the map';
end $$;

-- Signed out: typical yes, live never (acceptance 4).
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare b jsonb;
begin
  b := public.court_busyness('ab000000-0000-0000-0000-000000000001');
  assert b -> 'live' = 'null' and (b ->> 'live_supported')::boolean and b -> 'typical' = '[]', format('anon court_busyness: %s', b);
  begin perform public.courts_live(array['ab000000-0000-0000-0000-000000000001']::uuid[]);
    raise exception 'anon read courts_live'; exception when insufficient_privilege then null; end;
end $$;

-- Rate limits on the readers.
reset role;
insert into public.rate_events (user_id, kind)
  select 'aa000000-0000-0000-0000-000000000010', k from generate_series(1, 300), unnest(array['courts_live', 'court_busyness']) k;
set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000010"}';
do $$ begin
  perform pg_temp.expect_error($q$select * from public.courts_live(array['ab000000-0000-0000-0000-000000000001']::uuid[])$q$, 'rate_limited');
  perform pg_temp.expect_error($q$select public.court_busyness('ab000000-0000-0000-0000-000000000001')$q$, 'rate_limited');
  -- Courts without live data are not limited.
  perform public.court_busyness('ab000000-0000-0000-0000-000000000005');
end $$;

-- Outliers and quarantine (acceptance 5) ---------------------------------------------------
reset role;
-- 3 reports at a 6-court site (threshold 2): 1, 1, then player 8 says 6.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000012', 1, null, '5 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000012', 1, null, '6 minutes');
-- Player 8 already has 2 outliers in the last 14 days; player 9 has one inside and one outside.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000016', 6, null, '4 days', 'outlier');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000017', 6, null, '8 days', 'outlier');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000009', 'ab000000-0000-0000-0000-000000000016', 6, null, '3 days', 'outlier');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000009', 'ab000000-0000-0000-0000-000000000017', 6, null, '15 days', 'outlier');
-- 5 reports at a 12-court site (threshold 4): 3, 4, 5, 8, then player 9 says 12.
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000013', 3, null, '2 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000006', 'ab000000-0000-0000-0000-000000000013', 4, null, '3 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000007', 'ab000000-0000-0000-0000-000000000013', 5, null, '4 minutes');
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000011', 'ab000000-0000-0000-0000-000000000013', 8, null, '5 minutes');
-- 8 reports at an unknown-count site: 5 none free, 2 some free, then player 12 says all free.
select pg_temp.fixture_report(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    'ab000000-0000-0000-0000-000000000014', null, case when i <= 5 then 'none_free' else 'some_free' end, (i || ' minutes')::interval)
  from generate_series(1, 7) i;
-- Check-ins for the reporters under test.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('ac000000-0000-0000-0000-000000000040', 'aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000012', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000041', 'aa000000-0000-0000-0000-000000000009', 'ab000000-0000-0000-0000-000000000013', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000042', 'aa000000-0000-0000-0000-000000000012', 'ab000000-0000-0000-0000-000000000014', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000043', 'aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000021', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000044', 'aa000000-0000-0000-0000-000000000009', 'ab000000-0000-0000-0000-000000000021', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  ('ac000000-0000-0000-0000-000000000045', 'aa000000-0000-0000-0000-000000000005', 'ab000000-0000-0000-0000-000000000021', now() - interval '30 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9);

set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000008"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000040', 6::smallint);
  -- Counted when sent, then the pass marks it: the live line keeps the two others.
  assert r = '{"status": "counted", "live": {"free": 1, "total": 6, "level": null, "waiting": false, "reports": 2, "latest_min": 5}}'::jsonb,
    format('3-report outlier: %s', r);
end $$;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000009"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000041', 12::smallint);
  assert (r -> 'live' ->> 'reports')::int = 4 and (r -> 'live' ->> 'free')::int = 4, format('5-report outlier: %s', r);
end $$;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000012"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000042', null, 'all_free');
  assert r -> 'live' = '{"free": null, "total": null, "level": "none_free", "waiting": false, "reports": 7, "latest_min": 0}'::jsonb,
    format('8-report outlier: %s', r);
end $$;

reset role;
do $$
declare got text;
begin
  -- Three reports: only player 8's 6 is an outlier.
  select string_agg(courts_free || ':' || status, ',' order by courts_free, status) into got
    from public.busyness_reports where court_id = 'ab000000-0000-0000-0000-000000000012';
  assert got = '1:counted,1:counted,6:outlier', format('3 reports: %s', got);
  -- Five reports: 12 is 7 from the median 5 (outlier); 8 is 3 away (kept).
  select string_agg(courts_free || ':' || status, ',' order by courts_free) into got
    from public.busyness_reports where court_id = 'ab000000-0000-0000-0000-000000000013';
  assert got = '3:counted,4:counted,5:counted,8:counted,12:outlier', format('5 reports: %s', got);
  -- Eight reports: all free is two steps from none free; some free is one.
  select string_agg(level || ':' || status, ',' order by level, status) into got
    from public.busyness_reports where court_id = 'ab000000-0000-0000-0000-000000000014';
  assert got = 'all_free:outlier,none_free:counted,none_free:counted,none_free:counted,none_free:counted,none_free:counted,some_free:counted,some_free:counted',
    format('8 reports: %s', got);
  -- Two reports far apart: no pass.
  assert (select public.busyness_mark_outliers(c) from public.courts c where c.id = 'ab000000-0000-0000-0000-000000000015') = 0,
    'outlier pass marked 2 reports';
  assert not exists (select 1 from public.busyness_reports where court_id = 'ab000000-0000-0000-0000-000000000015' and status <> 'counted'),
    'outlier pass ran on 2 reports';
  -- Player 8 reached 3 outliers in 14 days and is quarantined; player 9 did not (one is 15 days old).
  assert public.busyness_reporter_quarantined('aa000000-0000-0000-0000-000000000008'), 'player 8 not quarantined';
  assert not public.busyness_reporter_quarantined('aa000000-0000-0000-0000-000000000009'), 'player 9 quarantined';
end $$;

-- A quarantined player's next report reads as counted but is stored quarantined and never shown.
set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000008"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000043', 0::smallint);
  assert r = '{"status": "counted", "live": null}'::jsonb, format('quarantined report: %s', r);
end $$;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000009"}';
do $$
declare r jsonb;
begin
  r := public.report_busyness('ac000000-0000-0000-0000-000000000044', 5::smallint);
  assert r -> 'live' = '{"free": 5, "total": 6, "level": null, "waiting": false, "reports": 1, "latest_min": 0}'::jsonb,
    format('player 9 still counted: %s', r);
end $$;
reset role;
do $$ begin
  assert (select status from public.busyness_reports where checkin_id = 'ac000000-0000-0000-0000-000000000043') = 'quarantined',
    'quarantined report stored as counted';
end $$;
-- Quarantine lasts 14 days from the third outlier.
update public.rate_events set created_at = now() - interval '14 days 1 minute'
  where user_id = 'aa000000-0000-0000-0000-000000000008' and kind = 'busyness_quarantine';
do $$ begin
  assert not public.busyness_reporter_quarantined('aa000000-0000-0000-0000-000000000008'), 'quarantine outlived 14 days';
end $$;

-- Retention ---------------------------------------------------------------------------------
select pg_temp.fixture_report('aa000000-0000-0000-0000-000000000011', 'ab000000-0000-0000-0000-000000000021', 2, null, '14 days 1 minute');
do $$
declare before_n int;
begin
  select count(*) into before_n from public.busyness_reports;
  perform public.purge_checkin_locations();
  assert not exists (select 1 from public.busyness_reports where reported_at < now() - interval '14 days'), 'old reports survived purge';
  assert (select count(*) from public.busyness_reports) = before_n - 2, 'purge removed recent reports';
  assert not exists (select 1 from public.rate_events where kind = 'busyness_quarantine'), 'old quarantine mark survived purge';
end $$;
-- Account deletion cascades.
delete from auth.users where id = 'aa000000-0000-0000-0000-000000000006';
do $$ begin
  assert not exists (select 1 from public.busyness_reports where user_id = 'aa000000-0000-0000-0000-000000000006'), 'reports outlived the account';
end $$;

-- Typical busyness (acceptance 3, task B2) ----------------------------------------------------
-- Base: a New York day one week ago. Every visit below is on that weekday.
create temp table base as select date_trunc('day', now() at time zone 'America/New_York') - interval '7 days' as d;
grant select on base to anon;
update public.busyness_settings set busyness_since = (now() at time zone 'America/New_York')::date - 365;
-- 10 am: players 1 to 5 in the last two weeks; player 7 twice on one day (counts once).
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000019',
    (select d from base) - ((i % 2) * interval '7 days') + interval '10 hours 15 minutes')
  from generate_series(1, 5) i;
select pg_temp.visit('aa000000-0000-0000-0000-000000000007', 'ab000000-0000-0000-0000-000000000019', (select d from base) + interval '10 hours 5 minutes');
select pg_temp.visit('aa000000-0000-0000-0000-000000000007', 'ab000000-0000-0000-0000-000000000019', (select d from base) + interval '10 hours 40 minutes', 'verified', '2000-01-02');
-- Noon: players 1 to 5 once each, two weeks ago.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000019',
    (select d from base) - interval '14 days' + interval '12 hours 30 minutes', 'verified', '2000-02-01'::date + i)
  from generate_series(1, 5) i;
-- 2 pm: one player on 5 different days makes no cell.
select pg_temp.visit('aa000000-0000-0000-0000-000000000008', 'ab000000-0000-0000-0000-000000000019',
    (select d from base) - (i * interval '7 days') + interval '14 hours')
  from generate_series(0, 4) i;
-- 6 pm: 4 verified players, plus a pending and a rejected one: no cell.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000019',
    (select d from base) + interval '18 hours', case i when 5 then 'pending' when 7 then 'rejected' else 'verified' end::public.checkin_status,
    '2000-03-01'::date + i)
  from generate_series(1, 7) i where i <> 6;
-- 8 pm: 5 players, 9 weeks ago: outside the window.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000019',
    (select d from base) - interval '56 days' + interval '20 hours', 'verified', '2000-04-01'::date + i)
  from generate_series(1, 5) i;
-- 8 am: 5 players, three weeks ago (dropped once busyness_since is two weeks ago).
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000019',
    (select d from base) - interval '14 days' + interval '8 hours', 'verified', '2000-05-01'::date + i)
  from generate_series(1, 5) i;
-- Members club: 5 players at 10 am, never a cell.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000020',
    (select d from base) + interval '10 hours')
  from generate_series(1, 5) i;
-- Unknown access (may be an unclassified club): 5 players at 10 am, never a cell.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000022',
    (select d from base) + interval '10 hours')
  from generate_series(1, 5) i;
-- Pay and play: 5 players at 7 pm; typical only, no live.
select pg_temp.visit(('aa000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'ab000000-0000-0000-0000-000000000004',
    (select d from base) + interval '19 hours', 'verified', '2000-06-01'::date + i)
  from generate_series(1, 5) i;

do $$
declare n int; got text; dow0 int := extract(dow from (select d from base))::int;
begin
  n := public.compute_busyness_typical();
  select string_agg(format('%s/%s %s:%s:%s', t.dow, t.hour, t.players, t.checkins, t.share), ',' order by t.hour) into got
    from public.court_busyness_typical t where t.court_id = 'ab000000-0000-0000-0000-000000000019';
  assert got = format('%s/8 5:5:0.833,%s/10 6:6:1,%s/12 5:5:0.833', dow0, dow0, dow0), format('typical park cells: %s', got);
  assert not exists (select 1 from public.court_busyness_typical where court_id = 'ab000000-0000-0000-0000-000000000020'),
    'members club has typical cells';
  assert not exists (select 1 from public.court_busyness_typical where court_id = 'ab000000-0000-0000-0000-000000000022'),
    'unknown access court has typical cells';
  assert exists (select 1 from public.court_busyness_typical where court_id = 'ab000000-0000-0000-0000-000000000004' and hour = 19),
    'pay and play has no typical cell';
  assert not exists (select 1 from public.court_busyness_typical where players < 5), 'a cell under 5 players';
  assert n = (select count(*) from public.court_busyness_typical), format('cells stored: %s', n);

  -- busyness_since two weeks ago (a New York date): the 8 am visits three weeks ago drop out.
  update public.busyness_settings set busyness_since = (select d from base)::date - 13;
  perform public.compute_busyness_typical();
  select string_agg(t.hour::text, ',' order by t.hour) into got
    from public.court_busyness_typical t where t.court_id = 'ab000000-0000-0000-0000-000000000019';
  assert got = '10', format('cells after busyness_since: %s', got);

  -- Before launch nothing is stored.
  update public.busyness_settings set busyness_since = (now() at time zone 'America/New_York')::date + 1;
  assert public.compute_busyness_typical() = 0, 'cells before busyness_since';
  update public.busyness_settings set busyness_since = (now() at time zone 'America/New_York')::date - 365;
  perform public.compute_busyness_typical();
end $$;

-- Typical through court_busyness, signed out.
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare b jsonb; dow0 int := extract(dow from (select d from base))::int;
begin
  b := public.court_busyness('ab000000-0000-0000-0000-000000000019');
  assert b -> 'typical' = format('[{"dow": %s, "hour": 8, "share": 0.833}, {"dow": %s, "hour": 10, "share": 1}, {"dow": %s, "hour": 12, "share": 0.833}]',
    dow0, dow0, dow0)::jsonb, format('typical: %s', b -> 'typical');
  -- 16 check-ins by 6 players (1 to 5 and 7) over 8 weeks.
  assert (b ->> 'typical_checkins')::int = 16 and (b ->> 'typical_players')::int = 6 and (b ->> 'typical_weeks')::int = 8,
    format('typical counts: %s', b);
  assert b -> 'live' = 'null', 'anon sees live';
  b := public.court_busyness('ab000000-0000-0000-0000-000000000020');
  assert b -> 'typical' = 'null' and b -> 'typical_checkins' = 'null', format('members club typical: %s', b);
  b := public.court_busyness('ab000000-0000-0000-0000-000000000004');
  assert jsonb_array_length(b -> 'typical') = 1 and b -> 'live' = 'null', format('pay and play typical: %s', b);
end $$;

-- A shorter window since launch reads as fewer weeks.
reset role;
update public.busyness_settings set busyness_since = (select d from base)::date - 13;
select public.compute_busyness_typical();
set local role anon;
do $$
declare b jsonb;
begin
  b := public.court_busyness('ab000000-0000-0000-0000-000000000019');
  assert (b ->> 'typical_weeks')::int = 3, format('weeks since launch: %s', b ->> 'typical_weeks');
  assert (b ->> 'typical_checkins')::int = 6 and (b ->> 'typical_players')::int = 6, format('counts since launch: %s', b);
end $$;

-- The nightly job and the helpers are not callable by clients.
do $$ begin
  begin perform public.compute_busyness_typical(); raise exception 'anon ran compute_busyness_typical';
    exception when insufficient_privilege then null; end;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000001"}';
do $$ begin
  begin perform public.compute_busyness_typical(); raise exception 'client ran compute_busyness_typical';
    exception when insufficient_privilege then null; end;
  begin perform public.busyness_mark_outliers(null::public.courts); raise exception 'client ran the outlier pass';
    exception when insufficient_privilege then null; end;
  begin perform public.busyness_since(); raise exception 'client read busyness_since';
    exception when insufficient_privilege then null; end;
end $$;

\echo 'busyness_test: all assertions passed'
rollback;
