-- Court reports (supabase/migrations/20261228200000_court_reports.sql, docs/specs/court-reports.md):
-- tips, condition reports and crowd prices. RLS and grants, the verified check-in gates, the
-- Social gate, the release delay, the word filter hold, reports, blocks, moderation, expiry,
-- rate limits, the price gap review item, members clubs, and the purge.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- ann, ben, cat, dan, mod are adults with current terms; max is 13 to 17.
insert into auth.users (id) values
  ('c5000000-0000-0000-0000-000000000001'),
  ('c5000000-0000-0000-0000-000000000002'),
  ('c5000000-0000-0000-0000-000000000003'),
  ('c5000000-0000-0000-0000-000000000004'),
  ('c5000000-0000-0000-0000-000000000005'),
  ('c5000000-0000-0000-0000-000000000006');
update public.profiles set age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14',
  username = case id
    when 'c5000000-0000-0000-0000-000000000001' then 'cr_ann'
    when 'c5000000-0000-0000-0000-000000000002' then 'cr_ben'
    when 'c5000000-0000-0000-0000-000000000003' then 'cr_cat'
    when 'c5000000-0000-0000-0000-000000000004' then 'cr_max'
    when 'c5000000-0000-0000-0000-000000000005' then 'cr_mod'
    when 'c5000000-0000-0000-0000-000000000006' then 'cr_dan' end
  where id::text like 'c5000000-%';
update public.profiles set age_band = '13_17' where id = 'c5000000-0000-0000-0000-000000000004';
insert into public.moderators (user_id) values ('c5000000-0000-0000-0000-000000000005');
insert into public.blocked_terms (term) values ('crbadword') on conflict do nothing;

-- 1 a Parks permit court (hard), 2 a pay-and-play clay venue with published hourly prices,
-- 3 a members club, 4 a pay-and-play hard venue with no published price.
insert into public.courts (id, name, location, access, status, review_status, surfaces, source_name, source_id, source_license, borough) values
  ('c5100000-0000-0000-0000-000000000001', 'CR Parks', 'SRID=4326;POINT(-73.6000 40.6000)', 'permit', 'closed', 'approved', '{hard}', 'nyc_parks', 'cr1', 'test', 'Queens'),
  ('c5100000-0000-0000-0000-000000000002', 'CR Clay Club', 'SRID=4326;POINT(-73.6100 40.6100)', 'pay_and_play', 'open', 'approved', '{clay}', 't', 'cr2', 'test', 'Queens'),
  ('c5100000-0000-0000-0000-000000000003', 'CR Members', 'SRID=4326;POINT(-73.6200 40.6200)', 'members', 'open', 'approved', '{hard}', 't', 'cr3', 'test', 'Queens'),
  ('c5100000-0000-0000-0000-000000000004', 'CR Bubble', 'SRID=4326;POINT(-73.6300 40.6300)', 'pay_and_play', 'open', 'approved', '{hard}', 't', 'cr4', 'test', 'Queens');
insert into public.court_prices (court_id, position, kind, label, amount_cents, max_cents, unit, source_url, checked_on) values
  ('c5100000-0000-0000-0000-000000000002', 0, 'court_time', 'Court time', 8000, 10000, 'hour', 'https://example.com/prices', '2026-12-01');

-- Check-ins: id c52...<user><court>, verified, today. 0019 is ann at court 1 eight days ago,
-- 0029 is ben at court 2 yesterday (too old for conditions).
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('c5200000-0000-0000-0000-0000000000%s%s', u, c)::uuid,
    format('c5000000-0000-0000-0000-00000000000%s', u)::uuid,
    format('c5100000-0000-0000-0000-00000000000%s', c)::uuid,
    now() - interval '10 minutes', (now() at time zone 'America/New_York')::date, 'verified', 0.9
  from (values (1, 1), (2, 1), (3, 1), (4, 1), (1, 2), (3, 2), (6, 2), (1, 3), (1, 4), (2, 4), (3, 4)) v (u, c);
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('c5200000-0000-0000-0000-000000000019', 'c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000001',
    now() - interval '8 days', (now() at time zone 'America/New_York')::date - 8, 'verified', 0.9),
  ('c5200000-0000-0000-0000-000000000029', 'c5000000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000002',
    now() - interval '26 hours', (now() at time zone 'America/New_York')::date - 1, 'verified', 0.9),
  ('c5200000-0000-0000-0000-000000000099', 'c5000000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000003',
    now() - interval '10 minutes', (now() at time zone 'America/New_York')::date, 'pending', 0.5);

-- Grants: clients never touch the tables. -------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['court_tips', 'court_conditions', 'court_price_reports'] loop
    assert not has_table_privilege('anon', format('public.%I', t), 'select, insert, update, delete')
      and not has_table_privilege('authenticated', format('public.%I', t), 'select, insert, update, delete')
      and not has_any_column_privilege('anon', format('public.%I', t), 'select, insert, update')
      and not has_any_column_privilege('authenticated', format('public.%I', t), 'select, insert, update'),
      format('a client role has privileges on %s', t);
  end loop;
  assert has_function_privilege('anon', 'public.court_reports(uuid)', 'execute'), 'anon cannot read court reports';
  assert not has_function_privilege('anon', 'public.post_court_tip(uuid, text)', 'execute'), 'anon can post tips';
  assert not has_function_privilege('anon', 'public.report_court_condition(uuid, text, text)', 'execute'), 'anon can report conditions';
  assert not has_function_privilege('anon', 'public.report_court_price(uuid, integer, boolean)', 'execute'), 'anon can report prices';
  assert not has_function_privilege('authenticated', 'public.purge_court_reports()', 'execute'), 'clients can purge';
  assert not has_function_privilege('authenticated', 'public.court_tip_visible(public.court_tips, uuid)', 'execute'),
    'clients can call the tip predicate';
end $$;

-- Tips --------------------------------------------------------------------------------------
set local role authenticated;

-- A minor has a check-in but no Social: no tip.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000004"}';
do $$ begin
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000041', 'Net on 3 sags');
    raise exception 'minor posted a tip'; exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare r jsonb; m jsonb;
begin
  -- Refusals.
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000021', 'Not mine');
    raise exception 'tip from someone else''s check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000019', 'Too old');
    raise exception 'tip from an 8 day old check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000013', 'Members club');
    raise exception 'tip at a members club'; exception when invalid_parameter_value then null; end;
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000011', '   ');
    raise exception 'empty tip'; exception when invalid_parameter_value then null; end;
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000011', repeat('a', 141));
    raise exception '141 characters'; exception when invalid_parameter_value then null; end;

  r := public.post_court_tip('c5200000-0000-0000-0000-000000000011', E'  Net on court 3\nsags in the middle  ');
  assert r ->> 'state' = 'live', format('tip state %s', r);
  -- Played today: it shows to others from New York midnight two days on.
  assert (r ->> 'shows_from')::timestamptz >= now() + interval '24 hours', format('tip shows too soon: %s', r);
  assert (r ->> 'expires_at')::timestamptz between now() + interval '59 days' and now() + interval '61 days', 'tip expiry';
  perform set_config('cr.tip', r ->> 'id', true);

  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000011', 'A second one');
    raise exception 'second live tip at one court'; exception when unique_violation then null; end;

  m := public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'mine';
  assert m -> 'tip' ->> 'body' = 'Net on court 3 sags in the middle', format('own tip, whitespace collapsed: %s', m);
  assert (m ->> 'social')::boolean, 'ann passes the Social gate';
  assert m ->> 'tip_checkin_id' = 'c5200000-0000-0000-0000-000000000011', 'tip check-in offered';
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0,
    'own tip listed among others';

  -- The word filter holds a tip (at another court) and files a report with no reporter.
  r := public.post_court_tip('c5200000-0000-0000-0000-000000000014', 'Desk is crbadword slow');
  assert r ->> 'state' = 'held', 'filtered tip not held';
  perform set_config('cr.held', r ->> 'id', true);
end $$;

-- Before release, ben sees nothing.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0,
    'tip shown before the release time';
end $$;

reset role;
do $$ begin
  assert exists (select 1 from public.content_reports r where r.target_kind = 'tip' and r.reporter_id is null
    and r.target_id = current_setting('cr.held')::uuid and r.status = 'open'), 'filter hold has no report';
  update public.court_tips set shows_from = now() - interval '1 minute';
end $$;

-- After release: ben sees the tip with the username and month; anon and the minor see no name.
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$
declare tips jsonb;
begin
  tips := public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips';
  assert jsonb_array_length(tips) = 1, format('ben tips %s', tips);
  assert tips -> 0 ->> 'username' = 'cr_ann', 'username missing for a Social viewer';
  assert tips -> 0 ->> 'month' = to_char(now() at time zone 'America/New_York', 'YYYY-MM'), 'month';
  assert not (tips -> 0 ? 'created_at') and not (tips -> 0 ? 'user_id'), 'tip carries a time or user id';
  -- The held tip never shows.
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000004') -> 'tips') = 0, 'held tip shown';
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000004"}';
do $$ begin
  assert (public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips' -> 0 -> 'username') = 'null'::jsonb,
    'minor sees a username';
end $$;
reset role;
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare r jsonb := public.court_reports('c5100000-0000-0000-0000-000000000001');
begin
  assert jsonb_array_length(r -> 'tips') = 1 and (r -> 'tips' -> 0 -> 'username') = 'null'::jsonb, format('anon tips %s', r);
  assert (r -> 'mine') = 'null'::jsonb, 'anon has a mine part';
  assert public.court_reports('c5100000-0000-0000-0000-000000000003') is null, 'members club answers';
  begin perform 1 from public.court_tips; raise exception 'anon read tips'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Blocks hide both ways.
insert into public.blocks (blocker_id, blocked_id) values ('c5000000-0000-0000-0000-000000000001', 'c5000000-0000-0000-0000-000000000003');
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'blocked viewer sees tip';
end $$;
reset role;
delete from public.blocks where blocker_id = 'c5000000-0000-0000-0000-000000000001';

-- A tip follows the author's activity choices: a hidden check-in or a muted court hides it.
update public.checkins set hide_from_activity = true
  where id = (select checkin_id from public.court_tips where id = current_setting('cr.tip')::uuid);
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'tip on a hidden check-in shown';
end $$;
update public.checkins set hide_from_activity = false
  where id = (select checkin_id from public.court_tips where id = current_setting('cr.tip')::uuid);
insert into public.activity_court_mutes (user_id, court_id)
  select user_id, court_id from public.court_tips where id = current_setting('cr.tip')::uuid;
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'tip at a muted court shown';
end $$;
delete from public.activity_court_mutes
  where (user_id, court_id) = (select user_id, court_id from public.court_tips where id = current_setting('cr.tip')::uuid);

-- Reports: one harassment report from an account under 7 days old does not hold the tip
-- (a new account cannot blank a court); from an older account it holds at once, and a
-- moderator dismissal puts it back.
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.report_content('tip', current_setting('cr.tip')::uuid, 'harassment');
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 1, 'new account held a tip alone';
end $$;
reset role;
update public.profiles set created_at = now() - interval '30 days' where id = 'c5000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  perform public.report_content('tip', current_setting('cr.tip')::uuid, 'harassment');
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'reported tip shown';
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000005"}';
do $$
declare rid uuid; prev text;
begin
  -- Both open reports (the new account's and the older one's) are dismissed.
  for rid, prev in select id, preview from public.mod_reports('open') where target_id = current_setting('cr.tip')::uuid loop
    assert prev like '"Net on court 3%at CR Parks', format('preview %s', prev);
    perform public.mod_act(rid, 'dismiss');
  end loop;
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 1, 'dismissed tip not back';
  -- The word filter report shows its source.
  assert exists (select 1 from public.mod_reports('open') where target_id = current_setting('cr.held')::uuid and source = 'word_filter' and reporter is null),
    'filter report source';
end $$;

-- A spam report holds only after 2 different people.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  perform public.report_content('tip', current_setting('cr.tip')::uuid, 'spam');
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 1, 'one spam report held';
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.report_content('tip', current_setting('cr.tip')::uuid, 'spam');
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'two spam reports not held';
end $$;

-- Take it down: the author sees it as removed and cannot post another while it would be live.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000005"}';
do $$
declare rid uuid;
begin
  select id into rid from public.mod_reports('open') where target_id = current_setting('cr.tip')::uuid limit 1;
  perform public.mod_act(rid, 'remove_content');
end $$;
reset role;
do $$ begin
  assert (select state from public.court_tips where id = current_setting('cr.tip')::uuid) = 'removed', 'removed state';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare r jsonb;
begin
  assert public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'mine' -> 'tip' ->> 'state' = 'removed', 'author not told';
  -- A removed tip is not live: a new one is allowed, and deleting it works.
  r := public.post_court_tip('c5200000-0000-0000-0000-000000000011', 'Lights go off at 10');
  assert public.delete_court_tip((r ->> 'id')::uuid), 'author delete';
  assert not public.delete_court_tip((r ->> 'id')::uuid), 'delete twice';
  r := public.post_court_tip('c5200000-0000-0000-0000-000000000011', 'Bring water, fountain is off');
  perform set_config('cr.tip2', r ->> 'id', true);
end $$;
-- Nobody else can delete it.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert not public.delete_court_tip(current_setting('cr.tip2')::uuid), 'someone else deleted a tip';
end $$;
reset role;

-- Expiry, rejection and suspension hide a tip.
update public.court_tips set shows_from = now() - interval '1 minute' where id = current_setting('cr.tip2')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 1, 'tip2 not shown';
end $$;
reset role;
update public.profiles set suspended_at = now() where id = 'c5000000-0000-0000-0000-000000000001';
set local role authenticated;
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'suspended author shown';
end $$;
reset role;
update public.profiles set suspended_at = null where id = 'c5000000-0000-0000-0000-000000000001';
update public.checkins set status = 'rejected' where id = 'c5200000-0000-0000-0000-000000000011';
set local role authenticated;
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'tip on a rejected check-in shown';
end $$;
reset role;
update public.checkins set status = 'verified' where id = 'c5200000-0000-0000-0000-000000000011';
update public.court_tips set expires_at = now() - interval '1 minute' where id = current_setting('cr.tip2')::uuid;
set local role authenticated;
do $$ begin
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'expired tip shown';
end $$;
-- After expiry the author may leave a new one.
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$ begin
  perform public.post_court_tip('c5200000-0000-0000-0000-000000000011', 'Gate on 70th is locked');
end $$;
reset role;
do $$ begin
  assert (select state from public.court_tips where id = current_setting('cr.tip2')::uuid) = 'expired', 'old tip not expired';
end $$;

-- Rate limit: 10 tips a day.
insert into public.rate_events (user_id, kind, created_at)
  select 'c5000000-0000-0000-0000-000000000002', 'court_tip', now() - interval '2 hours' from generate_series(1, 10);
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  begin perform public.post_court_tip('c5200000-0000-0000-0000-000000000021', 'Over the limit');
    raise exception 'tip past the daily limit'; exception when program_limit_exceeded then null; end;
end $$;

-- Conditions ---------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare c jsonb;
begin
  perform public.report_court_condition('c5200000-0000-0000-0000-000000000011', 'nets', 'down');
  -- The same day, the latest answer wins.
  perform public.report_court_condition('c5200000-0000-0000-0000-000000000011', 'nets', 'up');
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000011', 'clay', 'wet');
    raise exception 'clay report at a hard court'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000011', 'nets', 'sagging');
    raise exception 'unknown nets value'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000019', 'nets', 'up');
    raise exception 'condition from an old check-in'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000013', 'nets', 'up');
    raise exception 'condition at a members club'; exception when invalid_parameter_value then null; end;
  perform public.report_court_condition('c5200000-0000-0000-0000-000000000012', 'clay', 'wet');
  c := public.court_reports('c5100000-0000-0000-0000-000000000001');
  assert c -> 'mine' -> 'conditions' ->> 'nets' = 'up', format('own answer %s', c -> 'mine');
  assert c -> 'mine' ->> 'condition_checkin_id' = 'c5200000-0000-0000-0000-000000000011', 'condition check-in offered';
  assert (c ->> 'clay')::boolean = false and (public.court_reports('c5100000-0000-0000-0000-000000000002') ->> 'clay')::boolean,
    'clay flag';
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  perform public.report_court_condition('c5200000-0000-0000-0000-000000000021', 'nets', 'up');
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000029', 'clay', 'good');
    raise exception 'condition from yesterday'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000099', 'nets', 'up');
    raise exception 'condition from a pending check-in'; exception when invalid_parameter_value then null; end;
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.report_court_condition('c5200000-0000-0000-0000-000000000031', 'nets', 'down');
end $$;
reset role;
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare n jsonb := public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'conditions' -> 0;
begin
  assert n ->> 'kind' = 'nets' and (n ->> 'players')::int = 3, format('nets summary %s', n);
  assert (n -> 'values' ->> 'up')::int = 2 and (n -> 'values' ->> 'down')::int = 1, format('nets values %s', n);
  assert (n ->> 'hours_ago')::int = 0, 'hours ago';
  assert not (n ? 'user_id') and not (n ? 'reported_at'), 'condition summary names someone or a time';
end $$;
reset role;
-- After 24 hours a report stops counting.
update public.court_conditions set reported_at = now() - interval '25 hours'
  where user_id = 'c5000000-0000-0000-0000-000000000003';
set local role anon;
do $$
declare n jsonb := public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'conditions' -> 0;
begin
  assert (n ->> 'players')::int = 2 and not (n -> 'values' ? 'down'), format('expired condition counted %s', n);
end $$;
reset role;
-- Rate limit: 20 an hour.
insert into public.rate_events (user_id, kind)
  select 'c5000000-0000-0000-0000-000000000002', 'court_condition' from generate_series(1, 20);
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  begin perform public.report_court_condition('c5200000-0000-0000-0000-000000000021', 'nets', 'down');
    raise exception 'condition past the hourly limit'; exception when program_limit_exceeded then null; end;
end $$;

-- Prices -------------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare p jsonb;
begin
  begin perform public.report_court_price('c5200000-0000-0000-0000-000000000011', 9000, true);
    raise exception 'price at a permit court'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_price('c5200000-0000-0000-0000-000000000012', 400, true);
    raise exception 'price under $5'; exception when invalid_parameter_value then null; end;
  begin perform public.report_court_price('c5200000-0000-0000-0000-000000000012', 60000, true);
    raise exception 'price over $500'; exception when invalid_parameter_value then null; end;
  assert public.court_reports('c5100000-0000-0000-0000-000000000002') -> 'mine' ->> 'price_checkin_id'
    = 'c5200000-0000-0000-0000-000000000012', 'price check-in offered';
  assert (public.court_reports('c5100000-0000-0000-0000-000000000001') -> 'mine' -> 'price_checkin_id') = 'null'::jsonb,
    'price offered at a permit court';
  perform public.report_court_price('c5200000-0000-0000-0000-000000000012', 15000, true);
  begin perform public.report_court_price('c5200000-0000-0000-0000-000000000012', 15000, true);
    raise exception 'two prices for one session'; exception when unique_violation then null; end;
  assert (public.court_reports('c5100000-0000-0000-0000-000000000002') -> 'mine' -> 'price_checkin_id') = 'null'::jsonb,
    'price still offered after reporting';
  -- Two players are not enough to show anything.
  p := public.court_reports('c5100000-0000-0000-0000-000000000002') -> 'prices';
  assert jsonb_array_length(p) = 0, format('one price shown %s', p);
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.report_court_price('c5200000-0000-0000-0000-000000000032', 14000, true);
  assert jsonb_array_length(public.court_reports('c5100000-0000-0000-0000-000000000002') -> 'prices') = 0, 'two prices shown';
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.review_queue where kind::text = 'price_gap'), 'gap flagged under 3 players';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000006"}';
do $$
declare p jsonb;
begin
  perform public.report_court_price('c5200000-0000-0000-0000-000000000062', 16000, true);
  p := public.court_reports('c5100000-0000-0000-0000-000000000002') -> 'prices';
  assert jsonb_array_length(p) = 1, format('prices %s', p);
  assert (p -> 0 ->> 'peak')::boolean and (p -> 0 ->> 'players')::int = 3 and (p -> 0 ->> 'median_cents')::int = 15000,
    format('median %s', p);
  assert p -> 0 ->> 'latest_on' = ((now() at time zone 'America/New_York')::date)::text, 'latest day';
end $$;
reset role;
do $$
declare q record;
begin
  -- $150 against a published $80 to $100: flagged once, curated prices untouched.
  select * into q from public.review_queue where kind::text = 'price_gap';
  assert q.court_id = 'c5100000-0000-0000-0000-000000000002' and (q.payload ->> 'median_cents')::int = 15000
    and q.checkin_id is null and q.payload ->> 'reason' = 'gap', format('gap item %s', q);
  assert not (q.payload ? 'user_id'), 'gap item names a player';
  assert (select amount_cents from public.court_prices where court_id = 'c5100000-0000-0000-0000-000000000002') = 8000,
    'curated price changed';
end $$;

-- Purge --------------------------------------------------------------------------------------
update public.court_conditions set reported_at = now() - interval '3 days';
update public.court_price_reports set created_at = now() - interval '400 days'
  where user_id = 'c5000000-0000-0000-0000-000000000006';
update public.court_tips set expires_at = now() - interval '31 days';
-- The filter-held tip still has an open report, so it stays.
select public.purge_court_reports();
do $$ begin
  assert not exists (select 1 from public.court_conditions), 'old conditions kept';
  assert (select count(*) from public.court_price_reports) = 2, 'price purge';
  assert (select count(*) from public.court_tips) = 1, format('tips after purge: %s', (select count(*) from public.court_tips));
  assert exists (select 1 from public.court_tips where id = current_setting('cr.held')::uuid), 'reported tip purged';
end $$;

-- Account deletion takes everything with it.
delete from auth.users where id = 'c5000000-0000-0000-0000-000000000001';
do $$ begin
  assert not exists (select 1 from public.court_tips where user_id = 'c5000000-0000-0000-0000-000000000001')
    and not exists (select 1 from public.court_price_reports where user_id = 'c5000000-0000-0000-0000-000000000001'),
    'rows outlive the account';
end $$;

\echo 'court_reports_test: all assertions passed'
rollback;
