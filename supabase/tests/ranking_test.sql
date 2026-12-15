-- Ranking: save_ranking gating (Rule 3), privacy of lists, the nightly Bradley-Terry
-- scores, the 10 player threshold, and court_summary's score and rank.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, created_at) values
  ('e0000000-0000-0000-0000-000000000001', now() - interval '90 days'),
  ('e0000000-0000-0000-0000-000000000002', now() - interval '90 days');

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('e1000000-0000-0000-0000-00000000000a', 'Court A', 'SRID=4326;POINT(-73.9621 40.7896)', 'public', 'open', 'approved', 't', 'ka', 'test'),
  ('e1000000-0000-0000-0000-00000000000b', 'Court B', 'SRID=4326;POINT(-73.9622 40.7897)', 'public', 'open', 'approved', 't', 'kb', 'test'),
  ('e1000000-0000-0000-0000-00000000000c', 'Court C', 'SRID=4326;POINT(-73.9623 40.7898)', 'permit', 'open', 'approved', 't', 'kc', 'test'),
  ('e1000000-0000-0000-0000-00000000000d', 'Court D', 'SRID=4326;POINT(-73.9624 40.7899)', 'public', 'open', 'approved', 't', 'kd', 'test'),
  ('e1000000-0000-0000-0000-00000000000e', 'Court E', 'SRID=4326;POINT(-73.9625 40.7900)', 'public', 'open', 'approved', 't', 'ke', 'test'),
  ('e1000000-0000-0000-0000-00000000000f', 'Private F', 'SRID=4326;POINT(-73.9626 40.7901)', 'private', 'open', 'approved', 't', 'kf', 'test'),
  ('e1000000-0000-0000-0000-000000000010', 'Never played', 'SRID=4326;POINT(-73.9627 40.7902)', 'public', 'open', 'approved', 't', 'kg', 'test');

insert into public.checkins (user_id, court_id, checked_in_at, played_on, status, score) values
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-00000000000a', now() - interval '5 days', current_date - 5, 'verified', 0.9),
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-00000000000b', now() - interval '4 days', current_date - 4, 'verified', 0.9),
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-00000000000c', now() - interval '3 days', current_date - 3, 'verified', 0.9),
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-00000000000d', now() - interval '2 days', current_date - 2, 'pending', 0.5),
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-00000000000f', now() - interval '1 day', current_date - 1, 'verified', 0.9);

-- save_ranking -------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub": "e0000000-0000-0000-0000-000000000001"}';
do $$
declare n int; got text;
begin
  -- Private F, never-played court, pending D and the duplicate B are dropped.
  n := public.save_ranking(
    array['e1000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-00000000000a',
          'e1000000-0000-0000-0000-00000000000f', 'e1000000-0000-0000-0000-000000000010',
          'e1000000-0000-0000-0000-00000000000d', 'e1000000-0000-0000-0000-00000000000b',
          'e1000000-0000-0000-0000-00000000000c']::uuid[],
    '[{"winner": "e1000000-0000-0000-0000-00000000000b", "loser": "e1000000-0000-0000-0000-00000000000a"},
      {"winner": "e1000000-0000-0000-0000-00000000000a", "loser": "e1000000-0000-0000-0000-00000000000f"},
      {"winner": "e1000000-0000-0000-0000-00000000000c", "loser": "e1000000-0000-0000-0000-000000000010"},
      {"winner": "e1000000-0000-0000-0000-00000000000a", "loser": "e1000000-0000-0000-0000-00000000000c", "tie": true},
      {"winner": "e1000000-0000-0000-0000-00000000000a", "loser": "e1000000-0000-0000-0000-00000000000a"}]');
  assert n = 3, format('courts saved: %s', n);
  select string_agg(c.name, ',' order by r.position) into got
    from public.court_rankings r join public.courts c on c.id = r.court_id;
  assert got = 'Court B,Court A,Court C', format('saved list: %s', got);
  assert (select array_agg(position order by position) from public.court_rankings) = array[1, 2, 3], 'positions not contiguous';
  assert (select (public.court_summary('e1000000-0000-0000-0000-00000000000a') ->> 'your_rank')::int) = 2, 'your rank on the court page';

  -- Malformed input is refused outright.
  begin perform public.save_ranking(array[null]::uuid[]); raise exception 'accepted a null court';
    exception when invalid_parameter_value then null; end;
  begin perform public.save_ranking(array['e1000000-0000-0000-0000-00000000000a']::uuid[],
      (select jsonb_agg('{}'::jsonb) from generate_series(1, 21)));
    raise exception 'accepted 21 answers in one save'; exception when invalid_parameter_value then null; end;

  -- Saving again replaces the list.
  n := public.save_ranking(array['e1000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-00000000000b']::uuid[]);
  select string_agg(c.name, ',' order by r.position) into got
    from public.court_rankings r join public.courts c on c.id = r.court_id;
  assert got = 'Court A,Court B', format('replaced list: %s', got);

  -- Clients never write lists or answers directly, and never read answers.
  begin insert into public.court_rankings (user_id, court_id, position)
      values ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000010', 1);
    raise exception 'client wrote a ranking row'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.ranking_comparisons; raise exception 'client read comparisons';
    exception when insufficient_privilege then null; end;
end $$;

reset role;
do $$
declare got text;
begin
  select string_agg(format('%s>%s%s', w.name, l.name, case when rc.tie then '~' else '' end), ',' order by rc.id) into got
    from public.ranking_comparisons rc
    join public.courts w on w.id = rc.winner_court_id join public.courts l on l.id = rc.loser_court_id;
  assert got = 'Court B>Court A,Court A>Court C~', format('stored answers: %s', got);
end $$;

-- Another player sees none of it.
set local role authenticated;
set local request.jwt.claims = '{"sub": "e0000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert not exists (select 1 from public.court_rankings), 'player 2 reads player 1''s list';
  assert public.court_summary('e1000000-0000-0000-0000-00000000000a') -> 'your_rank' = 'null'::jsonb, 'rank leaked to player 2';
  begin perform public.compute_court_scores(); raise exception 'client ran the score job';
    exception when insufficient_privilege then null; end;
end $$;

-- Nightly scores ---------------------------------------------------------------------
reset role;
-- Twelve players agree A > B > C. Their old opposite answers (13 months ago) are ignored.
insert into auth.users (id, created_at)
  select ('e2000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, now() - interval '1 year'
  from generate_series(1, 13) i;
insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, created_at)
  select ('e2000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, w::uuid, l::uuid, t
  from generate_series(1, 12) i,
    (values ('e1000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-00000000000b', now() - interval '1 day'),
            ('e1000000-0000-0000-0000-00000000000b', 'e1000000-0000-0000-0000-00000000000c', now() - interval '1 day'),
            ('e1000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-00000000000c', now() - interval '1 day'),
            ('e1000000-0000-0000-0000-00000000000c', 'e1000000-0000-0000-0000-00000000000a', now() - interval '13 months'),
            -- Answers involving a private court never score it.
            ('e1000000-0000-0000-0000-00000000000f', 'e1000000-0000-0000-0000-00000000000a', now() - interval '1 day')) v(w, l, t);
-- One player repeats C > A thirty times: only their latest answer for the pair counts.
insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, created_at)
  select 'e2000000-0000-0000-0000-000000000013', 'e1000000-0000-0000-0000-00000000000c', 'e1000000-0000-0000-0000-00000000000a',
    now() - make_interval(mins => i)
  from generate_series(1, 30) i;
-- Three players compare D and E: scored, but not shown.
insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id)
  select ('e2000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
    'e1000000-0000-0000-0000-00000000000d', 'e1000000-0000-0000-0000-00000000000e'
  from generate_series(1, 3) i;

do $$
declare a numeric; b numeric; c numeric; n int; p int; again numeric;
begin
  n := public.compute_court_scores();
  assert n = 5, format('courts scored: %s', n);
  assert not exists (select 1 from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000f'), 'private court scored';
  select score, players into a, p from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000a';
  select score into b from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000b';
  select score into c from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000c';
  assert a > b and b > c, format('order A %s, B %s, C %s', a, b, c);
  assert a between 0 and 10 and c between 0 and 10, 'score outside 0 to 10';
  assert p = 14, format('players at A: %s', p);
  assert (select comparisons from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000c') = 26,
    'repeated answers counted more than once';
  -- Recomputing is stable.
  perform public.compute_court_scores();
  select score into again from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000a';
  assert again = a, format('recompute changed A: %s then %s', a, again);
end $$;

-- What clients see: scores with 10 players or more, beside the count.
set local role anon;
set local request.jwt.claims = '{}';
do $$
declare s jsonb;
begin
  assert (select count(*) from public.court_scores) = 3, 'anon sees scores under 10 players';
  s := public.court_summary('e1000000-0000-0000-0000-00000000000a');
  assert (s ->> 'score')::numeric = (select score from public.court_scores where court_id = 'e1000000-0000-0000-0000-00000000000a'),
    format('summary score: %s', s);
  assert (s ->> 'score_players')::int = 14, format('summary players: %s', s);
  s := public.court_summary('e1000000-0000-0000-0000-00000000000d');
  assert s -> 'score' = 'null'::jsonb and (s ->> 'score_players')::int = 3, format('thin court shows a score: %s', s);
  begin perform comparisons from public.court_scores; raise exception 'anon read comparison counts';
    exception when insufficient_privilege then null; end;
  begin perform public.save_ranking(array[]::uuid[]); raise exception 'anon saved a ranking';
    exception when insufficient_privilege then null; end;
end $$;

\echo 'ranking_test: all assertions passed'
rollback;
