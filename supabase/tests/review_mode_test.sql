-- App Review check-in mode (supabase/migrations/20261230000000_review_mode.sql,
-- docs/specs/checkin.md section 4.3): a check-in recorded with the reason review_mode is the
-- reviewer's own record and nothing else. No points, ratings, rankings, tips, reports, gallery,
-- friends activity, busyness or streak. Also the court a review account may check in at, the
-- ops counters, and a guard on every function that still compares status to 'verified'.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- 01 rev (the review account), 02 pat (a player), 03 fay (follows both).
insert into auth.users (id, created_at)
  select format('d7000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, timestamptz '2026-11-01 12:00-05'
  from generate_series(1, 3) i;
update public.profiles p set username = n.name, age_band = '18_plus', terms_accepted_at = now(),
  terms_version = public.current_terms_version()
from (values
  ('d7000000-0000-0000-0000-000000000001'::uuid, 'rev'), ('d7000000-0000-0000-0000-000000000002'::uuid, 'pat'),
  ('d7000000-0000-0000-0000-000000000003'::uuid, 'fay')
) as n(id, name)
where p.id = n.id;
insert into public.follows (follower_id, followee_id, status, accepted_at, created_at) values
  ('d7000000-0000-0000-0000-000000000003', 'd7000000-0000-0000-0000-000000000001', 'accepted', now(), now()),
  ('d7000000-0000-0000-0000-000000000003', 'd7000000-0000-0000-0000-000000000002', 'accepted', now(), now());
insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[rvm-rev]', 'd7000000-0000-0000-0000-000000000001', 'ios'),
  ('ExponentPushToken[rvm-pat]', 'd7000000-0000-0000-0000-000000000002', 'ios');

-- 11 open public court, 12 open pay-and-play, 13 closed, 14 out of season, 15 members club,
-- 16 private, 17 rejected.
insert into public.courts (id, name, location, access, status, review_status, surfaces, season_open_md, season_close_md,
    court_count, source_name, source_id, source_license) values
  ('d7100000-0000-0000-0000-000000000011', 'Review Park', 'SRID=4326;POINT(-73.9500 40.7000)', 'public', 'open', 'approved', '{hard}', null, null, 6, 't', 'rv11', 'test'),
  ('d7100000-0000-0000-0000-000000000012', 'Review Bubble', 'SRID=4326;POINT(-73.9400 40.7100)', 'pay_and_play', 'open', 'approved', '{hard}', null, null, 4, 't', 'rv12', 'test'),
  ('d7100000-0000-0000-0000-000000000013', 'Review Closed', 'SRID=4326;POINT(-73.9300 40.7200)', 'public', 'closed', 'approved', '{hard}', null, null, null, 't', 'rv13', 'test'),
  ('d7100000-0000-0000-0000-000000000014', 'Review Summer', 'SRID=4326;POINT(-73.9200 40.7300)', 'public', 'open', 'approved', '{hard}',
     (extract(month from now() + interval '3 months')::int * 100 + 1), (extract(month from now() + interval '4 months')::int * 100 + 1), null, 't', 'rv14', 'test'),
  ('d7100000-0000-0000-0000-000000000015', 'Review Members', 'SRID=4326;POINT(-73.9100 40.7400)', 'members', 'open', 'approved', '{hard}', null, null, null, 't', 'rv15', 'test'),
  ('d7100000-0000-0000-0000-000000000016', 'Review Private', 'SRID=4326;POINT(-73.9000 40.7500)', 'private', 'open', 'approved', '{hard}', null, null, null, 't', 'rv16', 'test'),
  ('d7100000-0000-0000-0000-000000000017', 'Review Rejected', 'SRID=4326;POINT(-73.8900 40.7600)', 'public', 'open', 'rejected', '{hard}', null, null, null, 't', 'rv17', 'test');

create function pg_temp.checkin(u text, c text, at timestamptz, reasons text[]) returns uuid language sql as $$
  select r.checkin_id from public.record_checkin(
    u::uuid, c::uuid, null, at, 'verified', case when 'review_mode' = any (reasons) then 0 else 0.9 end, reasons, '{}',
    37.33, -122.01, 8) r
$$;
create table pg_temp.ids (name text primary key, id uuid);
grant all on pg_temp.ids to authenticated;

-- 1. The predicate and the court a review account may use ---------------------------------------
do $$
begin
  assert public.checkin_counts('verified', '{inside_geofence}'), 'a verified check-in counts';
  assert public.checkin_counts('verified', null), 'null reasons count';
  assert not public.checkin_counts('verified', '{review_mode}'), 'a review check-in counted';
  assert not public.checkin_counts('pending', '{}'), 'a pending check-in counted';
  assert not public.checkin_counts('rejected', '{}'), 'a rejected check-in counted';

  assert (select court_name from public.review_checkin_court('d7100000-0000-0000-0000-000000000011')) = 'Review Park',
    'an open public court is refused';
  assert exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000012')), 'pay and play refused';
  assert not exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000013')), 'closed court allowed';
  assert not exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000014')), 'out of season allowed';
  assert not exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000015')), 'members club allowed';
  assert not exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000016')), 'private court allowed';
  assert not exists (select 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000017')), 'rejected court allowed';
  assert not exists (select 1 from public.review_checkin_court(gen_random_uuid())), 'unknown court allowed';
end $$;

-- 2. Points: none for a review check-in, the usual for a player ---------------------------------
do $$
declare r record;
begin
  select * into r from public.record_checkin('d7000000-0000-0000-0000-000000000001', 'd7100000-0000-0000-0000-000000000011',
    null, now() - interval '30 minutes', 'verified', 0, '{review_mode}', '{"review_mode": true}', 37.33, -122.01, 8);
  assert r.status = 'verified' and r.points = 0 and not r.new_court and r.points_reason = 'review_mode',
    format('review check-in result: %s', r);
  assert r.reasons = '{review_mode}', format('reasons changed: %s', r.reasons);
  insert into pg_temp.ids values ('rev_now', r.checkin_id);
  assert not exists (select 1 from public.points_ledger where user_id = 'd7000000-0000-0000-0000-000000000001'),
    'a review check-in earned points';
  assert not exists (select 1 from public.review_queue where checkin_id = r.checkin_id), 'a review check-in made review work';

  select * into r from public.record_checkin('d7000000-0000-0000-0000-000000000002', 'd7100000-0000-0000-0000-000000000011',
    null, now() - interval '30 minutes', 'verified', 0.9, '{inside_geofence}', '{}', 40.7, -73.95, 8);
  assert r.points = 35 and r.new_court, format('a player check-in lost its points: %s', r);
  insert into pg_temp.ids values ('pat_now', r.checkin_id);
end $$;

-- Older check-ins for friends activity, busyness and streaks: 3, 9 and 16 days ago.
insert into pg_temp.ids
  select format('%s_%s', u.name, d), pg_temp.checkin(u.id, 'd7100000-0000-0000-0000-000000000012',
    (((now() at time zone 'America/New_York')::date - d) + time '18:00') at time zone 'America/New_York', u.reasons)
  from (values ('rev', 'd7000000-0000-0000-0000-000000000001', '{review_mode}'::text[]),
               ('pat', 'd7000000-0000-0000-0000-000000000002', '{inside_geofence}'::text[])) as u(name, id, reasons)
  cross join (values (3), (9), (16)) as dd(d);

-- 3. Friends activity, the court page and follow request counts ---------------------------------
do $$
begin
  assert not public.checkin_visible_to_friend(
      (select k from public.checkins k where k.id = (select id from pg_temp.ids where name = 'rev_3')),
      'd7000000-0000-0000-0000-000000000003'), 'a friend sees a review check-in';
  assert public.checkin_visible_to_friend(
      (select k from public.checkins k where k.id = (select id from pg_temp.ids where name = 'pat_3')),
      'd7000000-0000-0000-0000-000000000003'), 'a friend lost a player check-in';
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "d7000000-0000-0000-0000-000000000003"}';
do $$
declare f jsonb;
begin
  assert (select array_agg(distinct username) from public.friends_activity(100)) = '{pat}', 'friends_activity shows rev';
  assert (select array_agg(distinct username) from public.friends_feed(null, null, 50)) = '{pat}', 'friends_feed shows rev';
  f := public.court_friends('d7100000-0000-0000-0000-000000000012');
  assert jsonb_array_length(f -> 'played') = 1 and f -> 'played' -> 0 ->> 'username' = 'pat', format('court_friends: %s', f);
end $$;

-- 4. Ratings, rankings, tips and reports from the review account -------------------------------
set local request.jwt.claims = '{"sub": "d7000000-0000-0000-0000-000000000001"}';
do $$
declare v uuid := (select id from pg_temp.ids where name = 'rev_now'); m jsonb;
begin
  begin
    perform public.rate_court(v, '{"surface": 4}');
    assert false, 'a review check-in opened a rating';
  exception when invalid_parameter_value then
    assert sqlerrm = 'Check-ins from an App Review account do not open ratings.', sqlerrm;
  end;
  assert public.rating_form(v) is null, 'a review check-in has a rating form';
  m := public.my_court_rating('d7100000-0000-0000-0000-000000000011');
  assert m -> 'rate' = 'null'::jsonb and m -> 'rank_court_id' = 'null'::jsonb, format('my_court_rating offers: %s', m);

  assert public.save_ranking(array['d7100000-0000-0000-0000-000000000011', 'd7100000-0000-0000-0000-000000000012']::uuid[]) = 0,
    'a review check-in made a court rankable';

  begin
    perform public.post_court_tip(v, 'Bring water, the fountain is off.');
    assert false, 'a review check-in posted a tip';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.report_court_condition(v, 'nets', 'good');
    assert false, 'a review check-in reported a condition';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.report_busyness(v, 2::smallint);
    assert false, 'a review check-in reported busyness';
  exception when invalid_parameter_value then
    assert sqlerrm = 'review_mode', sqlerrm;
  end;
  m := public.court_reports('d7100000-0000-0000-0000-000000000011') -> 'mine';
  assert m -> 'condition_checkin_id' = 'null'::jsonb and m -> 'tip_checkin_id' = 'null'::jsonb,
    format('court_reports offers a review check-in: %s', m);

  -- The reviewer still sees their own record.
  assert (select count(*) from public.checkins) = 4, 'the review account lost its own check-ins';
end $$;

-- The same calls work for the player, so the review rule is what stopped them above.
set local request.jwt.claims = '{"sub": "d7000000-0000-0000-0000-000000000002"}';
do $$
begin
  assert public.rating_form((select id from pg_temp.ids where name = 'pat_now')) is not null, 'player lost the form';
  assert public.save_ranking(array['d7100000-0000-0000-0000-000000000011']::uuid[]) = 1, 'player cannot rank';
  assert (public.my_court_rating('d7100000-0000-0000-0000-000000000011') -> 'rate' ->> 'checkin_id')::uuid
    = (select id from pg_temp.ids where name = 'pat_now'), 'player is not offered a rating';
end $$;
reset role;

-- 5. Busyness and court play counts ---------------------------------------------------------------
do $$
begin
  assert (select array_agg(distinct user_id) from public.busyness_cell_visits(null, now() - interval '30 days', now()))
    = array['d7000000-0000-0000-0000-000000000002'::uuid], 'busyness counts a review check-in';
end $$;

-- 6. Streak reminder: rev and pat both played the last two weeks, neither this week ------------
do $$
declare v_sat timestamptz; v_mon date;
begin
  -- The next Saturday at 9:30 AM New York, and the Monday of its week.
  select ((d + ((6 - extract(isodow from d)::int + 7) % 7)) + time '09:30') at time zone 'America/New_York' into v_sat
    from (select (now() at time zone 'America/New_York')::date as d) x;
  v_mon := (v_sat at time zone 'America/New_York')::date - 5;
  delete from public.checkins where user_id in ('d7000000-0000-0000-0000-000000000001', 'd7000000-0000-0000-0000-000000000002');
  insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score, reasons)
    select u.id, 'd7100000-0000-0000-0000-000000000012', (v_mon - d)::timestamp at time zone 'America/New_York', v_mon - d,
      'verified', 1, u.reasons
    from (values ('d7000000-0000-0000-0000-000000000001'::uuid, '{review_mode}'::text[]),
                 ('d7000000-0000-0000-0000-000000000002'::uuid, '{inside_geofence}'::text[])) as u(id, reasons)
    cross join (values (3), (10)) as dd(d);
  perform public.enqueue_streak_reminders(v_sat);
  assert exists (select 1 from public.notification_outbox
                 where kind = 'streak_reminder' and user_id = 'd7000000-0000-0000-0000-000000000002'),
    'the player lost a streak reminder';
  assert not exists (select 1 from public.notification_outbox
                     where kind = 'streak_reminder' and user_id = 'd7000000-0000-0000-0000-000000000001'),
    'a review account got a streak reminder';
end $$;

-- 7. Ops counters ---------------------------------------------------------------------------------
do $$
begin
  perform public.bump_ops_count('apple_revoke_failed');
  perform public.bump_ops_count('apple_revoke_failed');
  perform public.bump_ops_count('review_mode_checkin');
  assert (select count from public.ops_counts where name = 'apple_revoke_failed') = 2, 'counter did not add up';
  begin
    perform public.bump_ops_count('a_user_id_here');
    assert false, 'an unknown counter name was stored';
  exception when check_violation then null;
  end;
end $$;

-- A player cannot add or remove the reason: check-in reasons are never client-writable.
do $$
begin
  assert not has_column_privilege('authenticated', 'public.checkins', 'reasons', 'update')
    and not has_column_privilege('authenticated', 'public.checkins', 'reasons', 'insert'),
    'clients can write check-in reasons';
end $$;

set local role authenticated;
do $$
begin
  begin perform 1 from public.ops_counts; assert false, 'client read ops_counts';
  exception when insufficient_privilege then null; end;
  begin perform public.bump_ops_count('review_mode_checkin'); assert false, 'client bumped a counter';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.review_checkin_court('d7100000-0000-0000-0000-000000000011'); assert false, 'client read review court';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 8. Guard: functions that still compare a status to 'verified' directly ------------------------
-- Everything public or rewarding goes through checkin_counts. These stay on the raw status:
--   award_checkin_points   checks review_mode itself (points_reason review_mode)
--   checkin_counts         the predicate
--   confirm_checkin        a moderator confirming a pending check-in
--   court_condition_summary, court_price_summary, court_rating_trust
--                          read reports and ratings, which a review check-in can never create
--   delete_checkin         the owner's own points and ranked list
--   rate_court             checks review_mode itself, with its own message
--   record_checkin         writes the check-in
--   saved_courts_mark_played  the owner's own saved list
--   weekly_open_courts     the owner's home borough (play counts go through checkin_counts)
do $$
declare got text;
begin
  select string_agg(p.proname, ',' order by p.proname) into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~* 'status(::text)?\s*(=|<>)\s*''verified''';
  assert got = 'award_checkin_points,checkin_counts,confirm_checkin,court_condition_summary,court_price_summary,'
    'court_rating_trust,delete_checkin,rate_court,record_checkin,saved_courts_mark_played,weekly_open_courts',
    format('functions comparing status to verified (use checkin_counts or add here with a reason): %s', got);
end $$;

rollback;
