-- Logged sessions: courts a player played before Paume, or without checking in
-- (docs/specs/logged-sessions.md; founder decision 2026-12-16, "lean on adding").
--
-- Blind testers with an empty app wanted to build their record from day one. A logged session
-- is the player's own word, with no geofence, so it is kept apart from check-ins on purpose:
--   Rule 3 (anti-gaming): no points, no ratings, no rankings eligibility, no busyness, no
--     streak, no NYC goals. Nothing that reads `checkins` reads this table: award_checkin_points,
--     rate_court, rating_form, save_ranking, busyness and the goals all stay on verified
--     check-ins. Players can say where they have played, never earn anything for saying it.
--   Rule 1 and privacy: own rows only (RLS), never shown to anyone else, friends included,
--     never in friends_activity, friends_feed or court_friends, and never read by any security
--     definer function a client can call. No coordinates: the court, a month or "a while ago",
--     an optional note. Deleted with the account (auth.users on delete cascade).
--   Rule 4: only courts clients can see (court_is_public) whose access is public, permit,
--     pay and play or members. Members clubs are allowed because the row is private to the
--     player; schools and unknown access are not.
--   Rate limit: 30 new rows a day (rate_events, so deleting and re-adding still counts), and
--     at most 1000 rows per player.

create table public.logged_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Always a court row. Court ids are stable while link_venues can relink venues.
  court_id uuid not null references public.courts (id) on delete cascade,
  -- The court's venue when the row was logged, filled by the server (never by the client).
  venue_id uuid references public.venues (id) on delete set null,
  -- The first day of the month played, or null for "a while ago". Not before 1990, and not in
  -- the future (logged_sessions_check, New York time).
  played_on date check (
    played_on is null or (played_on >= date '1990-01-01' and extract(day from played_on) = 1)
  ),
  note text check (note is null or char_length(note) between 1 and 140),
  created_at timestamptz not null default now(),
  -- One row per court and month (and one "a while ago" per court).
  constraint logged_sessions_once unique nulls not distinct (user_id, court_id, played_on)
);
-- Own list, newest first. The unique constraint covers (user_id, court_id) lookups.
create index logged_sessions_user_created_idx on public.logged_sessions (user_id, created_at desc);
-- Foreign keys: court and venue deletes.
create index logged_sessions_court_idx on public.logged_sessions (court_id);
create index logged_sessions_venue_idx on public.logged_sessions (venue_id);

alter table public.logged_sessions enable row level security;
revoke all on public.logged_sessions from anon, authenticated;
grant select, delete on public.logged_sessions to authenticated;
grant insert (court_id, played_on, note) on public.logged_sessions to authenticated;
grant update (played_on, note) on public.logged_sessions to authenticated;

create policy logged_sessions_select_own on public.logged_sessions
  for select to authenticated
  using (user_id = (select auth.uid()));

-- The court must be one the player can see and may log. The subquery runs under the caller's
-- role, so the courts RLS policy applies; the visibility filter is repeated as defense in depth.
create policy logged_sessions_insert_own on public.logged_sessions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.courts c
      where c.id = court_id
        and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
        and c.access in ('public', 'permit', 'pay_and_play', 'members')
    )
  );

create policy logged_sessions_update_own on public.logged_sessions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy logged_sessions_delete_own on public.logged_sessions
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Before insert or update: the date is not in the future, the court can be logged, the venue
-- comes from the court, and new rows are rate limited. SECURITY DEFINER only to call bump_rate
-- (closed to clients); it reads the one court named and writes nothing but rate_events.
create function public.logged_sessions_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.courts;
begin
  if new.played_on is not null and new.played_on > (now() at time zone 'America/New_York')::date then
    raise exception 'played_on is in the future' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' then
    return new;
  end if;

  select * into c from public.courts x where x.id = new.court_id;
  if c.id is null or not public.court_is_public(c) or c.access not in ('public', 'permit', 'pay_and_play', 'members') then
    raise exception 'this court cannot be logged' using errcode = 'check_violation';
  end if;
  new.venue_id := c.venue_id;

  -- Clients only: the service role and migrations have no auth.uid().
  if auth.uid() is not null then
    if (select count(*) from public.logged_sessions s where s.user_id = new.user_id) >= 1000 then
      raise exception 'logged sessions limit reached' using errcode = 'check_violation';
    end if;
    perform public.bump_rate('logged_session', null, 30);
  end if;
  return new;
end;
$$;
revoke all on function public.logged_sessions_check() from public, anon, authenticated;

create trigger logged_sessions_check before insert or update on public.logged_sessions
  for each row execute function public.logged_sessions_check();
