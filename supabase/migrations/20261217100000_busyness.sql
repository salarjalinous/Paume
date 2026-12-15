-- Paume busyness (docs/specs/busyness.md, tasks B1 and B2). Data model approved by the
-- founder 2026-12-15 (section 4).
--
-- Two signals:
--   Live: "how many courts are free?" reports from players with their own check-in at
--     that court in the last 2 hours. Counted for 45 minutes; when any report is under
--     15 minutes old, only those are used. Signed-in players only, walk-on courts only.
--   Typical: a nightly table of (court, New York weekday, hour) cells built from verified
--     check-ins over 8 weeks, keeping only cells with 5 or more distinct players.
--
-- Rules enforced here:
--   Privacy: a report sends no coordinates; presence comes from the verified check-in.
--     Reporters are never returned to anyone, report times only as minutes rounded down
--     to a multiple of 5. Reports are purged after 14 days and with the account.
--   Rule 1: members clubs and schools show no busyness at all, live or typical.
--   Rule 2: every value comes with a count and an age or window (reports, latest_min,
--     typical_checkins, typical_players, typical_weeks).
--   Rule 3: only report_busyness writes reports; it needs the caller's own check-in,
--     spacing, rate limits, an outlier pass and quarantine. Everything is computed here.
--   Rule 4: live only at approved, open, in-season public and permit courts; opted-out,
--     private, removed and rejected courts return nothing.
--   Reports earn no points and never enter friends_activity.

-- Settings -------------------------------------------------------------------------------

-- busyness_since: check-ins before this New York date never seed typical busyness, so
-- field-test and beta check-ins do not make patterns. One row, service role only. The
-- photos migration adds app_flags (key, enabled boolean), which cannot hold a date; this
-- can be folded into a typed settings table later (docs/decisions.md).
create table public.busyness_settings (
  id boolean primary key default true check (id),
  busyness_since date not null,
  updated_at timestamptz not null default now()
);
insert into public.busyness_settings (busyness_since) values ('2027-01-10');

alter table public.busyness_settings enable row level security;
revoke all on public.busyness_settings from anon, authenticated;

create function public.busyness_since() returns date
language sql stable set search_path = '' as $$
  select coalesce((select s.busyness_since from public.busyness_settings s where s.id), '2027-01-10'::date)
$$;

-- Tables -----------------------------------------------------------------------------------

create table public.busyness_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Reports are ephemeral; a deleted court takes its reports with it.
  court_id uuid not null references public.courts (id) on delete cascade,
  checkin_id uuid not null references public.checkins (id) on delete cascade,
  courts_free smallint,
  level text check (level in ('all_free', 'some_free', 'none_free')),
  -- The court's court_count when the report was made.
  court_count smallint,
  waiting boolean not null default false,
  status text not null default 'counted' check (status in ('counted', 'held', 'outlier', 'quarantined')),
  reported_at timestamptz not null default now(),
  constraint busyness_value_one_of check ((courts_free is null) <> (level is null)),
  constraint busyness_free_in_range check (
    courts_free is null or (court_count is not null and courts_free between 0 and court_count)
  ),
  constraint busyness_level_without_count check (level is null or court_count is null)
);
create index busyness_reports_court_idx on public.busyness_reports (court_id, reported_at desc);
-- Spacing, outlier counts and quarantine look at one player's recent reports.
create index busyness_reports_user_idx on public.busyness_reports (user_id, reported_at desc);
create index busyness_reports_checkin_idx on public.busyness_reports (checkin_id);

create table public.court_busyness_typical (
  court_id uuid not null references public.courts (id) on delete cascade,
  -- New York weekday, 0 = Sunday.
  dow smallint not null check (dow between 0 and 6),
  -- New York hour of checked_in_at.
  hour smallint not null check (hour between 0 and 23),
  players integer not null check (players >= 5),
  -- One per player per cell per New York day.
  checkins integer not null check (checkins >= players),
  -- checkins divided by the court's busiest cell, for the bar height.
  share real check (share > 0 and share <= 1),
  computed_at timestamptz not null default now(),
  primary key (court_id, dow, hour)
);

alter table public.busyness_reports enable row level security;
alter table public.court_busyness_typical enable row level security;
-- No policies and no grants: clients read only through court_busyness and courts_live.
revoke all on public.busyness_reports, public.court_busyness_typical from anon, authenticated;

-- Helpers (not callable by clients) -------------------------------------------------------

-- Spec rule 3: live only at walk-on courts that are visible, approved, open and in season.
create function public.busyness_live_supported(c public.courts, p_on date) returns boolean
language sql immutable set search_path = '' as $$
  select c.id is not null and public.court_is_public(c)
    and c.review_status = 'approved'
    and c.status = 'open'
    and c.access in ('public', 'permit')
    and public.court_in_season(c.season_open_md, c.season_close_md, p_on)
$$;

-- Spec rule 4 and the out-of-season row: typical only at public, permit and pay-and-play courts (an allowlist, so unknown access, which may be an unclassified club, shows none), and never out of season.
create function public.busyness_typical_supported(c public.courts, p_on date) returns boolean
language sql immutable set search_path = '' as $$
  select c.id is not null and public.court_is_public(c)
    and c.access in ('public', 'permit', 'pay_and_play')
    and public.court_in_season(c.season_open_md, c.season_close_md, p_on)
$$;

-- all_free 0, some_free 1, none_free 2. Higher means fewer free.
create function public.busyness_level_rank(p_level text) returns integer
language sql immutable set search_path = '' as $$
  select array_position(array['all_free', 'some_free', 'none_free'], p_level) - 1
$$;

-- The counted reports that make up a court's live value right now: the last 45 minutes,
-- or only the last 15 when any report is that fresh. With a known court count, only
-- numeric reports at or under the current count; with none, only level reports.
create function public.busyness_window(p_court_id uuid, p_court_count integer)
returns setof public.busyness_reports
language sql stable set search_path = '' as $$
  with base as (
    select r.* from public.busyness_reports r
    where r.court_id = p_court_id and r.status = 'counted'
      and r.reported_at > now() - interval '45 minutes'
      and case
        when p_court_count is null then r.level is not null
        else r.courts_free is not null and r.courts_free <= p_court_count
      end
  )
  select b.* from base b
  where b.reported_at > now() - interval '15 minutes'
     or not exists (select 1 from base f where f.reported_at > now() - interval '15 minutes')
$$;

-- Most common level in the window, ties toward fewer free.
create function public.busyness_window_level(p_court_id uuid) returns text
language sql stable set search_path = '' as $$
  select w.level from public.busyness_window(p_court_id, null) w
  group by w.level
  order by count(*) desc, public.busyness_level_rank(w.level) desc
  limit 1
$$;

-- The live value of a court, or null. free is the lower median (ties toward fewer free);
-- waiting is true when at least half say so; latest_min is the newest report's age in
-- minutes, rounded down to a multiple of 5. Never a reporter, never an exact time.
create function public.busyness_live(c public.courts) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v jsonb;
begin
  if not public.busyness_live_supported(c, (now() at time zone 'America/New_York')::date) then
    return null;
  end if;
  select case when count(*) = 0 then null else jsonb_build_object(
    'free', percentile_disc(0.5) within group (order by w.courts_free),
    'total', c.court_count,
    'level', case when c.court_count is null then public.busyness_window_level(c.id) end,
    'waiting', count(*) filter (where w.waiting) * 2 >= count(*),
    'reports', count(*),
    'latest_min', least(45, (floor(extract(epoch from now() - max(w.reported_at)) / 300) * 5)::int)
  ) end
  into v
  from public.busyness_window(c.id, c.court_count) w;
  return v;
end;
$$;

-- Outlier pass for one court's window (spec section 5). With 3 or more counted reports,
-- a number more than max(2, ceil(court_count / 3)) from the median, or a level two steps
-- from the most common, becomes 'outlier'. A player whose outliers in the last 14 days
-- reach 3 is quarantined for 14 days from then: the start is kept as a rate_events row
-- of kind 'busyness_quarantine' (reports themselves are purged at 14 days, too soon to
-- reconstruct it). Returns the number of reports marked.
create function public.busyness_mark_outliers(c public.courts) returns integer
language plpgsql volatile set search_path = '' as $$
declare
  n int;
  med int;
  thr int;
  top int;
  marked uuid[];
begin
  select count(*) into n from public.busyness_window(c.id, c.court_count);
  if n < 3 then return 0; end if;

  if c.court_count is not null then
    select percentile_disc(0.5) within group (order by w.courts_free) into med
      from public.busyness_window(c.id, c.court_count) w;
    thr := greatest(2, ceil(c.court_count / 3.0)::int);
    with m as (
      update public.busyness_reports r set status = 'outlier'
        from public.busyness_window(c.id, c.court_count) w
        where r.id = w.id and abs(w.courts_free - med) > thr
        returning r.user_id
    )
    select array_agg(distinct m.user_id) into marked from m;
  else
    top := public.busyness_level_rank(public.busyness_window_level(c.id));
    with m as (
      update public.busyness_reports r set status = 'outlier'
        from public.busyness_window(c.id, null) w
        where r.id = w.id and abs(public.busyness_level_rank(w.level) - top) >= 2
        returning r.user_id
    )
    select array_agg(distinct m.user_id) into marked from m;
  end if;

  if marked is null then return 0; end if;

  insert into public.rate_events (user_id, kind)
    select u.id, 'busyness_quarantine' from unnest(marked) u(id)
    where (
        select count(*) from public.busyness_reports o
        where o.user_id = u.id and o.status = 'outlier' and o.reported_at > now() - interval '14 days'
      ) >= 3
      and not public.busyness_reporter_quarantined(u.id);
  return cardinality(marked);
end;
$$;

create function public.busyness_reporter_quarantined(p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.rate_events e
    where e.user_id = p_user_id and e.kind = 'busyness_quarantine' and e.created_at > now() - interval '14 days'
  )
$$;

-- Start of the typical window ending at p_at: 8 weeks back, but never before busyness_since
-- (New York midnight).
create function public.busyness_window_start(p_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(p_at - interval '8 weeks', public.busyness_since()::timestamp at time zone 'America/New_York')
$$;

-- Visits that feed typical busyness: verified, not removed by moderation, at a visible
-- court that is not a members club or school, between p_from and p_to; one row per player,
-- court, New York weekday, hour and New York day. p_court_id null means every court.
create function public.busyness_cell_visits(p_court_id uuid, p_from timestamptz, p_to timestamptz)
returns table (court_id uuid, dow smallint, hour smallint, user_id uuid, day date)
language sql stable set search_path = '' as $$
  select distinct
    k.court_id,
    extract(dow from k.checked_in_at at time zone 'America/New_York')::smallint,
    extract(hour from k.checked_in_at at time zone 'America/New_York')::smallint,
    k.user_id,
    (k.checked_in_at at time zone 'America/New_York')::date
  from public.checkins k
  join public.courts c on c.id = k.court_id
  where k.status = 'verified'
    and (p_court_id is null or k.court_id = p_court_id)
    and k.checked_in_at >= p_from and k.checked_in_at <= p_to
    and public.court_is_public(c)
    and c.access in ('public', 'permit', 'pay_and_play')
    and not exists (
      select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id
    )
$$;

-- Writing ------------------------------------------------------------------------------------

-- A live report from the check-in result. Errors carry a short code as the message
-- (not_signed_in, account_suspended, not_your_checkin, checkin_rejected, window_closed,
-- no_live_here, bad_value, too_soon, rate_limited) and a sentence as the detail.
-- Returns { status, live }: status is counted or held (quarantined reads as counted), and
-- live is the court's live value after this report, as court_busyness gives it.
create function public.report_busyness(
  p_checkin_id uuid,
  p_courts_free smallint default null,
  p_level text default null,
  p_waiting boolean default false
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  v_status text;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'insufficient_privilege', detail = 'Sign in to report.';
  end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'account_suspended' using errcode = 'insufficient_privilege',
      detail = 'This account cannot report right now.';
  end if;
  -- One report at a time per player, so spacing and limits cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('busyness:' || me::text, 0));

  select * into ci from public.checkins where id = p_checkin_id and user_id = me;
  if ci.id is null then
    raise exception 'not_your_checkin' using errcode = 'invalid_parameter_value',
      detail = 'Report from one of your own check-ins.';
  end if;
  if ci.status = 'rejected' then
    raise exception 'checkin_rejected' using errcode = 'invalid_parameter_value',
      detail = 'This check-in was not verified.';
  end if;
  if ci.checked_in_at < now() - interval '2 hours' then
    raise exception 'window_closed' using errcode = 'invalid_parameter_value',
      detail = 'Reports close 2 hours after you check in.';
  end if;

  select * into c from public.courts where id = ci.court_id;
  if not public.busyness_live_supported(c, (now() at time zone 'America/New_York')::date) then
    raise exception 'no_live_here' using errcode = 'invalid_parameter_value',
      detail = 'Live reports are only for walk-on courts.';
  end if;

  if c.court_count is not null then
    if p_level is not null or p_courts_free is null or p_courts_free < 0 or p_courts_free > c.court_count then
      raise exception 'bad_value' using errcode = 'invalid_parameter_value',
        detail = format('Pick a number from 0 to %s.', c.court_count);
    end if;
  elsif p_courts_free is not null or p_level is null or p_level not in ('all_free', 'some_free', 'none_free') then
    raise exception 'bad_value' using errcode = 'invalid_parameter_value',
      detail = 'Pick all free, some free or none free.';
  end if;

  if exists (
    select 1 from public.busyness_reports r
    where r.user_id = me and r.court_id = c.id and r.reported_at > now() - interval '30 minutes'
  ) then
    raise exception 'too_soon' using errcode = 'program_limit_exceeded',
      detail = 'You reported here in the last 30 minutes.';
  end if;

  begin
    perform public.bump_rate('busyness', 6, 20);
  exception when program_limit_exceeded then
    raise exception 'rate_limited' using errcode = 'program_limit_exceeded',
      detail = 'That is the most reports for now. Try again later.';
  end;

  v_status := case
    when ci.status = 'pending' then 'held'
    when (select u.created_at > now() - interval '24 hours' from auth.users u where u.id = me) then 'held'
    when public.busyness_reporter_quarantined(me) then 'quarantined'
    else 'counted'
  end;

  -- One outlier pass at a time per court.
  perform pg_advisory_xact_lock(hashtextextended('busyness-court:' || c.id::text, 0));
  insert into public.busyness_reports (user_id, court_id, checkin_id, courts_free, level, court_count, waiting, status)
    values (me, c.id, ci.id, p_courts_free, case when c.court_count is null then p_level end,
            c.court_count, coalesce(p_waiting, false), v_status);
  perform public.busyness_mark_outliers(c);

  return jsonb_build_object(
    'status', case when v_status = 'quarantined' then 'counted' else v_status end,
    'live', public.busyness_live(c)
  );
end;
$$;

-- Reading ------------------------------------------------------------------------------------

-- Everything the court page shows about busyness. Null for courts clients cannot see.
--   live_supported  walk-on court where live reports apply (spec rule 3)
--   live            null for signed-out callers, unsupported courts, or no counted report
--                   under 45 minutes; else { free, total, level, waiting, reports, latest_min }
--   typical         null for members clubs, schools and out-of-season courts; else the stored
--                   cells as [{ dow, hour, share }] (empty when none reach 5 players)
--   typical_checkins, typical_players, typical_weeks: what the stored cells are made of
--   in_season       today in New York
-- Signed-in callers who get a live value are rate limited (scraping presence).
create function public.court_busyness(p_court_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.courts;
  today date := (now() at time zone 'America/New_York')::date;
  v_supported boolean;
  v_live jsonb;
  v_typical jsonb;
  v_at timestamptz;
  v_from timestamptz;
  v_checkins int;
  v_players int;
  v_weeks int;
begin
  select * into c from public.courts where id = p_court_id;
  if c.id is null or not public.court_is_public(c) then return null; end if;

  v_supported := public.busyness_live_supported(c, today);
  if me is not null and v_supported then
    begin
      perform public.bump_rate('court_busyness', 300, 3000);
    exception when program_limit_exceeded then
      raise exception 'rate_limited' using errcode = 'program_limit_exceeded',
        detail = 'Too many court pages for now. Try again later.';
    end;
    v_live := public.busyness_live(c);
  end if;

  if public.busyness_typical_supported(c, today) then
    select coalesce(jsonb_agg(jsonb_build_object('dow', t.dow, 'hour', t.hour, 'share', t.share)
                              order by t.dow, t.hour), '[]'::jsonb),
           max(t.computed_at)
      into v_typical, v_at
      from public.court_busyness_typical t where t.court_id = c.id;
    v_at := coalesce(v_at, now());
    v_from := public.busyness_window_start(v_at);
    select count(*)::int, count(distinct x.user_id)::int into v_checkins, v_players
      from public.busyness_cell_visits(c.id, v_from, v_at) x
      join public.court_busyness_typical t on t.court_id = x.court_id and t.dow = x.dow and t.hour = x.hour;
    v_weeks := greatest(1, least(8, ceil(extract(epoch from v_at - v_from) / 604800.0)::int));
  end if;

  return jsonb_build_object(
    'live_supported', v_supported,
    'live', v_live,
    'typical', v_typical,
    'typical_checkins', v_checkins,
    'typical_players', v_players,
    'typical_weeks', v_weeks,
    'in_season', public.court_in_season(c.season_open_md, c.season_close_md, today)
  );
end;
$$;

-- Map badges and the Free now filter: up to 200 ids (extra ids are ignored). Only courts
-- with live support whose newest counted report is under 30 minutes.
create function public.courts_live(p_court_ids uuid[])
returns table (court_id uuid, free integer, total integer, level text, latest_min integer)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = 'insufficient_privilege', detail = 'Sign in to see live reports.';
  end if;
  begin
    perform public.bump_rate('courts_live', 240, 3000);
  exception when program_limit_exceeded then
    raise exception 'rate_limited' using errcode = 'program_limit_exceeded',
      detail = 'Too many map refreshes for now. Try again later.';
  end;
  return query
    select c.id, (v.l ->> 'free')::int, (v.l ->> 'total')::int, v.l ->> 'level', (v.l ->> 'latest_min')::int
    from public.courts c
    cross join lateral (select public.busyness_live(c) as l) v
    where c.id in (select u.x from unnest(p_court_ids) with ordinality as u(x, n) where u.n <= 200)
      and v.l is not null
      and (v.l ->> 'latest_min')::int < 30
    order by c.id;
end;
$$;

-- Nightly typical busyness ------------------------------------------------------------------

-- Rebuilds court_busyness_typical in one transaction from the last 8 weeks of verified
-- check-ins, never before busyness_since. Cells with fewer than 5 distinct players are not
-- stored at all. Returns the number of cells stored.
create function public.compute_busyness_typical() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from public.court_busyness_typical;
  insert into public.court_busyness_typical (court_id, dow, hour, players, checkins, share, computed_at)
    select g.court_id, g.dow, g.hour, g.players, g.checkins,
      round(g.checkins::numeric / max(g.checkins) over (partition by g.court_id), 3)::real,
      now()
    from (
      select x.court_id, x.dow, x.hour, count(distinct x.user_id)::int as players, count(*)::int as checkins
      from public.busyness_cell_visits(null, public.busyness_window_start(now()), now()) x
      group by x.court_id, x.dow, x.hour
      having count(distinct x.user_id) >= 5
    ) g;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Retention: reports after 14 days, quarantine marks after 14 days. Same daily job.
create or replace function public.purge_checkin_locations()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare n integer;
begin
  delete from public.checkin_location where purge_after < now();
  get diagnostics n = row_count;
  update public.review_queue set checkin_id = null
    where kind = 'court_status' and checkin_id is not null and created_at < now() - interval '30 days';
  delete from public.checkin_sessions where created_at < now() - interval '1 day';
  delete from public.busyness_reports where reported_at < now() - interval '14 days';
  delete from public.rate_events where kind = 'busyness_quarantine' and created_at < now() - interval '14 days';
  return n;
end;
$$;

-- Grants ------------------------------------------------------------------------------------

do $$
declare f text;
begin
  -- Helpers and the nightly job: nobody but the owner (and the service role for the job).
  foreach f in array array[
    'busyness_since()',
    'busyness_live_supported(public.courts, date)',
    'busyness_typical_supported(public.courts, date)',
    'busyness_level_rank(text)',
    'busyness_window(uuid, integer)',
    'busyness_window_level(uuid)',
    'busyness_live(public.courts)',
    'busyness_mark_outliers(public.courts)',
    'busyness_reporter_quarantined(uuid)',
    'busyness_window_start(timestamptz)',
    'busyness_cell_visits(uuid, timestamptz, timestamptz)',
    'compute_busyness_typical()',
    'report_busyness(uuid, smallint, text, boolean)',
    'court_busyness(uuid)',
    'courts_live(uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.compute_busyness_typical() to service_role;
  end if;
end $$;

grant execute on function public.report_busyness(uuid, smallint, text, boolean) to authenticated;
grant execute on function public.courts_live(uuid[]) to authenticated;
grant execute on function public.court_busyness(uuid) to anon, authenticated;

-- Nightly at 04:37 UTC where pg_cron exists (hosted Supabase). CI has none.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('compute-busyness-typical', '37 4 * * *', 'select public.compute_busyness_typical()');
  end if;
end $$;
