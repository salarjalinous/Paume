-- Paume check-ins (docs/specs/checkin.md). Ported from Fuit captures, without photos
-- or image recognition: a check-in is "I played here", proven by a geofenced fix, a
-- one-time session, App Attest, and behavior checks, all scored server side.
--
-- Data model proposed 2026-12-14; needs founder sign-off before the first deploy
-- (AGENTS.md rule 3).
--
-- Rules enforced here:
--   Privacy: the precise fix lives only in checkin_location, which no client role can
--     read, and is purged 30 days after the check-in. Check-ins keep the court id.
--   Rule 3: no ratings without a verified check-in (ratings, a later migration, key on
--     checkins.id); hourly cap; one check-in per court per day.
--   Rule 4: no points at courts that are not approved, open, in season, and public,
--     permit, pay-and-play or member access (court_scores_points).
--   Writes happen only through record_checkin, callable only by the service role
--     (the verify-checkin Edge Function).

create extension if not exists pgcrypto with schema extensions;

create type public.checkin_status as enum ('verified', 'pending', 'rejected');
create type public.review_kind as enum ('pending_checkin', 'court_status', 'missing_court');

-- One-time check-in sessions: proof the request came from the app, recently.
create table public.checkin_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  nonce text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes',
  used_at timestamptz
);
create index checkin_sessions_user_idx on public.checkin_sessions (user_id, created_at desc);

create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid references public.courts (id) on delete set null,
  session_id uuid references public.checkin_sessions (id) on delete set null,
  checked_in_at timestamptz not null,
  received_at timestamptz not null default now(),
  -- Local calendar date at the court, used in the stamp, streaks and points.
  played_on date not null,
  status public.checkin_status not null,
  score real not null check (score between 0 and 1),
  reasons text[] not null default '{}',
  -- Scoring inputs without coordinates (timings, attest result, accuracy bucket).
  signals jsonb not null default '{}',
  hide_from_activity boolean not null default false,
  created_at timestamptz not null default now()
);
create index checkins_user_idx on public.checkins (user_id, checked_in_at desc);
create index checkins_court_idx on public.checkins (court_id, played_on) where status = 'verified';
-- One live check-in per person, court and day. Rejected attempts are kept for abuse checks.
create unique index checkins_one_per_day_idx on public.checkins (user_id, court_id, played_on)
  where status in ('verified', 'pending');

-- Precise fix at check-in. No client access; purged after 30 days.
create table public.checkin_location (
  checkin_id uuid primary key references public.checkins (id) on delete cascade,
  location extensions.geography(point, 4326) not null,
  accuracy_m real not null,
  purge_after timestamptz not null
);
create index checkin_location_purge_idx on public.checkin_location (purge_after);

-- Append-only points ledger; totals are always recomputed from it.
create table public.points_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  checkin_id uuid references public.checkins (id) on delete cascade,
  rule text not null,
  points integer not null,
  created_at timestamptz not null default now()
);
create index points_ledger_user_idx on public.points_ledger (user_id);

create table public.review_queue (
  id bigint generated always as identity primary key,
  kind public.review_kind not null,
  checkin_id uuid references public.checkins (id) on delete cascade,
  court_id uuid references public.courts (id) on delete cascade,
  payload jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

-- App Attest keys, registered once per device install.
create table public.device_attest_keys (
  key_id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  public_key text not null,
  counter bigint not null default 0,
  created_at timestamptz not null default now()
);

-- RLS and grants ------------------------------------------------------------

alter table public.checkin_sessions enable row level security;
alter table public.checkins enable row level security;
alter table public.checkin_location enable row level security;
alter table public.points_ledger enable row level security;
alter table public.review_queue enable row level security;
alter table public.device_attest_keys enable row level security;

revoke all on public.checkin_sessions, public.checkins, public.checkin_location,
  public.points_ledger, public.review_queue, public.device_attest_keys
  from anon, authenticated;

create policy checkins_own_read on public.checkins
  for select to authenticated using (user_id = (select auth.uid()));
grant select (
  id, user_id, court_id, checked_in_at, played_on, status, score, reasons, hide_from_activity, created_at
) on public.checkins to authenticated;
-- The only client write: hiding one's own check-in from friends' activity.
create policy checkins_own_hide on public.checkins
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant update (hide_from_activity) on public.checkins to authenticated;

create policy points_own_read on public.points_ledger
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.points_ledger to authenticated;

-- Functions for the Edge Functions (service role only) -----------------------

-- Opens a check-in session for a user. At most 30 in 10 minutes.
create function public.start_checkin_session(p_user_id uuid)
returns table (session_id uuid, nonce text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if (select count(*) from public.checkin_sessions s
      where s.user_id = p_user_id and s.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  return query
    insert into public.checkin_sessions (user_id) values (p_user_id)
    returning checkin_sessions.id, checkin_sessions.nonce, checkin_sessions.expires_at;
end;
$$;

-- Marks a session used. State is ok, missing, expired, or used.
create function public.consume_checkin_session(p_session_id uuid, p_user_id uuid)
returns table (state text, opened_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $$
declare s public.checkin_sessions;
begin
  select * into s from public.checkin_sessions
    where id = p_session_id and user_id = p_user_id for update;
  if not found then return query select 'missing'::text, null::timestamptz; return; end if;
  if s.used_at is not null then return query select 'used'::text, s.created_at; return; end if;
  if s.expires_at < now() then return query select 'expired'::text, s.created_at; return; end if;
  update public.checkin_sessions set used_at = now() where id = p_session_id;
  return query select 'ok'::text, s.created_at;
end;
$$;

create function public.session_nonce(p_session_id uuid, p_user_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select nonce from public.checkin_sessions where id = p_session_id and user_id = p_user_id
$$;

-- Public courts whose geofence, plus up to 100 m of fix uncertainty, contains the fix.
create function public.checkin_candidates(lat double precision, lng double precision, accuracy_m double precision)
returns table (
  court_id uuid,
  court_name text,
  distance_m double precision,
  radius_m double precision,
  scores_points boolean
)
language sql stable security definer set search_path = ''
as $$
  with q as (
    select
      extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography as pt,
      least(greatest(coalesce(accuracy_m, 1000), 1), 1000) as acc
    where lat between -90 and 90 and lng between -180 and 180
  )
  select
    c.id, c.name,
    extensions.st_distance(c.location, q.pt),
    c.geofence_m::double precision,
    public.court_scores_points(c, (now() at time zone 'America/New_York')::date)
  from q
  join public.courts c on extensions.st_dwithin(c.location, q.pt, 1000)
  where public.court_is_public(c)
    and extensions.st_distance(c.location, q.pt) <= c.geofence_m + least(2 * q.acc, 100)
  order by 3, c.id
  limit 20
$$;

-- Behavior signals for scoring: recent counts, last check-in point, account age.
create function public.checkin_behavior(p_user_id uuid)
returns table (
  checkins_last_hour integer,
  checkins_last_10_min integer,
  last_checked_in_at timestamptz,
  last_lat double precision,
  last_lng double precision,
  account_created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select
    (select count(*)::int from public.checkins c where c.user_id = p_user_id and c.received_at > now() - interval '1 hour'),
    (select count(*)::int from public.checkins c where c.user_id = p_user_id and c.received_at > now() - interval '10 minutes'),
    last.checked_in_at,
    extensions.st_y(last.location::extensions.geometry),
    extensions.st_x(last.location::extensions.geometry),
    (select u.created_at from auth.users u where u.id = p_user_id)
  from (select 1) one
  left join lateral (
    select c.checked_in_at, l.location
    from public.checkins c join public.checkin_location l on l.checkin_id = c.id
    where c.user_id = p_user_id
    order by c.received_at desc
    limit 1
  ) last on true
$$;

-- Points for one check-in that has just become verified (docs/specs/checkin.md section 5):
--   played    10  first scoring check-in at a court on a day; at most 2 courts score a day
--   new_court 25  first verified check-in ever at that court (exploring), same conditions
-- Zero at courts that fail court_scores_points. Caller holds the per-user advisory lock.
create function public.award_checkin_points(p_checkin_id uuid)
returns table (points integer, new_court boolean)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  k record;
  c public.courts;
  v_courts_today integer;
  v_points integer := 0;
  v_new boolean := false;
begin
  select ck.id, ck.user_id, ck.court_id, ck.played_on into k
    from public.checkins ck where ck.id = p_checkin_id and ck.status = 'verified';
  if not found or k.court_id is null then
    return query select 0, false;
    return;
  end if;
  select * into c from public.courts where id = k.court_id;
  if not public.court_scores_points(c, k.played_on) then
    return query select 0, false;
    return;
  end if;
  select count(distinct x.court_id)::int into v_courts_today
    from public.points_ledger pl join public.checkins x on x.id = pl.checkin_id
    where pl.user_id = k.user_id and pl.rule = 'played' and x.played_on = k.played_on;
  if v_courts_today >= 2 then
    return query select 0, false;
    return;
  end if;
  insert into public.points_ledger (user_id, checkin_id, rule, points) values (k.user_id, k.id, 'played', 10);
  v_points := 10;
  if not exists (
    select 1 from public.checkins x
    where x.user_id = k.user_id and x.court_id = k.court_id and x.status = 'verified' and x.id <> k.id
  ) then
    insert into public.points_ledger (user_id, checkin_id, rule, points) values (k.user_id, k.id, 'new_court', 25);
    v_points := v_points + 25;
    v_new := true;
  end if;
  return query select v_points, v_new;
end;
$$;

-- Writes a scored check-in, its precise fix, points, and any review item in one
-- transaction. A second live check-in at the same court on the same day returns the
-- first one with repeat = true and writes nothing.
create function public.record_checkin(
  p_user_id uuid,
  p_court_id uuid,
  p_session_id uuid,
  p_checked_in_at timestamptz,
  p_status public.checkin_status,
  p_score real,
  p_reasons text[],
  p_signals jsonb,
  p_lat double precision,
  p_lng double precision,
  p_accuracy_m real
)
returns table (
  checkin_id uuid, played_on date, points integer, repeat boolean, status public.checkin_status, new_court boolean
)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_on date := (p_checked_in_at at time zone 'America/New_York')::date;
  v_existing public.checkins;
  v_points int := 0;
  v_new boolean := false;
  c public.courts;
begin
  -- One check-in at a time per user, so points and the hourly cap cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  if p_status <> 'rejected' and (
    select count(*) from public.checkins x where x.user_id = p_user_id and x.received_at > now() - interval '1 hour'
  ) >= 12 then
    p_status := 'rejected';
    p_reasons := array['rate_limited'];
  end if;

  if p_court_id is null and p_status <> 'rejected' then
    p_status := 'rejected';
    p_reasons := array_append(coalesce(p_reasons, '{}'), 'no_court');
  end if;

  if p_status <> 'rejected' then
    select * into v_existing from public.checkins x
      where x.user_id = p_user_id and x.court_id = p_court_id and x.played_on = v_on
        and x.status in ('verified', 'pending');
    if found then
      return query select v_existing.id, v_existing.played_on, 0, true, v_existing.status, false;
      return;
    end if;
  end if;

  insert into public.checkins (
    id, user_id, court_id, session_id, checked_in_at, played_on, status, score, reasons, signals
  ) values (
    v_id, p_user_id, p_court_id, p_session_id, p_checked_in_at, v_on, p_status, p_score,
    coalesce(p_reasons, '{}'), coalesce(p_signals, '{}')
  );

  if p_lat is not null and p_lng is not null then
    insert into public.checkin_location (checkin_id, location, accuracy_m, purge_after)
    values (
      v_id,
      extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      coalesce(p_accuracy_m, 0),
      p_checked_in_at + interval '30 days'
    );
  end if;

  if p_status = 'verified' then
    select a.points, a.new_court into v_points, v_new from public.award_checkin_points(v_id) a;
    -- Someone played at a court we list as closed or out of season: evidence for a
    -- status review, never a reward.
    select * into c from public.courts where id = p_court_id;
    if c.id is not null and (
      c.status = 'closed' or not public.court_in_season(c.season_open_md, c.season_close_md, v_on)
    ) then
      insert into public.review_queue (kind, checkin_id, court_id, payload)
      values ('court_status', v_id, p_court_id, jsonb_build_object('listed_status', c.status, 'played_on', v_on));
    end if;
  elsif p_status = 'pending' then
    insert into public.review_queue (kind, checkin_id, court_id, payload)
    values ('pending_checkin', v_id, p_court_id, jsonb_build_object('score', p_score, 'reasons', p_reasons));
  end if;

  return query select v_id, v_on, v_points, false, p_status, v_new;
end;
$$;

-- A reviewer's yes on a pending check-in (SQL editor until there is a review screen).
create function public.confirm_checkin(p_checkin_id uuid)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare k record; v_points int;
begin
  select ck.id, ck.user_id into k
    from public.checkins ck where ck.id = p_checkin_id and ck.status = 'pending' and ck.court_id is not null;
  if not found then
    raise exception 'check-in % is not pending with a court', p_checkin_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(k.user_id::text, 0));
  update public.checkins set status = 'verified' where id = k.id;
  update public.review_queue set status = 'resolved'
    where checkin_id = k.id and kind = 'pending_checkin' and status = 'open';
  select a.points into v_points from public.award_checkin_points(k.id) a;
  return v_points;
end;
$$;

-- Deletes precise fixes past retention, unlinks old review evidence from the user,
-- and drops old sessions. Scheduled daily.
create function public.purge_checkin_locations()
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
  return n;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'start_checkin_session(uuid)',
    'consume_checkin_session(uuid, uuid)',
    'session_nonce(uuid, uuid)',
    'checkin_candidates(double precision, double precision, double precision)',
    'checkin_behavior(uuid)',
    'award_checkin_points(uuid)',
    'record_checkin(uuid, uuid, uuid, timestamptz, public.checkin_status, real, text[], jsonb, double precision, double precision, real)',
    'confirm_checkin(uuid)',
    'purge_checkin_locations()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
end $$;

-- Daily purge where pg_cron exists (hosted Supabase). CI has no pg_cron.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-checkin-locations', '17 4 * * *', 'select public.purge_checkin_locations()');
  end if;
end $$;
