-- 13+ app, 18+ for social (supabase/migrations/20261231000000_age_13_plus.sql, founder decision
-- 2026-12-17, docs/specs/social-safety.md "Teens"): what a teen (13_17) can and cannot do, the
-- notifications each band gets, and the hit link readers.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- 01 ada (adult), 02 tia (teen), 03 pen (signed in, age not answered yet), 04 kid (under 13).
insert into auth.users (id)
  select format('e8000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid from generate_series(1, 4) i;
update public.profiles p set username = n.name, age_band = n.band, terms_accepted_at = now(),
  terms_version = public.current_terms_version()
from (values
  ('e8000000-0000-0000-0000-000000000001'::uuid, 'age_ada', '18_plus'),
  ('e8000000-0000-0000-0000-000000000002'::uuid, 'age_tia', '13_17'),
  ('e8000000-0000-0000-0000-000000000003'::uuid, 'age_pen', null),
  ('e8000000-0000-0000-0000-000000000004'::uuid, 'age_kid', 'under_13')
) as n(id, name, band)
where p.id = n.id;
insert into public.push_tokens (token, user_id, platform)
  select format('ExponentPushToken[age-%s]', i), format('e8000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, 'ios'
  from generate_series(1, 4) i;

insert into public.courts (id, name, location, access, status, review_status, surfaces, court_count,
    source_name, source_id, source_license, borough) values
  ('e8100000-0000-0000-0000-000000000001', 'Age Test Park', 'SRID=4326;POINT(-73.6000 40.6000)', 'public', 'open',
   'approved', '{hard}', 4, 't', 'age1', 'test', 'Queens');

-- 1. Notifications by band ---------------------------------------------------------------------
do $$
declare
  ada uuid := 'e8000000-0000-0000-0000-000000000001';
  tia uuid := 'e8000000-0000-0000-0000-000000000002';
  pen uuid := 'e8000000-0000-0000-0000-000000000003';
  kid uuid := 'e8000000-0000-0000-0000-000000000004';
  k text;
begin
  foreach k in array array['streak_reminder', 'friend_request', 'friend_accepted', 'hit_joined', 'hit_left',
                           'hit_cancelled', 'hit_reminder', 'court_alert', 'rate_nudge', 'permit_reminder'] loop
    assert public.notification_wanted(ada, k), format('adult lost %s', k);
    assert not public.notification_wanted(kid, k), format('under 13 gets %s', k);
  end loop;
  foreach k in array array['streak_reminder', 'friend_request', 'friend_accepted', 'hit_joined', 'hit_left',
                           'hit_cancelled', 'hit_reminder'] loop
    assert not public.notification_wanted(tia, k), format('teen gets %s', k);
    assert not public.notification_wanted(pen, k), format('unanswered age gets %s', k);
  end loop;
  -- Kept for teens: about their own play and saved courts.
  foreach k in array array['court_alert', 'rate_nudge', 'permit_reminder'] loop
    assert public.notification_wanted(tia, k), format('teen lost %s', k);
    assert public.notification_wanted(pen, k), format('unanswered age lost %s', k);
  end loop;
  -- The weekly note stays opt-in for everyone, teens included.
  assert not public.notification_wanted(tia, 'weekly_open'), 'weekly_open on by default';
  insert into public.notification_prefs (user_id, weekly_open, streak_reminder) values (tia, true, true);
  assert public.notification_wanted(tia, 'weekly_open'), 'teen cannot turn on weekly_open';
  assert not public.notification_wanted(tia, 'streak_reminder'), 'a switch turned a teen streak reminder on';

  -- The enqueue paths ask the same question.
  assert public.notify_enqueue_planned(tia, 'streak_reminder', 't', 'b', '/home', 'age-s-tia', null) is null,
    'teen streak reminder queued';
  assert public.notify_enqueue_planned(pen, 'streak_reminder', 't', 'b', '/home', 'age-s-pen', null) is null,
    'unanswered age streak reminder queued';
  assert public.notify_enqueue_planned(ada, 'streak_reminder', 't', 'b', '/home', 'age-s-ada', null) is not null,
    'adult streak reminder dropped';
  assert public.notify_enqueue_planned(tia, 'court_alert', 't', 'b', '/home', 'age-c-tia', null) is not null,
    'teen court alert dropped';
  assert public.notify_enqueue(tia, 'hit_joined', 't', 'b', '/friends', 'age-h-tia') is null, 'teen hit push queued';

  -- A row queued before the age was answered is skipped at send time.
  insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after)
    values (pen, 'streak_reminder', 't', 'b', '/home', 'age-old-pen', now() - interval '1 minute');
  perform * from public.push_claim(100);
  assert (select status from public.notification_outbox where dedupe_key = 'age-old-pen') = 'skipped',
    'a queued streak reminder went to an unanswered age';
end $$;

-- 2. Answering 13 to 17 drops queued streak reminders ---------------------------------------------
do $$
begin
  insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after)
    values ('e8000000-0000-0000-0000-000000000003', 'streak_reminder', 't', 'b', '/home', 'age-later-pen',
            now() + interval '1 day');
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "e8000000-0000-0000-0000-000000000003"}';
do $$ begin perform public.set_age_band('13_17'); end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.notification_outbox where dedupe_key = 'age-later-pen'),
    'a pending streak reminder survived the teen answer';
  update public.profiles set age_band = null where id = 'e8000000-0000-0000-0000-000000000003';
end $$;

-- 3. A hit by the adult, for the link readers -----------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "e8000000-0000-0000-0000-000000000001"}';
do $$
declare c text;
begin
  c := public.create_hit('e8100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '1 day');
  perform set_config('age.code', c, true);
  assert public.hit_view(c) ->> 'host_username' = 'age_ada', 'host cannot see the hit';
  perform set_config('age.invite', public.my_invite_code(), true);
end $$;

-- 4. The teen: no Friends, hits, tips or invites, from any door -----------------------------------
set local request.jwt.claims = '{"sub": "e8000000-0000-0000-0000-000000000002"}';
do $$
declare code text := current_setting('age.code');
begin
  assert public.hit_view(code) is null, 'teen read a hit';
  assert public.hit_preview(code) is null, 'teen read a hit preview';
  begin perform public.join_hit(code); raise exception 'teen joined'; exception when insufficient_privilege then null; end;
  begin perform public.create_hit('e8100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '2 days');
    raise exception 'teen hosted'; exception when insufficient_privilege then null; end;
  begin perform public.my_invite_code(); raise exception 'teen got an invite code'; exception when insufficient_privilege then null; end;
  begin perform public.rotate_invite_code(); raise exception 'teen rotated an invite code'; exception when insufficient_privilege then null; end;
  begin perform public.invite_preview(current_setting('age.invite')); raise exception 'teen previewed an invite';
    exception when insufficient_privilege then null; end;
  begin perform public.redeem_invite(current_setting('age.invite')); raise exception 'teen redeemed an invite';
    exception when insufficient_privilege then null; end;
  begin perform public.request_follow('age_ada'); raise exception 'teen asked to follow'; exception when insufficient_privilege then null; end;
  begin perform public.find_user('age_ada'); raise exception 'teen searched people'; exception when insufficient_privilege then null; end;
  begin perform * from public.friends_activity(10); raise exception 'teen read friends'; exception when insufficient_privilege then null; end;
end $$;

-- The unanswered account does not read the hit either (the app asks its age first).
set local request.jwt.claims = '{"sub": "e8000000-0000-0000-0000-000000000003"}';
do $$ begin
  assert public.hit_view(current_setting('age.code')) is null, 'unanswered age read the hit page';
  assert public.hit_preview(current_setting('age.code')) is null, 'unanswered age read the hit preview';
  begin perform public.join_hit(current_setting('age.code')); raise exception 'unanswered age joined';
    exception when insufficient_privilege then null; end;
end $$;

-- Signed out: the preview the host sent stays readable.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  assert public.hit_preview(current_setting('age.code')) ->> 'court_name' = 'Age Test Park', 'signed-out preview lost';
end $$;
reset role;

-- 5. The teen still plays: check in, rate, report conditions, no tip --------------------------------
do $$
declare r record;
begin
  select * into r from public.record_checkin('e8000000-0000-0000-0000-000000000002', 'e8100000-0000-0000-0000-000000000001',
    null, now() - interval '20 minutes', 'verified', 0.9, '{inside_geofence}', '{}', 40.6, -73.6, 8);
  assert r.status = 'verified' and r.points > 0, format('teen check-in: %s', r);
  perform set_config('age.checkin', r.checkin_id::text, true);
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "e8000000-0000-0000-0000-000000000002"}';
do $$
declare ck uuid := current_setting('age.checkin')::uuid;
begin
  assert public.rate_court(ck, '{"surface": 4}') is not null, 'teen cannot rate';
  perform public.report_court_condition(ck, 'nets', 'up');
  begin perform public.post_court_tip(ck, 'Court 2 has the best net'); raise exception 'teen posted a tip';
    exception when insufficient_privilege then null; end;
  assert (public.court_reports('e8100000-0000-0000-0000-000000000001') -> 'mine' ->> 'social')::boolean = false,
    'teen offered tips';
end $$;
reset role;
do $$ begin
  assert exists (select 1 from public.court_conditions where user_id = 'e8000000-0000-0000-0000-000000000002'),
    'teen condition report lost';
end $$;

-- Hit log tags between an adult and someone who becomes a minor are removed both ways.
reset role;
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('e8300000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000001', 'e8100000-0000-0000-0000-000000000001',
   now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9);
insert into public.hit_logs (checkin_id, user_id)
  values ('e8300000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000001');
insert into public.hit_log_partners (checkin_id, user_id, partner_id)
  values ('e8300000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.end_minor_social('e8000000-0000-0000-0000-000000000002');
  assert not exists (select 1 from public.hit_log_partners where partner_id = 'e8000000-0000-0000-0000-000000000002'),
    'adult hit log still tags a minor';
end $$;

\echo 'age_13_plus_test: all assertions passed'
rollback;
