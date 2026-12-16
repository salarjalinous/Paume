-- Saved courts (supabase/migrations/20261225100000_saved_courts.sql): own rows only, only
-- visible courts, note length, the row cap, "Want to play" cleared by a verified check-in at
-- the court or its venue, and deletion with the account.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id) values
  ('f5000000-0000-0000-0000-00000000000a'),
  ('f5000000-0000-0000-0000-00000000000b');

-- A Parks site and its bubble (one venue), a lone public court, a private court.
insert into public.venues (id, name, borough, centroid) values
  ('f5100000-0000-0000-0000-000000000001', 'Saved Park', 'Queens', 'SRID=4326;POINT(-73.7000 40.7000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id) values
  ('f5200000-0000-0000-0000-000000000001', 'Saved Park', 'SRID=4326;POINT(-73.7000 40.7000)', 'permit', 'open', 'approved', 't', 'saved-1', 'test', 'Queens', 'f5100000-0000-0000-0000-000000000001'),
  ('f5200000-0000-0000-0000-000000000002', 'Saved Park Bubble', 'SRID=4326;POINT(-73.7000 40.70003)', 'pay_and_play', 'open', 'approved', 't', 'saved-2', 'test', 'Queens', 'f5100000-0000-0000-0000-000000000001'),
  ('f5200000-0000-0000-0000-000000000003', 'Lone Saved Courts', 'SRID=4326;POINT(-73.7100 40.7100)', 'public', 'open', 'approved', 't', 'saved-3', 'test', 'Queens', null),
  ('f5200000-0000-0000-0000-000000000004', 'Private Saved Court', 'SRID=4326;POINT(-73.7200 40.7200)', 'private', 'open', 'approved', 't', 'saved-4', 'test', 'Queens', null);

-- Grants: signed-out clients get nothing; signed-in clients may only write the note.
do $$ begin
  assert not has_table_privilege('anon', 'public.saved_courts', 'select, insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.saved_courts', 'select, insert, update, references'),
    'anon can touch saved courts';
  assert not has_column_privilege('authenticated', 'public.saved_courts', 'kind', 'update')
    and not has_column_privilege('authenticated', 'public.saved_courts', 'court_id', 'update')
    and not has_column_privilege('authenticated', 'public.saved_courts', 'user_id', 'update')
    and not has_column_privilege('authenticated', 'public.saved_courts', 'created_at', 'insert'),
    'clients can rewrite saved court keys';
  assert not has_function_privilege('authenticated', 'public.saved_courts_mark_played()', 'execute')
    and not has_function_privilege('authenticated', 'public.saved_courts_cap()', 'execute'),
    'clients can call saved courts triggers';
end $$;

set local role authenticated;

-- Ann saves courts she can see.
set local request.jwt.claims = '{"sub": "f5000000-0000-0000-0000-00000000000a"}';
insert into public.saved_courts (court_id, kind) values
  ('f5200000-0000-0000-0000-000000000001', 'want_to_play'),
  ('f5200000-0000-0000-0000-000000000001', 'favorite');
insert into public.saved_courts (court_id, kind, note) values
  ('f5200000-0000-0000-0000-000000000003', 'want_to_play', 'Weekday mornings are quiet');

do $$
begin
  assert (select count(*) from public.saved_courts) = 3, 'ann sees her 3 rows';
  assert (select user_id from public.saved_courts limit 1) = 'f5000000-0000-0000-0000-00000000000a', 'user_id defaults to the caller';

  -- Never a court she cannot see (Rule 1, Rule 4).
  begin
    insert into public.saved_courts (court_id, kind) values ('f5200000-0000-0000-0000-000000000004', 'favorite');
    raise exception 'saved a private court';
  exception when insufficient_privilege then null;
  end;
  -- Never a row for someone else.
  begin
    insert into public.saved_courts (user_id, court_id, kind)
      values ('f5000000-0000-0000-0000-00000000000b', 'f5200000-0000-0000-0000-000000000003', 'favorite');
    raise exception 'saved a court for another player';
  exception when insufficient_privilege then null;
  end;
  -- Notes are 140 characters at most, and never empty.
  begin
    insert into public.saved_courts (court_id, kind, note) values ('f5200000-0000-0000-0000-000000000003', 'favorite', repeat('a', 141));
    raise exception 'saved a 141 character note';
  exception when check_violation then null;
  end;
  begin
    insert into public.saved_courts (court_id, kind, note) values ('f5200000-0000-0000-0000-000000000003', 'favorite', '');
    raise exception 'saved an empty note';
  exception when check_violation then null;
  end;
  -- One row per court and list.
  begin
    insert into public.saved_courts (court_id, kind) values ('f5200000-0000-0000-0000-000000000001', 'favorite');
    raise exception 'saved the same court twice';
  exception when unique_violation then null;
  end;

  -- The note can change; the court and list cannot.
  update public.saved_courts set note = 'Bring a can of balls'
    where court_id = 'f5200000-0000-0000-0000-000000000001' and kind = 'favorite';
  assert (select note from public.saved_courts
          where court_id = 'f5200000-0000-0000-0000-000000000001' and kind = 'favorite') = 'Bring a can of balls', 'note updated';
  begin
    update public.saved_courts set kind = 'want_to_play' where court_id = 'f5200000-0000-0000-0000-000000000003';
    raise exception 'changed a saved row kind';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Ben sees none of Ann's list, friends or not, and cannot change it.
set local request.jwt.claims = '{"sub": "f5000000-0000-0000-0000-00000000000b"}';
do $$
declare n integer;
begin
  assert (select count(*) from public.saved_courts) = 0, 'ben sees ann''s saved courts';
  update public.saved_courts set note = 'hi' where user_id = 'f5000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  assert n = 0, 'ben changed ann''s notes';
  delete from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  assert n = 0, 'ben deleted ann''s saved courts';
  insert into public.saved_courts (court_id, kind) values ('f5200000-0000-0000-0000-000000000003', 'favorite');
end $$;

-- Signed out: nothing.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform 1 from public.saved_courts; raise exception 'anon read saved courts'; exception when insufficient_privilege then null; end;
end $$;

reset role;

-- A verified check-in at the bubble moves the venue off Ann's "Want to play"; her favorite
-- stays, and the lone court stays on the list.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('f5300000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-00000000000a', 'f5200000-0000-0000-0000-000000000002', now(), (now() at time zone 'America/New_York')::date, 'verified', 0.9);
do $$ begin
  assert not exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'
                     and court_id = 'f5200000-0000-0000-0000-000000000001' and kind = 'want_to_play'), 'venue still on want to play';
  assert exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'
                 and court_id = 'f5200000-0000-0000-0000-000000000001' and kind = 'favorite'), 'favorite dropped';
  assert exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'
                 and court_id = 'f5200000-0000-0000-0000-000000000003' and kind = 'want_to_play'), 'other court dropped';
end $$;

-- A pending check-in leaves the list alone until it is confirmed. Ben's check-in never touches Ann's list.
insert into public.saved_courts (user_id, court_id, kind) values
  ('f5000000-0000-0000-0000-00000000000b', 'f5200000-0000-0000-0000-000000000003', 'want_to_play');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  ('f5300000-0000-0000-0000-000000000002', 'f5000000-0000-0000-0000-00000000000a', 'f5200000-0000-0000-0000-000000000003', now(), (now() at time zone 'America/New_York')::date, 'pending', 0.5),
  ('f5300000-0000-0000-0000-000000000003', 'f5000000-0000-0000-0000-00000000000b', 'f5200000-0000-0000-0000-000000000003', now(), (now() at time zone 'America/New_York')::date, 'rejected', 0.1);
do $$ begin
  assert exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'
                 and court_id = 'f5200000-0000-0000-0000-000000000003' and kind = 'want_to_play'), 'pending check-in moved it';
end $$;
update public.checkins set status = 'verified' where id = 'f5300000-0000-0000-0000-000000000002';
do $$ begin
  assert not exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'
                     and court_id = 'f5200000-0000-0000-0000-000000000003' and kind = 'want_to_play'), 'confirmed check-in left it';
  assert exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000b'
                 and court_id = 'f5200000-0000-0000-0000-000000000003' and kind = 'want_to_play'), 'ann''s check-in changed ben''s list';
end $$;

-- The row cap: 500 rows per player.
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license)
  select gen_random_uuid(), 'Cap court ' || g, 'SRID=4326;POINT(-73.8000 40.8000)', 'public', 'open', 'approved', 't', 'cap-' || g, 'test'
  from generate_series(1, 250) g;
set local role authenticated;
set local request.jwt.claims = '{"sub": "f5000000-0000-0000-0000-00000000000b"}';
do $$ begin
  -- Ben has 2 rows; 498 more fill the cap.
  insert into public.saved_courts (court_id, kind)
    select c.id, k.k::public.saved_court_kind
    from public.courts c cross join (values ('favorite'), ('want_to_play')) k(k)
    where c.source_id like 'cap-%' and c.source_id <> 'cap-1';
  assert (select count(*) from public.saved_courts) = 500, 'ben has 500 rows';
  begin
    insert into public.saved_courts (court_id, kind)
      select c.id, 'want_to_play' from public.courts c where c.source_id = 'cap-1';
    raise exception 'saved past the cap';
  exception when check_violation then null;
  end;
end $$;
reset role;

-- Deleting the account deletes the list.
delete from auth.users where id = 'f5000000-0000-0000-0000-00000000000a';
do $$ begin
  assert not exists (select 1 from public.saved_courts where user_id = 'f5000000-0000-0000-0000-00000000000a'),
    'saved courts outlived the account';
end $$;

\echo 'saved_courts_test: all assertions passed'
rollback;
