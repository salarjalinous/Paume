-- Plan a hit (supabase/migrations/20261225300000_hits.sql, docs/specs/hits.md): RLS, the
-- public preview's fields, join limits, blocks, expiry, cancel, rate limit, "Played with",
-- account deletion and the purge.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

-- ann hosts; ben, cat, dan, eve are adults with current terms; max is a minor.
insert into auth.users (id) values
  ('a7000000-0000-0000-0000-00000000000a'),
  ('a7000000-0000-0000-0000-00000000000b'),
  ('a7000000-0000-0000-0000-00000000000c'),
  ('a7000000-0000-0000-0000-00000000000d'),
  ('a7000000-0000-0000-0000-00000000000e'),
  ('a7000000-0000-0000-0000-00000000000f');
update public.profiles set age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14',
  username = case id
    when 'a7000000-0000-0000-0000-00000000000a' then 'hit_ann'
    when 'a7000000-0000-0000-0000-00000000000b' then 'hit_ben'
    when 'a7000000-0000-0000-0000-00000000000c' then 'hit_cat'
    when 'a7000000-0000-0000-0000-00000000000d' then 'hit_dan'
    when 'a7000000-0000-0000-0000-00000000000e' then 'hit_eve'
    when 'a7000000-0000-0000-0000-00000000000f' then 'hit_max' end
  where id::text like 'a7000000-%';
update public.profiles set age_band = '13_17' where id = 'a7000000-0000-0000-0000-00000000000f';

-- A Parks site and its bubble (one venue), a private court, a lone public court.
insert into public.venues (id, name, borough, centroid) values
  ('a7100000-0000-0000-0000-000000000001', 'Hit Test Park', 'Brooklyn', 'SRID=4326;POINT(-73.5000 40.5000)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id) values
  ('a7200000-0000-0000-0000-000000000001', 'Hit Test Park', 'SRID=4326;POINT(-73.5000 40.5000)', 'permit', 'open', 'approved', 't', 'hit1', 'test', 'Brooklyn', 'a7100000-0000-0000-0000-000000000001'),
  ('a7200000-0000-0000-0000-000000000002', 'Hit Test Bubble', 'SRID=4326;POINT(-73.5000 40.50003)', 'pay_and_play', 'open', 'approved', 't', 'hit2', 'test', 'Brooklyn', 'a7100000-0000-0000-0000-000000000001'),
  ('a7200000-0000-0000-0000-000000000003', 'Hit Test Residents', 'SRID=4326;POINT(-73.5100 40.5100)', 'private', 'open', 'approved', 't', 'hit3', 'test', 'Brooklyn', null),
  ('a7200000-0000-0000-0000-000000000004', 'Hit Test Lone', 'SRID=4326;POINT(-73.5200 40.5200)', 'public', 'open', 'approved', 't', 'hit4', 'test', 'Queens', null);
insert into public.blocked_terms (term) values ('hitbadword') on conflict do nothing;

-- Signed out: only the preview. -----------------------------------------------------------
set local role anon;
do $$ begin
  begin perform 1 from public.hits; raise exception 'anon read hits'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.hit_players; raise exception 'anon read hit players'; exception when insufficient_privilege then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', now() + interval '1 day');
    raise exception 'anon created a hit'; exception when insufficient_privilege then null; end;
  begin perform public.join_hit('abcdefghijkm'); raise exception 'anon joined'; exception when insufficient_privilege then null; end;
  assert public.hit_preview('abcdefghijkm') is null, 'unknown code previews';
  assert public.hit_preview('not a code') is null, 'malformed code previews';
end $$;
reset role;

-- Planning ---------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$
declare
  t timestamptz := date_trunc('hour', now()) + interval '1 day';
  c text;
begin
  c := public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 2, '3.5', '  Bring balls  ');
  assert c ~ '^[a-km-np-zA-HJ-NP-Z2-9]{12}$', format('code shape: %s', c);
  perform set_config('hit.code', c, true);

  -- Refusals, none of which use the daily allowance.
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000003', t); raise exception 'hit at a private court';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000099', t); raise exception 'hit at no court';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t + interval '15 minutes'); raise exception 'quarter past';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', date_trunc('hour', now()) - interval '1 hour'); raise exception 'past start';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t + interval '16 days'); raise exception 'too far ahead';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 45); raise exception 'odd duration';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 4); raise exception 'four spots';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 0); raise exception 'zero spots';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 1, 'pro'); raise exception 'unknown level';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 1, null, repeat('x', 141)); raise exception 'long note';
    exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', t, 90, 1, null, 'a hitbadword here'); raise exception 'filtered note';
    exception when check_violation then null; end;

  -- RLS: the host reads her own hit and every column she needs to share it.
  assert (select count(*) from public.hits) = 1, 'host cannot read her hit';
  assert (select note from public.hits) = 'Bring balls', 'note not trimmed';
  assert (select venue_id from public.hits) = 'a7100000-0000-0000-0000-000000000001', 'venue not recorded';
  -- Clients never write the tables.
  begin update public.hits set spots = 3; raise exception 'host updated a hit directly'; exception when insufficient_privilege then null; end;
  begin insert into public.hit_players (hit_id, user_id, status) select id, 'a7000000-0000-0000-0000-00000000000b', 'in' from public.hits;
    raise exception 'client inserted a player'; exception when insufficient_privilege then null; end;
  begin delete from public.hits; raise exception 'client deleted a hit'; exception when insufficient_privilege then null; end;
end $$;

-- A minor cannot host or join.
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000f"}';
do $$ begin
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000001', date_trunc('hour', now()) + interval '1 day');
    raise exception 'minor hosted'; exception when insufficient_privilege then null; end;
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'minor joined'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- The preview: exactly the agreed fields, for anyone with the link. ------------------------
set local role anon;
-- Signed out: no account (a signed-in teen gets no preview, age_13_plus_test.sql).
set local request.jwt.claims = '{}';
do $$
declare p jsonb := public.hit_preview(current_setting('hit.code'));
begin
  assert p is not null, 'no preview';
  assert (select array_agg(k order by k) from jsonb_object_keys(p) k) = array[
    'borough', 'code', 'court_id', 'court_name', 'duration_min', 'host_username', 'level', 'spots', 'spots_left',
    'starts_at', 'status', 'venue_name'
  ], format('preview keys: %s', (select array_agg(k order by k) from jsonb_object_keys(p) k));
  assert p ->> 'court_name' = 'Hit Test Park' and p ->> 'venue_name' = 'Hit Test Park', 'court and venue';
  assert p ->> 'host_username' = 'hit_ann', 'host username';
  assert (p ->> 'spots_left')::int = 2 and (p ->> 'duration_min')::int = 90 and p ->> 'level' = '3.5', 'spots, duration, level';
  assert p ->> 'status' = 'open', 'status';
end $$;
reset role;

-- Joining ------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$
declare v jsonb;
begin
  -- Before joining, ben reads neither the row nor the note.
  assert (select count(*) from public.hits) = 0, 'non-member reads a hit';
  v := public.hit_view(current_setting('hit.code'));
  assert v ->> 'role' is null and v ? 'note' = false and v ? 'players' = false, format('outsider view: %s', v);
  assert (v ->> 'joinable')::boolean, 'not joinable';

  assert public.join_hit(current_setting('hit.code')) = 'in', 'ben not in';
  assert public.join_hit(current_setting('hit.code')) = 'in', 'join is not idempotent';
  assert (select count(*) from public.hits) = 1, 'joined player cannot read the hit';
  assert (select count(*) from public.hit_players) = 1, 'joined player cannot read his row';
  v := public.hit_view(current_setting('hit.code'));
  assert v ->> 'role' = 'in' and v ->> 'note' = 'Bring balls', format('member view: %s', v);
  assert v -> 'players' = '[{"host": true, "username": "hit_ann"}, {"host": false, "username": "hit_ben"}]'::jsonb,
    format('players: %s', v -> 'players');
  assert (v ->> 'spots_left')::int = 1, 'spots left after one join';
  begin perform public.cancel_hit(current_setting('hit.code')); raise exception 'a player cancelled';
    exception when insufficient_privilege then null; end;
end $$;

set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert public.join_hit(current_setting('hit.code')) = 'in', 'cat not in';
  -- cat sees the host and ben, but not ben's own hit_players row.
  assert (select count(*) from public.hit_players) = 1, 'player reads other players'' rows';
end $$;

-- Full: dan cannot join until someone leaves.
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000d"}';
do $$ begin
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'joined a full hit';
    exception when invalid_parameter_value then null; end;
  assert (public.hit_view(current_setting('hit.code')) ->> 'spots_left')::int = 0, 'full hit shows spots';
end $$;

set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert public.leave_hit(current_setting('hit.code')) = 'out', 'ben could not leave';
  assert (select count(*) from public.hits) = 0, 'a player who left still reads the hit';
end $$;

set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000d"}';
do $$ begin
  assert public.join_hit(current_setting('hit.code')) = 'in', 'dan could not take the free spot';
end $$;

-- The host cannot join or leave her own hit.
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$
declare v jsonb := public.hit_view(current_setting('hit.code'));
begin
  assert v ->> 'role' = 'host' and not (v ->> 'joinable')::boolean, format('host view: %s', v);
  assert jsonb_array_length(v -> 'players') = 3, format('host sees players: %s', v -> 'players');
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'host joined'; exception when invalid_parameter_value then null; end;
  begin perform public.leave_hit(current_setting('hit.code')); raise exception 'host left'; exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- Blocks hide the hit both ways. -------------------------------------------------------------
insert into public.blocks (blocker_id, blocked_id) values
  ('a7000000-0000-0000-0000-00000000000a', 'a7000000-0000-0000-0000-00000000000e');
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000e"}';
do $$ begin
  assert public.hit_preview(current_setting('hit.code')) is null, 'blocked user previews the hit';
  assert public.hit_view(current_setting('hit.code')) is null, 'blocked user views the hit';
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'blocked user joined';
    exception when no_data_found then null; end;
end $$;
reset role;
delete from public.blocks where blocker_id = 'a7000000-0000-0000-0000-00000000000a';

-- Stadium lists. ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000d"}';
do $$ begin
  assert (select count(*) from public.my_hits()) = 1, 'dan has no upcoming hit';
  assert (select role from public.my_hits()) = 'in' and (select players_in from public.my_hits()) = 2, 'dan''s hit row';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert (select count(*) from public.my_hits()) = 0, 'a player who left still lists the hit';
end $$;
reset role;

-- Expiry: joining ends with the hit; the link dies 24 hours after the start. -----------------
update public.hits set starts_at = date_trunc('hour', now()) - interval '2 hours' where code = current_setting('hit.code');
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$ begin
  assert public.hit_preview(current_setting('hit.code')) is not null, 'link dead too early';
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'joined a finished hit';
    exception when invalid_parameter_value then null; end;
end $$;
reset role;
update public.hits set starts_at = now() - interval '25 hours' where code = current_setting('hit.code');
set local role anon;
do $$ begin
  assert public.hit_preview(current_setting('hit.code')) is null, 'link alive after 24 hours';
end $$;
reset role;

-- A court that goes private takes its hits with it (Rule 4).
update public.hits set starts_at = date_trunc('hour', now()) + interval '1 day' where code = current_setting('hit.code');
update public.courts set access = 'private' where id = 'a7200000-0000-0000-0000-000000000001';
set local role anon;
do $$ begin
  assert public.hit_preview(current_setting('hit.code')) is null, 'hit at a private court previews';
end $$;
reset role;
update public.courts set access = 'permit' where id = 'a7200000-0000-0000-0000-000000000001';

-- Cancel ---------------------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$ begin
  perform public.cancel_hit(current_setting('hit.code'));
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$
declare p jsonb := public.hit_preview(current_setting('hit.code'));
begin
  assert p ->> 'status' = 'cancelled' and (p ->> 'spots_left')::int = 0, format('cancelled preview: %s', p);
  begin perform public.join_hit(current_setting('hit.code')); raise exception 'joined a cancelled hit';
    exception when invalid_parameter_value then null; end;
end $$;

-- Rate limit: 10 new hits a day per host (one used above). --------------------------------------
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$
declare i int; codes text[] := '{}';
begin
  for i in 1..9 loop
    codes := codes || public.create_hit('a7200000-0000-0000-0000-000000000004', date_trunc('hour', now()) + make_interval(days => 1, hours => i));
  end loop;
  assert (select count(distinct x) from unnest(codes) x) = 9, 'codes repeat';
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000004', date_trunc('hour', now()) + interval '3 days');
    raise exception 'eleventh hit in a day'; exception when program_limit_exceeded then null; end;
end $$;
reset role;

-- Played with: after the hit, a player who checks in at the venue sees who else was in. ---------
insert into public.hits (id, host_id, court_id, venue_id, starts_at, duration_min, spots, code) values
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000a', 'a7200000-0000-0000-0000-000000000001',
   'a7100000-0000-0000-0000-000000000001', now() - interval '3 hours', 90, 3, 'PLAYEDwith22');
insert into public.hit_players (hit_id, user_id, status) values
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000c', 'in'),
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000d', 'in'),
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000e', 'out');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score) values
  -- cat at the bubble, the same venue, during the hit.
  ('a7400000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000c', 'a7200000-0000-0000-0000-000000000002',
   now() - interval '2 hours', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  -- eve said she could not make it, then checked in anyway.
  ('a7400000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-00000000000e', 'a7200000-0000-0000-0000-000000000001',
   now() - interval '2 hours', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  -- dan at another court.
  ('a7400000-0000-0000-0000-000000000003', 'a7000000-0000-0000-0000-00000000000d', 'a7200000-0000-0000-0000-000000000004',
   now() - interval '2 hours', (now() at time zone 'America/New_York')::date, 'verified', 0.9),
  -- dan at the court, but two days before.
  ('a7400000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-00000000000d', 'a7200000-0000-0000-0000-000000000001',
   now() - interval '50 hours', (now() at time zone 'America/New_York')::date - 2, 'verified', 0.9);
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert (select array_agg(username order by username) from public.played_with('a7400000-0000-0000-0000-000000000001'))
    = array['hit_ann', 'hit_dan'], format('played with: %s', (select array_agg(username) from public.played_with('a7400000-0000-0000-0000-000000000001')));
  -- Someone else's check-in tells cat nothing.
  assert (select count(*) from public.played_with('a7400000-0000-0000-0000-000000000003')) = 0, 'played_with on another player''s check-in';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000e"}';
do $$ begin
  assert (select count(*) from public.played_with('a7400000-0000-0000-0000-000000000002')) = 0, 'a player who said out gets a note';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000d"}';
do $$ begin
  assert (select count(*) from public.played_with('a7400000-0000-0000-0000-000000000003')) = 0, 'note at another court';
  assert (select count(*) from public.played_with('a7400000-0000-0000-0000-000000000004')) = 0, 'note days before the hit';
end $$;
reset role;

-- Hits never reach friends' activity: ann and cat are friends, and activity knows nothing of hits.
do $$ begin
  assert not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('friends_activity', 'court_summary', 'venue_summary', 'court_busyness')
      and p.prosrc ~ 'hit_players|public\.hits'
  ), 'a public or social read uses hits';
end $$;

-- Account deletion removes hosted hits and memberships. ------------------------------------------
do $$ begin
  delete from auth.users where id = 'a7000000-0000-0000-0000-00000000000c';
  assert not exists (select 1 from public.hit_players where user_id = 'a7000000-0000-0000-0000-00000000000c'), 'membership kept';
  delete from auth.users where id = 'a7000000-0000-0000-0000-00000000000a';
  assert not exists (select 1 from public.hits where host_id = 'a7000000-0000-0000-0000-00000000000a'), 'hosted hits kept';
  assert not exists (select 1 from public.hit_players where hit_id = 'a7300000-0000-0000-0000-000000000001'), 'players of a deleted hit kept';
end $$;

-- Members clubs and schools: no hits (court rule 1), and an old link there is dead.
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id) values
  ('a7200000-0000-0000-0000-000000000005', 'Hit Test Club', 'SRID=4326;POINT(-73.5300 40.5300)', 'members', 'open', 'approved', 't', 'hit5', 'test', 'Queens', null),
  ('a7200000-0000-0000-0000-000000000006', 'Hit Test School', 'SRID=4326;POINT(-73.5400 40.5400)', 'school', 'open', 'approved', 't', 'hit6', 'test', 'Queens', null);
insert into public.hits (host_id, court_id, starts_at, duration_min, spots, code) values
  ('a7000000-0000-0000-0000-00000000000b', 'a7200000-0000-0000-0000-000000000005', now() + interval '1 day', 60, 1, 'CLBhit222222');
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000b"}';
do $$
declare t timestamptz := date_trunc('hour', now()) + interval '2 days';
begin
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000005', t); raise exception 'hit at a members club';
  exception when invalid_parameter_value then null; end;
  begin perform public.create_hit('a7200000-0000-0000-0000-000000000006', t); raise exception 'hit at a school';
  exception when invalid_parameter_value then null; end;
  assert public.hit_preview('CLBhit222222') is null, 'members club hit previews';
  assert not exists (select 1 from public.my_hits() where code = 'CLBhit222222'), 'members club hit in Stadium';
end $$;
reset role;

-- Purge: rows go 30 days after the start.
insert into public.hits (host_id, court_id, starts_at, duration_min, spots, code) values
  ('a7000000-0000-0000-0000-00000000000b', 'a7200000-0000-0000-0000-000000000004', now() - interval '31 days', 60, 1, 'ZLDhit222222'),
  ('a7000000-0000-0000-0000-00000000000b', 'a7200000-0000-0000-0000-000000000004', now() - interval '29 days', 60, 1, 'NEWhit222222');
do $$ begin
  assert public.purge_hits() = 1, 'purge count';
  assert not exists (select 1 from public.hits where code = 'ZLDhit222222'), 'old hit kept';
  assert exists (select 1 from public.hits where code = 'NEWhit222222'), 'recent hit purged';
end $$;

\echo 'hits_test: all assertions passed'
rollback;
