-- Moderation: moderators only, removals stick, suspension shuts off Social, every action
-- is audited, alert claims are service role only.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id) values
  ('f0000000-0000-0000-0000-00000000000a'),
  ('f0000000-0000-0000-0000-00000000000b'),
  ('f0000000-0000-0000-0000-00000000000c');
update public.profiles set username = 'amy', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14'
  where id = 'f0000000-0000-0000-0000-00000000000a';
update public.profiles set username = 'bob', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14', bio = 'serve and volley'
  where id = 'f0000000-0000-0000-0000-00000000000b';
update public.profiles set username = 'mia', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14'
  where id = 'f0000000-0000-0000-0000-00000000000c';
insert into public.moderators (user_id) values ('f0000000-0000-0000-0000-00000000000c');
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'accepted', now()),
  ('f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-00000000000a', 'accepted', now());

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('f1000000-0000-0000-0000-000000000001', 'Hudson River Park', 'SRID=4326;POINT(-74.0120 40.7270)', 'permit', 'open', 'approved', 't', 'hrp', 'test');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('f2000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000001',
    now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9);

-- Amy reports Bob's check-in and Bob.
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select count(*) from public.friends_activity()) = 1, 'check-in missing before removal';
  perform public.report_content('checkin', 'f2000000-0000-0000-0000-000000000001', 'spam');
  perform public.report_user('bob', 'harassment', 'rude messages');
  assert not public.is_moderator(), 'amy is a moderator';
  begin perform public.mod_reports(); raise exception 'non-moderator read the inbox';
    exception when insufficient_privilege then null; end;
end $$;

-- Mia removes the check-in. Bob cannot bring it back through hide_from_activity.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$
declare k uuid;
begin
  assert (select count(*) from public.mod_reports()) = 2, 'inbox count wrong';
  assert (select preview from public.mod_reports() where target_kind = 'checkin') = 'Hudson River Park', 'check-in preview missing';
  assert (select preview from public.mod_reports() where target_kind = 'user') = 'serve and volley', 'user preview missing';
  select id into k from public.mod_reports() where target_kind = 'checkin';
  perform public.mod_act(k, 'remove_content', 'spam check-in');
  begin perform public.mod_act((select id from public.mod_reports() where target_kind = 'user'), 'remove_content');
    raise exception 'removed a user as content'; exception when invalid_parameter_value then null; end;
end $$;

set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000b"}';
update public.checkins set hide_from_activity = false where id = 'f2000000-0000-0000-0000-000000000001';
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select count(*) from public.friends_activity()) = 0, 'removed check-in still in activity';
end $$;

-- Mia suspends Bob from the user report.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$ begin
  perform public.mod_act((select id from public.mod_reports() where target_kind = 'user'), 'suspend', 'harassment');
  assert (select target_suspended from public.mod_reports('actioned') where target_kind = 'user'), 'suspension not shown';
end $$;

set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert (select suspended_at is not null from public.profiles where id = auth.uid()), 'bob cannot see his suspension';
  begin perform public.friends_activity(); raise exception 'suspended user reached social';
    exception when insufficient_privilege then null; end;
end $$;

reset role;
do $$ begin
  assert (select count(*) from public.follows) = 0, 'follows survived suspension';
  assert (select array_agg(action order by id) from public.moderation_actions) = array['remove_content', 'suspend'],
    'audit trail wrong';
  assert (select moderator from public.moderation_actions limit 1) = 'mia', 'moderator name not recorded';
end $$;

-- Unsuspend restores eligibility.
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$ begin
  perform public.mod_act((select id from public.mod_reports('actioned') where target_kind = 'user'), 'unsuspend');
end $$;
reset role;
do $$ begin
  assert public.social_eligible('f0000000-0000-0000-0000-00000000000b'), 'unsuspend did not restore social';
end $$;

-- Alerts: claimed once, released on failure, claimed again. Clients cannot claim.
set local role authenticated;
do $$ begin
  begin perform public.claim_report_alerts(); raise exception 'client claimed alerts';
    exception when insufficient_privilege then null; end;
end $$;
set local role service_role;
do $$
declare ids uuid[];
begin
  select array_agg(id) into ids from public.claim_report_alerts();
  assert array_length(ids, 1) = 2, 'claim did not return both reports';
  assert (select count(*) from public.claim_report_alerts()) = 0, 'reports claimed twice';
  perform public.release_report_alerts(ids);
  assert (select count(*) from public.claim_report_alerts()) = 2, 'release did not free the claim';
end $$;

reset role;
\echo 'moderation_test: all assertions passed'
rollback;
