-- Hit log and Court Passport (supabase/migrations/20261228300000_hit_log.sql,
-- 20261228300100_court_passport.sql): own rows only, partners only mutual friends with no
-- block, partner tags never visible to the tagged friend or anyone else, singles and partner
-- limits, first-name rules, rejected check-ins refused, the empty save deletes, cascades,
-- and passport_places counts only public, permit and pay and play places by borough.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- ann logs; ben and ann follow each other (friends); cy follows ann but ann does not follow
-- cy back (one way); dee is a mutual friend ann has blocked; eve is a stranger.
insert into auth.users (id) values
  ('f7000000-0000-0000-0000-00000000000a'),
  ('f7000000-0000-0000-0000-00000000000b'),
  ('f7000000-0000-0000-0000-00000000000c'),
  ('f7000000-0000-0000-0000-00000000000d'),
  ('f7000000-0000-0000-0000-00000000000e');
update public.profiles p set username = n.name, age_band = '18_plus', terms_accepted_at = now(), terms_version = public.current_terms_version()
from (values
  ('f7000000-0000-0000-0000-00000000000a'::uuid, 'hlann'),
  ('f7000000-0000-0000-0000-00000000000b'::uuid, 'hlben'),
  ('f7000000-0000-0000-0000-00000000000c'::uuid, 'hlcy'),
  ('f7000000-0000-0000-0000-00000000000d'::uuid, 'hldee'),
  ('f7000000-0000-0000-0000-00000000000e'::uuid, 'hleve')
) as n(id, name)
where p.id = n.id;
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('f7000000-0000-0000-0000-00000000000a', 'f7000000-0000-0000-0000-00000000000b', 'accepted', now()),
  ('f7000000-0000-0000-0000-00000000000b', 'f7000000-0000-0000-0000-00000000000a', 'accepted', now()),
  ('f7000000-0000-0000-0000-00000000000c', 'f7000000-0000-0000-0000-00000000000a', 'accepted', now()),
  ('f7000000-0000-0000-0000-00000000000a', 'f7000000-0000-0000-0000-00000000000d', 'accepted', now()),
  ('f7000000-0000-0000-0000-00000000000d', 'f7000000-0000-0000-0000-00000000000a', 'accepted', now());

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, opted_out) values
  ('f7200000-0000-0000-0000-000000000001', 'Hit Log Park', 'SRID=4326;POINT(-73.9000 40.7000)', 'public', 'open', 'approved', 't', 'hl-1', 'test', 'Brooklyn', false);
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('f7300000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-00000000000a', 'f7200000-0000-0000-0000-000000000001',
   now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9),
  ('f7300000-0000-0000-0000-000000000002', 'f7000000-0000-0000-0000-00000000000a', 'f7200000-0000-0000-0000-000000000001',
   now() - interval '2 days', (now() at time zone 'America/New_York')::date - 2, 'rejected', 0.1),
  ('f7300000-0000-0000-0000-000000000003', 'f7000000-0000-0000-0000-00000000000b', 'f7200000-0000-0000-0000-000000000001',
   now() - interval '3 days', (now() at time zone 'America/New_York')::date - 3, 'verified', 0.9),
  ('f7300000-0000-0000-0000-000000000004', 'f7000000-0000-0000-0000-00000000000a', 'f7200000-0000-0000-0000-000000000001',
   now() - interval '1 day', (now() at time zone 'America/New_York')::date - 1, 'pending', 0.6);
insert into public.blocks (blocker_id, blocked_id) values
  ('f7000000-0000-0000-0000-00000000000a', 'f7000000-0000-0000-0000-00000000000d');

-- Grants: signed-out clients get nothing; signed-in clients read and delete their own logs
-- and write only through save_hit_log. Partner rows are not readable at all.
do $$ begin
  assert not has_table_privilege('anon', 'public.hit_logs', 'select, insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.hit_logs', 'select, insert, update, references')
    and not has_table_privilege('anon', 'public.hit_log_partners', 'select, insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.hit_log_partners', 'select, insert, update, references'),
    'anon can touch hit logs';
  assert not has_table_privilege('authenticated', 'public.hit_logs', 'insert, update, truncate, references, trigger')
    and not has_any_column_privilege('authenticated', 'public.hit_logs', 'insert, update')
    and not has_column_privilege('authenticated', 'public.hit_logs', 'user_id', 'select'),
    'clients can write hit logs directly';
  assert not has_table_privilege('authenticated', 'public.hit_log_partners', 'select, insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('authenticated', 'public.hit_log_partners', 'select, insert, update, references'),
    'clients can touch hit log partners';
  assert not has_function_privilege('anon', 'public.save_hit_log(uuid, text, text, text, text[], text[])', 'execute')
    and not has_function_privilege('anon', 'public.my_hit_logs()', 'execute'),
    'anon can call hit log functions';
  assert not has_function_privilege('authenticated', 'public.hit_log_names_valid(text[])', 'execute'),
    'clients can call the names check';
  assert has_function_privilege('anon', 'public.passport_places()', 'execute'), 'anon cannot read passport sizes';
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "f7000000-0000-0000-0000-00000000000a"}';

do $$
declare r record;
begin
  -- Doubles with a friend and two first names, a score and a note.
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'doubles', ' 6-4, 3-6, 10-8 ', 'Wind off the river',
    array['HLBen'], array['Sam', 'Jo-Anne']);
  select * into r from public.my_hit_logs();
  assert r.checkin_id = 'f7300000-0000-0000-0000-000000000001', 'ann reads her log';
  assert r.format = 'doubles' and r.score = '6-4, 3-6, 10-8' and r.notes = 'Wind off the river', 'fields saved and trimmed';
  assert r.partners = array['hlben'] and r.partner_names = array['Sam', 'Jo-Anne'], 'partners saved';
  assert (select count(*) from public.hit_logs) = 1, 'ann sees her row';

  -- A pending check-in takes a log too.
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000004', 'singles', null, null, '{}', array['Lee']);
  assert (select count(*) from public.my_hit_logs()) = 2, 'pending check-in logged';

  -- Saving again replaces: ben off, format to singles with one name.
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'singles', null, null, '{}', array['Sam']);
  select * into r from public.my_hit_logs() where checkin_id = 'f7300000-0000-0000-0000-000000000001';
  assert r.partners = '{}' and r.partner_names = array['Sam'] and r.score is null and r.notes is null, 'save replaces';
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'doubles', null, null, array['hlben'], '{}');

  -- One way follow, blocked friend, stranger, unknown name, self: all refused alike.
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, array['hlcy'], '{}');
    raise exception 'tagged a one way follower';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, array['hldee'], '{}');
    raise exception 'tagged a blocked friend';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, array['hleve'], '{}');
    raise exception 'tagged a stranger';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, array['nobody_here'], '{}');
    raise exception 'tagged an unknown username';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, array['hlann'], '{}');
    raise exception 'tagged herself';
  exception when check_violation then null; end;

  -- Limits: singles has one partner; four partners is too many; names are first names.
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'singles', null, null, array['hlben'], array['Sam']);
    raise exception 'singles with two partners';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'doubles', null, null, array['hlben'], array['A', 'B', 'C']);
    raise exception 'four partners';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, '{}', array['call 555 0100']);
    raise exception 'a name with digits';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, null, '{}', array[repeat('a', 31)]);
    raise exception 'a 31 letter name';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'mixed', null, null, '{}', '{}');
    raise exception 'an unknown format';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, repeat('6', 41), null, '{}', '{}');
    raise exception 'a 41 character score';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', null, null, repeat('n', 501), '{}', '{}');
    raise exception 'a 501 character note';
  exception when check_violation then null; end;

  -- Rejected and other players' check-ins take no log.
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000002', 'singles', null, null, '{}', '{}');
    raise exception 'logged a rejected check-in';
  exception when check_violation then null; end;
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000003', 'singles', null, null, '{}', '{}');
    raise exception 'logged ben''s check-in';
  exception when no_data_found then null; end;

  -- No direct writes.
  begin
    insert into public.hit_logs (checkin_id, user_id) values ('f7300000-0000-0000-0000-000000000003', 'f7000000-0000-0000-0000-00000000000a');
    raise exception 'inserted a hit log directly';
  exception when insufficient_privilege then null; end;
  begin
    update public.hit_logs set notes = 'x';
    raise exception 'updated a hit log directly';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.hit_log_partners;
    raise exception 'read partner rows directly';
  exception when insufficient_privilege then null; end;

  -- The friend tag is still there after the refused saves.
  assert (select partners from public.my_hit_logs() where checkin_id = 'f7300000-0000-0000-0000-000000000001') = array['hlben'],
    'refused saves left the log alone';

  -- Passport sizes are readable signed in.
  perform * from public.passport_places();
end $$;

-- ben, the tagged friend, sees nothing of ann's log: not the row, not his tag.
set local request.jwt.claims = '{"sub": "f7000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert (select count(*) from public.hit_logs) = 0, 'ben reads ann''s log';
  assert (select count(*) from public.my_hit_logs()) = 0, 'ben gets ann''s log from my_hit_logs';
  assert not exists (
    select 1 from public.friends_feed() f where f::text like '%f7300000-0000-0000-0000-000000000001%' and f::text like '%Wind%'
  ), 'friends feed carries the log';
end $$;

-- eve, a stranger, cannot touch ann's check-in.
set local request.jwt.claims = '{"sub": "f7000000-0000-0000-0000-00000000000e"}';
do $$ begin
  begin
    perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'singles', null, null, '{}', '{}');
    raise exception 'eve wrote ann''s log';
  exception when no_data_found then null; end;
  delete from public.hit_logs;
end $$;

-- Back as ann: a block since the tag hides the friend; the empty save deletes; delete works.
reset role;
insert into public.blocks (blocker_id, blocked_id) values
  ('f7000000-0000-0000-0000-00000000000b', 'f7000000-0000-0000-0000-00000000000a');
set local role authenticated;
set local request.jwt.claims = '{"sub": "f7000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select count(*) from public.hit_logs) = 2, 'eve''s delete reached ann''s rows';
  assert (select partners from public.my_hit_logs() where checkin_id = 'f7300000-0000-0000-0000-000000000001') = '{}',
    'a friend who blocked ann still shows in her log';
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000004', null, '  ', '', '{}', '{}');
  assert (select count(*) from public.hit_logs) = 1, 'the empty save did not delete';
  delete from public.hit_logs where checkin_id = 'f7300000-0000-0000-0000-000000000001';
  assert (select count(*) from public.hit_logs) = 0, 'ann could not delete her log';
end $$;

-- Cascades: the partner's account deletion removes the tag; the check-in's deletion removes the log.
reset role;
delete from public.blocks where blocker_id = 'f7000000-0000-0000-0000-00000000000b';
set local role authenticated;
set local request.jwt.claims = '{"sub": "f7000000-0000-0000-0000-00000000000a"}';
do $$ begin
  perform public.save_hit_log('f7300000-0000-0000-0000-000000000001', 'doubles', null, null, array['hlben'], '{}');
end $$;
reset role;
delete from auth.users where id = 'f7000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.hit_log_partners) = 0, 'partner rows outlived the partner''s account';
  assert (select count(*) from public.hit_logs) = 1, 'the owner''s log went with the partner';
end $$;
delete from public.checkins where id = 'f7300000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.hit_logs) = 0, 'the log outlived its check-in';
end $$;

-- Passport: counts places (a venue once) by borough; public, permit and pay and play only,
-- approved and visible only; "The Bronx" is the Bronx; places outside the five are left out.
insert into public.venues (id, name, borough, centroid) values
  ('f7100000-0000-0000-0000-000000000001', 'Passport Park', 'Queens', 'SRID=4326;POINT(-73.8000 40.7000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id, opted_out) values
  ('f7200000-0000-0000-0000-000000000011', 'Passport Park', 'SRID=4326;POINT(-73.8000 40.7000)', 'permit', 'closed', 'approved', 't', 'pp-1', 'test', 'Queens', 'f7100000-0000-0000-0000-000000000001', false),
  ('f7200000-0000-0000-0000-000000000012', 'Passport Park Bubble', 'SRID=4326;POINT(-73.8001 40.7001)', 'pay_and_play', 'open', 'approved', 't', 'pp-2', 'test', 'Queens', 'f7100000-0000-0000-0000-000000000001', false),
  ('f7200000-0000-0000-0000-000000000013', 'Passport Club', 'SRID=4326;POINT(-73.8100 40.7100)', 'members', 'open', 'approved', 't', 'pp-3', 'test', 'Queens', null, false),
  ('f7200000-0000-0000-0000-000000000014', 'Passport School', 'SRID=4326;POINT(-73.8200 40.7200)', 'school', 'open', 'approved', 't', 'pp-4', 'test', 'Queens', null, false),
  ('f7200000-0000-0000-0000-000000000015', 'Passport Opted Out', 'SRID=4326;POINT(-73.8300 40.7300)', 'public', 'open', 'approved', 't', 'pp-5', 'test', 'Queens', null, true),
  ('f7200000-0000-0000-0000-000000000016', 'Passport Unreviewed', 'SRID=4326;POINT(-73.8400 40.7400)', 'public', 'open', 'needs_review', 't', 'pp-6', 'test', 'Queens', null, false),
  ('f7200000-0000-0000-0000-000000000017', 'Passport Removed', 'SRID=4326;POINT(-73.8500 40.7500)', 'public', 'removed', 'approved', 't', 'pp-7', 'test', 'Queens', null, false),
  ('f7200000-0000-0000-0000-000000000018', 'Passport Bronx', 'SRID=4326;POINT(-73.9000 40.8500)', 'public', 'open', 'approved', 't', 'pp-8', 'test', 'The Bronx', null, false),
  ('f7200000-0000-0000-0000-000000000019', 'Passport Jersey', 'SRID=4326;POINT(-74.0500 40.7300)', 'public', 'open', 'approved', 't', 'pp-9', 'test', 'Hudson', null, false);

set local role anon;
do $$
declare q int; bx int; others int;
begin
  -- Other tests' rows may be loaded too, so compare with the counts before these rows.
  select places into q from public.passport_places() where borough = 'Queens';
  select places into bx from public.passport_places() where borough = 'Bronx';
  assert q is not null and bx is not null, 'passport pages missing';
  assert not exists (select 1 from public.passport_places() where borough not in ('Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island')),
    'a page outside the five boroughs';
end $$;
reset role;
do $$
declare q_with int; q_without int;
begin
  select places into q_with from public.passport_places() where borough = 'Queens';
  delete from public.courts where id in ('f7200000-0000-0000-0000-000000000011', 'f7200000-0000-0000-0000-000000000012');
  select coalesce((select places from public.passport_places() where borough = 'Queens'), 0) into q_without;
  assert q_with - q_without = 1, format('a venue with two rows counts once, and nothing else here counts (%s, %s)', q_with, q_without);
end $$;

\echo 'hit_log_test: all assertions passed'
rollback;
