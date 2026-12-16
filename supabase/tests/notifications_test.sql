-- Push notifications (supabase/migrations/20261226100000_push_notifications.sql,
-- docs/specs/notifications.md): RLS on tokens and preferences, outbox rows per kind,
-- preferences off, quiet hours, blocks, no check-in notifications, the push-send claim and
-- record cycle, receipts, account deletion and the purge.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- ann hosts; ben, cat, dan are adults with current terms; eve has no device.
insert into auth.users (id) values
  ('b3000000-0000-0000-0000-00000000000a'),
  ('b3000000-0000-0000-0000-00000000000b'),
  ('b3000000-0000-0000-0000-00000000000c'),
  ('b3000000-0000-0000-0000-00000000000d'),
  ('b3000000-0000-0000-0000-00000000000e');
update public.profiles set age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14',
  username = case id
    when 'b3000000-0000-0000-0000-00000000000a' then 'ntf_ann'
    when 'b3000000-0000-0000-0000-00000000000b' then 'ntf_ben'
    when 'b3000000-0000-0000-0000-00000000000c' then 'ntf_cat'
    when 'b3000000-0000-0000-0000-00000000000d' then 'ntf_dan'
    when 'b3000000-0000-0000-0000-00000000000e' then 'ntf_eve' end
  where id::text like 'b3000000-%';

insert into public.venues (id, name, borough, centroid) values
  ('b3100000-0000-0000-0000-000000000001', 'Notify Bubble Club', 'Brooklyn', 'SRID=4326;POINT(-73.6000 40.6000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license,
                           borough, venue_id, indoor, hours) values
  ('b3200000-0000-0000-0000-000000000001', 'Notify Bubble', 'SRID=4326;POINT(-73.6000 40.6000)', 'pay_and_play', 'open',
   'approved', 't', 'ntf1', 'test', 'Brooklyn', 'b3100000-0000-0000-0000-000000000001', true,
   '{"sat": [["08:00", "22:00"]], "sun": [["08:00", "22:00"]]}'),
  ('b3200000-0000-0000-0000-000000000002', 'Notify Park', 'SRID=4326;POINT(-73.6100 40.6100)', 'permit', 'open',
   'approved', 't', 'ntf2', 'test', 'Brooklyn', null, false, '{"mon": [["07:00", "21:00"]]}'),
  ('b3200000-0000-0000-0000-000000000003', 'Notify Residents', 'SRID=4326;POINT(-73.6200 40.6200)', 'private', 'open',
   'approved', 't', 'ntf3', 'test', 'Brooklyn', null, true, '{"sat": [["08:00", "22:00"]]}'),
  ('b3200000-0000-0000-0000-000000000004', 'Notify Indoor', 'SRID=4326;POINT(-73.6300 40.6300)', 'pay_and_play', 'open',
   'approved', 't', 'ntf4', 'test', 'Brooklyn', null, true, '{"sun": [["09:00", "21:00"]]}');

-- Signed out: nothing. ----------------------------------------------------------------------
set local role anon;
do $$ begin
  begin perform 1 from public.push_tokens; raise exception 'anon read tokens'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.notification_prefs; raise exception 'anon read prefs'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.notification_outbox; raise exception 'anon read outbox'; exception when insufficient_privilege then null; end;
  begin perform public.register_push_token('ExponentPushToken[anon]', 'ios'); raise exception 'anon registered';
    exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Tokens: register, own rows only, take over, cap. ---------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000b"}';
do $$ begin
  perform public.register_push_token('ExponentPushToken[ben-phone]', 'ios');
  assert (select count(*) from public.push_tokens) = 1, 'ben sees his token';
  assert exists (select 1 from public.notification_prefs where user_id = 'b3000000-0000-0000-0000-00000000000b'),
    'registering makes a preferences row';
  begin perform public.register_push_token('not a token', 'ios'); raise exception 'bad token saved';
    exception when invalid_parameter_value then null; end;
  begin perform public.register_push_token('ExponentPushToken[x]', 'windows'); raise exception 'bad platform saved';
    exception when invalid_parameter_value then null; end;
  begin insert into public.push_tokens (token, user_id, platform)
      values ('ExponentPushToken[direct]', 'b3000000-0000-0000-0000-00000000000b', 'ios');
    raise exception 'direct token insert'; exception when insufficient_privilege then null; end;
  begin update public.push_tokens set user_id = 'b3000000-0000-0000-0000-00000000000c';
    raise exception 'token update'; exception when insufficient_privilege then null; end;
  -- Cap of 10 per account: the least recently seen goes.
  for i in 1..11 loop perform public.register_push_token(format('ExponentPushToken[ben-%s]', i), 'android'); end loop;
  assert (select count(*) from public.push_tokens) = 10, 'ten tokens kept';
end $$;
reset role;
do $$ begin
  -- Keep ben's phone token for the rest of the test.
  delete from public.push_tokens where user_id = 'b3000000-0000-0000-0000-00000000000b';
  insert into public.push_tokens (token, user_id, platform) values
    ('ExponentPushToken[ben-phone]', 'b3000000-0000-0000-0000-00000000000b', 'ios'),
    ('ExponentPushToken[ann-phone]', 'b3000000-0000-0000-0000-00000000000a', 'ios'),
    ('ExponentPushToken[cat-phone]', 'b3000000-0000-0000-0000-00000000000c', 'android'),
    ('ExponentPushToken[dan-phone]', 'b3000000-0000-0000-0000-00000000000d', 'ios'),
    ('ExponentPushToken[shared]', 'b3000000-0000-0000-0000-00000000000d', 'ios');
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert (select count(*) from public.push_tokens) = 1, 'cat sees only her token';
  assert (select count(*) from public.notification_prefs) = 0, 'cat sees no one else''s preferences';
  -- Cat signs in on dan's old phone: the token moves to her.
  perform public.register_push_token('ExponentPushToken[shared]', 'ios');
  assert (select count(*) from public.push_tokens) = 2, 'token taken over';
  -- Preferences: her own row, toggles only.
  update public.notification_prefs set hit_reminder = false where user_id = 'b3000000-0000-0000-0000-00000000000c';
  assert (select hit_reminder from public.notification_prefs) = false, 'own toggle saved';
  update public.notification_prefs set friend_request = false where user_id = 'b3000000-0000-0000-0000-00000000000b';
  begin update public.notification_prefs set quiet_start = 0; raise exception 'quiet hours writable';
    exception when insufficient_privilege then null; end;
  begin insert into public.notification_prefs (user_id) values ('b3000000-0000-0000-0000-00000000000d');
    raise exception 'prefs row for someone else'; exception when insufficient_privilege then null; end;
  delete from public.push_tokens where token = 'ExponentPushToken[ben-phone]';
end $$;
reset role;
do $$ begin
  assert (select user_id from public.push_tokens where token = 'ExponentPushToken[shared]') = 'b3000000-0000-0000-0000-00000000000c',
    'shared token belongs to cat';
  assert (select friend_request from public.notification_prefs where user_id = 'b3000000-0000-0000-0000-00000000000b'),
    'cat changed ben''s preferences';
  assert exists (select 1 from public.push_tokens where token = 'ExponentPushToken[ben-phone]'), 'cat deleted ben''s token';
  -- Deterministic timing for the event checks: quiet hours off, cat's reminder back on.
  insert into public.notification_prefs (user_id, quiet_hours) values
    ('b3000000-0000-0000-0000-00000000000a', false), ('b3000000-0000-0000-0000-00000000000b', false),
    ('b3000000-0000-0000-0000-00000000000c', false), ('b3000000-0000-0000-0000-00000000000d', false),
    ('b3000000-0000-0000-0000-00000000000e', false)
    on conflict (user_id) do update set quiet_hours = false, hit_reminder = true;
end $$;

-- Friend request and accepted. -------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000b"}';
do $$ begin
  begin perform 1 from public.notification_outbox; raise exception 'client read outbox'; exception when insufficient_privilege then null; end;
  perform public.request_follow('ntf_ann');
  perform public.request_follow('ntf_eve');
end $$;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000a"}';
do $$ begin perform public.respond_follow('ntf_ben', true); end $$;
reset role;
do $$
declare r public.notification_outbox;
begin
  select * into r from public.notification_outbox where user_id = 'b3000000-0000-0000-0000-00000000000a' and kind = 'friend_request';
  assert r.id is not null, 'no friend request row';
  assert r.body = 'ntf_ben wants to be friends on Paume.' and r.url = '/friends' and r.status = 'pending', format('request row: %s', r);
  assert r.send_after <= now(), 'request delayed with quiet hours off';
  select * into r from public.notification_outbox where user_id = 'b3000000-0000-0000-0000-00000000000b' and kind = 'friend_accepted';
  assert r.body = 'ntf_ann accepted your friend request.' and r.url = '/friends', format('accepted row: %s', r);
  -- eve has no device: nothing queued.
  assert not exists (select 1 from public.notification_outbox where user_id = 'b3000000-0000-0000-0000-00000000000e'),
    'queued for a player with no device';
end $$;

-- Follow back through an invite link: redeem_invite turns the caller's own pending request
-- into accepted. The person followed hears "followed you back"; the caller hears nothing.
insert into public.follows (follower_id, followee_id) values
  ('b3000000-0000-0000-0000-00000000000c', 'b3000000-0000-0000-0000-00000000000a');
select set_config('request.jwt.claims', '{"sub": "b3000000-0000-0000-0000-00000000000c"}', true);
update public.follows set status = 'accepted', accepted_at = now()
  where follower_id = 'b3000000-0000-0000-0000-00000000000c' and followee_id = 'b3000000-0000-0000-0000-00000000000a';
select set_config('request.jwt.claims', '', true);
do $$ begin
  assert exists (select 1 from public.notification_outbox
    where user_id = 'b3000000-0000-0000-0000-00000000000a' and kind = 'friend_accepted' and body = 'ntf_cat followed you back.'),
    'follow back did not reach the person followed';
  assert not exists (select 1 from public.notification_outbox
    where user_id = 'b3000000-0000-0000-0000-00000000000c' and kind = 'friend_accepted'),
    'the player who followed back was told someone accepted';
end $$;

-- Preference off: dan turns friend requests off. ------------------------------------------
update public.notification_prefs set friend_request = false where user_id = 'b3000000-0000-0000-0000-00000000000d';
set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.request_follow('ntf_dan'); end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.notification_outbox where user_id = 'b3000000-0000-0000-0000-00000000000d'),
    'queued a kind dan turned off';
end $$;

-- A friend's check-in is never notified (delayed social rules). -----------------------------
do $$
declare before_n int := (select count(*) from public.notification_outbox);
begin
  insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
    values ('b3000000-0000-0000-0000-00000000000b', 'b3200000-0000-0000-0000-000000000001', now(),
            (now() at time zone 'America/New_York')::date, 'verified', 1);
  assert (select count(*) from public.notification_outbox) = before_n, 'a check-in queued a notification';
  assert not exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relname in ('checkins', 'checkin_location') and t.tgname like '%notify%'
  ), 'a check-in table has a notify trigger';
end $$;

-- Hits: joined, left, dedupe, cancelled. ----------------------------------------------------
insert into public.hits (id, host_id, court_id, venue_id, starts_at, duration_min, spots, code) values
  ('b3300000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-00000000000a', 'b3200000-0000-0000-0000-000000000001',
   'b3100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '2 days', 90, 3, 'NTFhit234567');
set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000b"}';
do $$ begin
  perform public.join_hit('NTFhit234567');
  perform public.leave_hit('NTFhit234567');
  perform public.join_hit('NTFhit234567');
end $$;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000c"}';
do $$ begin perform public.join_hit('NTFhit234567'); end $$;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000a"}';
do $$ begin perform public.cancel_hit('NTFhit234567'); end $$;
reset role;
do $$
declare r public.notification_outbox;
begin
  assert (select count(*) from public.notification_outbox
          where user_id = 'b3000000-0000-0000-0000-00000000000a' and kind = 'hit_joined') = 2,
    'one join row per player (ben twice counts once, plus cat)';
  select * into r from public.notification_outbox
    where user_id = 'b3000000-0000-0000-0000-00000000000a' and kind = 'hit_joined' and body like 'ntf_ben%';
  assert r.body like 'ntf_ben is in for Notify Bubble Club, Notify Bubble, % at %.', format('join body: %s', r.body);
  assert r.url = '/h/NTFhit234567' and r.expires_at = date_trunc('hour', now()) + interval '2 days', format('join row: %s', r);
  assert (select count(*) from public.notification_outbox
          where user_id = 'b3000000-0000-0000-0000-00000000000a' and kind = 'hit_left') = 1, 'one leave row';
  assert (select count(*) from public.notification_outbox where kind = 'hit_cancelled') = 2, 'cancel rows for ben and cat';
  assert exists (select 1 from public.notification_outbox where kind = 'hit_cancelled'
                 and user_id = 'b3000000-0000-0000-0000-00000000000c' and body like 'ntf_ann cancelled Notify Bubble Club%'),
    'cat told of the cancel';
  assert not exists (select 1 from public.notification_outbox where kind = 'hit_cancelled'
                     and user_id = 'b3000000-0000-0000-0000-00000000000a'), 'host told of own cancel';
end $$;

-- Blocks stop notifications both ways. ----------------------------------------------------
insert into public.blocks (blocker_id, blocked_id) values ('b3000000-0000-0000-0000-00000000000c', 'b3000000-0000-0000-0000-00000000000a');
do $$ begin
  assert public.notify_enqueue('b3000000-0000-0000-0000-00000000000c', 'hit_joined', 't', 'b', '/friends', 'blk1', null,
    'b3000000-0000-0000-0000-00000000000a') is null, 'queued from a blocked player';
  assert public.notify_enqueue('b3000000-0000-0000-0000-00000000000a', 'hit_joined', 't', 'b', '/friends', 'blk2', null,
    'b3000000-0000-0000-0000-00000000000c') is null, 'queued to a player who blocked';
  -- A bad route never raises into the caller's action.
  assert public.notify_enqueue('b3000000-0000-0000-0000-00000000000b', 'hit_joined', 't', 'b', 'https://evil.example',
    'bad1') is null, 'bad url queued';
end $$;
delete from public.blocks where blocker_id = 'b3000000-0000-0000-0000-00000000000c';

-- Reminders: 2 hours before, host and players, once. ---------------------------------------
insert into public.hits (id, host_id, court_id, starts_at, duration_min, spots, code, created_at) values
  ('b3300000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-00000000000a', 'b3200000-0000-0000-0000-000000000004',
   now() + interval '90 minutes', 60, 1, 'NTFsun234567', now() - interval '1 day'),
  -- Planned 1 hour ahead: no reminder.
  ('b3300000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-00000000000a', 'b3200000-0000-0000-0000-000000000004',
   now() + interval '60 minutes', 60, 1, 'NTFrest23456', now()),
  -- Tomorrow: not yet.
  ('b3300000-0000-0000-0000-000000000004', 'b3000000-0000-0000-0000-00000000000a', 'b3200000-0000-0000-0000-000000000004',
   now() + interval '1 day', 60, 1, 'NTFrate23456', now() - interval '1 day');
insert into public.hit_players (hit_id, user_id, status) values
  ('b3300000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-00000000000b', 'in'),
  ('b3300000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-00000000000b', 'in');
do $$ begin
  assert public.enqueue_hit_reminders() = 2, 'reminders for ann and ben';
  assert public.enqueue_hit_reminders() = 0, 'reminders queued twice';
  assert (select count(*) from public.notification_outbox where kind = 'hit_reminder' and url = '/h/NTFsun234567') = 2,
    'reminder rows';
  assert (select body from public.notification_outbox where kind = 'hit_reminder'
          and user_id = 'b3000000-0000-0000-0000-00000000000b') like 'Notify Indoor at %. 2 players in, host included.',
    'reminder body';
  -- Reminder off: nothing.
  update public.notification_prefs set hit_reminder = false where user_id = 'b3000000-0000-0000-0000-00000000000b';
  delete from public.notification_outbox where kind = 'hit_reminder';
  assert public.enqueue_hit_reminders() = 1, 'reminder sent to a player who turned it off';
  update public.notification_prefs set hit_reminder = true where user_id = 'b3000000-0000-0000-0000-00000000000b';
end $$;

-- Weekly "Open this weekend": off by default, Friday 9 AM, want-to-play then nearby. ---------
insert into public.saved_courts (user_id, court_id, kind) values
  ('b3000000-0000-0000-0000-00000000000b', 'b3200000-0000-0000-0000-000000000001', 'want_to_play'),
  ('b3000000-0000-0000-0000-00000000000b', 'b3200000-0000-0000-0000-000000000003', 'want_to_play');
do $$
declare
  fri date := (now() at time zone 'America/New_York')::date
    + ((5 - extract(isodow from now() at time zone 'America/New_York')::int + 7) % 7) + 7;
  at930 timestamptz := (fri + time '09:30') at time zone 'America/New_York';
  r public.notification_outbox;
begin
  assert public.enqueue_weekly_open(at930) = 0, 'weekly note while everyone has it off';
  update public.notification_prefs set weekly_open = true where user_id = 'b3000000-0000-0000-0000-00000000000b';
  assert public.enqueue_weekly_open((fri + time '08:30') at time zone 'America/New_York') = 0, 'weekly note before 9 AM';
  assert public.enqueue_weekly_open(((fri - 1) + time '09:30') at time zone 'America/New_York') = 0, 'weekly note on Thursday';
  assert public.enqueue_weekly_open(at930) = 1, 'weekly note for ben';
  assert public.enqueue_weekly_open(at930 + interval '1 hour') = 0, 'weekly note twice in a Friday';
  select * into r from public.notification_outbox where kind = 'weekly_open';
  -- Want to play (the bubble's venue) first, then Notify Indoor, which is in a borough ben
  -- played in and open Sunday. Never the private court; never Notify Park (closed weekends).
  assert r.body = 'Notify Bubble Club and Notify Indoor are open this weekend.', format('weekly body: %s', r.body);
  assert r.url = '/home', format('weekly url: %s', r.url);
  assert not exists (select 1 from public.weekly_open_courts('b3000000-0000-0000-0000-00000000000b', fri + 1) w
                     where w.court_id in ('b3200000-0000-0000-0000-000000000002', 'b3200000-0000-0000-0000-000000000003')),
    'weekly note lists a private or closed court';
  -- Nothing open: no note.
  update public.notification_prefs set weekly_open = true where user_id = 'b3000000-0000-0000-0000-00000000000c';
  assert not exists (select 1 from public.weekly_open_courts('b3000000-0000-0000-0000-00000000000c', fri + 1)),
    'cat has no candidates';
end $$;

-- Quiet hours. ---------------------------------------------------------------------------
do $$
declare
  m int := extract(hour from now() at time zone 'America/New_York')::int * 60
    + extract(minute from now() at time zone 'America/New_York')::int;
  id1 bigint;
begin
  assert public.quiet_release_at('2027-01-08 23:30 America/New_York', 1320, 480) = '2027-01-09 08:00 America/New_York',
    'late night waits for the morning';
  assert public.quiet_release_at('2027-01-09 03:00 America/New_York', 1320, 480) = '2027-01-09 08:00 America/New_York',
    'small hours wait for 8 AM';
  assert public.quiet_release_at('2027-01-09 12:00 America/New_York', 1320, 480) = '2027-01-09 12:00 America/New_York',
    'midday goes now';
  assert public.quiet_release_at('2027-01-09 22:00 America/New_York', 1320, 480) = '2027-01-10 08:00 America/New_York',
    '10 PM is quiet';
  assert public.quiet_release_at('2027-01-09 08:00 America/New_York', 1320, 480) = '2027-01-09 08:00 America/New_York',
    '8 AM is not quiet';
  assert public.quiet_release_at('2027-07-09 23:00 America/New_York', 1320, 480) = '2027-07-10 08:00 America/New_York',
    'summer time';
  assert public.quiet_release_at('2027-01-09 13:00 America/New_York', 720, 840) = '2027-01-09 14:00 America/New_York',
    'a window that does not wrap';
  -- Without a preferences row, the default window applies.
  assert public.notification_send_at('b3000000-0000-0000-0000-0000000000ff', '2027-01-08 23:30 America/New_York')
    = '2027-01-09 08:00 America/New_York', 'default quiet hours';

  -- dan is in quiet hours right now (a window around the current minute).
  update public.notification_prefs set quiet_hours = true, quiet_start = (m + 1440 - 60) % 1440, quiet_end = (m + 60) % 1440
    where user_id = 'b3000000-0000-0000-0000-00000000000d';
  id1 := public.notify_enqueue('b3000000-0000-0000-0000-00000000000d', 'hit_joined', 't', 'b', '/friends', 'quiet1');
  assert (select send_after from public.notification_outbox where id = id1) > now() + interval '50 minutes',
    'quiet hours did not delay';
  assert public.notify_enqueue('b3000000-0000-0000-0000-00000000000d', 'hit_joined', 't', 'b', '/friends', 'quiet2',
    now() + interval '30 minutes') is null, 'queued a message that would arrive after it expires';
  -- Quiet hours switched off: now.
  update public.notification_prefs set quiet_hours = false where user_id = 'b3000000-0000-0000-0000-00000000000d';
  id1 := public.notify_enqueue('b3000000-0000-0000-0000-00000000000d', 'hit_joined', 't', 'b', '/friends', 'quiet3');
  assert (select send_after from public.notification_outbox where id = id1) <= now(), 'quiet hours off still delayed';
end $$;

-- push-send cycle: claim, record, retry, expire, skip, receipts. ----------------------------
set local role service_role;
do $$
declare
  claimed int;
  ids bigint[];
  sent_id bigint;
  retry_id bigint;
begin
  -- Everything not already due becomes due, except dan's quiet one.
  update public.notification_outbox set send_after = now() - interval '1 second'
    where status = 'pending' and dedupe_key <> 'quiet1';
  update public.notification_outbox set expires_at = now() - interval '1 second' where dedupe_key = 'quiet3';
  -- ann turns hit_left off after it was queued: skipped at claim time.
  update public.notification_prefs set hit_left = false where user_id = 'b3000000-0000-0000-0000-00000000000a';

  select count(*), array_agg(distinct outbox_id) into claimed, ids from public.push_claim(500);
  assert claimed > 0, 'nothing claimed';
  assert (select status from public.notification_outbox where dedupe_key = 'quiet3') = 'expired', 'expired row claimed';
  assert (select status from public.notification_outbox where kind = 'hit_left') = 'skipped', 'turned-off kind claimed';
  assert (select title from public.notification_outbox where kind = 'hit_left') is null, 'skipped row keeps its text';
  assert (select status from public.notification_outbox where dedupe_key = 'quiet1') = 'pending', 'quiet row claimed early';
  assert not exists (select 1 from public.push_claim(500)), 'claimed twice';
  assert (select bool_and(status = 'sending' and attempts = 1) from public.notification_outbox where id = any (ids)),
    'claimed rows not marked sending';

  sent_id := ids[1];
  retry_id := ids[2];
  perform public.push_record(
    array[sent_id], array[retry_id], ids[3:],
    jsonb_build_array(jsonb_build_object('id', 'tkt-1', 'token', 'ExponentPushToken[ann-phone]', 'outbox_id', sent_id)),
    array['ExponentPushToken[cat-phone]'], 'MessageRateExceeded');
  assert (select status = 'sent' and title is null and body is null and sent_at is not null
          from public.notification_outbox where id = sent_id), 'sent row';
  assert (select status = 'pending' and title is not null and send_after > now()
          from public.notification_outbox where id = retry_id), 'retry row';
  assert not exists (select 1 from public.notification_outbox where id = any (ids[3:]) and status <> 'failed'), 'failed rows';
  assert not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[cat-phone]'), 'dead token kept';
  assert exists (select 1 from public.push_tickets where ticket_id = 'tkt-1'), 'ticket not saved';

  -- Receipts: not before 15 minutes.
  assert not exists (select 1 from public.push_receipts_due(1000)), 'receipt due too early';
  update public.push_tickets set created_at = now() - interval '16 minutes';
  assert (select count(*) from public.push_receipts_due(1000)) = 1, 'receipt not due';
  perform public.push_receipts_done(array['tkt-1'], array['ExponentPushToken[ann-phone]']);
  assert not exists (select 1 from public.push_tickets), 'checked ticket kept';
  assert not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[ann-phone]'), 'dead receipt token kept';

  -- Retry gives up after 3 attempts.
  update public.notification_outbox set send_after = now() - interval '1 second', attempts = 3 where id = retry_id;
  perform public.push_claim(500);
  perform public.push_record('{}', array[retry_id], '{}', '[]', '{}', 'still down');
  assert (select status = 'failed' and title is null from public.notification_outbox where id = retry_id), 'retry never fails';
end $$;
reset role;

-- Clients cannot run any part of sending. ---------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b3000000-0000-0000-0000-00000000000b"}';
do $$ begin
  begin perform public.push_claim(10); raise exception 'client claimed'; exception when insufficient_privilege then null; end;
  begin perform public.enqueue_weekly_open(); raise exception 'client ran weekly'; exception when insufficient_privilege then null; end;
  begin perform public.notify_enqueue('b3000000-0000-0000-0000-00000000000a', 'hit_joined', 't', 'b', '/friends', 'x');
    raise exception 'client enqueued'; exception when insufficient_privilege then null; end;
  begin perform public.push_secret_ok('x'); raise exception 'client checked the secret'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  -- Without Vault (CI) the secret check answers null, so push-send refuses with 503.
  assert public.push_secret_ok('anything') is null, 'secret check without Vault';
  assert public.request_push_send() is null, 'push request without pg_net';
end $$;

-- Account deletion removes tokens, preferences and queued messages. -------------------------
do $$ begin
  delete from auth.users where id = 'b3000000-0000-0000-0000-00000000000b';
  assert not exists (select 1 from public.push_tokens where user_id = 'b3000000-0000-0000-0000-00000000000b'), 'tokens kept';
  assert not exists (select 1 from public.notification_prefs where user_id = 'b3000000-0000-0000-0000-00000000000b'), 'prefs kept';
  assert not exists (select 1 from public.notification_outbox where user_id = 'b3000000-0000-0000-0000-00000000000b'), 'outbox kept';
end $$;

-- Purge: outbox rows after 30 days. ---------------------------------------------------------
do $$ begin
  update public.notification_outbox set created_at = now() - interval '31 days' where dedupe_key = 'quiet1';
  assert public.purge_notifications() = 1, 'purge count';
  assert not exists (select 1 from public.notification_outbox where dedupe_key = 'quiet1'), 'old row kept';
end $$;

\echo 'notifications_test: all assertions passed'
rollback;
