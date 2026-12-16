-- Rate and rank polish (20261228000000_rate_rank_polish.sql): removing and moving courts on
-- a ranked list (own list only, picks withdrawn or stored, Rule 3), the trust layer's
-- thresholds (Rule 2), and reporting a court's ratings (Rule 5).
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at)
  select format('f0000000-0000-0000-0000-0000000000%s', lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 45) i;

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('fa000000-0000-0000-0000-000000000001', 'List A', 'SRID=4326;POINT(-73.9621 40.7896)', 'public', 'open', 'approved', 't', 'fa1', 'test'),
  ('fa000000-0000-0000-0000-000000000002', 'List B', 'SRID=4326;POINT(-73.9622 40.7897)', 'public', 'open', 'approved', 't', 'fa2', 'test'),
  ('fa000000-0000-0000-0000-000000000003', 'List C', 'SRID=4326;POINT(-73.9623 40.7898)', 'public', 'open', 'approved', 't', 'fa3', 'test'),
  ('fa000000-0000-0000-0000-000000000004', 'List D', 'SRID=4326;POINT(-73.9624 40.7899)', 'public', 'open', 'approved', 't', 'fa4', 'test'),
  ('fa000000-0000-0000-0000-000000000009', 'Private list', 'SRID=4326;POINT(-73.9625 40.7900)', 'private', 'open', 'approved', 't', 'fa9', 'test'),
  ('fa000000-0000-0000-0000-000000000010', 'Trust court', 'SRID=4326;POINT(-73.9700 40.7900)', 'public', 'open', 'approved', 't', 'fa10', 'test');

insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score)
  select 'f0000000-0000-0000-0000-000000000001', c::uuid, now() - interval '5 days', current_date - 5, 'verified', 0.9
  from unnest(array['fa000000-0000-0000-0000-000000000001', 'fa000000-0000-0000-0000-000000000002',
                    'fa000000-0000-0000-0000-000000000003', 'fa000000-0000-0000-0000-000000000004']) c;

-- Ranked list edits ----------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000001"}';
create function pg_temp.names(p uuid[]) returns text language sql as $$
  select string_agg(c.name, ',' order by x.o) from unnest(p) with ordinality x(id, o) join public.courts c on c.id = x.id
$$;
do $$
declare got uuid[];
begin
  perform public.save_ranking(array['fa000000-0000-0000-0000-000000000001', 'fa000000-0000-0000-0000-000000000002',
    'fa000000-0000-0000-0000-000000000003', 'fa000000-0000-0000-0000-000000000004']::uuid[],
    '[{"winner": "fa000000-0000-0000-0000-000000000003", "loser": "fa000000-0000-0000-0000-000000000004"},
      {"winner": "fa000000-0000-0000-0000-000000000002", "loser": "fa000000-0000-0000-0000-000000000003"}]');

  -- D up two places: it passes C and B, and both become picks for D.
  got := public.move_ranked_court('fa000000-0000-0000-0000-000000000004', -2);
  assert pg_temp.names(got) = 'List A,List D,List B,List C', format('after moving D up 2: %s', pg_temp.names(got));
  assert (select array_agg(position order by position) from public.court_rankings) = array[1, 2, 3, 4], 'positions not contiguous';

  -- Moves clamp to the list: A down 10 lands last, passing D, B and C.
  got := public.move_ranked_court('fa000000-0000-0000-0000-000000000001', 10);
  assert pg_temp.names(got) = 'List D,List B,List C,List A', format('after moving A down: %s', pg_temp.names(got));
  -- Already first: nothing changes, no pick stored.
  got := public.move_ranked_court('fa000000-0000-0000-0000-000000000004', -1);
  assert pg_temp.names(got) = 'List D,List B,List C,List A', format('first stays first: %s', pg_temp.names(got));

  -- Bad input and courts not on the list are refused.
  begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000001', 0);
    raise exception 'accepted a zero move'; exception when invalid_parameter_value then null; end;
  begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000001', 21);
    raise exception 'accepted a 21 step move'; exception when invalid_parameter_value then null; end;
  begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000009', 1);
    raise exception 'moved a court not on the list'; exception when no_data_found then null; end;
  begin perform public.remove_ranked_court(null);
    raise exception 'removed a null court'; exception when invalid_parameter_value then null; end;

  -- Removing C closes the gap.
  got := public.remove_ranked_court('fa000000-0000-0000-0000-000000000003');
  assert pg_temp.names(got) = 'List D,List B,List A', format('after removing C: %s', pg_temp.names(got));
  assert (select array_agg(position order by position) from public.court_rankings) = array[1, 2, 3], 'gap after removal';
  assert (public.court_summary('fa000000-0000-0000-0000-000000000003') -> 'your_rank') = 'null'::jsonb, 'removed court keeps a rank';
end $$;

reset role;
do $$
declare got text;
begin
  -- C's picks are withdrawn (it was removed); the moves stored theirs, newest last.
  select string_agg(format('%s>%s', w.name, l.name), ',' order by rc.id) into got
    from public.ranking_comparisons rc
    join public.courts w on w.id = rc.winner_court_id join public.courts l on l.id = rc.loser_court_id
    where rc.user_id = 'f0000000-0000-0000-0000-000000000001';
  assert got in ('List D>List B,List D>List A,List B>List A', 'List D>List B,List B>List A,List D>List A'),
    format('stored picks: %s', got);
  assert not exists (
    select 1 from public.ranking_comparisons
    where 'fa000000-0000-0000-0000-000000000003' in (winner_court_id, loser_court_id)
  ), 'picks about a removed court remain';
end $$;

-- Another player's edits never touch player 1's list; signed out nothing runs.
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000002"}';
do $$
declare got uuid[];
begin
  got := public.remove_ranked_court('fa000000-0000-0000-0000-000000000001');
  assert got = '{}'::uuid[], 'player 2 has a list';
  begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000001', 1);
    raise exception 'player 2 moved player 1''s court'; exception when no_data_found then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.court_rankings where user_id = 'f0000000-0000-0000-0000-000000000001') = 3,
    'player 2 changed player 1''s list';
end $$;
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  begin perform public.remove_ranked_court('fa000000-0000-0000-0000-000000000001');
    raise exception 'anon removed a court'; exception when insufficient_privilege then null; end;
  begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000001', 1);
    raise exception 'anon moved a court'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A pick needs a verified check-in at both courts: a court whose check-in was later
-- rejected can still be moved, but no pick about it is stored.
update public.checkins set status = 'rejected'
  where user_id = 'f0000000-0000-0000-0000-000000000001' and court_id = 'fa000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000001"}';
do $$ begin perform public.move_ranked_court('fa000000-0000-0000-0000-000000000002', -1); end $$;
reset role;
do $$ begin
  assert (select count(*) from public.ranking_comparisons where user_id = 'f0000000-0000-0000-0000-000000000001') = 3,
    'stored a pick without a verified check-in';
end $$;

-- Trust layer -----------------------------------------------------------------------------
-- Users 11 to 13: regulars (3 visits on 3 days, rating on the third). Surface 5, nets 4.
-- Users 21 to 24: first visits. Surface 2; only 21 and 22 answer nets (3), too few to show.
-- User 31: a second visit, in neither group. Surface 3, lighting 4.
-- User 41: a held rating, never counted. Surface 1, lighting 1.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  select format('fb000000-0000-0000-0000-00000000%s%s', lpad(u::text, 3, '0'), d)::uuid,
    format('f0000000-0000-0000-0000-0000000000%s', lpad(u::text, 2, '0'))::uuid,
    'fa000000-0000-0000-0000-000000000010', now() - ((d + 2) * interval '1 day'), current_date - d - 2, 'verified', 0.9
  from (values (11, 3), (12, 3), (13, 3), (21, 1), (22, 1), (23, 1), (24, 1), (31, 2), (41, 1)) v(u, visits),
    generate_series(1, v.visits) d;
-- Rated 60 hours ago: past the friends release time, so the figures may count them.
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status, created_at)
  select format('f0000000-0000-0000-0000-0000000000%s', lpad(u::text, 2, '0'))::uuid, 'fa000000-0000-0000-0000-000000000010',
    format('fb000000-0000-0000-0000-00000000%s1', lpad(u::text, 3, '0'))::uuid, m::jsonb, s::public.rating_status,
    now() - interval '60 hours'
  from (values
    (11, '{"surface": 5, "nets_lines": 4}', 'counted'),
    (12, '{"surface": 5, "nets_lines": 4}', 'counted'),
    (13, '{"surface": 5, "nets_lines": 4}', 'counted'),
    (21, '{"surface": 2, "nets_lines": 3}', 'counted'),
    (22, '{"surface": 2, "nets_lines": 3}', 'counted'),
    (23, '{"surface": 2}', 'counted'),
    (24, '{"surface": 2}', 'counted'),
    (31, '{"surface": 3, "lighting": 4}', 'counted'),
    (41, '{"surface": 1, "lighting": 1}', 'quarantined')) v(u, m, s);

set local role anon;
do $$
declare t jsonb;
begin
  t := public.court_rating_trust('fa000000-0000-0000-0000-000000000010');
  assert t -> 'distribution' = '[{"id": "surface", "n": 8, "counts": [0, 4, 1, 0, 3]},
                                 {"id": "nets_lines", "n": 5, "counts": [0, 0, 2, 3, 0]}]'::jsonb,
    format('distribution: %s', t -> 'distribution');
  assert t -> 'regulars' = '{"players": 3, "meters": [{"id": "surface", "mean": 5.0, "n": 3}, {"id": "nets_lines", "mean": 4.0, "n": 3}]}'::jsonb,
    format('regulars: %s', t -> 'regulars');
  assert t -> 'first_visits' = '{"players": 4, "meters": [{"id": "surface", "mean": 2.0, "n": 4}]}'::jsonb,
    format('first visits: %s', t -> 'first_visits');
  assert (t ->> 'regular_visits')::int = 3, 'regular visits';
  -- A private court has no trust figures, and neither does an unknown id.
  assert public.court_rating_trust('fa000000-0000-0000-0000-000000000009') is null, 'private court trust';
  assert public.court_rating_trust('fa000000-0000-0000-0000-0000000000ff') is null, 'unknown court trust';
end $$;
reset role;

-- A rating from today waits for the friends release time: a fourth first visit rated now
-- changes nothing yet.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  values ('fb000000-0000-0000-0000-000000000501', 'f0000000-0000-0000-0000-000000000041',
    'fa000000-0000-0000-0000-000000000010', now() - interval '1 hour', current_date, 'verified', 0.9);
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status)
  values ('f0000000-0000-0000-0000-000000000041', 'fa000000-0000-0000-0000-000000000010',
    'fb000000-0000-0000-0000-000000000501', '{"surface": 5}', 'counted');
do $$ begin
  assert public.court_rating_trust('fa000000-0000-0000-0000-000000000010') -> 'distribution' -> 0 ->> 'n' = '8',
    'a rating from today moved the trust figures';
end $$;
delete from public.court_ratings where checkin_id = 'fb000000-0000-0000-0000-000000000501';

-- One player answering a meter three times is still one player: no figure.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
  values ('fb000000-0000-0000-0000-000000000313', 'f0000000-0000-0000-0000-000000000031',
    'fa000000-0000-0000-0000-000000000010', now() - interval '20 days', current_date - 20, 'verified', 0.9);
insert into public.court_ratings (user_id, court_id, checkin_id, meters, status, created_at)
  select 'f0000000-0000-0000-0000-000000000031', 'fa000000-0000-0000-0000-000000000010',
    x.id, '{"lighting": 4}', 'counted', now() - interval '60 hours'
  from (values ('fb000000-0000-0000-0000-000000000312'::uuid), ('fb000000-0000-0000-0000-000000000313'::uuid)) x(id);
do $$ begin
  assert not exists (
    select 1 from jsonb_array_elements(public.court_rating_trust('fa000000-0000-0000-0000-000000000010') -> 'distribution') e
    where e ->> 'id' = 'lighting'
  ), 'one player''s answers shown as a spread';
end $$;
delete from public.court_ratings
  where checkin_id in ('fb000000-0000-0000-0000-000000000312', 'fb000000-0000-0000-0000-000000000313');
delete from public.checkins where id = 'fb000000-0000-0000-0000-000000000313';

-- With 2 regulars only, the group is withheld.
delete from public.court_ratings where user_id = 'f0000000-0000-0000-0000-000000000013';
do $$ begin
  assert public.court_rating_trust('fa000000-0000-0000-0000-000000000010') -> 'regulars' = 'null'::jsonb, 'two regulars shown';
end $$;

-- Reporting ratings ----------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000021"}';
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000010', 'inaccurate', 'Court: Trust court'); end $$;
reset role;
do $$ begin
  assert (select target_user_id from public.content_reports where target_kind = 'ratings') is null, 'ratings report names a player';
  assert not exists (select 1 from public.review_queue where kind::text = 'ratings_reported'), 'one report opened a review';
end $$;
-- The same player again still counts once; a second player opens one review item.
set local role authenticated;
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000010', 'spam', null); end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.review_queue where kind::text = 'ratings_reported'), 'one player opened a review';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000022"}';
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000010', 'inaccurate', null); end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000023"}';
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000010', 'other', null); end $$;
-- A private court's "ratings" never open a review.
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000009', 'other', null); end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-000000000024"}';
do $$ begin perform public.report_content('ratings', 'fa000000-0000-0000-0000-000000000009', 'other', null); end $$;
reset role;
do $$ begin
  assert (select count(*) from public.review_queue where kind::text = 'ratings_reported') = 1, 'review items for reported ratings';
  assert (select court_id from public.review_queue where kind::text = 'ratings_reported') = 'fa000000-0000-0000-0000-000000000010',
    'review item court';
  -- A report never hides anything by itself.
  assert (select count(*) from public.court_ratings where court_id = 'fa000000-0000-0000-0000-000000000010' and status = 'counted') = 7,
    'a report changed rating status';
end $$;

\echo 'rate_rank_polish_test: all assertions passed'
rollback;
