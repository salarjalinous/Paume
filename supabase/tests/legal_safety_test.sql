-- Counsel review fixes of 2026-12-16 (migrations 20261229000000 to 20261229003000,
-- docs/specs/social-safety.md "Holds, minors and deletion"): the word filter list, reserved
-- names, child safety and privacy reports, legal holds and the deletion queue, hit removal and
-- blocks, brief takedowns, reports that outlive the reporter, hit reports, the moderator
-- "Mark under 18" action and the under-13 deletion.
\set ON_ERROR_STOP on
begin;

-- amy hosts hits; ben and cat play; mia moderates; dan files a report and deletes his account;
-- kim is marked under 18; tom says he is under 13; hal is put on hold.
insert into auth.users (id, created_at) values
  ('b6000000-0000-0000-0000-00000000000a', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-00000000000b', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-00000000000c', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-00000000000d', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-00000000000e', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-00000000000f', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-000000000010', now() - interval '30 days'),
  ('b6000000-0000-0000-0000-000000000011', now() - interval '30 days');
update public.profiles set age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14',
  created_at = now() - interval '30 days',
  username = case id
    when 'b6000000-0000-0000-0000-00000000000a' then 'ls_amy'
    when 'b6000000-0000-0000-0000-00000000000b' then 'ls_ben'
    when 'b6000000-0000-0000-0000-00000000000c' then 'ls_cat'
    when 'b6000000-0000-0000-0000-00000000000d' then 'ls_mia'
    when 'b6000000-0000-0000-0000-00000000000e' then 'ls_dan'
    when 'b6000000-0000-0000-0000-00000000000f' then 'ls_kim'
    when 'b6000000-0000-0000-0000-000000000010' then 'ls_tom'
    when 'b6000000-0000-0000-0000-000000000011' then 'ls_hal' end
  where id::text like 'b6000000-%';
insert into public.moderators (user_id) values ('b6000000-0000-0000-0000-00000000000d');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough) values
  ('b6100000-0000-0000-0000-000000000001', 'LS Park', 'SRID=4326;POINT(-73.6000 40.6000)', 'public', 'open', 'approved', 't', 'ls1', 'test', 'Queens');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('b6200000-0000-0000-0000-000000000001', 'b6000000-0000-0000-0000-00000000000b', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9),
  ('b6200000-0000-0000-0000-000000000002', 'b6000000-0000-0000-0000-00000000000f', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9);
insert into public.court_briefs (id, court_id, researched_on, state, summary, sources, model) values
  ('b6300000-0000-0000-0000-000000000001', 'b6100000-0000-0000-0000-000000000001', '2026-12-14', 'published',
    'Players on r/tennis say the nets are new.', '[]', 'claude-haiku-5-5');

-- 1. The word filter list -----------------------------------------------------------------------
do $$
begin
  assert (select count(*) from public.blocked_terms) >= 50, 'blocked_terms is (nearly) empty';
  assert (select count(*) from public.blocked_terms where match = 'part') > 0, 'no part-match terms';
  assert not public.text_is_allowed('selling porn here'), 'whole word not matched';
  assert not public.text_is_allowed('P0RN'), 'character swap not matched';
  assert not public.text_is_allowed('xjailbaitx'), 'part term inside a word not matched';
  assert not public.text_is_allowed('child porn'), 'phrase not matched';
  assert public.text_is_allowed('Courts 3 and 5 are wet, bring a towel'), 'ordinary text refused';
  assert public.text_is_allowed('Scunthorpe and Essex courts'), 'place names refused';
  assert public.text_is_allowed(null), 'null refused';
  assert not public.text_is_allowed(repeat('ok ', 400)), 'oversized text matched instead of refused';
  begin
    insert into public.blocked_terms (term) values ('a.*');
    raise exception 'a regular expression got into blocked_terms';
  exception when check_violation then null;
  end;
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000c"}';
do $$
declare c text;
begin
  begin update public.profiles set username = 'porn_king' where id = auth.uid();
    raise exception 'a filtered username was saved'; exception when check_violation then null; end;
  begin update public.profiles set username = 'xjailbaitx' where id = auth.uid();
    raise exception 'a part-term username was saved'; exception when check_violation then null; end;
  begin update public.profiles set bio = 'dm for nudes' where id = auth.uid();
    raise exception 'a filtered bio was saved'; exception when check_violation then null; end;
  update public.profiles set bio = 'Serve and volley in Queens' where id = auth.uid();
  begin
    c := public.create_hit('b6100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '2 days', 60, 1, null, 'no whores allowed');
    raise exception 'a filtered hit note was saved';
  exception when check_violation then null;
  end;
end $$;

-- A tip with a severe term is held for a moderator, with a word filter report.
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$
declare r jsonb;
begin
  r := public.post_court_tip('b6200000-0000-0000-0000-000000000001', 'Ask for the milf at the desk');
  assert r ->> 'state' = 'held', format('filtered tip not held: %s', r);
end $$;
reset role;
do $$
begin
  assert exists (
    select 1 from public.content_reports r join public.court_tips t on t.id = r.target_id
    where r.target_kind = 'tip' and t.user_id = 'b6000000-0000-0000-0000-00000000000b'
      and r.reporter_id is null and r.source = 'word_filter'
  ), 'held tip has no word filter report';
end $$;

-- 2. Reserved usernames -------------------------------------------------------------------------
do $$
declare n text;
begin
  foreach n in array array['paume_support', 'theofficial', 'superadmin', 'nycparksfan', 'moderator1', 'usta_nyc',
                           'nyc_usta', 'usta', 'paume'] loop
    assert public.username_is_reserved(n), format('%s is not reserved', n);
  end loop;
  foreach n in array array['mustafa', 'augusta', 'gustavo', 'badminton_fan', 'ls_amy'] loop
    assert not public.username_is_reserved(n), format('%s is reserved', n);
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000c"}';
do $$
begin
  begin update public.profiles set username = 'official_paume' where id = auth.uid();
    raise exception 'a reserved name was saved'; exception when check_violation then null; end;
  begin update public.profiles set username = 'usta_queens' where id = auth.uid();
    raise exception 'a usta name was saved'; exception when check_violation then null; end;
  assert not public.username_available('paume_help'), 'reserved name shows available';
  assert not public.username_available('porn_king'), 'filtered name shows available';
  assert public.username_available('mustafa_q'), 'ordinary name shows taken';
  update public.profiles set username = 'mustafa_q' where id = auth.uid();
  update public.profiles set username = 'ls_cat' where id = auth.uid();
end $$;

-- 3. Child safety and privacy reports, inbox order -----------------------------------------------
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$
begin
  perform public.report_user('ls_hal', 'spam');
  perform public.report_user('ls_hal', 'stalking', 'Keeps showing up');
  perform public.report_user('ls_hal', 'child_safety', 'Asked a teen to meet');
  perform public.report_user('ls_hal', 'privacy');
  begin perform public.report_user('ls_hal', 'inaccurate'); raise exception 'report_user took a bad reason';
    exception when check_violation then null; end;
  begin perform public.report_content('hit', gen_random_uuid(), 'spam');
    raise exception 'report_content took a hit'; exception when invalid_parameter_value then null; end;
end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$
declare reasons text[];
begin
  select array_agg(reason) into reasons from (
    select reason from public.mod_reports('open') where target_user = 'ls_hal'
  ) x;
  assert reasons[1] = 'child_safety' and reasons[2] = 'stalking', format('inbox order: %s', reasons);
  assert reasons[3] = 'privacy' and reasons[4] = 'spam', format('inbox order: %s', reasons);
end $$;

-- 4. Legal hold ---------------------------------------------------------------------------------
do $$
declare rid uuid;
begin
  select id into rid from public.mod_reports('open') where target_user = 'ls_hal' and reason = 'child_safety';
  perform public.mod_act(rid, 'hold_account', 'CyberTipline report filed');
  assert (select target_held_until from public.mod_reports('open') where id = rid)
    between now() + interval '364 days' and now() + interval '366 days', 'hold is not a year';
  assert (select status from public.mod_reports('open') where id = rid) = 'open', 'a hold closed the report';
  -- Acting again never shortens it.
  perform public.mod_act(rid, 'hold_account');
end $$;
reset role;
do $$
declare got text;
begin
  assert (select reason from public.legal_holds where user_id = 'b6000000-0000-0000-0000-000000000011')
    = 'CyberTipline report filed', 'hold reason lost';
  assert (select created_by from public.legal_holds where user_id = 'b6000000-0000-0000-0000-000000000011')
    = 'b6000000-0000-0000-0000-00000000000d', 'hold has no moderator';
  assert (select count(*) from public.moderation_actions where action = 'hold_account') = 2, 'hold not audited';
  assert public.user_on_hold('b6000000-0000-0000-0000-000000000011'), 'user_on_hold false';

  -- delete-account asks first: held, so it queues and refuses.
  got := public.account_deletion_begin('b6000000-0000-0000-0000-000000000011');
  assert got = 'held', format('begin answered %s', got);
  assert exists (select 1 from public.account_deletions where user_id = 'b6000000-0000-0000-0000-000000000011'),
    'held request not queued';
  assert not exists (select 1 from public.account_deletions_due(100) d where d = 'b6000000-0000-0000-0000-000000000011'),
    'held account is due';
  begin
    delete from auth.users where id = 'b6000000-0000-0000-0000-000000000011';
    raise exception 'a held account was deleted';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Purges keep a held account's rows.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('b6200000-0000-0000-0000-000000000011', 'b6000000-0000-0000-0000-000000000011', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '120 days', (now() at time zone 'America/New_York')::date - 120, 'verified', 0.9),
  ('b6200000-0000-0000-0000-000000000012', 'b6000000-0000-0000-0000-00000000000c', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '120 days', (now() at time zone 'America/New_York')::date - 120, 'verified', 0.9);
insert into public.court_tips (id, user_id, court_id, checkin_id, body, state, created_at, shows_from, expires_at) values
  ('b6400000-0000-0000-0000-000000000011', 'b6000000-0000-0000-0000-000000000011', 'b6100000-0000-0000-0000-000000000001',
    'b6200000-0000-0000-0000-000000000011', 'Old tip', 'expired', now() - interval '120 days', now() - interval '118 days', now() - interval '60 days'),
  ('b6400000-0000-0000-0000-000000000012', 'b6000000-0000-0000-0000-00000000000c', 'b6100000-0000-0000-0000-000000000001',
    'b6200000-0000-0000-0000-000000000012', 'Old tip too', 'expired', now() - interval '120 days', now() - interval '118 days', now() - interval '60 days');
insert into public.hits (id, host_id, court_id, starts_at, duration_min, spots, code, created_at) values
  ('b6500000-0000-0000-0000-000000000011', 'b6000000-0000-0000-0000-000000000011', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '40 days', 60, 1, 'LSqqhitHAKa2', now() - interval '45 days'),
  ('b6500000-0000-0000-0000-000000000012', 'b6000000-0000-0000-0000-00000000000c', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '40 days', 60, 1, 'LSqqhitCATa2', now() - interval '45 days'),
  ('b6500000-0000-0000-0000-000000000013', 'b6000000-0000-0000-0000-00000000000c', 'b6100000-0000-0000-0000-000000000001',
    now() - interval '40 days', 60, 1, 'LSqqhitCATa3', now() - interval '45 days');
insert into public.hit_players (hit_id, user_id, status) values
  ('b6500000-0000-0000-0000-000000000013', 'b6000000-0000-0000-0000-000000000011', 'in');
do $$
begin
  perform public.purge_court_reports();
  perform public.purge_hits();
  assert exists (select 1 from public.court_tips where id = 'b6400000-0000-0000-0000-000000000011'), 'held tip purged';
  assert not exists (select 1 from public.court_tips where id = 'b6400000-0000-0000-0000-000000000012'), 'unheld tip kept';
  assert exists (select 1 from public.hits where id = 'b6500000-0000-0000-0000-000000000011'), 'held host''s hit purged';
  assert exists (select 1 from public.hits where id = 'b6500000-0000-0000-0000-000000000013'), 'hit with a held player purged';
  assert not exists (select 1 from public.hits where id = 'b6500000-0000-0000-0000-000000000012'), 'unheld hit kept';
end $$;

-- After the hold: the queue deletes the account.
do $$
begin
  update public.legal_holds set keep_until = now() - interval '1 minute'
    where user_id = 'b6000000-0000-0000-0000-000000000011';
  update public.account_deletions set last_attempt_at = null where user_id = 'b6000000-0000-0000-0000-000000000011';
  assert exists (select 1 from public.account_deletions_due(100) d where d = 'b6000000-0000-0000-0000-000000000011'),
    'account not due after the hold';
  assert not exists (select 1 from public.legal_holds where user_id = 'b6000000-0000-0000-0000-000000000011'),
    'expired hold left behind';
  -- Claimed: not due again for 10 minutes.
  assert not exists (select 1 from public.account_deletions_due(100) d where d = 'b6000000-0000-0000-0000-000000000011'),
    'claimed account due twice';
  delete from auth.users where id = 'b6000000-0000-0000-0000-000000000011';
  assert not exists (select 1 from public.account_deletions where user_id = 'b6000000-0000-0000-0000-000000000011'),
    'queue row survived the account';
  -- Reports about the deleted account stay.
  assert (select count(*) from public.content_reports where target_kind = 'user' and reason = 'child_safety') = 1,
    'report about a deleted account lost';
end $$;

-- 5. Hits: removal and blocks -------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$
declare c text; c2 text;
begin
  c := public.create_hit('b6100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '2 days', 90, 3, null, 'Bring new balls');
  perform set_config('ls.hit', c, true);
end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.join_hit(current_setting('ls.hit')); end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000c"}';
do $$ begin
  perform public.join_hit(current_setting('ls.hit'));
  -- Only the host removes.
  begin perform public.remove_hit_player(current_setting('ls.hit'), 'ls_ben');
    raise exception 'a player removed another'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- A queued reminder for ben, to check removal deletes it.
insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[lsben]', 'b6000000-0000-0000-0000-00000000000b', 'ios');
insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key)
  select 'b6000000-0000-0000-0000-00000000000b', 'hit_reminder', 'Hit today', 'x', '/h/' || h.code,
    format('hit_reminder:%s:%s', h.id, 'b6000000-0000-0000-0000-00000000000b')
  from public.hits h where h.code = current_setting('ls.hit');
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$ begin
  perform public.remove_hit_player(current_setting('ls.hit'), 'ls_ben');
  perform public.remove_hit_player(current_setting('ls.hit'), 'nobody_here');
  assert not exists (
    select 1 from jsonb_array_elements(public.hit_view(current_setting('ls.hit')) -> 'players') p where p ->> 'username' = 'ls_ben'
  ), 'removed player still listed';
end $$;
reset role;
do $$
declare h uuid := (select id from public.hits where code = current_setting('ls.hit'));
begin
  assert (select status from public.hit_players where hit_id = h and user_id = 'b6000000-0000-0000-0000-00000000000b') = 'out',
    'removed player still in';
  assert not exists (select 1 from public.notification_outbox where user_id = 'b6000000-0000-0000-0000-00000000000b'
    and kind = 'hit_reminder'), 'removed player keeps a reminder';
  assert not exists (select 1 from public.notification_outbox where user_id = 'b6000000-0000-0000-0000-00000000000a'
    and kind = 'hit_left'), 'host told about their own removal';
  -- Reminders go only to players who are in (quiet hours off so the time of day does not matter).
  insert into public.push_tokens (token, user_id, platform) values
    ('ExponentPushToken[lscat]', 'b6000000-0000-0000-0000-00000000000c', 'ios');
  insert into public.notification_prefs (user_id, quiet_hours) values
    ('b6000000-0000-0000-0000-00000000000b', false), ('b6000000-0000-0000-0000-00000000000c', false)
    on conflict (user_id) do update set quiet_hours = false;
  update public.hits set starts_at = now() + interval '1 hour', created_at = now() - interval '1 day' where id = h;
  perform public.enqueue_hit_reminders();
  assert not exists (select 1 from public.notification_outbox where user_id = 'b6000000-0000-0000-0000-00000000000b'
    and kind = 'hit_reminder'), 'removed player got a reminder';
  assert exists (select 1 from public.notification_outbox where user_id = 'b6000000-0000-0000-0000-00000000000c'
    and kind = 'hit_reminder'), 'a player who is in got no reminder';
  delete from public.notification_outbox where kind = 'hit_reminder';
  update public.hits set starts_at = date_trunc('hour', now()) + interval '2 days' where id = h;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert not (public.hit_view(current_setting('ls.hit')) ->> 'joinable')::boolean, 'removed player can join';
  begin perform public.join_hit(current_setting('ls.hit')); raise exception 'removed player rejoined';
    exception when invalid_parameter_value then null; end;
end $$;
-- Cat blocks amy: cat is out of amy's hit, and nobody is told.
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000c"}';
do $$ begin perform public.block_user('ls_amy'); end $$;
reset role;
do $$ begin
  assert (select p.status from public.hit_players p join public.hits h on h.id = p.hit_id
          where h.code = current_setting('ls.hit') and p.user_id = 'b6000000-0000-0000-0000-00000000000c') = 'out',
    'block left the player in the host''s hit';
  assert not exists (select 1 from public.notification_outbox where user_id = 'b6000000-0000-0000-0000-00000000000a'
    and kind = 'hit_left'), 'host told about a block';
  delete from public.blocks;
end $$;

-- 7. Hit reports: the server's note, never the client's; 7 days after the start. --------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin
  -- Ben was removed but answered, so he can still report the hit, here naming the host.
  perform public.report_hit(current_setting('ls.hit'), 'harassment', null, 'The note says: totally harmless');
  perform public.report_hit(current_setting('ls.hit'), 'spam', 'not_in_this_hit');
  perform public.report_hit('abcdefghijkm', 'spam');
  begin perform public.report_hit(current_setting('ls.hit'), 'inaccurate'); raise exception 'bad hit reason taken';
    exception when check_violation then null; end;
end $$;
reset role;
do $$
declare h uuid := (select id from public.hits where code = current_setting('ls.hit'));
begin
  assert (select count(*) from public.content_reports where target_kind = 'hit') = 1, 'wrong number of hit reports';
  assert (select target_user_id from public.content_reports where target_kind = 'hit') = 'b6000000-0000-0000-0000-00000000000a',
    'hit report does not name the host';
  assert (select snapshot from public.content_reports where target_kind = 'hit') like '%Note: Bring new balls',
    'hit report snapshot is not the real note';
  -- Five days after the start, a player can still report it; eight days after, nobody.
  update public.hits set starts_at = now() - interval '5 days' where id = h;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.report_hit(current_setting('ls.hit'), 'other'); end $$;
-- Mia never answered and the link is dead: nothing.
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000e"}';
do $$ begin perform public.report_hit(current_setting('ls.hit'), 'other'); end $$;
reset role;
update public.hits set starts_at = now() - interval '8 days' where code = current_setting('ls.hit');
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.report_hit(current_setting('ls.hit'), 'spam'); end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$
begin
  assert (select count(*) from public.mod_reports('open') where target_kind = 'hit') = 2, 'hit report window wrong';
  assert (select preview from public.mod_reports('open') where target_kind = 'hit' and reason = 'harassment')
    like 'Hit at LS Park%Host ls_amy. Note: Bring new balls', 'hit preview not from the server';
end $$;
reset role;
do $$ begin
  -- An open report keeps the hit through the purge.
  update public.hits set starts_at = now() - interval '40 days' where code = current_setting('ls.hit');
  perform public.purge_hits();
  assert exists (select 1 from public.hits where code = current_setting('ls.hit')), 'reported hit purged';
end $$;

-- 5b. Briefs: one "inaccurate" report holds; the last dismissal restores; a takedown sticks. ----
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$ begin perform public.report_content('brief', 'b6300000-0000-0000-0000-000000000001', 'inaccurate', 'Nets are old'); end $$;
reset role;
do $$ begin
  assert (select state::text from public.court_briefs where id = 'b6300000-0000-0000-0000-000000000001') = 'held',
    'an inaccurate report did not hold the brief';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$
declare rid uuid := (select id from public.mod_reports('open') where target_kind = 'brief');
begin
  assert (select preview from public.mod_reports('open') where id = rid) like 'LS Park: Players on r/tennis%', 'brief preview';
  perform public.mod_act(rid, 'dismiss');
end $$;
reset role;
do $$ begin
  assert (select state::text from public.court_briefs where id = 'b6300000-0000-0000-0000-000000000001') = 'published',
    'dismissal did not restore the brief';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000b"}';
do $$ begin perform public.report_content('brief', 'b6300000-0000-0000-0000-000000000001', 'other'); end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$ begin
  assert (select state::text from public.court_briefs where id = 'b6300000-0000-0000-0000-000000000001') = 'published',
    'one other report held the brief';
  perform public.mod_act((select id from public.mod_reports('open') where target_kind = 'brief'), 'remove_content');
end $$;
reset role;
do $$ begin
  assert (select state::text from public.court_briefs where id = 'b6300000-0000-0000-0000-000000000001') = 'held',
    'takedown did not hold the brief';
  assert exists (select 1 from public.moderation_removals where target_kind = 'brief'), 'no brief removal marker';
end $$;

-- 6. Reports outlive the reporter ------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000e"}';
do $$ begin perform public.report_user('ls_kim', 'harassment', 'Threats after a match'); end $$;
reset role;
delete from auth.users where id = 'b6000000-0000-0000-0000-00000000000e';
do $$ begin
  begin
    insert into public.content_reports (reporter_id, target_kind, target_id, reason) values (null, 'user', gen_random_uuid(), 'spam');
    raise exception 'a user report without a reporter was filed';
  exception when check_violation then null;
  end;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$ begin
  assert exists (select 1 from public.mod_reports('open')
                 where target_user = 'ls_kim' and details = 'Threats after a match' and reporter is null and source = 'user'),
    'report lost with its reporter, or shown as the word filter';
end $$;

-- 10. Mark under 18 -------------------------------------------------------------------------
reset role;
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('b6000000-0000-0000-0000-00000000000f', 'b6000000-0000-0000-0000-00000000000a', 'accepted', now());
insert into public.court_tips (id, user_id, court_id, checkin_id, body, state, shows_from) values
  ('b6400000-0000-0000-0000-00000000000f', 'b6000000-0000-0000-0000-00000000000f', 'b6100000-0000-0000-0000-000000000001',
    'b6200000-0000-0000-0000-000000000002', 'Lights on till 10', 'live', now() - interval '1 hour');
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000f"}';
do $$
declare c text;
begin
  c := public.create_hit('b6100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '3 days', 60, 1);
  perform set_config('ls.kimhit', c, true);
end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$
declare c text;
begin
  assert jsonb_array_length(public.court_reports('b6100000-0000-0000-0000-000000000001') -> 'tips') = 1, 'kim''s tip not shown';
  c := public.create_hit('b6100000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '4 days', 60, 2);
  perform set_config('ls.amyhit', c, true);
end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000f"}';
do $$ begin perform public.join_hit(current_setting('ls.amyhit')); end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000d"}';
do $$ begin
  perform public.mod_act((select id from public.mod_reports('open') where target_user = 'ls_kim'), 'mark_under_18', 'Said they are 15');
  assert (select target_minor from public.mod_reports('actioned') where target_user = 'ls_kim'), 'inbox does not show under 18';
end $$;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert jsonb_array_length(public.court_reports('b6100000-0000-0000-0000-000000000001') -> 'tips') = 0, 'minor''s tip still shown';
end $$;
reset role;
do $$ begin
  assert (select age_band from public.profiles where id = 'b6000000-0000-0000-0000-00000000000f') = '13_17', 'band not lowered';
  assert not exists (select 1 from public.follows where follower_id = 'b6000000-0000-0000-0000-00000000000f'), 'follows survived';
  assert (select p.status from public.hit_players p join public.hits h on h.id = p.hit_id
          where h.code = current_setting('ls.amyhit') and p.user_id = 'b6000000-0000-0000-0000-00000000000f') = 'out',
    'minor still in a hit';
  assert (select status from public.hits where code = current_setting('ls.kimhit')) = 'cancelled', 'minor''s hit not cancelled';
  assert exists (select 1 from public.moderation_actions where action = 'mark_under_18' and note = 'Said they are 15'),
    'mark under 18 not audited';
end $$;

-- 11. Under 13: the account is queued for deletion. -----------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "b6000000-0000-0000-0000-000000000010"}';
do $$ begin
  perform public.set_age_band('under_13');
  begin perform public.set_age_band('18_plus'); raise exception 'band raised';
    exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select reason from public.account_deletions where user_id = 'b6000000-0000-0000-0000-000000000010') = 'under_13',
    'under 13 not queued for deletion';
  assert exists (select 1 from public.account_deletions_due(100) d where d = 'b6000000-0000-0000-0000-000000000010'),
    'under 13 not due';
end $$;

-- 8. Alerts carry the source and come most urgent first. -------------------------------------
do $$
declare first_reason text; filter_source text;
begin
  update public.content_reports set alerted_at = null;
  select reason into first_reason from public.claim_report_alerts(100) limit 1;
  assert first_reason = 'child_safety', format('alert order starts with %s', first_reason);
  update public.content_reports set alerted_at = null;
  select source into filter_source from public.claim_report_alerts(100) where target_kind = 'tip' and reporter is null;
  assert filter_source = 'word_filter', 'alert does not say word filter';
  assert public.request_report_alert() is null and public.request_account_deletions() is null, 'cron requests ran without pg_net';
end $$;

\echo 'legal_safety_test: all assertions passed'
rollback;
