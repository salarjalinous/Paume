-- Logged sessions (supabase/migrations/20261227000000_logged_sessions.sql): own rows only,
-- only loggable courts (members clubs yes; private, school, unknown and opted out no), the
-- date rules (not in the future, not before 1990, a month or "a while ago"), the note, the
-- daily rate limit, never visible to friends (friends_activity, friends_feed, court_friends),
-- no ranking, rating or points, and deletion with the account.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- ann logs; ben is ann's friend (ben follows ann, accepted); cat tests the rate limit.
insert into auth.users (id) values
  ('f6000000-0000-0000-0000-00000000000a'),
  ('f6000000-0000-0000-0000-00000000000b'),
  ('f6000000-0000-0000-0000-00000000000c');
update public.profiles p set username = n.name, age_band = '18_plus', terms_accepted_at = now(), terms_version = public.current_terms_version()
from (values
  ('f6000000-0000-0000-0000-00000000000a'::uuid, 'logann'),
  ('f6000000-0000-0000-0000-00000000000b'::uuid, 'logben'),
  ('f6000000-0000-0000-0000-00000000000c'::uuid, 'logcat')
) as n(id, name)
where p.id = n.id;
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('f6000000-0000-0000-0000-00000000000b', 'f6000000-0000-0000-0000-00000000000a', 'accepted', now()),
  ('f6000000-0000-0000-0000-00000000000a', 'f6000000-0000-0000-0000-00000000000b', 'accepted', now());

insert into public.venues (id, name, borough, centroid) values
  ('f6100000-0000-0000-0000-000000000001', 'Logged Park', 'Queens', 'SRID=4326;POINT(-73.8000 40.7000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id, opted_out) values
  ('f6200000-0000-0000-0000-000000000001', 'Logged Park', 'SRID=4326;POINT(-73.8000 40.7000)', 'permit', 'closed', 'approved', 't', 'log-1', 'test', 'Queens', 'f6100000-0000-0000-0000-000000000001', false),
  ('f6200000-0000-0000-0000-000000000002', 'Logged Club', 'SRID=4326;POINT(-73.8100 40.7100)', 'members', 'open', 'approved', 't', 'log-2', 'test', 'Queens', null, false),
  ('f6200000-0000-0000-0000-000000000003', 'Logged Private', 'SRID=4326;POINT(-73.8200 40.7200)', 'private', 'open', 'approved', 't', 'log-3', 'test', 'Queens', null, false),
  ('f6200000-0000-0000-0000-000000000004', 'Logged School', 'SRID=4326;POINT(-73.8300 40.7300)', 'school', 'open', 'approved', 't', 'log-4', 'test', 'Queens', null, false),
  ('f6200000-0000-0000-0000-000000000005', 'Logged Opted Out', 'SRID=4326;POINT(-73.8400 40.7400)', 'public', 'open', 'approved', 't', 'log-5', 'test', 'Queens', null, true),
  ('f6200000-0000-0000-0000-000000000006', 'Logged Public', 'SRID=4326;POINT(-73.8500 40.7500)', 'public', 'open', 'approved', 't', 'log-6', 'test', 'Queens', null, false),
  ('f6200000-0000-0000-0000-000000000007', 'Logged Unknown', 'SRID=4326;POINT(-73.8600 40.7600)', 'unknown', 'open', 'approved', 't', 'log-7', 'test', 'Queens', null, false);

-- Grants: signed-out clients get nothing; signed-in clients write only the court, month and note.
do $$ begin
  assert not has_table_privilege('anon', 'public.logged_sessions', 'select, insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.logged_sessions', 'select, insert, update, references'),
    'anon can touch logged sessions';
  assert not has_column_privilege('authenticated', 'public.logged_sessions', 'user_id', 'insert')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'venue_id', 'insert')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'created_at', 'insert')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'court_id', 'update')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'user_id', 'update')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'venue_id', 'update'),
    'clients can write logged session keys';
  assert not has_function_privilege('authenticated', 'public.logged_sessions_check()', 'execute')
    and not has_function_privilege('anon', 'public.logged_sessions_check()', 'execute'),
    'clients can call the logged sessions trigger';
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "f6000000-0000-0000-0000-00000000000a"}';

do $$
declare this_month date := date_trunc('month', (now() at time zone 'America/New_York'))::date;
begin
  -- A while ago (no date), a month, a closed Parks court, and a members club (private to her).
  insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000001');
  insert into public.logged_sessions (court_id, played_on, note) values
    ('f6200000-0000-0000-0000-000000000002', date '2024-03-01', 'Guest of a friend'),
    ('f6200000-0000-0000-0000-000000000006', this_month, null);
  assert (select count(*) from public.logged_sessions) = 3, 'ann sees her 3 rows';
  assert (select user_id from public.logged_sessions limit 1) = 'f6000000-0000-0000-0000-00000000000a', 'user_id defaults to the caller';
  assert (select venue_id from public.logged_sessions where court_id = 'f6200000-0000-0000-0000-000000000001')
    = 'f6100000-0000-0000-0000-000000000001', 'venue filled from the court';

  -- Not in the future.
  begin
    insert into public.logged_sessions (court_id, played_on) values
      ('f6200000-0000-0000-0000-000000000006', (this_month + interval '1 month')::date);
    raise exception 'logged a future month';
  exception when check_violation then null;
  end;
  begin
    update public.logged_sessions set played_on = (this_month + interval '1 month')::date
      where court_id = 'f6200000-0000-0000-0000-000000000001';
    raise exception 'moved a row into the future';
  exception when check_violation then null;
  end;
  -- Not before 1990, and a month only (the first of the month).
  begin
    insert into public.logged_sessions (court_id, played_on) values ('f6200000-0000-0000-0000-000000000006', date '1989-12-01');
    raise exception 'logged 1989';
  exception when check_violation then null;
  end;
  begin
    insert into public.logged_sessions (court_id, played_on) values ('f6200000-0000-0000-0000-000000000006', date '2024-03-15');
    raise exception 'logged a day, not a month';
  exception when check_violation then null;
  end;
  -- Notes: 140 characters at most, never empty.
  begin
    insert into public.logged_sessions (court_id, played_on, note) values ('f6200000-0000-0000-0000-000000000006', date '2023-01-01', repeat('a', 141));
    raise exception 'logged a 141 character note';
  exception when check_violation then null;
  end;
  begin
    insert into public.logged_sessions (court_id, played_on, note) values ('f6200000-0000-0000-0000-000000000006', date '2023-01-01', '');
    raise exception 'logged an empty note';
  exception when check_violation then null;
  end;
  -- Once per court and month, and one "a while ago" per court.
  begin
    insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000001');
    raise exception 'logged a while ago twice';
  exception when unique_violation then null;
  end;

  -- Courts that cannot be logged: private, school, unknown access, opted out.
  begin
    insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000003');
    raise exception 'logged a private court';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000004');
    raise exception 'logged a school';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000007');
    raise exception 'logged an unknown access court';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into public.logged_sessions (court_id) values ('f6200000-0000-0000-0000-000000000005');
    raise exception 'logged an opted out court';
  exception when check_violation or insufficient_privilege then null;
  end;
  -- Never a row for someone else.
  begin
    insert into public.logged_sessions (user_id, court_id) values ('f6000000-0000-0000-0000-00000000000b', 'f6200000-0000-0000-0000-000000000006');
    raise exception 'logged a court for another player';
  exception when insufficient_privilege then null;
  end;
  -- The month and note can change; the court cannot.
  update public.logged_sessions set played_on = date '2019-06-01', note = 'Summer league'
    where court_id = 'f6200000-0000-0000-0000-000000000001';
  assert (select played_on from public.logged_sessions where court_id = 'f6200000-0000-0000-0000-000000000001') = date '2019-06-01',
    'month updated';
  begin
    update public.logged_sessions set court_id = 'f6200000-0000-0000-0000-000000000006';
    raise exception 'changed a logged court';
  exception when insufficient_privilege then null;
  end;
end $$;

-- No rewards and no ranking from a logged session (Rule 3): save_ranking drops a court with no
-- verified check-in, and no points exist.
do $$ begin
  assert public.save_ranking(array['f6200000-0000-0000-0000-000000000006'::uuid, 'f6200000-0000-0000-0000-000000000001'::uuid]) = 0,
    'a logged court was ranked';
  assert (select count(*) from public.court_rankings) = 0, 'ranking rows from a logged session';
  assert (select count(*) from public.points_ledger) = 0, 'points from a logged session';
end $$;

-- ben, ann's friend, sees none of it: not the table, not the friends functions.
set local request.jwt.claims = '{"sub": "f6000000-0000-0000-0000-00000000000b"}';
do $$
declare n integer;
begin
  assert (select count(*) from public.logged_sessions) = 0, 'ben sees ann''s logged sessions';
  update public.logged_sessions set note = 'hi' where user_id = 'f6000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  assert n = 0, 'ben changed ann''s logged sessions';
  delete from public.logged_sessions where user_id = 'f6000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  assert n = 0, 'ben deleted ann''s logged sessions';

  assert (select count(*) from public.friends_activity()) = 0, 'logged session in friends_activity';
  assert (select count(*) from public.friends_feed()) = 0, 'logged session in friends_feed';
  assert jsonb_array_length(public.court_friends('f6200000-0000-0000-0000-000000000006') -> 'played') = 0,
    'logged session in court_friends';
  assert jsonb_array_length(public.court_friends('f6200000-0000-0000-0000-000000000001') -> 'played') = 0,
    'logged session in court_friends (Parks court)';
end $$;

-- Signed out: nothing.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform 1 from public.logged_sessions; raise exception 'anon read logged sessions'; exception when insufficient_privilege then null; end;
end $$;

-- Rate limit: 30 new rows a day; deleting one does not give it back.
set local role authenticated;
set local request.jwt.claims = '{"sub": "f6000000-0000-0000-0000-00000000000c"}';
do $$ begin
  insert into public.logged_sessions (court_id, played_on)
    select 'f6200000-0000-0000-0000-000000000006', (date '2020-01-01' + make_interval(months => i))::date
    from generate_series(0, 29) i;
  assert (select count(*) from public.logged_sessions) = 30, 'cat logged 30';
  delete from public.logged_sessions where played_on = date '2020-01-01';
  begin
    insert into public.logged_sessions (court_id, played_on) values ('f6200000-0000-0000-0000-000000000006', date '2020-01-01');
    raise exception 'logged a 31st row in a day';
  exception when program_limit_exceeded then null;
  end;
end $$;

reset role;

-- A logged session never reaches a check-in reader: no check-in, busyness or points rows exist
-- for ann after logging.
do $$ begin
  assert not exists (select 1 from public.checkins where user_id = 'f6000000-0000-0000-0000-00000000000a'), 'logging made a check-in';
  assert not exists (select 1 from public.points_ledger where user_id = 'f6000000-0000-0000-0000-00000000000a'), 'logging earned points';
end $$;

-- Account deletion removes every logged session.
delete from auth.users where id = 'f6000000-0000-0000-0000-00000000000a';
do $$ begin
  assert not exists (select 1 from public.logged_sessions where user_id = 'f6000000-0000-0000-0000-00000000000a'),
    'logged sessions survived account deletion';
  assert (select count(*) from public.logged_sessions where user_id = 'f6000000-0000-0000-0000-00000000000c') = 29,
    'deleting one account touched another';
end $$;

\echo 'logged_sessions_test: all assertions passed'
rollback;
