-- Friends on courts: court_friends (who played here, friends rank it) and friends_feed
-- (grouped by friend and day). Proves the release delay, members club and school
-- exclusion, mutes (including a venue sibling) and hidden check-ins, blocks both ways,
-- non-friends seeing nothing, the 30 day feed cap, the 5 name cap, the 3 friend ranking
-- threshold, and keyset pages.
\set ON_ERROR_STOP on
begin;

-- ann views. ben, cat, dan, fay, gus, ivy and h1..h5 are ann's friends; eve is not.
-- fay blocked ann; ann blocked gus. max is a minor.
insert into auth.users (id) values
  ('f0000000-0000-0000-0000-00000000000a'), ('f0000000-0000-0000-0000-00000000000b'),
  ('f0000000-0000-0000-0000-00000000000c'), ('f0000000-0000-0000-0000-00000000000d'),
  ('f0000000-0000-0000-0000-00000000000e'), ('f0000000-0000-0000-0000-00000000000f'),
  ('f0000000-0000-0000-0000-000000000010'), ('f0000000-0000-0000-0000-000000000011'),
  ('f0000000-0000-0000-0000-000000000012'),
  ('f0000000-0000-0000-0000-000000000021'), ('f0000000-0000-0000-0000-000000000022'),
  ('f0000000-0000-0000-0000-000000000023'), ('f0000000-0000-0000-0000-000000000024'),
  ('f0000000-0000-0000-0000-000000000025');
update public.profiles p set username = n.name, age_band = n.band, terms_accepted_at = now(), terms_version = '2026-12-14'
from (values
  ('f0000000-0000-0000-0000-00000000000a'::uuid, 'ann', '18_plus'), ('f0000000-0000-0000-0000-00000000000b'::uuid, 'ben', '18_plus'),
  ('f0000000-0000-0000-0000-00000000000c'::uuid, 'cat', '18_plus'), ('f0000000-0000-0000-0000-00000000000d'::uuid, 'dan', '18_plus'),
  ('f0000000-0000-0000-0000-00000000000e'::uuid, 'eve', '18_plus'), ('f0000000-0000-0000-0000-00000000000f'::uuid, 'fay', '18_plus'),
  ('f0000000-0000-0000-0000-000000000010'::uuid, 'gus', '18_plus'), ('f0000000-0000-0000-0000-000000000011'::uuid, 'ivy', '18_plus'),
  ('f0000000-0000-0000-0000-000000000012'::uuid, 'max', '13_17'),
  ('f0000000-0000-0000-0000-000000000021'::uuid, 'hal1', '18_plus'), ('f0000000-0000-0000-0000-000000000022'::uuid, 'hal2', '18_plus'),
  ('f0000000-0000-0000-0000-000000000023'::uuid, 'hal3', '18_plus'), ('f0000000-0000-0000-0000-000000000024'::uuid, 'hal4', '18_plus'),
  ('f0000000-0000-0000-0000-000000000025'::uuid, 'hal5', '18_plus')
) as n(id, name, band)
where p.id = n.id;

insert into public.follows (follower_id, followee_id, status, accepted_at)
select 'f0000000-0000-0000-0000-00000000000a', u, 'accepted', now()
from unnest(array[
  'f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-00000000000c', 'f0000000-0000-0000-0000-00000000000d',
  'f0000000-0000-0000-0000-00000000000f', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000011',
  'f0000000-0000-0000-0000-000000000021', 'f0000000-0000-0000-0000-000000000022', 'f0000000-0000-0000-0000-000000000023',
  'f0000000-0000-0000-0000-000000000024', 'f0000000-0000-0000-0000-000000000025'
]::uuid[]) u;
insert into public.blocks (blocker_id, blocked_id) values
  ('f0000000-0000-0000-0000-00000000000f', 'f0000000-0000-0000-0000-00000000000a'),
  ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010');

insert into public.venues (id, name, borough, centroid) values
  ('fa000000-0000-0000-0000-000000000001', 'McCarren Park', 'Brooklyn', 'SRID=4326;POINT(-73.9510 40.7210)');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough, venue_id) values
  ('fc000000-0000-0000-0000-000000000001', 'McCarren Park Tennis', 'SRID=4326;POINT(-73.9510 40.7210)', 'permit', 'open', 'approved', 't', 'foc-mc', 'test', 'Brooklyn', 'fa000000-0000-0000-0000-000000000001'),
  ('fc000000-0000-0000-0000-000000000002', 'McCarren Bubble', 'SRID=4326;POINT(-73.9512 40.7212)', 'pay_and_play', 'open', 'approved', 't', 'foc-mb', 'test', 'Brooklyn', 'fa000000-0000-0000-0000-000000000001'),
  ('fc000000-0000-0000-0000-000000000003', 'Central Park', 'SRID=4326;POINT(-73.9620 40.7900)', 'public', 'open', 'approved', 't', 'foc-cp', 'test', 'Manhattan', null),
  ('fc000000-0000-0000-0000-000000000004', 'Members Club', 'SRID=4326;POINT(-73.9600 40.7700)', 'members', 'open', 'approved', 't', 'foc-club', 'test', 'Manhattan', null),
  ('fc000000-0000-0000-0000-000000000005', 'School Courts', 'SRID=4326;POINT(-73.9700 40.7600)', 'school', 'open', 'approved', 't', 'foc-school', 'test', 'Manhattan', null),
  ('fc000000-0000-0000-0000-000000000006', 'Home Court', 'SRID=4326;POINT(-73.9400 40.7300)', 'public', 'open', 'approved', 't', 'foc-home', 'test', 'Queens', null);

-- ck(user suffix, court suffix, days ago, hidden): verified check-ins at mid-day New York.
create temp table ck_rows (n serial, u text, c int, ago int, hidden boolean default false);
insert into ck_rows (u, c, ago, hidden) values
  ('b', 1, 4, false),   -- ben, McCarren outdoor: released
  ('b', 1, 10, false),  -- ben, McCarren outdoor: released
  ('b', 3, 10, false),  -- ben, Central Park the same day: grouped with the row above
  ('b', 2, 6, false),   -- ben, McCarren Bubble: same venue
  ('b', 1, 0, false),   -- ben, today: held
  ('b', 2, 1, false),   -- ben, yesterday: held until midnight two days on
  ('b', 1, 5, true),    -- ben, hidden from activity
  ('b', 4, 4, false),   -- ben, members club: never
  ('b', 5, 4, false),   -- ben, school: never
  ('b', 6, 4, false),   -- ben, muted home court: never
  ('b', 3, 30, false),  -- ben, 30 days ago: inside the feed cap
  ('c', 1, 3, false),   -- cat, McCarren outdoor, but cat muted the bubble: the venue is muted
  ('d', 1, 31, false),  -- dan, 31 days ago: on the court page, not in the feed
  ('e', 1, 4, false),   -- eve, not a friend
  ('f', 1, 4, false),   -- fay blocked ann
  ('10', 1, 4, false),  -- ann blocked gus
  ('11', 1, 0, false),  -- ivy, only today: held
  ('21', 1, 8, false), ('22', 1, 8, false), ('23', 1, 8, false), ('24', 1, 8, false), ('25', 1, 8, false);
insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score, hide_from_activity)
select ('f0000000-0000-0000-0000-' || lpad(r.u, 12, '0'))::uuid,
  ('fc000000-0000-0000-0000-' || lpad(r.c::text, 12, '0'))::uuid,
  case when r.ago = 0 then now() - interval '1 hour'
       else (((now() at time zone 'America/New_York')::date - r.ago) + time '12:00') at time zone 'America/New_York' end,
  (now() at time zone 'America/New_York')::date - r.ago,
  'verified', 0.9, r.hidden
from ck_rows r;
insert into public.activity_court_mutes (user_id, court_id) values
  ('f0000000-0000-0000-0000-00000000000b', 'fc000000-0000-0000-0000-000000000006'),
  ('f0000000-0000-0000-0000-00000000000c', 'fc000000-0000-0000-0000-000000000002');

-- Rankings: ben 1, dan 3, hal1 10 count. hal2 at 11 is outside the top 10. cat muted the
-- venue, eve is not a friend, ivy has no released check-in there: none of them count.
insert into public.court_rankings (user_id, court_id, position) values
  ('f0000000-0000-0000-0000-00000000000b', 'fc000000-0000-0000-0000-000000000001', 1),
  ('f0000000-0000-0000-0000-00000000000d', 'fc000000-0000-0000-0000-000000000001', 3),
  ('f0000000-0000-0000-0000-000000000021', 'fc000000-0000-0000-0000-000000000001', 10),
  ('f0000000-0000-0000-0000-000000000022', 'fc000000-0000-0000-0000-000000000001', 11),
  ('f0000000-0000-0000-0000-00000000000c', 'fc000000-0000-0000-0000-000000000001', 1),
  ('f0000000-0000-0000-0000-00000000000e', 'fc000000-0000-0000-0000-000000000001', 1),
  ('f0000000-0000-0000-0000-000000000011', 'fc000000-0000-0000-0000-000000000001', 1),
  ('f0000000-0000-0000-0000-00000000000b', 'fc000000-0000-0000-0000-000000000004', 2);

set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';

-- Court page at McCarren outdoor: released friends only, latest day first, 5 names then more.
do $$
declare r jsonb; names text[];
begin
  r := public.court_friends('fc000000-0000-0000-0000-000000000001');
  select array_agg(e ->> 'username' order by ord) into names
    from jsonb_array_elements(r -> 'played') with ordinality as t(e, ord);
  -- ben (4 days ago), then the hals (8 days ago, by name); dan (31) is past the 5 names.
  assert names = array['ben', 'hal1', 'hal2', 'hal3', 'hal4'], format('played: %s', names);
  assert (r ->> 'more')::int = 2, format('more: %s', r ->> 'more');
  assert (r -> 'played' -> 0 ->> 'last_played_on')::date = (now() at time zone 'America/New_York')::date - 4,
    'ben latest released day';
  -- 4, 6 (bubble, same venue) and 10 days ago. Today, yesterday and the hidden one never count.
  assert (r -> 'played' -> 0 ->> 'days')::int = 3, format('ben days: %s', r -> 'played' -> 0);
  -- Court and day only: no time, no court, no check-in id.
  assert (select array_agg(k order by k) from jsonb_object_keys(r -> 'played' -> 0) k) = array['days', 'last_played_on', 'username'],
    'court_friends returns more than username, day and count';
  assert r::text !~ '(cat|eve|fay|gus|ivy)', format('hidden friend leaked: %s', r);
  assert (r ->> 'ranked_top10')::int = 3, format('ranked: %s', r ->> 'ranked_top10');

  -- The bubble page shows the same venue.
  r := public.court_friends('fc000000-0000-0000-0000-000000000002');
  assert r -> 'played' -> 0 ->> 'username' = 'ben', 'venue sibling missing';

  -- Members clubs and schools: nothing, not even ben's ranking.
  r := public.court_friends('fc000000-0000-0000-0000-000000000004');
  assert r = '{"played": [], "more": 0, "ranked_top10": null}'::jsonb, format('members club: %s', r);
  r := public.court_friends('fc000000-0000-0000-0000-000000000005');
  assert r = '{"played": [], "more": 0, "ranked_top10": null}'::jsonb, format('school: %s', r);
  -- A muted court: nothing.
  r := public.court_friends('fc000000-0000-0000-0000-000000000006');
  assert jsonb_array_length(r -> 'played') = 0, format('muted court: %s', r);
  -- Unknown court: the empty answer.
  r := public.court_friends('fc000000-0000-0000-0000-0000000000ff');
  assert jsonb_array_length(r -> 'played') = 0, 'unknown court';
end $$;

-- Under 3 friends ranking it: nothing.
reset role;
delete from public.court_rankings where user_id = 'f0000000-0000-0000-0000-00000000000d';
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert public.court_friends('fc000000-0000-0000-0000-000000000001') -> 'ranked_top10' = 'null'::jsonb,
    'ranking count shown under 3 friends';
end $$;

-- Feed: grouped by friend and day, newest first, 30 days, places by venue.
do $$
declare
  rows_ text[];
  ten jsonb;
  today date := (now() at time zone 'America/New_York')::date;
  ids uuid[];
begin
  select array_agg(username || '@' || (today - played_on) order by played_on desc, username) into rows_
    from public.friends_feed();
  assert rows_ = array['ben@4', 'ben@6', 'hal1@8', 'hal2@8', 'hal3@8', 'hal4@8', 'hal5@8', 'ben@10', 'ben@30'],
    format('feed: %s', rows_);
  -- Ben's day 10: Central Park and McCarren together, one row.
  select places into ten from public.friends_feed() where username = 'ben' and played_on = today - 10;
  assert (select array_agg(e ->> 'name' order by e ->> 'name') from jsonb_array_elements(ten) e) = array['Central Park', 'McCarren Park'],
    format('grouped places: %s', ten);
  -- The bubble shows as its venue.
  assert (select places -> 0 ->> 'name' from public.friends_feed() where username = 'ben' and played_on = today - 6) = 'McCarren Park',
    'venue name missing';
  -- Nothing held, hidden, muted, at a club or school, from a non-friend or across a block.
  select array_agg(i) into ids from public.friends_feed() f, unnest(f.checkin_ids) i;
  assert not exists (
    select 1 from public.checkins k
    where k.id = any (ids)
      and (k.hide_from_activity or k.played_on > today - 2
           or k.court_id in ('fc000000-0000-0000-0000-000000000004', 'fc000000-0000-0000-0000-000000000005',
                             'fc000000-0000-0000-0000-000000000006')
           or k.user_id not in ('f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-000000000021',
                                'f0000000-0000-0000-0000-000000000022', 'f0000000-0000-0000-0000-000000000023',
                                'f0000000-0000-0000-0000-000000000024', 'f0000000-0000-0000-0000-000000000025'))
  ), 'feed shows a check-in it must not';

  -- Keyset pages: 3, then the next 3 after hal2@8.
  select array_agg(username || '@' || (today - played_on) order by played_on desc, username) into rows_
    from public.friends_feed(null, null, 3);
  assert rows_ = array['ben@4', 'ben@6', 'hal1@8'], format('page 1: %s', rows_);
  select array_agg(username || '@' || (today - played_on) order by played_on desc, username) into rows_
    from public.friends_feed(today - 8, 'hal1', 3);
  assert rows_ = array['hal2@8', 'hal3@8', 'hal4@8'], format('page 2: %s', rows_);
end $$;

-- The delay: once yesterday's check-in is two New York days old it appears. Move ben's
-- held rows back a day and see the court page pick the newer day up.
reset role;
update public.checkins set played_on = played_on - 1, checked_in_at = checked_in_at - interval '1 day'
  where user_id = 'f0000000-0000-0000-0000-00000000000b' and court_id = 'fc000000-0000-0000-0000-000000000002'
    and played_on = (now() at time zone 'America/New_York')::date - 1;
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (public.court_friends('fc000000-0000-0000-0000-000000000001') -> 'played' -> 0 ->> 'last_played_on')::date
    = (now() at time zone 'America/New_York')::date - 2, 'released check-in did not appear';
end $$;

-- A non-friend sees nothing; the blocked pair see nothing of each other.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000e"}';
do $$ begin
  assert jsonb_array_length(public.court_friends('fc000000-0000-0000-0000-000000000001') -> 'played') = 0, 'non-friend saw friends';
  assert public.court_friends('fc000000-0000-0000-0000-000000000001') -> 'ranked_top10' = 'null'::jsonb, 'non-friend saw rankings';
  assert (select count(*) from public.friends_feed()) = 0, 'non-friend feed';
end $$;
-- Ann follows back from gus's side too: gus follows ann, ann blocked gus.
reset role;
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-00000000000a', 'accepted', now()),
  ('f0000000-0000-0000-0000-00000000000f', 'f0000000-0000-0000-0000-00000000000a', 'accepted', now());
insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
  values ('f0000000-0000-0000-0000-00000000000a', 'fc000000-0000-0000-0000-000000000003', now() - interval '5 days',
          (now() at time zone 'America/New_York')::date - 5, 'verified', 0.9);
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000010"}';
do $$ begin
  assert jsonb_array_length(public.court_friends('fc000000-0000-0000-0000-000000000003') -> 'played') = 0, 'blocked (by viewer target) saw ann';
  assert (select count(*) from public.friends_feed()) = 0, 'blocked feed (ann blocked gus)';
end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000f"}';
do $$ begin
  assert jsonb_array_length(public.court_friends('fc000000-0000-0000-0000-000000000003') -> 'played') = 0, 'blocker saw ann';
  assert (select count(*) from public.friends_feed()) = 0, 'blocked feed (fay blocked ann)';
end $$;

-- friends_activity follows the venue mute too: cat's McCarren outdoor check-in is gone.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert not exists (select 1 from public.friends_activity(100) where username = 'cat'), 'venue mute missed in friends_activity';
end $$;

-- Minors and signed-out callers cannot use either.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000012"}';
do $$ begin
  begin perform public.court_friends('fc000000-0000-0000-0000-000000000001'); raise exception 'minor read court friends';
  exception when insufficient_privilege then null; end;
  begin perform public.friends_feed(); raise exception 'minor read feed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role anon;
do $$ begin
  begin perform public.court_friends('fc000000-0000-0000-0000-000000000001'); raise exception 'anon read court friends';
  exception when insufficient_privilege then null; end;
  begin perform public.friends_feed(); raise exception 'anon read feed';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
\echo 'friends_on_courts_test: all assertions passed'
rollback;
