-- Check-in fixes (20261228100000_checkin_fixes.sql): the played surface (set from the court
-- at one-surface places, asked at mixed ones, taken from the rating), deleting a check-in
-- (points reversed, the new-venue bonus moved, rating withdrawn, ranked list and friends'
-- activity cleared, cooldowns and the travel check kept, 3 a week, owner only, row kept),
-- and the follow request context (counts only, released check-ins only).
\set ON_ERROR_STOP on
begin;

-- 01 ann, 02 ben, 03 cat, 04 fay (ann's friend), 05 rex (asks to follow ann), 06 sid (asks,
-- then ann blocks him), 07 tia (no terms yet).
insert into auth.users (id, created_at)
  select format('c5000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, timestamptz '2026-11-20 12:00-05'
  from generate_series(1, 7) i;
update public.profiles p set username = n.name, age_band = '18_plus', created_at = timestamptz '2026-11-20 12:00-05',
  terms_accepted_at = case when n.name = 'tia' then null else now() end,
  terms_version = case when n.name = 'tia' then null else '2026-12-14' end
from (values
  ('c5000000-0000-0000-0000-000000000001'::uuid, 'ann'), ('c5000000-0000-0000-0000-000000000002'::uuid, 'ben'),
  ('c5000000-0000-0000-0000-000000000003'::uuid, 'cat'), ('c5000000-0000-0000-0000-000000000004'::uuid, 'fay'),
  ('c5000000-0000-0000-0000-000000000005'::uuid, 'rex'), ('c5000000-0000-0000-0000-000000000006'::uuid, 'sid'),
  ('c5000000-0000-0000-0000-000000000007'::uuid, 'tia')
) as n(id, name)
where p.id = n.id;
insert into public.follows (follower_id, followee_id, status, accepted_at, created_at) values
  ('c5000000-0000-0000-0000-000000000004', 'c5000000-0000-0000-0000-000000000001', 'accepted', now(), now()),
  ('c5000000-0000-0000-0000-000000000005', 'c5000000-0000-0000-0000-000000000004', 'accepted', now(), now()),
  ('c5000000-0000-0000-0000-000000000005', 'c5000000-0000-0000-0000-000000000001', 'pending', null, now()),
  ('c5000000-0000-0000-0000-000000000006', 'c5000000-0000-0000-0000-000000000001', 'pending', null, now()),
  ('c5000000-0000-0000-0000-000000000006', 'c5000000-0000-0000-0000-000000000004', 'accepted', now(), now());
insert into public.blocks (blocker_id, blocked_id) values
  ('c5000000-0000-0000-0000-000000000001', 'c5000000-0000-0000-0000-000000000006');

insert into public.venues (id, name, borough, centroid) values
  ('c5900000-0000-0000-0000-000000000001', 'Mixed Park', 'Brooklyn', 'SRID=4326;POINT(-73.9600 40.6600)');

-- 11 and 12: one venue, hard outdoor and a clay bubble. 21: lone hard. 31: one row listing
-- green clay and hard (two families). 41: one row listing green clay and clay (one family).
insert into public.courts (id, name, location, access, status, review_status, lit, indoor, surfaces,
    venue_id, source_name, source_id, source_license) values
  ('c5100000-0000-0000-0000-000000000011', 'Mixed Park outdoor', 'SRID=4326;POINT(-73.9600 40.6600)', 'public', 'open', 'approved', false, false, '{hard}', 'c5900000-0000-0000-0000-000000000001', 't', 'x11', 'test'),
  ('c5100000-0000-0000-0000-000000000012', 'Mixed Park bubble', 'SRID=4326;POINT(-73.9601 40.6601)', 'pay_and_play', 'open', 'approved', true, true, '{clay}', 'c5900000-0000-0000-0000-000000000001', 't', 'x12', 'test'),
  ('c5100000-0000-0000-0000-000000000021', 'Hard Lone', 'SRID=4326;POINT(-73.9000 40.7000)', 'public', 'open', 'approved', false, false, '{hard}', null, 't', 'x21', 'test'),
  ('c5100000-0000-0000-0000-000000000031', 'Two Family Club', 'SRID=4326;POINT(-73.9100 40.7100)', 'pay_and_play', 'open', 'approved', false, false, '{green_clay,hard}', null, 't', 'x31', 'test'),
  ('c5100000-0000-0000-0000-000000000041', 'Clay Club', 'SRID=4326;POINT(-73.9200 40.7200)', 'pay_and_play', 'open', 'approved', false, false, '{green_clay,clay}', null, 't', 'x41', 'test');

-- 18:00 New York, n days ago.
create function pg_temp.at_ny(n int, h int default 18) returns timestamptz language sql as $$
  select (((now() at time zone 'America/New_York')::date - n) + make_time(h, 0, 0)) at time zone 'America/New_York'
$$;
create function pg_temp.checkin(u text, c text, at timestamptz, s text default 'verified') returns uuid language sql as $$
  select r.checkin_id from public.record_checkin(
    u::uuid, c::uuid, null, at, s::public.checkin_status, 0.9, '{inside_geofence}', '{}',
    (select extensions.st_y(x.location::extensions.geometry) from public.courts x where x.id = c::uuid),
    (select extensions.st_x(x.location::extensions.geometry) from public.courts x where x.id = c::uuid), 8) r
$$;
create table pg_temp.ids (name text primary key, id uuid);
grant all on pg_temp.ids to authenticated;

-- Played surface ------------------------------------------------------------------------
insert into pg_temp.ids values
  ('ann_hard_1', pg_temp.checkin('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000021', pg_temp.at_ny(5))),
  ('ann_hard_2', pg_temp.checkin('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000021', pg_temp.at_ny(3))),
  ('ann_mixed', pg_temp.checkin('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000011', pg_temp.at_ny(4))),
  ('ann_two', pg_temp.checkin('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000031', now() - interval '1 hour')),
  ('ann_clay', pg_temp.checkin('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000041', pg_temp.at_ny(6)));

do $$
declare s text;
begin
  assert (select played_surface from public.checkins where id = (select id from pg_temp.ids where name = 'ann_hard_1')) = 'hard',
    'one-surface court: surface set from the court';
  assert (select played_surface from public.checkins where id = (select id from pg_temp.ids where name = 'ann_mixed')) is null,
    'mixed venue: surface left to ask';
  assert (select played_surface from public.checkins where id = (select id from pg_temp.ids where name = 'ann_two')) is null,
    'two-family row: surface left to ask';
  select played_surface::text into s from public.checkins where id = (select id from pg_temp.ids where name = 'ann_clay');
  assert s = 'green_clay', format('one family (clay and green clay): the court''s first surface, got %s', s);
  assert (select public.checkin_surface_choices(c)::text from public.courts c where c.id = 'c5100000-0000-0000-0000-000000000012') = '{hard,clay}',
    'a venue row offers the venue''s surfaces';
  assert (select cardinality(public.checkin_surface_choices(c)) from public.courts c where c.id = 'c5100000-0000-0000-0000-000000000041') = 0,
    'one family: nothing to ask';
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare f jsonb; mixed uuid := (select id from pg_temp.ids where name = 'ann_mixed');
begin
  f := public.checkin_surface_form(mixed);
  assert f = '{"choices": ["hard", "clay"], "played": null}'::jsonb, format('form at a mixed venue: %s', f);
  f := public.checkin_surface_form((select id from pg_temp.ids where name = 'ann_hard_1'));
  assert f = '{"choices": [], "played": "hard"}'::jsonb, format('form at a one-surface court: %s', f);
  perform public.set_checkin_surface(mixed, 'clay');
  assert (select played_surface from public.checkins where id = mixed) = 'clay', 'surface not saved';
  begin
    perform public.set_checkin_surface(mixed, 'grass');
    assert false, 'a surface the venue lacks was saved';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_checkin_surface((select id from pg_temp.ids where name = 'ann_hard_1'), 'clay');
    assert false, 'a surface was set at a one-surface court';
  exception when invalid_parameter_value then null;
  end;
  -- The rating's "Which surface did you play?" lands on the check-in.
  perform public.rate_court((select id from pg_temp.ids where name = 'ann_two'), '{"surface_played": "green_clay", "surface": 4}');
  assert (select played_surface from public.checkins where id = (select id from pg_temp.ids where name = 'ann_two')) = 'green_clay',
    'rated surface not copied to the check-in';
  -- Players read their own played surface.
  assert (select count(*) from public.checkins where played_surface is not null) = 5, 'own surfaces not readable';
end $$;

set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$
begin
  begin
    perform public.set_checkin_surface((select id from pg_temp.ids where name = 'ann_mixed'), 'hard');
    assert false, 'another player set ann''s surface';
  exception when invalid_parameter_value then null;
  end;
  assert public.checkin_surface_form((select id from pg_temp.ids where name = 'ann_mixed')) is null, 'another player read ann''s form';
end $$;

-- Delete ----------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
begin
  -- Ann ranks the two courts she can, then fay sees her released check-ins.
  perform public.save_ranking(array['c5100000-0000-0000-0000-000000000031', 'c5100000-0000-0000-0000-000000000021']::uuid[],
    '[{"winner": "c5100000-0000-0000-0000-000000000031", "loser": "c5100000-0000-0000-0000-000000000021"}]');
  assert (select sum(points) from public.points_ledger) = 35 + 10 + 35 + 35 + 35, format('ann points before: %s',
    (select sum(points) from public.points_ledger));
end $$;

set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000004"}';
do $$ begin
  assert exists (select 1 from public.friends_activity(50) a where a.checkin_id = (select id from pg_temp.ids where name = 'ann_hard_1')),
    'fay should see ann''s released check-in before the delete';
end $$;

set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare r jsonb; k1 uuid := (select id from pg_temp.ids where name = 'ann_hard_1'); n int;
begin
  -- The first visit carried the new-court bonus; the second visit keeps the court explored.
  r := public.delete_checkin(k1);
  assert r = '{"points_removed": 10, "ratings_withdrawn": 0, "unranked": false}'::jsonb, format('first delete: %s', r);
  assert (select sum(points) from public.points_ledger) = 150 - 10, format('ann points after: %s',
    (select sum(points) from public.points_ledger));
  assert (select count(*) from public.points_ledger where rule = 'new_court'
          and checkin_id = (select id from pg_temp.ids where name = 'ann_hard_2')) = 1, 'bonus did not move to the next visit';
  -- Gone from the owner's record, and not hideable any more.
  assert not exists (select 1 from public.checkins where id = k1), 'owner still reads a deleted check-in';
  update public.checkins set hide_from_activity = true where id = k1;
  get diagnostics n = row_count;
  assert n = 0, 'a deleted check-in was updated';
  -- Twice is refused.
  begin
    perform public.delete_checkin(k1);
    assert false, 'deleted twice';
  exception when invalid_parameter_value then null;
  end;
  -- The rated check-in: rating withdrawn, court leaves the ranked list and its answers.
  r := public.delete_checkin((select id from pg_temp.ids where name = 'ann_two'));
  assert r = '{"points_removed": 35, "ratings_withdrawn": 1, "unranked": true}'::jsonb, format('rated delete: %s', r);
  assert (select string_agg(court_id::text || ':' || position, ',') from public.court_rankings)
    = 'c5100000-0000-0000-0000-000000000021:1', 'ranked list not cleaned and renumbered';
  assert (public.my_court_rating('c5100000-0000-0000-0000-000000000031') -> 'rating') = 'null'::jsonb,
    'a withdrawn rating still shows as yours';
  assert (public.my_court_rating('c5100000-0000-0000-0000-000000000031') -> 'rate') = 'null'::jsonb,
    'a deleted check-in can still rate';
  begin
    perform public.rate_court((select id from pg_temp.ids where name = 'ann_two'), '{"surface": 5}');
    assert false, 'rated from a deleted check-in';
  exception when invalid_parameter_value or unique_violation then null;
  end;
  -- A check-in that does not exist.
  begin
    perform public.delete_checkin(gen_random_uuid());
    assert false, 'deleted a missing check-in';
  exception when invalid_parameter_value then null;
  end;
end $$;

set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000004"}';
do $$ begin
  assert not exists (select 1 from public.friends_activity(50) a where a.checkin_id = (select id from pg_temp.ids where name = 'ann_hard_1')),
    'fay still sees a deleted check-in';
  assert exists (select 1 from public.friends_activity(50) a where a.checkin_id = (select id from pg_temp.ids where name = 'ann_hard_2')),
    'fay lost ann''s other check-in';
end $$;
reset role;

do $$
declare k1 uuid := (select id from pg_temp.ids where name = 'ann_hard_1');
begin
  -- The row stays for abuse checks, with what it was.
  assert (select status::text || '/' || deleted_status::text from public.checkins where id = k1) = 'deleted/verified',
    'deleted row not kept';
  assert (select status::text from public.court_ratings where checkin_id = (select id from pg_temp.ids where name = 'ann_two'))
    = 'withdrawn', 'rating not withdrawn';
  assert not exists (select 1 from public.ranking_comparisons where user_id = 'c5000000-0000-0000-0000-000000000001'),
    'answers about the court stayed';
  assert (select checkins_last_hour from public.checkin_behavior('c5000000-0000-0000-0000-000000000001')) = 5,
    'the hourly cap stopped counting deleted check-ins';
  begin
    insert into public.busyness_reports (user_id, court_id, checkin_id, level)
      values ('c5000000-0000-0000-0000-000000000001', 'c5100000-0000-0000-0000-000000000021', k1, 'all_free');
    assert false, 'a deleted check-in reported busyness';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- Ben checks in, deletes, and checks in again at the same court an hour later: the slot
-- reopens but the cooldown holds, so the delete earns nothing back.
insert into pg_temp.ids values
  ('ben_1', pg_temp.checkin('c5000000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000021', now() - interval '2 hours'));
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000002"}';
do $$ begin
  begin
    perform public.delete_checkin((select id from pg_temp.ids where name = 'ann_hard_2'));
    assert false, 'ben deleted ann''s check-in';
  exception when invalid_parameter_value then null;
  end;
  perform public.delete_checkin((select id from pg_temp.ids where name = 'ben_1'));
  assert (select sum(points) from public.points_ledger) = 0, 'ben kept points after the delete';
end $$;
reset role;
do $$
declare x record;
begin
  select * into x from public.record_checkin(
    'c5000000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000021', null, now() - interval '1 hour',
    'verified', 0.9, '{inside_geofence}', '{}', 40.7, -73.9, 8);
  assert x.status = 'verified' and x.points = 0 and x.points_reason = 'points_cooldown',
    format('delete freed the cooldown: %s', row_to_json(x));
  -- The travel check still sees the deleted fix: 11 km two minutes after it is too fast.
  assert public.checkin_travel_kmh('c5000000-0000-0000-0000-000000000002', now() - interval '118 minutes', 40.60, -73.90) > 80,
    'deleted check-in left the travel check';
end $$;

-- Cat: a pending check-in's review is dismissed; the fourth delete in a week is refused.
insert into pg_temp.ids values
  ('cat_p', pg_temp.checkin('c5000000-0000-0000-0000-000000000003', 'c5100000-0000-0000-0000-000000000021', pg_temp.at_ny(1), 'pending')),
  ('cat_2', pg_temp.checkin('c5000000-0000-0000-0000-000000000003', 'c5100000-0000-0000-0000-000000000021', pg_temp.at_ny(3))),
  ('cat_3', pg_temp.checkin('c5000000-0000-0000-0000-000000000003', 'c5100000-0000-0000-0000-000000000041', pg_temp.at_ny(4))),
  ('cat_4', pg_temp.checkin('c5000000-0000-0000-0000-000000000003', 'c5100000-0000-0000-0000-000000000031', pg_temp.at_ny(5)));
-- A "Rate X?" nudge waiting to go out for cat_2.
insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after)
  select 'c5000000-0000-0000-0000-000000000003', 'rate_nudge', 'Rate it?', 'b', '/rate/' || id, 'rate_nudge:' || id, now() + interval '1 hour'
  from pg_temp.ids where name = 'cat_2';
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.delete_checkin((select id from pg_temp.ids where name = 'cat_p'));
  perform public.delete_checkin((select id from pg_temp.ids where name = 'cat_2'));
  perform public.delete_checkin((select id from pg_temp.ids where name = 'cat_3'));
  begin
    perform public.delete_checkin((select id from pg_temp.ids where name = 'cat_4'));
    assert false, 'a fourth delete in a week went through';
  exception when program_limit_exceeded then null;
  end;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.review_queue where checkin_id = (select id from pg_temp.ids where name = 'cat_p') and status = 'open'),
    'review item for a deleted check-in left open';
  assert exists (select 1 from public.review_queue where checkin_id = (select id from pg_temp.ids where name = 'cat_p')
                   and status = 'dismissed' and payload ? 'owner_deleted_at'),
    'a review item closed by a delete does not say so';
  assert (select status from public.notification_outbox
          where dedupe_key = 'rate_nudge:' || (select id from pg_temp.ids where name = 'cat_2')) = 'skipped',
    'a rate nudge for a deleted check-in still goes out';
  begin
    perform public.confirm_checkin((select id from pg_temp.ids where name = 'cat_p'));
    assert false, 'a deleted pending check-in was confirmed';
  exception when raise_exception then null;
  end;
  assert not has_function_privilege('anon', 'public.delete_checkin(uuid)', 'execute'), 'anon can delete check-ins';
  assert not has_function_privilege('anon', 'public.set_checkin_surface(uuid, text)', 'execute'), 'anon can set surfaces';
end $$;

-- Guard: readers of check-ins list the statuses they want (verified, pending), so a
-- deleted check-in drops out. A reader that only excludes 'rejected' would let it back in.
do $$
declare got text;
begin
  select coalesce(string_agg(p.proname, ',' order by p.proname), '') into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ilike '%public.checkins%'
      and p.prosrc ~* '[a-z_]+\.status\s*(<>|!=)\s*''rejected''';
  assert got = '', format('check-in readers that only exclude rejected: %s', got);
end $$;

-- Follow request context ------------------------------------------------------------------
-- Rex: two released check-ins, one hidden, one from today (not released yet).
insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score, hide_from_activity) values
  ('c5000000-0000-0000-0000-000000000005', 'c5100000-0000-0000-0000-000000000021', pg_temp.at_ny(10), (now() at time zone 'America/New_York')::date - 10, 'verified', 0.9, false),
  ('c5000000-0000-0000-0000-000000000005', 'c5100000-0000-0000-0000-000000000041', pg_temp.at_ny(9), (now() at time zone 'America/New_York')::date - 9, 'verified', 0.9, false),
  ('c5000000-0000-0000-0000-000000000005', 'c5100000-0000-0000-0000-000000000031', pg_temp.at_ny(8), (now() at time zone 'America/New_York')::date - 8, 'verified', 0.9, true),
  ('c5000000-0000-0000-0000-000000000005', 'c5100000-0000-0000-0000-000000000011', now() - interval '1 hour', (now() at time zone 'America/New_York')::date, 'verified', 0.9, false);
set local role authenticated;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000001"}';
do $$
declare got text;
begin
  select string_agg(format('%s:%s:%s:%s', username, mutual_friends, joined_month, checkins), ',') into got
    from public.follow_requests_context();
  -- Sid is blocked; rex shares fay with ann.
  assert got = 'rex:1:2026-11:2', format('request context: %s', got);
end $$;
set local request.jwt.claims = '{"sub": "c5000000-0000-0000-0000-000000000007"}';
do $$ begin
  begin
    perform * from public.follow_requests_context();
    assert false, 'request context without the social gate';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.follow_requests_context()', 'execute'), 'anon can read request context';
end $$;

\echo 'checkin_fixes_test: all assertions passed'
rollback;
