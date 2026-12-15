-- "Word on the court": a short weekly brief per court of what people say about it
-- (docs/specs/court-briefs.md). Founder approved this data model on 2026-12-15.
--
-- A brief is about a court, never about a person: no user ids, no locations. It is
-- written only by the weekly research run (service role) from public pages it links to
-- (NYC Parks, venue sites, news, forums) plus Paume's own counts. Nothing from Google is
-- stored here. Every brief keeps its sources and the date it was researched, and the app
-- shows it as reports from those sources, never as Paume's claim (Rule 2).
--
-- Clients read briefs that are not held, only for courts they can already read: the
-- policy repeats the courts filter, so private, removed, rejected and opted-out courts'
-- briefs never come back (Rule 1, Rule 4). brief_runs (counts and costs) is service only.

create type public.brief_state as enum (
  'published', -- enough sources to say something
  'thin',      -- little to go on: the app says "Not much chatter yet"
  'held'       -- failed the run's checks or was reported: never shown
);

create type public.brief_run_kind as enum ('weekly', 'backfill');

create table public.brief_runs (
  id uuid primary key default gen_random_uuid(),
  kind public.brief_run_kind not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  courts_planned integer not null default 0 check (courts_planned >= 0),
  published integer not null default 0 check (published >= 0),
  thin integer not null default 0 check (thin >= 0),
  held integer not null default 0 check (held >= 0),
  failed integer not null default 0 check (failed >= 0),
  web_searches integer not null default 0 check (web_searches >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_usd numeric(8, 2) not null default 0 check (cost_usd >= 0),
  -- Why a run stopped early ('cost_cap', 'error: ...'), or null.
  stopped_reason text check (stopped_reason is null or char_length(stopped_reason) <= 300),
  -- Places found online that match no catalog court, for the court-data-researcher:
  -- [{ "name": text, "url": https text }], at most 200.
  catalog_leads jsonb not null default '[]' check (
    jsonb_typeof(catalog_leads) = 'array' and jsonb_array_length(catalog_leads) <= 200
  )
);

comment on table public.brief_runs is
  'One row per court-brief research run: counts, billed searches, tokens and cost. Service role only.';

create index brief_runs_started_idx on public.brief_runs (started_at desc);

-- True when every source is an object with an https url and a known kind, and the list
-- is at most 8 long. Immutable so it can back a check constraint.
create function public.brief_sources_ok(s jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(s) <> 'array' then false else
    jsonb_array_length(s) <= 8
    and not exists (
      select 1 from jsonb_array_elements(s) e
      where jsonb_typeof(e) <> 'object'
        or coalesce(e ->> 'url', '') !~ '^https://[^[:space:]]+$'
        or char_length(e ->> 'url') > 2000
        or coalesce(e ->> 'kind', '') not in ('parks', 'venue', 'news', 'forum', 'paume')
        or char_length(coalesce(e ->> 'title', '')) not between 1 and 200
        or char_length(coalesce(e ->> 'site', '')) not between 1 and 80
        or (e ? 'published_on' and e ->> 'published_on' !~ '^\d{4}-\d{2}-\d{2}$')
        -- Google, Yelp and Tripadvisor content is never a brief source (their terms).
        or e ->> 'url' ~* '^https://([a-z0-9-]+\.)*(google\.[a-z.]+|goo\.gl|yelp\.[a-z.]+|tripadvisor\.[a-z.]+)(/|$)'
    )
  end
$$;

revoke all on function public.brief_sources_ok(jsonb) from public, anon, authenticated;

create table public.court_briefs (
  id uuid primary key default gen_random_uuid(),
  court_id uuid not null references public.courts (id) on delete cascade,
  -- New York date of the research.
  researched_on date not null,
  state public.brief_state not null,
  -- Two or three sentences in the voice of reports ("Players on Reddit say ...").
  summary text not null check (char_length(summary) between 1 and 500),
  sources jsonb not null default '[]' check (public.brief_sources_ok(sources)),
  source_count integer generated always as (
    case when jsonb_typeof(sources) = 'array' then jsonb_array_length(sources) else 0 end
  ) stored,
  -- The Paume counts the brief was written from.
  paume_ratings integer not null default 0 check (paume_ratings >= 0),
  paume_checkins_90d integer not null default 0 check (paume_checkins_90d >= 0),
  model text not null check (char_length(model) between 1 and 80),
  run_id uuid references public.brief_runs (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (court_id, researched_on)
);

comment on table public.court_briefs is
  'Weekly "Word on the court" brief per court: a short summary of public sources with links and date. Written only by the research run; held rows are never shown.';

create index court_briefs_court_idx on public.court_briefs (court_id, researched_on desc);

alter table public.court_briefs enable row level security;
alter table public.brief_runs enable row level security;

create policy court_briefs_public_read on public.court_briefs
  for select to anon, authenticated
  using (
    state <> 'held'
    and exists (
      select 1 from public.courts c
      where c.id = court_briefs.court_id
        and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
    )
  );

revoke all on public.court_briefs from anon, authenticated;
grant select (id, court_id, researched_on, state, summary, sources, source_count, paume_ratings, paume_checkins_90d)
  on public.court_briefs to anon, authenticated;

revoke all on public.brief_runs from anon, authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.court_briefs, public.brief_runs to service_role;
    grant execute on function public.brief_sources_ok(jsonb) to service_role;
  end if;
end $$;

-- Reports -----------------------------------------------------------------------------
--
-- Signed-in players can report a brief ("Report this brief"). A privacy, harassment or
-- hate report holds it at once; any other reason holds it once 2 different people have
-- reported it. Venues can report but never delete a brief (Rule 2). report_content is
-- the photos migration's function with a 'brief' branch added; the rest is unchanged.

alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('user', 'checkin', 'photo', 'brief'));
alter table public.content_reports drop constraint content_reports_reason_check;
alter table public.content_reports add constraint content_reports_reason_check
  check (reason in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'privacy', 'child_safety',
                    'inaccurate', 'other'));

create or replace function public.report_content(p_kind text, p_target uuid, p_reason text, p_details text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  owner uuid;
  rid uuid;
  target uuid := p_target;
  ph public.checkin_photos;
  g public.court_gallery;
  b public.court_briefs;
  can_see boolean := false;
  reporters int;
begin
  perform public.bump_rate('report', null, 20);
  if p_target is null then return null; end if;
  if p_kind = 'photo' then
    select * into ph from public.checkin_photos where id = p_target;
    if ph.id is not null then
      can_see := public.photo_visible_to(ph, me);
    else
      select * into g from public.court_gallery where id = p_target;
      if g.id is not null then
        select * into ph from public.checkin_photos where id = g.photo_id;
        can_see := public.gallery_entry_visible(g);
      end if;
    end if;
    if ph.id is not null then
      target := ph.id;
      owner := ph.user_id;
    end if;
  elsif p_kind = 'brief' then
    -- Only a brief the reporter can see right now (shown, on a public court) counts.
    select br.* into b from public.court_briefs br join public.courts c on c.id = br.court_id
      where br.id = p_target and br.state <> 'held'
        and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected';
  else
    owner := case p_kind
      when 'user' then (select id from public.profiles where id = p_target)
      when 'checkin' then (select user_id from public.checkins where id = p_target)
    end;
  end if;
  insert into public.content_reports (reporter_id, target_kind, target_id, target_user_id, reason, details)
    values (me, p_kind, target, owner, p_reason, nullif(btrim(p_details), ''))
    returning id into rid;

  if ph.id is not null and can_see and ph.user_id <> me and ph.state = 'ready' then
    select count(distinct r.reporter_id) into reporters
      from public.content_reports r
      where r.target_kind = 'photo' and r.target_id = ph.id and r.status = 'open';
    if p_reason in ('sexual', 'child_safety', 'privacy') or reporters >= 2 then
      update public.checkin_photos set state = 'held' where id = ph.id and state = 'ready';
      if not exists (
        select 1 from public.review_queue q where q.photo_id = ph.id and q.kind = 'photo_held' and q.status = 'open'
      ) then
        insert into public.review_queue (kind, court_id, photo_id, payload)
          values ('photo_held', ph.court_id, ph.id, jsonb_build_object('source', 'report', 'reason', p_reason));
      end if;
    end if;
  end if;

  if b.id is not null then
    select count(distinct r.reporter_id) into reporters
      from public.content_reports r
      where r.target_kind = 'brief' and r.target_id = b.id and r.status = 'open';
    if p_reason in ('privacy', 'harassment', 'hate') or reporters >= 2 then
      update public.court_briefs set state = 'held' where id = b.id;
    end if;
  end if;
  return rid;
end;
$$;
