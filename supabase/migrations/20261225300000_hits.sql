-- Plan a hit (docs/specs/hits.md; founder decision 2026-12-16: "If the decision is to add
-- (like an invite link for a court at a specific time) add it.").
--
-- A player picks a court, a day and a time, and shares an invite link
-- (https://playpaume.com/h/<code>). Whoever opens it sees a preview and can say they are in.
--
-- Rules enforced here:
--   Rule 1 and location privacy: a hit is the host's own choice to share one future time at
--     one court with the people holding the link. It never reaches friends_activity, the
--     court page or any court-level read. Clients read the tables only as the host or a
--     joined player (RLS); everyone else gets hit_preview(code): court, venue, start,
--     duration, spots left, level and the host's username. No player list, no note, no
--     location beyond the public court. Links stop working 24 hours after the start, and
--     rows are purged 30 days after it.
--   Rule 4: hits are only for public courts (court_is_public). A court that becomes private,
--     removed or opted out hides its hits from every read.
--   Rule 5: hosting and joining need the 18+ age gate and current terms (require_social);
--     the note goes through the blocked-terms filter; blocks hide a hit both ways.
--   Anti-abuse: 10 new hits a day per host (bump_rate), 30 joins an hour, codes of 12
--     characters from 56 (about 70 random bits), so links cannot be guessed.
-- A hit earns nothing: no points, no rating rights. After it, a joined player who checks
-- in at that court (or its venue) sees a "Played with" note (played_with).

-- Tables -------------------------------------------------------------------------------

create table public.hits (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  -- The court's venue when the hit was made, so a check-in at a sibling row still counts.
  venue_id uuid references public.venues (id) on delete set null,
  starts_at timestamptz not null,
  duration_min smallint not null check (duration_min between 30 and 240 and duration_min % 30 = 0),
  -- Players wanted besides the host.
  spots smallint not null check (spots between 1 and 3),
  -- NTRP-style band; null means any level.
  level text check (level in ('newer', '3.0', '3.5', '4.0', '4.5', '5.0+')),
  note text check (char_length(note) between 1 and 140),
  code text not null unique check (code ~ '^[a-km-np-zA-HJ-NP-Z2-9]{12}$'),
  status text not null default 'open' check (status in ('open', 'cancelled')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
-- Host lists (my_hits, RLS) and the purge by start time.
create index hits_host_idx on public.hits (host_id, starts_at);
create index hits_starts_idx on public.hits (starts_at);
-- Foreign keys: court and venue deletes.
create index hits_court_idx on public.hits (court_id);
create index hits_venue_idx on public.hits (venue_id);

create table public.hit_players (
  hit_id uuid not null references public.hits (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('in', 'out')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (hit_id, user_id)
);
create index hit_players_user_idx on public.hit_players (user_id, status);

-- Row-level security: read as the host or a joined player; every write goes through the
-- functions below. hit_players is read only as yourself, so the two policies never recurse.
alter table public.hits enable row level security;
alter table public.hit_players enable row level security;
revoke all on public.hits, public.hit_players from anon, authenticated;

create policy hit_players_own_read on public.hit_players
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy hits_member_read on public.hits
  for select to authenticated
  using (
    host_id = (select auth.uid())
    or id in (select p.hit_id from public.hit_players p where p.user_id = (select auth.uid()) and p.status = 'in')
  );

grant select on public.hits, public.hit_players to authenticated;

-- Helpers (no client may call them) --------------------------------------------------------

-- 12 characters from a 56-letter alphabet with no look-alikes (no 0, O, 1, l, I), drawn
-- without modulo bias from pgcrypto's strong random bytes.
create function public.hit_new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea;
  b int;
  v_out text := '';
  i int;
begin
  while char_length(v_out) < 12 loop
    bytes := extensions.gen_random_bytes(24);
    for i in 0..23 loop
      b := get_byte(bytes, i);
      -- 224 = 4 x 56: bytes at or above it would favor the first letters.
      if b < 224 and char_length(v_out) < 12 then
        v_out := v_out || substr(alphabet, b % 56 + 1, 1);
      end if;
    end loop;
  end loop;
  return v_out;
end;
$$;

-- A hit as anyone with the link may see it, or null when the link is dead: unknown code,
-- more than 24 hours after the start, or a court that is no longer public.
create function public.hit_preview_json(h public.hits) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', h.code,
    'status', h.status,
    'starts_at', h.starts_at,
    'duration_min', h.duration_min,
    'spots', h.spots,
    'spots_left', case when h.status = 'open' then greatest(h.spots - (
      select count(*) from public.hit_players p where p.hit_id = h.id and p.status = 'in'
    ), 0) else 0 end,
    'level', h.level,
    'court_id', c.id,
    'court_name', c.name,
    'venue_name', v.name,
    'borough', c.borough,
    'host_username', pr.username
  )
  from public.courts c
  left join public.venues v on v.id = h.venue_id
  left join public.profiles pr on pr.id = h.host_id
  where c.id = h.court_id and public.court_is_public(c)
    and h.starts_at > now() - interval '24 hours'
$$;

-- The hit for a code, for the functions below. Null when there is none.
create function public.hit_by_code(p_code text) returns public.hits
language sql stable security definer set search_path = '' as $$
  select h.* from public.hits h where h.code = p_code and p_code ~ '^[a-km-np-zA-HJ-NP-Z2-9]{12}$'
$$;

revoke all on function public.hit_new_code() from public, anon, authenticated;
revoke all on function public.hit_preview_json(public.hits) from public, anon, authenticated;
revoke all on function public.hit_by_code(text) from public, anon, authenticated;

-- Client functions ---------------------------------------------------------------------------

-- Plans a hit at a public court and returns its code. Starts on a half hour, in the next
-- 15 days (the app offers 14), 30 to 240 minutes long, 1 to 3 spots. The app warns when
-- the court is closed, out of season or shut at that hour; the database only refuses
-- courts that are not public (a winter bubble at a closed Parks site is a fine place to play).
create function public.create_hit(
  p_court_id uuid,
  p_starts_at timestamptz,
  p_duration_min integer default 90,
  p_spots integer default 1,
  p_level text default null,
  p_note text default null
) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.require_social();
  c public.courts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_code text;
begin
  select * into c from public.courts where id = p_court_id;
  if c.id is null or not public.court_is_public(c) then
    raise exception 'Pick a court from the map.' using errcode = 'invalid_parameter_value';
  end if;
  if p_starts_at is null or p_starts_at <= now() or p_starts_at > now() + interval '15 days' then
    raise exception 'Pick a time in the next two weeks.' using errcode = 'invalid_parameter_value';
  end if;
  if extract(second from p_starts_at) <> 0 or extract(minute from p_starts_at) not in (0, 30) then
    raise exception 'Start on the hour or the half hour.' using errcode = 'invalid_parameter_value';
  end if;
  if p_duration_min is null or p_duration_min not between 30 and 240 or p_duration_min % 30 <> 0 then
    raise exception 'Play for 30 minutes to 4 hours.' using errcode = 'invalid_parameter_value';
  end if;
  if p_spots is null or p_spots not between 1 and 3 then
    raise exception 'Invite 1 to 3 players.' using errcode = 'invalid_parameter_value';
  end if;
  if p_level is not null and p_level not in ('newer', '3.0', '3.5', '4.0', '4.5', '5.0+') then
    raise exception 'That level is not one of the choices.' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_note) > 140 then
    raise exception 'Keep the note to 140 characters.' using errcode = 'invalid_parameter_value';
  end if;
  if not public.text_is_allowed(v_note) then
    raise exception 'That note is not allowed.' using errcode = 'check_violation';
  end if;

  begin
    perform public.bump_rate('create_hit', null, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most hits for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;

  loop
    v_code := public.hit_new_code();
    exit when not exists (select 1 from public.hits h where h.code = v_code);
  end loop;
  insert into public.hits (host_id, court_id, venue_id, starts_at, duration_min, spots, level, note, code)
    values (me, c.id, c.venue_id, p_starts_at, p_duration_min, p_spots, p_level, v_note, v_code);
  return v_code;
end;
$$;

-- What a link shows to anyone, signed in or not. Null for a dead link, and for a signed-in
-- caller blocked with the host either way.
create function public.hit_preview(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h public.hits := public.hit_by_code(p_code); me uuid := auth.uid();
begin
  if h.id is null then return null; end if;
  if me is not null and public.is_blocked_between(me, h.host_id) then return null; end if;
  return public.hit_preview_json(h);
end;
$$;

-- The preview plus the caller's answer. The host and joined players also get the note and
-- who is in (usernames only, without anyone blocked with the caller).
create function public.hit_view(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
  base jsonb;
  v_role text;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if h.id is null or public.is_blocked_between(me, h.host_id) then return null; end if;
  base := public.hit_preview_json(h);
  if base is null then return null; end if;
  v_role := case when h.host_id = me then 'host'
    else (select p.status from public.hit_players p where p.hit_id = h.id and p.user_id = me) end;
  base := base || jsonb_build_object(
    'role', v_role,
    'joinable', h.status = 'open' and h.host_id <> me and now() < h.starts_at + make_interval(mins => h.duration_min)
  );
  if v_role in ('host', 'in') then
    base := base || jsonb_build_object(
      'note', h.note,
      'players', coalesce((
        select jsonb_agg(jsonb_build_object('username', x.username, 'host', x.host) order by x.host desc, x.at)
        from (
          select pr.username, true as host, h.created_at as at from public.profiles pr where pr.id = h.host_id
          union all
          select pr.username, false, p.created_at
          from public.hit_players p join public.profiles pr on pr.id = p.user_id
          where p.hit_id = h.id and p.status = 'in' and not public.is_blocked_between(me, p.user_id)
        ) x
        where x.username is not null
      ), '[]'::jsonb)
    );
  end if;
  return base;
end;
$$;

-- "I'm in". Returns the caller's status ('in'). Refuses the host, a full, cancelled or
-- finished hit, and anyone blocked with the host or a player already in.
create function public.join_hit(p_code text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.require_social();
  h public.hits;
  taken int;
begin
  select * into h from public.hits where id = (public.hit_by_code(p_code)).id for update;
  if h.id is null or public.hit_preview_json(h) is null or public.is_blocked_between(me, h.host_id) then
    raise exception 'This link has expired.' using errcode = 'no_data_found';
  end if;
  if h.host_id = me then
    raise exception 'You are hosting this hit.' using errcode = 'invalid_parameter_value';
  end if;
  if h.status <> 'open' then
    raise exception 'This hit was cancelled.' using errcode = 'invalid_parameter_value';
  end if;
  if now() >= h.starts_at + make_interval(mins => h.duration_min) then
    raise exception 'This hit is over.' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me and p.status = 'in') then
    return 'in';
  end if;
  if exists (
    select 1 from public.hit_players p
    where p.hit_id = h.id and p.status = 'in' and public.is_blocked_between(me, p.user_id)
  ) then
    raise exception 'This hit is full.' using errcode = 'invalid_parameter_value';
  end if;
  select count(*) into taken from public.hit_players p where p.hit_id = h.id and p.status = 'in';
  if taken >= h.spots then
    raise exception 'This hit is full.' using errcode = 'invalid_parameter_value';
  end if;

  begin
    perform public.bump_rate('join_hit', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'Too many tries. Wait a little and try again.' using errcode = 'program_limit_exceeded';
  end;

  insert into public.hit_players (hit_id, user_id, status) values (h.id, me, 'in')
    on conflict (hit_id, user_id) do update set status = 'in', updated_at = now();
  return 'in';
end;
$$;

-- "Can't make it": records 'out' (also for someone who never said in, so the app remembers
-- the answer). Not for the host, who cancels instead.
create function public.leave_hit(p_code text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if h.id is null or public.hit_preview_json(h) is null then
    raise exception 'This link has expired.' using errcode = 'no_data_found';
  end if;
  if h.host_id = me then
    raise exception 'You are hosting this hit. Cancel it instead.' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.hit_players (hit_id, user_id, status) values (h.id, me, 'out')
    on conflict (hit_id, user_id) do update set status = 'out', updated_at = now();
  return 'out';
end;
$$;

-- The host calls the hit off. The link keeps working until it expires and says so.
create function public.cancel_hit(p_code text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if h.id is null or h.host_id <> me then
    raise exception 'Only the host can cancel a hit.' using errcode = 'insufficient_privilege';
  end if;
  update public.hits set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now()) where id = h.id;
end;
$$;

-- Hits the caller hosts or is in that have not ended yet, soonest first (Stadium).
create function public.my_hits()
returns table (
  code text, status text, starts_at timestamptz, duration_min integer, court_id uuid, court_name text,
  venue_name text, role text, spots integer, players_in integer
)
language sql stable security definer set search_path = '' as $$
  select h.code, h.status, h.starts_at, h.duration_min::int, c.id, c.name, v.name,
    case when h.host_id = (select auth.uid()) then 'host' else 'in' end,
    h.spots::int,
    (select count(*)::int from public.hit_players p where p.hit_id = h.id and p.status = 'in')
  from public.hits h
  join public.courts c on c.id = h.court_id and public.court_is_public(c)
  left join public.venues v on v.id = h.venue_id
  where h.starts_at + make_interval(mins => h.duration_min::int) > now()
    and (
      h.host_id = (select auth.uid())
      or exists (
        select 1 from public.hit_players p
        where p.hit_id = h.id and p.user_id = (select auth.uid()) and p.status = 'in'
      )
    )
  order by h.starts_at, h.code
  limit 20
$$;

-- "Played with": for one of the caller's own check-ins, the other players of a hit the
-- caller hosted or joined at that court or its venue, when the check-in falls from 30
-- minutes before the start to 4 hours after the end. Usernames only, without anyone
-- blocked with the caller. No points and no other effect.
create function public.played_with(p_checkin_id uuid)
returns table (username text)
language sql stable security definer set search_path = '' as $$
  with k as (
    select ck.checked_in_at, ck.court_id, c.venue_id
    from public.checkins ck join public.courts c on c.id = ck.court_id
    where ck.id = p_checkin_id and ck.user_id = (select auth.uid()) and ck.status in ('verified', 'pending')
  ),
  mine as (
    select h.id, h.host_id
    from public.hits h cross join k
    where h.status = 'open'
      and (h.court_id = k.court_id or (h.venue_id is not null and h.venue_id = k.venue_id))
      and k.checked_in_at >= h.starts_at - interval '30 minutes'
      and k.checked_in_at <= h.starts_at + make_interval(mins => h.duration_min::int) + interval '4 hours'
      and (
        h.host_id = (select auth.uid())
        or exists (
          select 1 from public.hit_players p
          where p.hit_id = h.id and p.user_id = (select auth.uid()) and p.status = 'in'
        )
      )
  ),
  others as (
    select m.host_id as user_id from mine m
    union
    select p.user_id from mine m join public.hit_players p on p.hit_id = m.id and p.status = 'in'
  )
  select pr.username
  from others o join public.profiles pr on pr.id = o.user_id
  where o.user_id <> (select auth.uid()) and pr.username is not null
    and not public.is_blocked_between((select auth.uid()), o.user_id)
  order by pr.username
  limit 10
$$;

revoke all on function public.create_hit(uuid, timestamptz, integer, integer, text, text) from public, anon;
revoke all on function public.hit_view(text) from public, anon;
revoke all on function public.join_hit(text) from public, anon;
revoke all on function public.leave_hit(text) from public, anon;
revoke all on function public.cancel_hit(text) from public, anon;
revoke all on function public.my_hits() from public, anon;
revoke all on function public.played_with(uuid) from public, anon;
grant execute on function public.create_hit(uuid, timestamptz, integer, integer, text, text) to authenticated;
grant execute on function public.hit_view(text) to authenticated;
grant execute on function public.join_hit(text) to authenticated;
grant execute on function public.leave_hit(text) to authenticated;
grant execute on function public.cancel_hit(text) to authenticated;
grant execute on function public.my_hits() to authenticated;
grant execute on function public.played_with(uuid) to authenticated;
-- The one function a signed-out client may call: the web page and the app before sign-in.
revoke all on function public.hit_preview(text) from public;
grant execute on function public.hit_preview(text) to anon, authenticated;

-- Retention ------------------------------------------------------------------------------

-- Hits and their players go 30 days after the start. Daily where pg_cron exists.
create function public.purge_hits() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from public.hits where starts_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.purge_hits() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.purge_hits() to service_role;
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-hits', '27 4 * * *', 'select public.purge_hits()');
  end if;
end $$;
