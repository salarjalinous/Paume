-- Ratings v2 and venue-aware points (docs/specs/ratings.md, checkin.md).
--
-- Founder decision 2026-12-16: "The rating questions can change where applicable like for a
-- paid vs non paid or whatever makes sense." That is the OK for this ratings data model change:
--   new meters      air, temperature (bubbles), lead_time (paid courts), paid (members clubs),
--                   surface_played (venues with more than one surface)
--   court_ratings.surface_court_id  the court row the surface meter is about
--
-- Questions by venue type and access (the matrix is in docs/specs/ratings.md section 2):
--   kind     outdoor (indoor is not true), indoor (indoor, year round), bubble (indoor, seasonal)
--   access   free (public, school, unknown), permit, pay_and_play, members
-- rating_meters_allowed is the single server rule; rate_court drops what it does not allow and
-- the app mirrors it (app/src/lib/ratings/meters.ts) so it asks only those questions.
--
-- Rules enforced here:
--   Rule 3: rate_court keeps every gate from score_integrity (own verified check-in, 48 hours,
--     opening hours, one per check-in, one per player per court per 7 days, 10 a day, burst
--     holds). A surface answer can move only to a public row of the same venue.
--   Rule 2: every new aggregate needs 3 answers (meters, lead time, per-surface means), and
--     venue_summary carries the "new" flag for 10 to 24 players like court_summary.
--   Rule 1: my_court_rating and rating_form return only the caller's own rows. Another
--     player's rating is never readable.
--   Rule 4: award_checkin_points still awards nothing at a court that does not score; now the
--     +25 bonus, the 12 hour cooldown and the 2 a day cap count a venue once.

-- Meters -------------------------------------------------------------------------------

-- Allowed meter keys and values. Every meter is optional, but a rating has at least one.
-- A superset of 20261215000000_ratings.sql, so every stored rating still passes the check.
create or replace function public.valid_rating_meters(m jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb;
begin
  if m is null or jsonb_typeof(m) <> 'object' or m = '{}'::jsonb then return false; end if;
  for k, v in select * from jsonb_each(m) loop
    if k = 'wait' then
      if jsonb_typeof(v) <> 'string' or v #>> '{}' not in ('walked_on', 'under_15', '15_to_45', 'over_45') then
        return false;
      end if;
    elsif k = 'lead_time' then
      if jsonb_typeof(v) <> 'string'
        or v #>> '{}' not in ('walked_on', 'same_day', '1_2_days', '3_7_days', 'over_week') then
        return false;
      end if;
    elsif k = 'surface_played' then
      if jsonb_typeof(v) <> 'string'
        or v #>> '{}' not in ('hard', 'clay', 'green_clay', 'grass', 'artificial_grass', 'carpet', 'other') then
        return false;
      end if;
    elsif k = 'paid' then
      if jsonb_typeof(v) <> 'boolean' then return false; end if;
    elsif k in ('surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value') then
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

-- Low rating: the scale meters average 2 or less (now with the bubble meters).
create or replace function public.rating_is_low(m jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce((
    select avg((m ->> k)::numeric) <= 2
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value']) k
    where m ? k
  ), false)
$$;

-- What kind of row a court is, as players say it. Same rule as rowKind in
-- app/src/lib/venues/venues.ts: a seasonal indoor row is a bubble.
create function public.court_kind(c public.courts) returns text
language sql immutable set search_path = '' as $$
  select case
    when c.indoor is true and c.season_open_md is not null then 'bubble'
    when c.indoor is true then 'indoor'
    else 'outdoor'
  end
$$;

-- The meters a rating at this court may carry (docs/specs/ratings.md section 2).
-- p_paid is the player's answer to "Did you pay for court time?", asked only at members clubs.
--   wait          first come courts: free, school, unknown access, and permit courts
--   surface, nets_lines, cleanliness, amenities   everywhere
--   lighting      lit courts (the app asks it only after local sunset)
--   wind, shade   outdoors only
--   air, temperature   bubbles only
--   booking, value, lead_time   paid courts: permit, pay and play, members when paid
--   paid          members clubs only
-- surface_played is allowed separately, by rating_surface_choices.
create function public.rating_meters_allowed(c public.courts, p_paid boolean) returns text[]
language sql immutable set search_path = '' as $$
  select array_remove(array[
    case when c.access in ('public', 'school', 'unknown', 'permit') then 'wait' end,
    'surface', 'nets_lines', 'cleanliness', 'amenities',
    case when c.lit is true then 'lighting' end,
    case when public.court_kind(c) = 'outdoor' then 'wind' end,
    case when public.court_kind(c) = 'outdoor' then 'shade' end,
    case when public.court_kind(c) = 'bubble' then 'air' end,
    case when public.court_kind(c) = 'bubble' then 'temperature' end,
    case when c.access in ('permit', 'pay_and_play') or (c.access = 'members' and p_paid is true) then 'booking' end,
    case when c.access in ('permit', 'pay_and_play') or (c.access = 'members' and p_paid is true) then 'value' end,
    case when c.access in ('permit', 'pay_and_play') or (c.access = 'members' and p_paid is true) then 'lead_time' end,
    case when c.access = 'members' then 'paid' end
  ], null)
$$;

-- The surfaces a player can say they played at this court's venue: every known surface of
-- the venue's public rows (or of the court alone, without a venue), in enum order. The app
-- asks "Which surface did you play?" only when there are 2 or more.
create function public.rating_surface_choices(c public.courts) returns text[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(s::text order by s), '{}')
  from (
    select distinct s
    from public.courts x cross join lateral unnest(x.surfaces) s
    where (x.id = c.id or (c.venue_id is not null and x.venue_id = c.venue_id))
      and public.court_is_public(x) and s <> 'unknown'
  ) d
$$;

alter table public.court_ratings
  -- The row the surface meter is about, when the player said which surface they played at a
  -- venue with more than one. Null means the rating's own court.
  add column surface_court_id uuid references public.courts (id) on delete set null;
comment on column public.court_ratings.surface_court_id is
  'Court row the surface meter is attributed to (surface_played at a multi-surface venue); null = court_id. docs/specs/ratings.md';
-- Summaries read the surface answers attributed to a row from its siblings.
create index court_ratings_surface_court_idx on public.court_ratings (surface_court_id, created_at desc)
  where status = 'counted' and surface_court_id is not null;
-- Players read their own attribution with their own ratings.
grant select (surface_court_id) on public.court_ratings to authenticated;

revoke all on function public.court_kind(public.courts) from public, anon, authenticated;
revoke all on function public.rating_meters_allowed(public.courts, boolean) from public, anon, authenticated;
revoke all on function public.rating_surface_choices(public.courts) from public, anon, authenticated;

-- Writing ------------------------------------------------------------------------------

-- Same gates as 20261224200000_score_integrity.sql. New: the allowed meters come from
-- rating_meters_allowed (by kind, access and the members "paid" answer), and a surface_played
-- answer attributes the surface meter to the venue row with that surface.
create or replace function public.rate_court(p_checkin_id uuid, p_meters jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  m jsonb := p_meters;
  allowed text[];
  played text;
  surface_row uuid;
  rid uuid;
begin
  if me is null then raise exception 'Sign in to rate courts.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot rate courts right now.' using errcode = 'insufficient_privilege';
  end if;
  -- One rating at a time per player, so the 7 day rule cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended('rate_court:' || me::text, 0));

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
  -- Rule 4: a check-in outside opening hours earns nothing, a rating included.
  if 'outside_hours' = any (ci.reasons) or not public.court_open_at(c.hours, ci.checked_in_at) then
    raise exception 'Ratings need a check-in during the venue''s opening hours.' using errcode = 'invalid_parameter_value';
  end if;
  if not public.valid_rating_meters(m) then
    raise exception 'Those ratings are not valid.' using errcode = 'invalid_parameter_value';
  end if;

  -- Drop meters that do not apply to this court (the app does not ask them).
  allowed := public.rating_meters_allowed(c, (m -> 'paid') = 'true'::jsonb);
  m := (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
        from jsonb_each(m) e where e.key = any (allowed) or e.key = 'surface_played');

  -- Which surface: only at a venue with 2 surfaces or more, only one of them. The surface
  -- meter then counts for the row with that surface: this court when it has it, else the
  -- venue's public row that has it (open today first, then nearest).
  played := m ->> 'surface_played';
  if played is not null then
    if cardinality(public.rating_surface_choices(c)) < 2 then
      m := m - 'surface_played';
    elsif not (played = any (public.rating_surface_choices(c))) then
      raise exception 'That surface is not played here.' using errcode = 'invalid_parameter_value';
    elsif played = any (c.surfaces::text[]) then
      surface_row := c.id;
    else
      select x.id into surface_row
        from public.courts x
        where x.venue_id = c.venue_id and x.id <> c.id and public.court_is_public(x)
          and played = any (x.surfaces::text[])
        order by public.court_scores_points(x, (now() at time zone 'America/New_York')::date) desc,
          extensions.st_distance(x.location, c.location), x.id
        limit 1;
    end if;
  end if;

  -- "Paid" alone or "which surface" alone says nothing about the court.
  if m - 'paid' - 'surface_played' = '{}'::jsonb then
    raise exception 'Nothing to save for this court.' using errcode = 'invalid_parameter_value';
  end if;

  if exists (select 1 from public.court_ratings r where r.checkin_id = ci.id) then
    raise exception 'You already rated this session.' using errcode = 'unique_violation';
  end if;
  -- Any status: a quarantined or removed rating still uses the player's week at this court.
  if exists (
    select 1 from public.court_ratings r
    where r.user_id = me and r.court_id = c.id and r.created_at > now() - interval '7 days'
  ) then
    raise exception 'You rated this court in the last 7 days.' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('rate_court', null, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most ratings for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;

  insert into public.court_ratings (user_id, court_id, checkin_id, meters, surface_court_id)
    values (me, c.id, ci.id, m, surface_row) returning id into rid;
  perform public.hold_rating_bursts(c.id);
  return rid;
end;
$$;

revoke all on function public.rate_court(uuid, jsonb) from public, anon;
grant execute on function public.rate_court(uuid, jsonb) to authenticated;

-- What the rate screen asks for one of the caller's own check-ins: the court's kind, access
-- and lights (the app turns these into questions with the same matrix), and the surfaces to
-- choose from at a multi-surface venue. Null for anyone else's check-in or a hidden court.
create function public.rating_form(p_checkin_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'court_id', c.id,
    'kind', public.court_kind(c),
    'access', c.access,
    'lit', c.lit,
    'surfaces', case when cardinality(public.rating_surface_choices(c)) >= 2
      then to_jsonb(public.rating_surface_choices(c)) else '[]'::jsonb end
  )
  from public.checkins ck join public.courts c on c.id = ck.court_id
  where ck.id = p_checkin_id and ck.user_id = auth.uid() and public.court_is_public(c)
$$;
revoke all on function public.rating_form(uuid) from public, anon;
grant execute on function public.rating_form(uuid) to authenticated;

-- Reading ------------------------------------------------------------------------------

-- What players say about a set of court rows (one court, or a venue's rows): counted ratings
-- in the last 12 months. Each meter from 3 answers; the latest rating day once there are 3;
-- wait and lead time counts from 3 answers; per-surface means (surface_played) from 3.
-- The surface meter counts where it is attributed (surface_court_id, else the rating's court).
-- Internal: takes any ids, so only the summary functions below call it.
create function public.ratings_aggregate(p_court_ids uuid[]) returns jsonb
language sql stable set search_path = '' as $$
  with rows as (
    select r.meters, r.created_at from public.court_ratings r
    where r.court_id = any (p_court_ids) and r.status = 'counted' and r.created_at > now() - interval '12 months'
  ),
  surf as (
    select (r.meters ->> 'surface')::numeric as v, r.meters ->> 'surface_played' as played
    from public.court_ratings r
    where r.court_id = any (p_court_ids) and r.surface_court_id is null
      and r.status = 'counted' and r.created_at > now() - interval '12 months' and r.meters ? 'surface'
    union all
    select (r.meters ->> 'surface')::numeric, r.meters ->> 'surface_played'
    from public.court_ratings r
    where r.surface_court_id = any (p_court_ids)
      and r.status = 'counted' and r.created_at > now() - interval '12 months' and r.meters ? 'surface'
  ),
  vals as (
    select k.k, (r.meters ->> k.k)::numeric as v
    from rows r cross join unnest(array['nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value']) k(k)
    where r.meters ? k.k
    union all
    select 'surface', s.v from surf s
  ),
  meter as (
    select k.k, k.ord, round(avg(v.v), 1) as mean, count(*) as n
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value'])
      with ordinality k(k, ord)
    join vals v on v.k = k.k
    group by k.k, k.ord
    having count(*) >= 3
  ),
  by_surface as (
    select s.played, round(avg(s.v), 1) as mean, count(*) as n
    from surf s where s.played is not null
    group by s.played
    having count(*) >= 3
  ),
  wait as (
    select r.meters ->> 'wait' as w, count(*) as n from rows r where r.meters ? 'wait' group by 1
  ),
  lead as (
    select r.meters ->> 'lead_time' as l, count(*) as n from rows r where r.meters ? 'lead_time' group by 1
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
    'surfaces', coalesce(
      (select jsonb_agg(jsonb_build_object('surface', played, 'mean', mean, 'n', n) order by n desc, played) from by_surface),
      '[]'::jsonb
    ),
    'wait', (
      select jsonb_object_agg(w, n) || jsonb_build_object('n', sum(n)) from wait having sum(n) >= 3
    ),
    'lead_time', (
      select jsonb_object_agg(l, n) || jsonb_build_object('n', sum(n)) from lead having sum(n) >= 3
    ),
    'amenities', coalesce(
      (select jsonb_object_agg(key, jsonb_build_object('yes', yes, 'n', n)) from amenity), '{}'::jsonb
    )
  )
$$;
revoke all on function public.ratings_aggregate(uuid[]) from public, anon, authenticated;

-- Court summary: the same keys as 20261224200000_score_integrity.sql plus surfaces and
-- lead_time, from ratings_aggregate (so surface answers attributed here count here).
create or replace function public.court_summary(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  score as (
    select s.score, s.players from public.court_scores s join court on court.id = s.court_id
  )
  select public.ratings_aggregate(array[p_court_id]) || jsonb_build_object(
    'score', (select score from score where players >= 10),
    'score_players', coalesce((select players from score), 0),
    'score_new', coalesce((select players between 10 and 24 from score), false),
    'your_rank', (
      select cr.position from public.court_rankings cr join court on court.id = cr.court_id
      where cr.user_id = auth.uid()
    )
  )
  where exists (select 1 from court)
$$;
revoke all on function public.court_summary(uuid) from public;
grant execute on function public.court_summary(uuid) to anon, authenticated;

-- Venue summary: every visible row's ratings together (20261224100000_venues.sql), now with
-- surfaces, lead_time and score_new: the score of the row with the most ranking players,
-- shown from 10 players and flagged new under 25, the same thresholds as court_summary.
create or replace function public.venue_summary(p_venue_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id from public.courts c where c.venue_id = p_venue_id and public.court_is_public(c)
  ),
  score as (
    select s.score, s.players from public.court_scores s join court on court.id = s.court_id
    order by s.players desc, s.score desc
    limit 1
  )
  select public.ratings_aggregate((select array_agg(id) from court)) || jsonb_build_object(
    'score', (select score from score where players >= 10),
    'score_players', coalesce((select players from score), 0),
    'score_new', coalesce((select players between 10 and 24 from score), false),
    'your_rank', (
      select min(cr.position) from public.court_rankings cr join court on court.id = cr.court_id
      where cr.user_id = auth.uid()
    ),
    'courts', (select count(*) from court)
  )
  where exists (select 1 from court)
$$;
revoke all on function public.venue_summary(uuid) from public;
grant execute on function public.venue_summary(uuid) to anon, authenticated;

-- The caller's own side of a court page, over the court and its venue's public rows:
--   rating         the caller's latest rating there (meters, day, court), private to them
--   rate           a check-in they can rate now: verified, at most 48 hours old, inside opening
--                  hours, not rated, and no rating at that court in 7 days (rate_court's gates)
--   rank_court_id  a court there with their verified check-in (this one first), to rank
-- Null signed out or for a hidden court. Never another player's rows (Rule 1).
create function public.my_court_rating(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (
    select auth.uid() as id
  ),
  court as (
    select c.id, c.venue_id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  place as (
    select x.id, x.hours from public.courts x join court on x.id = court.id or (court.venue_id is not null and x.venue_id = court.venue_id)
    where public.court_is_public(x)
  ),
  mine as (
    select r.court_id, r.meters, r.created_at from public.court_ratings r join place on place.id = r.court_id
    where r.user_id = (select id from me)
    order by r.created_at desc, r.id
    limit 1
  ),
  rate as (
    select ck.id, ck.court_id, ck.checked_in_at
    from public.checkins ck join place on place.id = ck.court_id
    where ck.user_id = (select id from me) and ck.status = 'verified'
      and ck.checked_in_at >= now() - interval '48 hours'
      and not ('outside_hours' = any (ck.reasons)) and public.court_open_at(place.hours, ck.checked_in_at)
      and not exists (select 1 from public.court_ratings r where r.checkin_id = ck.id)
      and not exists (
        select 1 from public.court_ratings r
        where r.user_id = ck.user_id and r.court_id = ck.court_id and r.created_at > now() - interval '7 days'
      )
      and not exists (select 1 from public.profiles p where p.id = ck.user_id and p.suspended_at is not null)
    order by ck.checked_in_at desc, ck.id
    limit 1
  ),
  rank as (
    select ck.court_id from public.checkins ck join place on place.id = ck.court_id
    where ck.user_id = (select id from me) and ck.status = 'verified'
    order by (ck.court_id = p_court_id) desc, ck.checked_in_at desc, ck.id
    limit 1
  )
  select jsonb_build_object(
    'rating', (
      select jsonb_build_object(
        'court_id', court_id, 'meters', meters, 'rated_on', (created_at at time zone 'America/New_York')::date
      ) from mine
    ),
    'rate', (select jsonb_build_object('checkin_id', id, 'court_id', court_id, 'checked_in_at', checked_in_at) from rate),
    'rank_court_id', (select court_id from rank)
  )
  where (select id from me) is not null and exists (select 1 from court)
$$;
revoke all on function public.my_court_rating(uuid) from public, anon;
grant execute on function public.my_court_rating(uuid) to authenticated;

-- Points -------------------------------------------------------------------------------

-- Points for one check-in that has just become verified, as in
-- 20261224200000_score_integrity.sql, now counting a venue once (a Parks site and the bubble
-- over it are one place, docs/specs/courts-catalog.md section 5):
--   played    10  first scoring check-in at a venue in 12 hours; at most 2 venues score a day
--   new_court 25  first verified check-in ever at any row of the venue, same conditions
-- A court without a venue is its own venue. Reason codes, in this order:
--   court_not_scoring  court_scores_points is false (private, closed, out of season...)
--   outside_hours      checked in outside the court's opening hours
--   points_cooldown    a scoring check-in at this venue within 12 hours
--   daily_court_cap    two venues already scored that day
-- Caller holds the per-user advisory lock.
create or replace function public.award_checkin_points(p_checkin_id uuid)
returns table (points integer, new_court boolean, reason text)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  k record;
  c public.courts;
  v_place uuid[];
  v_venues_today integer;
  v_points integer := 0;
  v_new boolean := false;
  v_reason text;
begin
  select ck.id, ck.user_id, ck.court_id, ck.played_on, ck.checked_in_at into k
    from public.checkins ck where ck.id = p_checkin_id and ck.status = 'verified';
  if not found or k.court_id is null then
    return query select 0, false, null::text;
    return;
  end if;
  select * into c from public.courts where id = k.court_id;
  -- Every row of the venue, whatever its status: a visit is a visit to the place.
  v_place := case
    when c.venue_id is null then array[c.id]
    else (select array_agg(x.id) from public.courts x where x.venue_id = c.venue_id)
  end;

  if not public.court_scores_points(c, k.played_on) then
    v_reason := 'court_not_scoring';
  elsif not public.court_open_at(c.hours, k.checked_in_at) then
    v_reason := 'outside_hours';
  elsif exists (
    select 1 from public.points_ledger pl join public.checkins x on x.id = pl.checkin_id
    where pl.user_id = k.user_id and pl.rule = 'played' and x.court_id = any (v_place) and x.id <> k.id
      and x.checked_in_at > k.checked_in_at - interval '12 hours'
      and x.checked_in_at < k.checked_in_at + interval '12 hours'
  ) then
    v_reason := 'points_cooldown';
  else
    select count(distinct coalesce(xc.venue_id, xc.id))::int into v_venues_today
      from public.points_ledger pl
      join public.checkins x on x.id = pl.checkin_id
      join public.courts xc on xc.id = x.court_id
      where pl.user_id = k.user_id and pl.rule = 'played' and x.played_on = k.played_on;
    if v_venues_today >= 2 then v_reason := 'daily_court_cap'; end if;
  end if;

  if v_reason is not null then
    update public.checkins set reasons = array_append(reasons, v_reason)
      where id = k.id and not (v_reason = any (reasons));
    return query select 0, false, v_reason;
    return;
  end if;

  insert into public.points_ledger (user_id, checkin_id, rule, points) values (k.user_id, k.id, 'played', 10);
  v_points := 10;
  if not exists (
    select 1 from public.checkins x
    where x.user_id = k.user_id and x.court_id = any (v_place) and x.status = 'verified' and x.id <> k.id
  ) then
    insert into public.points_ledger (user_id, checkin_id, rule, points) values (k.user_id, k.id, 'new_court', 25);
    v_points := v_points + 25;
    v_new := true;
  end if;
  return query select v_points, v_new, null::text;
end;
$$;

revoke all on function public.award_checkin_points(uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.award_checkin_points(uuid) to service_role;
  end if;
end $$;
