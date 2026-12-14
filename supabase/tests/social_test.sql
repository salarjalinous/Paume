-- Social safety core: age and terms gate, approval-only follows, blocks both ways,
-- delayed court-and-day activity, muted home courts, club privacy, reports, text filter,
-- rate limits.
\set ON_ERROR_STOP on
begin;

-- ann, ben, cat are adults with current terms; max is a minor; ned has no terms.
insert into auth.users (id) values
  ('d0000000-0000-0000-0000-00000000000a'),
  ('d0000000-0000-0000-0000-00000000000b'),
  ('d0000000-0000-0000-0000-00000000000c'),
  ('d0000000-0000-0000-0000-00000000000d'),
  ('d0000000-0000-0000-0000-00000000000e');
update public.profiles set username = 'ann', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'd0000000-0000-0000-0000-00000000000a';
update public.profiles set username = 'ben', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'd0000000-0000-0000-0000-00000000000b';
update public.profiles set username = 'cat', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'd0000000-0000-0000-0000-00000000000c';
update public.profiles set username = 'max', age_band = '13_17', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'd0000000-0000-0000-0000-00000000000d';
update public.profiles set username = 'ned', age_band = '18_plus' where id = 'd0000000-0000-0000-0000-00000000000e';

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough) values
  ('e1000000-0000-0000-0000-000000000001', 'McCarren Park', 'SRID=4326;POINT(-73.9510 40.7210)', 'permit', 'open', 'approved', 't', 'mc', 'test', 'Brooklyn'),
  ('e1000000-0000-0000-0000-000000000002', 'Members Club', 'SRID=4326;POINT(-73.9600 40.7700)', 'members', 'open', 'approved', 't', 'club', 'test', 'Manhattan'),
  ('e1000000-0000-0000-0000-000000000003', 'Home Court', 'SRID=4326;POINT(-73.9400 40.7300)', 'public', 'open', 'approved', 't', 'home', 'test', 'Queens');

-- Ben's check-ins: old (shows), fresh (held), yesterday (held until midnight two days
-- on), hidden, at a members club (never shown), at a muted court, rejected.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score, hide_from_activity) values
  ('e2000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000001', now() - interval '4 days', (now() at time zone 'America/New_York')::date - 4, 'verified', 0.9, false),
  ('e2000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000001', now() - interval '2 hours', (now() at time zone 'America/New_York')::date, 'verified', 0.9, false),
  ('e2000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000001', now() - interval '30 hours', (now() at time zone 'America/New_York')::date - 1, 'verified', 0.9, false),
  ('e2000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000001', now() - interval '5 days', (now() at time zone 'America/New_York')::date - 5, 'verified', 0.9, true),
  ('e2000000-0000-0000-0000-000000000005', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000002', now() - interval '4 days', (now() at time zone 'America/New_York')::date - 4, 'verified', 0.9, false),
  ('e2000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000003', now() - interval '4 days', (now() at time zone 'America/New_York')::date - 4, 'verified', 0.9, false),
  ('e2000000-0000-0000-0000-000000000007', 'd0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000001', now() - interval '6 days', (now() at time zone 'America/New_York')::date - 6, 'rejected', 0.2, false);
insert into public.activity_court_mutes (user_id, court_id) values
  ('d0000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-000000000003');

insert into public.blocked_terms (term) values ('badword');

set local role authenticated;

-- Tables are closed to clients.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  begin perform 1 from public.follows; raise exception 'client read follows'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.blocks; raise exception 'client read blocks'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.content_reports; raise exception 'client read reports'; exception when insufficient_privilege then null; end;
  begin insert into public.follows values ('d0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b', 'accepted');
    raise exception 'client wrote an accepted follow'; exception when insufficient_privilege then null; end;
  -- Someone else's mutes are invisible.
  assert (select count(*) from public.activity_court_mutes) = 0, 'client read another user''s muted courts';
end $$;

-- Ann asks to follow Ben: pending until Ben accepts.
do $$ begin
  assert public.request_follow('Ben') = 'pending', 'follow not pending';
  assert (select count(*) from public.friends_activity()) = 0, 'activity before acceptance';
  assert (select relation from public.find_user('ben')) = 'pending', 'find_user relation';
  assert (select count(*) from public.find_user('max')) = 0, 'minor is findable';
  assert (select count(*) from public.find_user('ned')) = 0, 'user without terms is findable';
  begin perform public.request_follow('max'); raise exception 'followed a minor'; exception when no_data_found then null; end;
end $$;

set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert (select count(*) from public.my_connections() where kind = 'request') = 1, 'request not visible to ben';
  perform public.respond_follow('ann', true);
end $$;

-- Ann now sees exactly one item: the old public check-in, court and day only.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000a"}';
do $$
declare ids uuid[];
begin
  select array_agg(checkin_id) into ids from public.friends_activity();
  assert ids = array['e2000000-0000-0000-0000-000000000001'::uuid], format('activity: %s', ids);
  assert (select court_name from public.friends_activity()) = 'McCarren Park', 'court name missing';
end $$;

-- Ben blocks Ann: the follow ends and Ann cannot find or follow Ben.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.block_user('ann'); end $$;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select count(*) from public.friends_activity()) = 0, 'activity after block';
  assert (select count(*) from public.find_user('ben')) = 0, 'blocked user findable';
  begin perform public.request_follow('ben'); raise exception 'followed through a block'; exception when no_data_found then null; end;
end $$;

-- Declines stick and look pending.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000c"}';
do $$ begin perform public.request_follow('ann'); end $$;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000a"}';
do $$ begin perform public.respond_follow('cat', false); end $$;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert public.request_follow('ann') = 'pending', 'decline revealed to requester';
  assert (select relation from public.find_user('ann')) = 'pending', 'find_user revealed decline';
end $$;

-- Minors and people without current terms cannot use social functions.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000d"}';
do $$ begin
  begin perform public.friends_activity(); raise exception 'minor read activity'; exception when insufficient_privilege then null; end;
  begin perform public.set_age_band('18_plus'); raise exception 'minor raised age band'; exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000e"}';
do $$ begin
  begin perform public.find_user('ann'); raise exception 'no-terms user searched'; exception when insufficient_privilege then null; end;
  begin perform public.accept_terms('2020-01-01'); raise exception 'old terms accepted'; exception when check_violation then null; end;
  perform public.accept_terms('2026-12-14');
  assert (select count(*) from public.find_user('ann')) = 1, 'accepting terms did not open social';
end $$;

-- Text filter and report cap.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000c"}';
do $$
declare i int;
begin
  begin update public.profiles set bio = 'a BadWord here' where id = auth.uid(); raise exception 'filter missed'; exception when check_violation then null; end;
  perform public.report_user('ben', 'spam');
  perform public.report_user('nobody_here', 'spam');
  for i in 1..18 loop perform public.report_content('user', null, 'spam'); end loop;
  begin perform public.report_user('ben', 'spam'); raise exception 'report cap missed'; exception when program_limit_exceeded then null; end;
end $$;

-- Anyone can cut ties without the social gate.
set local request.jwt.claims = '{"sub": "d0000000-0000-0000-0000-00000000000e"}';
do $$ begin perform public.end_follow('ann'); end $$;

reset role;
do $$ begin
  assert (select count(*) from public.content_reports where target_user_id = 'd0000000-0000-0000-0000-00000000000b') = 1,
    'report against ben missing';
end $$;
\echo 'social_test: all assertions passed'
rollback;
