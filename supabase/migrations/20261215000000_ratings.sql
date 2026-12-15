-- Paume ratings (docs/specs/ratings.md). Data model approved by the founder 2026-12-15.
--
-- A rating is a set of meters (surface, nets, wait, amenities...) given after a verified
-- check-in. Court pages show each meter as an opinion with a count and recency, never
-- as fact, and never an overall star score (Rule 2).
--
-- Rules enforced here:
--   Rule 3: the only write path is rate_court, which needs the caller's own verified
--     check-in from the last 48 hours. One rating per check-in, at most one counted
--     rating per player and court in 7 days, 10 ratings a day per player.
--     Review bombing: more than 5 low ratings at one court in 24 hours from accounts
--     under 14 days old are quarantined and queued for review.
--   Rule 2: businesses never change a rating's status; only moderation does (later).
--   Rule 1: aggregates only. No client can read another player's rating, and the summary
--     gives the latest rating as a day, only once a court has 3 ratings.

-- Read by the rating_burst review item; added here, used only at run time.
alter type public.review_kind add value if not exists 'rating_burst';

create type public.rating_status as enum ('counted', 'quarantined', 'removed');

-- Allowed meter keys and values. Every meter is optional, but a rating has at least one.
create function public.valid_rating_meters(m jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb;
begin
  if m is null or jsonb_typeof(m) <> 'object' or m = '{}'::jsonb then return false; end if;
  for k, v in select * from jsonb_each(m) loop
    if k = 'wait' then
      if jsonb_typeof(v) <> 'string' or v #>> '{}' not in ('walked_on', 'under_15', '15_to_45', 'over_45') then
        return false;
      end if;
    elsif k in ('surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value') then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3, 4, 5) then return false; end if;
    elsif k = 'amenities' then
      if jsonb_typeof(v) <> 'object' or v = '{}'::jsonb then return false; end if;
      if exists (
        select 1 from jsonb_each(v) a
        where a.key not in ('water', 'restrooms', 'benches', 'parking') or jsonb_typeof(a.value) <> 'boolean'
      ) then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create table public.court_ratings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  checkin_id uuid not null unique references public.checkins (id) on delete cascade,
  meters jsonb not null check (public.valid_rating_meters(meters)),
  status public.rating_status not null default 'counted',
  created_at timestamptz not null default now()
);
-- Court summaries read counted ratings of one court, newest first.
create index court_ratings_court_idx on public.court_ratings (court_id, created_at desc) where status = 'counted';
-- The 7 day rule and the player's own list.
create index court_ratings_user_idx on public.court_ratings (user_id, court_id, created_at desc);
-- Burst detection looks at every rating at a court in the last day.
create index court_ratings_burst_idx on public.court_ratings (court_id, created_at desc);

alter table public.court_ratings enable row level security;
revoke all on public.court_ratings from anon, authenticated;
-- Players can see their own ratings, without the moderation status.
create policy court_ratings_own_read on public.court_ratings
  for select to authenticated using (user_id = (select auth.uid()));
grant select (id, user_id, court_id, checkin_id, meters, created_at) on public.court_ratings to authenticated;

revoke all on function public.valid_rating_meters(jsonb) from public, anon, authenticated;

-- Writing ------------------------------------------------------------------------------

create function public.rate_court(p_checkin_id uuid, p_meters jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  m jsonb := p_meters;
  scales numeric[];
  low boolean;
  newcomer boolean;
  burst int;
  rid uuid;
begin
  if me is null then raise exception 'Sign in to rate courts.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot rate courts right now.' using errcode = 'insufficient_privilege';
  end if;

  select * into ci from public.checkins where id = p_checkin_id and user_id = me;
  if ci.id is null then
    raise exception 'Rate a court from one of your own check-ins.' using errcode = 'invalid_parameter_value';
  end if;
  if ci.status <> 'verified' then
    raise exception 'Ratings open once your check-in is verified.' using errcode = 'invalid_parameter_value';
  end if;
  if ci.checked_in_at < now() - interval '48 hours' then
    raise exception 'Ratings close 48 hours after you play.' using errcode = 'invalid_parameter_value';
  end if;
  select * into c from public.courts where id = ci.court_id;
  if c.id is null or not public.court_is_public(c) then
    raise exception 'This court cannot be rated.' using errcode = 'invalid_parameter_value';
  end if;
  if not public.valid_rating_meters(m) then
    raise exception 'Those ratings are not valid.' using errcode = 'invalid_parameter_value';
  end if;

  -- Drop meters that do not apply to this court (the app does not ask them).
  if c.lit is not true then m := m - 'lighting'; end if;
  if c.indoor is true then m := m - 'wind' - 'shade'; end if;
  if c.access not in ('permit', 'pay_and_play', 'members') then m := m - 'booking' - 'value'; end if;
  if m = '{}'::jsonb then
    raise exception 'Nothing to save for this court.' using errcode = 'invalid_parameter_value';
  end if;

  if exists (select 1 from public.court_ratings r where r.checkin_id = ci.id) then
    raise exception 'You already rated this session.' using errcode = 'unique_violation';
  end if;
  if exists (
    select 1 from public.court_ratings r
    where r.user_id = me and r.court_id = c.id and r.status = 'counted' and r.created_at > now() - interval '7 days'
  ) then
    raise exception 'You rated this court in the last 7 days.' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('rate_court', null, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most ratings for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;

  -- Review-bomb check: a low rating (scale meters average 2 or less) from a new account.
  select array_agg((m ->> k)::numeric) into scales
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value']) k
    where m ? k;
  low := scales is not null and (select avg(x) from unnest(scales) x) <= 2;
  newcomer := (select u.created_at > now() - interval '14 days' from auth.users u where u.id = me);

  insert into public.court_ratings (user_id, court_id, checkin_id, meters)
    values (me, c.id, ci.id, m) returning id into rid;

  if low and newcomer then
    select count(*) into burst
      from public.court_ratings r join auth.users u on u.id = r.user_id
      where r.court_id = c.id and r.created_at > now() - interval '24 hours' and r.status <> 'removed'
        and u.created_at > now() - interval '14 days'
        and (select avg((r.meters ->> k)::numeric)
               from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value']) k
               where r.meters ? k) <= 2;
    if burst > 5 then
      update public.court_ratings r set status = 'quarantined'
        from auth.users u
        where u.id = r.user_id and r.court_id = c.id and r.status = 'counted'
          and r.created_at > now() - interval '24 hours' and u.created_at > now() - interval '14 days'
          and (select avg((r.meters ->> k)::numeric)
                 from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value']) k
                 where r.meters ? k) <= 2;
      if not exists (
        select 1 from public.review_queue q
        where q.kind = 'rating_burst' and q.court_id = c.id and q.status = 'open'
      ) then
        insert into public.review_queue (kind, court_id, payload)
          values ('rating_burst', c.id, jsonb_build_object('low_ratings_24h', burst));
      else
        update public.review_queue q set payload = jsonb_build_object('low_ratings_24h', burst)
          where q.kind = 'rating_burst' and q.court_id = c.id and q.status = 'open';
      end if;
    end if;
  end if;
  return rid;
end;
$$;

-- Reading ------------------------------------------------------------------------------

-- Everything a court page shows about opinions, in one call. Means and counts from
-- counted ratings in the last 12 months; a meter appears only with 3 ratings or more.
-- Signed-out visitors may call it: it returns aggregates of public courts only.
create function public.court_summary(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  rows as (
    select r.meters, r.created_at from public.court_ratings r join court on court.id = r.court_id
    where r.status = 'counted' and r.created_at > now() - interval '12 months'
  ),
  meter as (
    select k.k, k.ord, round(avg((r.meters ->> k.k)::numeric), 1) as mean, count(*) as n
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value'])
      with ordinality k(k, ord)
    join rows r on r.meters ? k.k
    group by k.k, k.ord
    having count(*) >= 3
  ),
  wait as (
    select r.meters ->> 'wait' as w, count(*) as n from rows r where r.meters ? 'wait' group by 1
  ),
  amenity as (
    select a.key, count(*) filter (where a.value = 'true'::jsonb) as yes, count(*) as n
    from rows r cross join lateral jsonb_each(r.meters -> 'amenities') a
    where r.meters ? 'amenities'
    group by a.key
    having count(*) >= 3
  )
  select jsonb_build_object(
    'ratings', (select count(*) from rows),
    'last_rated_on', (
      select (max(created_at) at time zone 'America/New_York')::date from rows having count(*) >= 3
    ),
    'meters', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'mean', mean, 'n', n) order by ord) from meter), '[]'::jsonb
    ),
    'wait', (
      select jsonb_object_agg(w, n) || jsonb_build_object('n', sum(n)) from wait having sum(n) >= 3
    ),
    'amenities', coalesce(
      (select jsonb_object_agg(key, jsonb_build_object('yes', yes, 'n', n)) from amenity), '{}'::jsonb
    )
  )
  where exists (select 1 from court)
$$;

revoke all on function public.rate_court(uuid, jsonb) from public, anon;
grant execute on function public.rate_court(uuid, jsonb) to authenticated;
revoke all on function public.court_summary(uuid) from public;
grant execute on function public.court_summary(uuid) to anon, authenticated;
