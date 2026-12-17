-- Planning notifications and the permit wallet (supabase/migrations/20261228400000_alerts_permits.sql,
-- docs/specs/notifications.md section 8, docs/specs/seasons-permits.md): saved-court alerts
-- and their weekly limit, the rate nudge (verified only, inside the window), the Saturday
-- streak reminder, permit reminders, the 9 PM to 8 AM window, daily caps, switches, the
-- wallet's RLS and retention, and push-send's defer.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- A fixed clock: the Saturday 7 to 13 days from now, 9:30 AM New York.
create temp table t_clock as
  select ((d + ((6 - extract(isodow from d)::int + 7) % 7)) + time '09:30') at time zone 'America/New_York' as sat
  from (select (now() at time zone 'America/New_York')::date + 7 as d) x;
grant select on t_clock to anon, authenticated;
create function pg_temp.sat() returns timestamptz language sql stable as $$ select sat from t_clock $$;
create function pg_temp.sat_date() returns date language sql stable as $$
  select (sat at time zone 'America/New_York')::date from t_clock $$;

-- ann saves courts and has a phone; ben saves with alerts off; cat saves with no phone;
-- dan plays (rate nudge); eve has a streak; fay played this week; gus has one week; hal holds a permit.
insert into auth.users (id) values
  ('b5a00000-0000-0000-0000-00000000000a'), ('b5a00000-0000-0000-0000-00000000000b'),
  ('b5a00000-0000-0000-0000-00000000000c'), ('b5a00000-0000-0000-0000-00000000000d'),
  ('b5a00000-0000-0000-0000-00000000000e'), ('b5a00000-0000-0000-0000-00000000000f'),
  ('b5a00000-0000-0000-0000-000000000010'), ('b5a00000-0000-0000-0000-000000000011');
-- Adults: streak reminders go only to an 18+ band (20261231000000_age_13_plus.sql).
update public.profiles set age_band = '18_plus' where id::text like 'b5a00000-%';
insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[alr-ann]', 'b5a00000-0000-0000-0000-00000000000a', 'ios'),
  ('ExponentPushToken[alr-ben]', 'b5a00000-0000-0000-0000-00000000000b', 'ios'),
  ('ExponentPushToken[alr-dan]', 'b5a00000-0000-0000-0000-00000000000d', 'ios'),
  ('ExponentPushToken[alr-eve]', 'b5a00000-0000-0000-0000-00000000000e', 'ios'),
  ('ExponentPushToken[alr-fay]', 'b5a00000-0000-0000-0000-00000000000f', 'ios'),
  ('ExponentPushToken[alr-gus]', 'b5a00000-0000-0000-0000-000000000010', 'ios'),
  ('ExponentPushToken[alr-hal]', 'b5a00000-0000-0000-0000-000000000011', 'ios');
insert into public.notification_prefs (user_id, court_alert) values ('b5a00000-0000-0000-0000-00000000000b', false);

insert into public.venues (id, name, borough, centroid) values
  ('b5a10000-0000-0000-0000-000000000001', 'Alert Park', 'Queens', 'SRID=4326;POINT(-73.7000 40.7000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license,
                           borough, venue_id, indoor) values
  ('b5a20000-0000-0000-0000-000000000001', 'Alert Park Courts', 'SRID=4326;POINT(-73.7000 40.7000)', 'permit', 'open',
   'approved', 't', 'alr1', 'test', 'Queens', 'b5a10000-0000-0000-0000-000000000001', false),
  ('b5a20000-0000-0000-0000-000000000002', 'Alert Park Bubble', 'SRID=4326;POINT(-73.7001 40.7001)', 'pay_and_play', 'open',
   'approved', 't', 'alr2', 'test', 'Queens', 'b5a10000-0000-0000-0000-000000000001', true),
  ('b5a20000-0000-0000-0000-000000000003', 'Alert Residents', 'SRID=4326;POINT(-73.7100 40.7100)', 'private', 'open',
   'approved', 't', 'alr3', 'test', 'Queens', null, true),
  ('b5a20000-0000-0000-0000-000000000004', 'Alert Solo', 'SRID=4326;POINT(-73.7200 40.7200)', 'public', 'open',
   'approved', 't', 'alr4', 'test', 'Queens', null, false);
insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, source_url, checked_on) values
  ('b5a20000-0000-0000-0000-000000000002', 0, 'court_time', 'Court, prime', 9000, 'hour', 'https://example.com/p', current_date);
insert into public.saved_courts (user_id, court_id, kind) values
  ('b5a00000-0000-0000-0000-00000000000a', 'b5a20000-0000-0000-0000-000000000001', 'favorite'),
  ('b5a00000-0000-0000-0000-00000000000a', 'b5a20000-0000-0000-0000-000000000003', 'favorite'),
  ('b5a00000-0000-0000-0000-00000000000b', 'b5a20000-0000-0000-0000-000000000002', 'favorite'),
  ('b5a00000-0000-0000-0000-00000000000c', 'b5a20000-0000-0000-0000-000000000001', 'favorite');

-- Grants and RLS ---------------------------------------------------------------------------
set local role anon;
do $$ begin
  begin perform 1 from public.permit_wallet; raise exception 'anon read the wallet'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.court_alert_state; raise exception 'anon read alert state'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ declare t text; begin
  -- The wallet holds only the permit type and its expiry: no number, no photo, no name.
  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
          where table_schema = 'public' and table_name = 'permit_wallet')
    = 'user_id,permit,expires_on,reminded_for,created_at,updated_at', 'permit_wallet columns changed';
  assert not has_column_privilege('authenticated', 'public.permit_wallet', 'reminded_for', 'update')
    and not has_column_privilege('authenticated', 'public.permit_wallet', 'reminded_for', 'insert')
    and not has_column_privilege('authenticated', 'public.permit_wallet', 'user_id', 'update'),
    'clients can write reminder state';
  foreach t in array array['enqueue_court_alerts(timestamptz)', 'enqueue_rate_nudges(timestamptz)',
      'enqueue_streak_reminders(timestamptz)', 'enqueue_permit_reminders(timestamptz)', 'push_defer(bigint[])',
      'purge_permit_wallet()', 'notify_enqueue_planned(uuid, text, text, text, text, text, timestamptz, timestamptz)',
      'defer_planning_quiet(timestamptz)', 'court_alert_current(date)'] loop
    assert not has_function_privilege('authenticated', format('public.%s', t), 'execute')
      and not has_function_privilege('anon', format('public.%s', t), 'execute'), format('a client can call %s', t);
  end loop;
end $$;
do $$ declare t text; begin
  foreach t in array array['enqueue_court_alerts(timestamptz)', 'enqueue_rate_nudges(timestamptz)',
      'enqueue_streak_reminders(timestamptz)', 'enqueue_permit_reminders(timestamptz)', 'push_defer(bigint[])',
      'purge_permit_wallet()'] loop
    assert has_function_privilege('service_role', format('public.%s', t), 'execute'), format('service role cannot call %s', t);
  end loop;
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "b5a00000-0000-0000-0000-000000000011"}';
do $$ begin
  insert into public.permit_wallet (expires_on) values (pg_temp.sat_date() + 5);
  assert (select count(*) from public.permit_wallet) = 1, 'hal sees his wallet';
  begin update public.permit_wallet set reminded_for = current_date; raise exception 'reminded_for writable';
    exception when insufficient_privilege then null; end;
  begin update public.permit_wallet set expires_on = current_date + 1000; raise exception 'far expiry saved';
    exception when check_violation then null; end;
  begin insert into public.permit_wallet (user_id, expires_on) values ('b5a00000-0000-0000-0000-00000000000a', current_date + 30);
    raise exception 'wallet row for someone else'; exception when insufficient_privilege then null; end;
  -- New switches are the player's own.
  insert into public.notification_prefs (user_id, streak_reminder) values ('b5a00000-0000-0000-0000-000000000011', true);
  update public.notification_prefs set rate_nudge = false, court_alert = false, permit_reminder = true
    where user_id = 'b5a00000-0000-0000-0000-000000000011';
  update public.notification_prefs set rate_nudge = true, court_alert = true;
end $$;
set local request.jwt.claims = '{"sub": "b5a00000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select count(*) from public.permit_wallet) = 0, 'ann sees hal''s wallet';
  update public.permit_wallet set expires_on = current_date + 20;
  delete from public.permit_wallet;
end $$;
reset role;
do $$ begin
  assert (select expires_on from public.permit_wallet where user_id = 'b5a00000-0000-0000-0000-000000000011')
    = pg_temp.sat_date() + 5, 'ann changed hal''s wallet';
end $$;

-- Defaults: no row means the new kinds are on. -----------------------------------------------
do $$ begin
  assert public.notification_wanted('b5a00000-0000-0000-0000-00000000000d', 'court_alert')
    and public.notification_wanted('b5a00000-0000-0000-0000-00000000000d', 'rate_nudge')
    and public.notification_wanted('b5a00000-0000-0000-0000-00000000000d', 'streak_reminder')
    and public.notification_wanted('b5a00000-0000-0000-0000-00000000000d', 'permit_reminder'), 'new kinds default on';
  assert not public.notification_wanted('b5a00000-0000-0000-0000-00000000000d', 'weekly_open'), 'weekly_open turned on';
end $$;

-- 1. Saved-court alerts --------------------------------------------------------------------
do $$
declare r public.notification_outbox; n int;
begin
  -- First run records the courts and tells nobody.
  n := public.enqueue_court_alerts(pg_temp.sat());
  assert n = 0, format('first run queued %s', n);
  assert (select count(*) from public.court_alert_state where court_id::text like 'b5a2%') = 2,
    'state for the saved public courts and their venue rows';
  assert not exists (select 1 from public.court_alert_state where court_id = 'b5a20000-0000-0000-0000-000000000003'),
    'state kept for a private court';
  assert not exists (select 1 from public.court_alert_state where court_id = 'b5a20000-0000-0000-0000-000000000004'),
    'state kept for a court nobody saved';

  -- Nothing changed: nothing queued.
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '1 hour') = 0, 'no change queued an alert';

  -- The bubble's price changes. Ann saved the park row of the same venue, so she hears; ben
  -- turned alerts off; cat has no phone.
  update public.court_prices set amount_cents = 9500 where court_id = 'b5a20000-0000-0000-0000-000000000002';
  n := public.enqueue_court_alerts(pg_temp.sat() + interval '2 hours');
  assert n = 1, format('price change queued %s', n);
  select * into r from public.notification_outbox where kind = 'court_alert' and user_id = 'b5a00000-0000-0000-0000-00000000000a';
  assert r.title = 'Prices changed' and r.body = 'The listed prices at Alert Park changed. See what it costs now.'
    and r.url = '/court/b5a20000-0000-0000-0000-000000000002', format('price alert: %s', r);
  assert r.send_after = pg_temp.sat() + interval '2 hours', 'daytime alert delayed';
  assert not exists (select 1 from public.notification_outbox where kind = 'court_alert'
    and user_id in ('b5a00000-0000-0000-0000-00000000000b', 'b5a00000-0000-0000-0000-00000000000c')), 'alert to ben or cat';

  -- A label rewording is not a price change.
  update public.court_prices set label = 'Court time, prime' where court_id = 'b5a20000-0000-0000-0000-000000000002';
  assert public.court_price_sig('b5a20000-0000-0000-0000-000000000002')
    = (select price_sig from public.court_alert_state where court_id = 'b5a20000-0000-0000-0000-000000000002'),
    'a label change moved the price digest';

  -- Hours change the same week: the weekly limit per venue holds.
  update public.courts set hours = '{"mon": [["07:00", "21:00"]]}' where id = 'b5a20000-0000-0000-0000-000000000001';
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '3 hours') = 0, 'first hours listed counted as a change';
  update public.courts set hours = '{"mon": [["08:00", "21:00"]]}' where id = 'b5a20000-0000-0000-0000-000000000001';
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '4 hours') = 0, 'second alert in a week';

  -- A closing is not an alert; reopening a week later is.
  update public.courts set status = 'closed' where id = 'b5a20000-0000-0000-0000-000000000001';
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '8 days') = 0, 'a closing was notified';
  update public.courts set status = 'open' where id = 'b5a20000-0000-0000-0000-000000000001';
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '8 days 1 hour') = 1, 'reopening not notified';
  select * into r from public.notification_outbox where kind = 'court_alert' and user_id = 'b5a00000-0000-0000-0000-00000000000a'
    order by id desc limit 1;
  assert r.title = 'Open again' and r.body = 'Alert Park is open again.', format('reopen alert: %s', r);

  -- Season start: the state says out of season, today is in season (year-round row).
  update public.court_alert_state set in_season = false where court_id = 'b5a20000-0000-0000-0000-000000000002';
  delete from public.notification_outbox where kind = 'court_alert';
  update public.notification_prefs set court_alert = true where user_id = 'b5a00000-0000-0000-0000-00000000000b';
  -- At 11 PM: queued for 8 AM the next morning.
  assert public.enqueue_court_alerts(pg_temp.sat() + interval '20 days 13 hours 30 minutes') = 2, 'season start not notified';
  select * into r from public.notification_outbox where kind = 'court_alert' and user_id = 'b5a00000-0000-0000-0000-00000000000b';
  assert r.title = 'Open for the season' and r.body = 'Alert Park is open for the season.', format('season alert: %s', r);
  assert r.send_after = ((pg_temp.sat_date() + 21) + time '08:00') at time zone 'America/New_York',
    format('night alert not held for 8 AM: %s', r.send_after);

  -- Unsaving forgets the court.
  delete from public.saved_courts where court_id in ('b5a20000-0000-0000-0000-000000000001', 'b5a20000-0000-0000-0000-000000000002');
  perform public.enqueue_court_alerts(pg_temp.sat() + interval '30 days');
  assert not exists (select 1 from public.court_alert_state where court_id::text like 'b5a2%'), 'state kept after unsaving';
end $$;

-- Quiet window and caps --------------------------------------------------------------------
do $$
declare v_night timestamptz := ((pg_temp.sat_date() + 40) + time '21:30') at time zone 'America/New_York';
        v_day timestamptz := ((pg_temp.sat_date() + 42) + time '10:00') at time zone 'America/New_York';
        v_id bigint;
begin
  -- 9:30 PM is inside the planning window even with the player's own quiet hours off.
  insert into public.notification_prefs (user_id, quiet_hours) values ('b5a00000-0000-0000-0000-00000000000d', false);
  v_id := public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'court_alert', 't', 'b', '/home', 'alr-q1', null, v_night);
  assert (select send_after from public.notification_outbox where id = v_id)
    = ((pg_temp.sat_date() + 41) + time '08:00') at time zone 'America/New_York', '9:30 PM message not held';
  -- A message that would expire before 8 AM is dropped.
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'court_alert', 't', 'b', '/home', 'alr-q2',
    v_night + interval '2 hours', v_night) is null, 'expiring night message queued';
  -- Non-planning kinds are refused here.
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'friend_request', 't', 'b', '/friends', 'alr-q3',
    null, v_day) is null, 'planned helper queued a friend request';

  -- Caps: court_alert 2 a day, 3 planning messages in all.
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'court_alert', 't', 'b', '/home', 'alr-c1', null, v_day) is not null;
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'court_alert', 't', 'b', '/home', 'alr-c2', null, v_day) is not null;
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'court_alert', 't', 'b', '/home', 'alr-c3', null, v_day) is null,
    'third court alert in a day';
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'permit_reminder', 't', 'b', '/permit', 'alr-c4', null, v_day) is not null;
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'streak_reminder', 't', 'b', '/home', 'alr-c5', null, v_day) is null,
    'fourth planning message in a day';
  -- The next day starts fresh.
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'streak_reminder', 't', 'b', '/home', 'alr-c6', null,
    v_day + interval '1 day') is not null, 'next day capped';
  -- A switch off stops the kind.
  update public.notification_prefs set permit_reminder = false where user_id = 'b5a00000-0000-0000-0000-00000000000d';
  assert public.notify_enqueue_planned('b5a00000-0000-0000-0000-00000000000d', 'permit_reminder', 't', 'b', '/permit', 'alr-c7', null,
    v_day + interval '2 days') is null, 'queued a kind turned off';
  delete from public.notification_outbox where user_id = 'b5a00000-0000-0000-0000-00000000000d';
end $$;

-- defer_planning_quiet and push_defer -----------------------------------------------------
do $$
declare v_at timestamptz := ((pg_temp.sat_date() + 50) + time '22:00') at time zone 'America/New_York';
        v_plan bigint; v_friend bigint;
begin
  delete from public.notification_outbox where user_id::text like 'b5a0%';
  insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after)
    values ('b5a00000-0000-0000-0000-00000000000d', 'rate_nudge', 't', 'b', '/home', 'alr-d1', v_at - interval '2 hours')
    returning id into v_plan;
  insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after)
    values ('b5a00000-0000-0000-0000-00000000000d', 'friend_request', 't', 'b', '/friends', 'alr-d2', v_at - interval '2 hours')
    returning id into v_friend;
  assert public.defer_planning_quiet(v_at) = 1, 'defer moved the wrong rows';
  assert (select send_after from public.notification_outbox where id = v_plan)
    = ((pg_temp.sat_date() + 51) + time '08:00') at time zone 'America/New_York', 'planning row not moved to 8 AM';
  assert (select send_after from public.notification_outbox where id = v_friend) = v_at - interval '2 hours', 'friend row moved';
  assert public.defer_planning_quiet(((pg_temp.sat_date() + 50) + time '12:00') at time zone 'America/New_York') = 0, 'daytime defer';

  update public.notification_outbox set status = 'sending', attempts = 1, claimed_at = now() where id = v_plan;
  perform public.push_defer(array[v_plan]);
  assert (select status = 'pending' and attempts = 0 and claimed_at is null and send_after > now()
          from public.notification_outbox where id = v_plan), 'push_defer did not requeue';
  delete from public.notification_outbox where user_id = 'b5a00000-0000-0000-0000-00000000000d';
end $$;

-- 2. Rate nudge ----------------------------------------------------------------------------
do $$
declare r public.notification_outbox; v_yday timestamptz := pg_temp.sat() - interval '18 hours 30 minutes';
begin
  -- dan: a verified check-in yesterday at 3 PM (unrated) and a pending one later that day.
  insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
    ('b5a30000-0000-0000-0000-000000000001', 'b5a00000-0000-0000-0000-00000000000d', 'b5a20000-0000-0000-0000-000000000004',
     v_yday, (v_yday at time zone 'America/New_York')::date, 'verified', 1),
    ('b5a30000-0000-0000-0000-000000000002', 'b5a00000-0000-0000-0000-00000000000d', 'b5a20000-0000-0000-0000-000000000002',
     v_yday + interval '2 hours', (v_yday at time zone 'America/New_York')::date, 'pending', 0.5),
  -- gus: a pending check-in only.
    ('b5a30000-0000-0000-0000-000000000003', 'b5a00000-0000-0000-0000-000000000010', 'b5a20000-0000-0000-0000-000000000004',
     v_yday, (v_yday at time zone 'America/New_York')::date, 'pending', 0.5),
  -- fay: a verified check-in she already rated.
    ('b5a30000-0000-0000-0000-000000000004', 'b5a00000-0000-0000-0000-00000000000f', 'b5a20000-0000-0000-0000-000000000004',
     v_yday, (v_yday at time zone 'America/New_York')::date, 'verified', 1);
  insert into public.court_ratings (user_id, court_id, checkin_id, meters, created_at)
    values ('b5a00000-0000-0000-0000-00000000000f', 'b5a20000-0000-0000-0000-000000000004',
            'b5a30000-0000-0000-0000-000000000004', '{"surface": 4}', v_yday + interval '1 hour');

  assert public.enqueue_rate_nudges(pg_temp.sat() - interval '1 hour') = 0, 'nudged before 9 AM';
  assert public.enqueue_rate_nudges(pg_temp.sat()) = 1, 'nudge count';
  select * into r from public.notification_outbox where kind = 'rate_nudge';
  -- Never the court on the lock screen (20261229100100_rate_nudge_copy.sql).
  assert r.user_id = 'b5a00000-0000-0000-0000-00000000000d' and r.title = 'Rate yesterday''s court?'
    and r.body not like '%Alert Solo%'
    and r.url = '/rate/b5a30000-0000-0000-0000-000000000001'
    and r.expires_at = v_yday + interval '48 hours', format('nudge row: %s', r);
  -- Reruns add nothing.
  assert public.enqueue_rate_nudges(pg_temp.sat() + interval '1 hour') = 0, 'nudge repeated';
  -- Two days later the check-in is not "yesterday".
  assert public.enqueue_rate_nudges(pg_temp.sat() + interval '1 day') = 0, 'nudged a check-in from two days ago';
  delete from public.notification_outbox where kind = 'rate_nudge';
  delete from public.checkins where id::text like 'b5a3%';
end $$;

-- 3. Saturday streak reminder ----------------------------------------------------------------
do $$
declare r public.notification_outbox; v_mon date := pg_temp.sat_date() - 5;
begin
  insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score) values
    -- eve: the last two weeks, not this one (a 2-week streak about to end).
    ('b5a00000-0000-0000-0000-00000000000e', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 3)::timestamp at time zone 'America/New_York', v_mon - 3, 'verified', 1),
    ('b5a00000-0000-0000-0000-00000000000e', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 10)::timestamp at time zone 'America/New_York', v_mon - 10, 'verified', 1),
    -- an older week after a gap does not count.
    ('b5a00000-0000-0000-0000-00000000000e', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 24)::timestamp at time zone 'America/New_York', v_mon - 24, 'verified', 1),
    -- fay: the same two weeks and a pending check-in this week.
    ('b5a00000-0000-0000-0000-00000000000f', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 1)::timestamp at time zone 'America/New_York', v_mon - 1, 'verified', 1),
    ('b5a00000-0000-0000-0000-00000000000f', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 7)::timestamp at time zone 'America/New_York', v_mon - 7, 'verified', 1),
    ('b5a00000-0000-0000-0000-00000000000f', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon + 2)::timestamp at time zone 'America/New_York', v_mon + 2, 'pending', 0.5),
    -- gus: last week only (a 1-week streak).
    ('b5a00000-0000-0000-0000-000000000010', 'b5a20000-0000-0000-0000-000000000004',
     (v_mon - 2)::timestamp at time zone 'America/New_York', v_mon - 2, 'verified', 1);

  assert public.enqueue_streak_reminders(pg_temp.sat() - interval '1 day') = 0, 'reminded on a Friday';
  assert public.enqueue_streak_reminders(pg_temp.sat() + interval '3 hours') = 0, 'reminded after noon';
  assert public.enqueue_streak_reminders(pg_temp.sat()) = 1, 'streak reminder count';
  select * into r from public.notification_outbox where kind = 'streak_reminder';
  assert r.user_id = 'b5a00000-0000-0000-0000-00000000000e'
    and r.body = 'Your 2-week streak ends Sunday night. One match this weekend keeps it.' and r.url = '/home',
    format('streak row: %s', r);
  assert public.enqueue_streak_reminders(pg_temp.sat() + interval '1 hour') = 0, 'streak reminder repeated';
  -- The switch turns it off.
  delete from public.notification_outbox where kind = 'streak_reminder';
  insert into public.notification_prefs (user_id, streak_reminder) values ('b5a00000-0000-0000-0000-00000000000e', false);
  assert public.enqueue_streak_reminders(pg_temp.sat() + interval '7 days') = 0, 'reminded with the switch off';
end $$;

-- 4. Permit reminder -----------------------------------------------------------------------
do $$
declare r public.notification_outbox;
begin
  -- Hal's permit runs out in 5 days.
  assert public.enqueue_permit_reminders(pg_temp.sat() - interval '2 hours') = 0, 'permit reminder before 9 AM';
  assert public.enqueue_permit_reminders(pg_temp.sat()) = 1, 'permit reminder count';
  select * into r from public.notification_outbox where kind = 'permit_reminder';
  assert r.user_id = 'b5a00000-0000-0000-0000-000000000011' and r.url = '/permit'
    and r.body = 'Your NYC Parks tennis permit runs out ' || to_char(pg_temp.sat_date() + 5, 'Dy, Mon FMDD') || '.',
    format('permit row: %s', r);
  assert (select reminded_for from public.permit_wallet where user_id = 'b5a00000-0000-0000-0000-000000000011')
    = pg_temp.sat_date() + 5, 'reminder not recorded';
  assert public.enqueue_permit_reminders(pg_temp.sat() + interval '1 day') = 0, 'permit reminded twice';
end $$;
-- A new expiry re-arms it.
set local role authenticated;
set local request.jwt.claims = '{"sub": "b5a00000-0000-0000-0000-000000000011"}';
update public.permit_wallet set expires_on = pg_temp.sat_date() + 30;
reset role;
do $$ begin
  assert (select reminded_for from public.permit_wallet where user_id = 'b5a00000-0000-0000-0000-000000000011') is null,
    'new expiry kept the old reminder';
  assert public.enqueue_permit_reminders(pg_temp.sat() + interval '1 day') = 0, 'reminded 30 days early';
  -- Retention: 60 days after expiry the row goes.
  set local session_replication_role = replica;
  insert into public.permit_wallet (user_id, expires_on) values ('b5a00000-0000-0000-0000-000000000010', (now() at time zone 'America/New_York')::date - 61);
  set local session_replication_role = origin;
  assert public.purge_permit_wallet() = 1, 'purge count';
  assert exists (select 1 from public.permit_wallet where user_id = 'b5a00000-0000-0000-0000-000000000011'), 'purged a live permit';
end $$;

-- Account deletion takes the wallet. --------------------------------------------------------
delete from auth.users where id = 'b5a00000-0000-0000-0000-000000000011';
do $$ begin
  assert not exists (select 1 from public.permit_wallet where user_id = 'b5a00000-0000-0000-0000-000000000011'), 'wallet outlived the account';
end $$;

\echo 'alerts_permits_test: all assertions passed'
rollback;
