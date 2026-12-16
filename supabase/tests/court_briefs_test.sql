-- court_briefs: "Word on the court". Clients read briefs that are not held, only for
-- courts they can read (Rule 1, Rule 4), never write them, and never see brief_runs.
-- Every brief keeps https sources and never a Google, Yelp or Tripadvisor link.
-- Reports hold a brief (Rule 2: venues can report, not delete).
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, access, status, review_status, source_name, source_id, source_license, opted_out) values
  ('cb000000-0000-0000-0000-000000000001', 'Parks courts', 'SRID=4326;POINT(-73.9621 40.7896)', 6, '{hard}', 'permit', 'open', 'approved', 't', 'b1', 'test', false),
  ('cb000000-0000-0000-0000-000000000002', 'Backyard court', 'SRID=4326;POINT(-73.9625 40.7900)', 1, '{hard}', 'private', 'open', 'approved', 't', 'b2', 'test', false),
  ('cb000000-0000-0000-0000-000000000003', 'Opted-out club', 'SRID=4326;POINT(-73.9630 40.7890)', 4, '{hard}', 'members', 'open', 'approved', 't', 'b3', 'test', true),
  ('cb000000-0000-0000-0000-000000000004', 'Removed courts', 'SRID=4326;POINT(-73.9600 40.7880)', 2, '{hard}', 'pay_and_play', 'removed', 'approved', 't', 'b4', 'test', false),
  ('cb000000-0000-0000-0000-000000000005', 'Rejected import', 'SRID=4326;POINT(-73.9610 40.7885)', 2, '{hard}', 'pay_and_play', 'open', 'rejected', 't', 'b5', 'test', false),
  ('cb000000-0000-0000-0000-000000000006', 'Quiet courts', 'SRID=4326;POINT(-73.9500 40.7800)', 2, '{hard}', 'public', 'open', 'needs_review', 't', 'b6', 'test', false);

insert into public.brief_runs (id, kind, courts_planned, published, thin, web_searches, input_tokens, output_tokens, cost_usd)
  values ('cbf00000-0000-0000-0000-000000000001', 'weekly', 6, 1, 1, 12, 150000, 9000, 0.14);

-- Same shaped source on every court; one older brief and one held brief on the Parks courts.
insert into public.court_briefs (id, court_id, researched_on, state, summary, sources, paume_ratings, paume_checkins_90d, model, run_id)
select ('cbb00000-0000-0000-0000-00000000000' || right(id::text, 1))::uuid, id, '2026-12-14', 'published',
       'Players on r/tennis say weekend waits run over an hour.',
       '[{"url":"https://www.reddit.com/r/tennis/comments/abc","title":"Waits at the park","site":"Reddit","kind":"forum","published_on":"2026-11-30"},
         {"url":"https://www.nycgovparks.org/parks/test/dailyplan","title":"Service notice","site":"NYC Parks","kind":"parks"}]'::jsonb,
       3, 12, 'claude-haiku-5-5', 'cbf00000-0000-0000-0000-000000000001'
from public.courts where id::text like 'cb000000-%';
insert into public.court_briefs (id, court_id, researched_on, state, summary, sources, model) values
  ('cbb00000-0000-0000-0000-0000000000a1', 'cb000000-0000-0000-0000-000000000001', '2026-11-16', 'thin',
    'Not much chatter yet.', '[]', 'claude-haiku-5-5'),
  ('cbb00000-0000-0000-0000-0000000000a2', 'cb000000-0000-0000-0000-000000000001', '2026-11-23', 'held',
    'A brief that failed the checks.', '[]', 'claude-haiku-5-5');

-- Shape: RLS on, no client writes, runs are service only, source_count is generated.
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.court_briefs'::regclass), 'court_briefs RLS is off';
  assert (select relrowsecurity from pg_class where oid = 'public.brief_runs'::regclass), 'brief_runs RLS is off';
  assert not has_table_privilege('anon', 'public.court_briefs', 'insert, update, delete, truncate')
    and not has_table_privilege('authenticated', 'public.court_briefs', 'insert, update, delete, truncate')
    and not has_any_column_privilege('anon', 'public.court_briefs', 'insert, update')
    and not has_any_column_privilege('authenticated', 'public.court_briefs', 'insert, update'),
    'a client role can write court briefs';
  assert not has_column_privilege('anon', 'public.court_briefs', 'run_id', 'select')
    and not has_column_privilege('anon', 'public.court_briefs', 'model', 'select'),
    'anon reads run ids or model names';
  assert not has_any_column_privilege('anon', 'public.brief_runs', 'select')
    and not has_any_column_privilege('authenticated', 'public.brief_runs', 'select'),
    'a client role can read brief runs';
  assert not has_function_privilege('anon', 'public.brief_sources_ok(jsonb)', 'execute'),
    'anon can call brief_sources_ok';
  assert (select source_count from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000001') = 2,
    'source_count not generated from sources';
end $$;

-- Constraints: https sources of a known kind, at most 8, no Google, Yelp or Tripadvisor,
-- short summaries, one brief per court per day.
do $$
declare
  ok jsonb := '{"url":"https://example.com/a","title":"A page","site":"Example","kind":"news"}';
  bad text[] := array[
    '[{"url":"http://example.com/a","title":"A","site":"Ex","kind":"news"}]',
    '[{"url":"https://example.com/a","title":"A","site":"Ex","kind":"blog"}]',
    '[{"url":"https://example.com/a","title":"","site":"Ex","kind":"news"}]',
    '[{"url":"https://example.com/a","title":"A","site":"Ex","kind":"news","published_on":"last week"}]',
    '[{"url":"https://www.google.com/maps/place/x","title":"A","site":"Google","kind":"news"}]',
    '[{"url":"https://maps.google.com/?cid=1","title":"A","site":"Google","kind":"news"}]',
    '[{"url":"https://goo.gl/maps/x","title":"A","site":"Google","kind":"news"}]',
    '[{"url":"https://www.yelp.com/biz/x","title":"A","site":"Yelp","kind":"news"}]',
    '[{"url":"https://www.tripadvisor.com/x","title":"A","site":"TA","kind":"news"}]',
    '["https://example.com/a"]',
    '{"url":"https://example.com/a"}'
  ];
  s text;
begin
  foreach s in array bad loop
    begin
      insert into public.court_briefs (court_id, researched_on, state, summary, sources, model)
        values ('cb000000-0000-0000-0000-000000000001', '2026-12-01', 'published', 'x', s::jsonb, 'm');
      raise exception 'bad sources accepted: %', s;
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into public.court_briefs (court_id, researched_on, state, summary, sources, model)
      values ('cb000000-0000-0000-0000-000000000001', '2026-12-01', 'published', 'x',
              (select jsonb_agg(ok) from generate_series(1, 9)), 'm');
    raise exception 'nine sources accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.court_briefs (court_id, researched_on, state, summary, sources, model)
      values ('cb000000-0000-0000-0000-000000000001', '2026-12-01', 'published', repeat('s', 501), '[]', 'm');
    raise exception 'summary over 500 characters accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.court_briefs (court_id, researched_on, state, summary, sources, model)
      values ('cb000000-0000-0000-0000-000000000001', '2026-12-14', 'thin', 'x', '[]', 'm');
    raise exception 'two briefs for one court on one day accepted';
  exception when unique_violation then null;
  end;
  -- Eight good sources, including a youtube.com link that merely contains "goo", pass.
  insert into public.court_briefs (court_id, researched_on, state, summary, sources, model)
    values ('cb000000-0000-0000-0000-000000000006', '2026-12-01', 'published', 'x',
            (select jsonb_agg(ok) from generate_series(1, 7))
              || '[{"url":"https://www.youtube.com/watch?v=goo","title":"Video","site":"YouTube","kind":"news"}]'::jsonb, 'm');
end $$;

-- What clients read.
set local role anon;
do $$
declare got text[];
begin
  select array_agg(c.name || ' ' || b.researched_on || ' ' || b.state order by c.name, b.researched_on) into got
    from public.court_briefs b join public.courts c on c.id = b.court_id;
  assert got = array['Parks courts 2026-11-16 thin', 'Parks courts 2026-12-14 published',
                     'Quiet courts 2026-12-01 published', 'Quiet courts 2026-12-14 published'],
    format('anon read briefs: %s', got);

  -- Hidden courts' briefs and held briefs never come back, even asked for directly.
  assert not exists (select 1 from public.court_briefs where court_id in (
    'cb000000-0000-0000-0000-000000000002', 'cb000000-0000-0000-0000-000000000003',
    'cb000000-0000-0000-0000-000000000004', 'cb000000-0000-0000-0000-000000000005')),
    'brief of a private, opted-out, removed or rejected court returned';
  assert not exists (select 1 from public.court_briefs where id = 'cbb00000-0000-0000-0000-0000000000a2'),
    'held brief returned';

  -- The court page's query: newest brief for one court.
  assert (select state::text from public.court_briefs
            where court_id = 'cb000000-0000-0000-0000-000000000001'
            order by researched_on desc limit 1) = 'published', 'newest brief is not the published one';

  begin
    insert into public.court_briefs (court_id, researched_on, state, summary, model)
      values ('cb000000-0000-0000-0000-000000000001', '2026-12-02', 'published', 'x', 'm');
    raise exception 'anon inserted a brief';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.brief_runs;
    raise exception 'anon read brief runs';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role authenticated;
do $$
begin
  assert (select count(*) from public.court_briefs) = 4, 'authenticated sees hidden or held briefs';
  begin
    update public.court_briefs set summary = 'Best courts in NYC';
    raise exception 'authenticated updated a brief';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.court_briefs;
    raise exception 'authenticated deleted briefs';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Reports: one spam report keeps the brief up; a second reporter holds it; a privacy report
-- holds at once (one "inaccurate" report does too since 2026-12-16, legal_safety_test); a hidden court's brief is never touched by a report.
reset role;
insert into auth.users (id) values
  ('cbe00000-0000-0000-0000-000000000001'), ('cbe00000-0000-0000-0000-000000000002'),
  ('cbe00000-0000-0000-0000-000000000003');
set local role authenticated;
set local request.jwt.claims = '{"sub": "cbe00000-0000-0000-0000-000000000001"}';
do $$ begin perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000001', 'spam', 'Looks like an ad'); end $$;
reset role;
do $$
begin
  assert (select state::text from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000001') = 'published',
    'one report held the brief';
  assert (select target_user_id from public.content_reports where target_kind = 'brief' limit 1) is null,
    'a brief report names a user';
end $$;
-- One report holds a brief at once only from an account at least 7 days old.
set local role authenticated;
set local request.jwt.claims = '{"sub": "cbe00000-0000-0000-0000-000000000002"}';
do $$ begin perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000006', 'privacy', 'Names a player'); end $$;
reset role;
do $$ begin
  assert (select state::text from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000006') = 'published',
    'a new account held a brief alone';
end $$;
update public.profiles set created_at = now() - interval '30 days' where id = 'cbe00000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub": "cbe00000-0000-0000-0000-000000000002"}';
do $$ begin perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000001', 'other', null); end $$;
do $$ begin perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000006', 'privacy', 'Names a player'); end $$;
do $$ begin perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000002', 'privacy', null); end $$;
reset role;
do $$
begin
  assert (select state::text from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000001') = 'held',
    'two reporters did not hold the brief';
  assert (select state::text from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000006') = 'held',
    'a privacy report did not hold the brief';
  assert (select state::text from public.court_briefs where id = 'cbb00000-0000-0000-0000-000000000002') = 'published',
    'a report on a private court''s brief changed it';
end $$;

-- Signed out: no reports.
set local role anon;
set local request.jwt.claims = '{}';
do $$
begin
  begin
    perform public.report_content('brief', 'cbb00000-0000-0000-0000-000000000006', 'spam', null);
    raise exception 'anon reported a brief';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Summaries are plain text: a citation tag is refused, a lone "<" in prose is fine.
reset role;
do $$
begin
  begin
    update public.court_briefs
      set summary = 'Associates can <cite index="20-10">rent court time</cite>.'
      where id = 'cbb00000-0000-0000-0000-000000000001';
    raise exception 'a summary with a citation tag was stored';
  exception when check_violation then null;
  end;
  update public.court_briefs set summary = 'Waits run < 1 hour on weekdays.'
    where id = 'cbb00000-0000-0000-0000-000000000001';
end $$;

-- Deleting a court takes its briefs with it; deleting a run keeps its briefs.
reset role;
do $$
begin
  delete from public.brief_runs where id = 'cbf00000-0000-0000-0000-000000000001';
  assert (select count(*) from public.court_briefs where run_id is not null) = 0, 'run delete did not clear run_id';
  delete from public.courts where id = 'cb000000-0000-0000-0000-000000000006';
  assert not exists (select 1 from public.court_briefs where court_id = 'cb000000-0000-0000-0000-000000000006'),
    'court delete left briefs behind';
end $$;

\echo 'court_briefs_test: all assertions passed'
rollback;
