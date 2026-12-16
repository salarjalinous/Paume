-- Score integrity (docs/specs/checkin.md, ratings.md, ranking.md). Closes the gaming holes
-- found in the 2026-12-16 blind test: the midnight double, check-ins outside opening
-- hours, implausible travel between courts, repeat ratings after a quarantine, rating
-- bursts at quiet courts, and small groups pushing a court into the citywide list.
--
-- Data model additions approved by the founder on 2026-12-16 ("lean on adding"):
--   courts.hours              weekly opening hours, nullable (null = unknown, no check)
--   court_ratings.hold_reason why a rating is held out of the public score
--   court_ratings.reviewed_at when a reviewer released or removed a held rating
--
-- Rules enforced here:
--   Rule 4: no points for a check-in outside a court's opening hours (outside_hours), and
--     such a check-in cannot rate. No second scoring check-in at the same court within
--     12 hours (points_cooldown). Every zero has a reason code on the check-in.
--   Rule 3: a verified check-in that implies more than 80 km/h from another of the
--     player's check-ins goes to pending for review (fast_travel). The precise fix is read
--     only inside record_checkin, under the same 30 day retention, and never returned.
--     One rating per player per court per 7 days, whatever its status. Bursts are held
--     out of the public score (quarantined, never deleted) until a reviewer decides.
--   Rule 2: the citywide list needs 25 players; 10 to 24 players show a score flagged new.

-- Opening hours -----------------------------------------------------------------------

-- "HH:MM" to minutes after midnight, 00:00 to 24:00. Null for anything else.
create function public.hhmm_minutes(p text) returns integer
language sql immutable set search_path = '' as $$
  select case
    when p = '24:00' then 1440
    when p ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then split_part(p, ':', 1)::int * 60 + split_part(p, ':', 2)::int
  end
$$;

-- Weekly hours in New York local time:
--   {"mon": [["07:00", "23:00"]], "sat": [["08:00", "12:00"], ["13:00", "24:00"]], ...}
-- Keys mon to sun; a missing day or [] is closed that day; at most 4 intervals a day, each
-- open before close. A venue open past midnight lists the rest on the next day.
create function public.court_hours_valid(h jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; iv jsonb; o int; c int;
begin
  if h is null then return true; end if;
  if jsonb_typeof(h) <> 'object' or h = '{}'::jsonb then return false; end if;
  for k, v in select * from jsonb_each(h) loop
    if k not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') then return false; end if;
    if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 4 then return false; end if;
    for iv in select * from jsonb_array_elements(v) loop
      if jsonb_typeof(iv) <> 'array' or jsonb_array_length(iv) <> 2
        or jsonb_typeof(iv -> 0) <> 'string' or jsonb_typeof(iv -> 1) <> 'string' then
        return false;
      end if;
      o := public.hhmm_minutes(iv ->> 0);
      c := public.hhmm_minutes(iv ->> 1);
      if o is null or c is null or o >= c then return false; end if;
    end loop;
  end loop;
  return true;
end;
$$;

alter table public.courts
  add column hours jsonb,
  add constraint courts_hours_valid check (public.court_hours_valid(hours));
comment on column public.courts.hours is
  'Weekly opening hours, New York time, {"mon": [["07:00","23:00"]], ...}; null = unknown. docs/specs/checkin.md';
-- Opening hours are public venue facts, like the access note.
grant select (hours) on public.courts to anon, authenticated;

-- Whether a court is open at a moment. Null hours means unknown, so open. Play often ends
-- right at closing and the check-in follows, so the 30 minutes after a close still count.
create function public.court_open_at(p_hours jsonb, p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  with t as (
    select
      (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from lt)::int] as today,
      (array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[extract(isodow from lt)::int] as yesterday,
      extract(hour from lt) * 60 + extract(minute from lt) + extract(second from lt) / 60 as m
    from (select p_at at time zone 'America/New_York' as lt) x
  )
  select p_hours is null
    or exists (
      select 1 from t cross join lateral jsonb_array_elements(coalesce(p_hours -> t.today, '[]'::jsonb)) iv
      where t.m >= public.hhmm_minutes(iv ->> 0) and t.m < public.hhmm_minutes(iv ->> 1) + 30
    )
    or exists (
      select 1 from t cross join lateral jsonb_array_elements(coalesce(p_hours -> t.yesterday, '[]'::jsonb)) iv
      where public.hhmm_minutes(iv ->> 1) + 30 > 1440 and t.m < public.hhmm_minutes(iv ->> 1) + 30 - 1440
    )
$$;

revoke all on function public.hhmm_minutes(text) from public, anon, authenticated;
revoke all on function public.court_hours_valid(jsonb) from public, anon, authenticated;
revoke all on function public.court_open_at(jsonb, timestamptz) from public, anon, authenticated;
-- The seed (service role) writes courts, so it runs the hours check constraint.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.hhmm_minutes(text), public.court_hours_valid(jsonb) to service_role;
  end if;
end $$;

-- Points ------------------------------------------------------------------------------

-- Points for one check-in that has just become verified (docs/specs/checkin.md section 5):
--   played    10  first scoring check-in at a court on a day; at most 2 courts score a day
--   new_court 25  first verified check-in ever at that court (exploring), same conditions
-- A zero carries one reason, also appended to checkins.reasons, checked in this order:
--   court_not_scoring  court_scores_points is false (private, closed, out of season...)
--   outside_hours      checked in outside the court's opening hours
--   points_cooldown    a scoring check-in at this court within 12 hours (the midnight double)
--   daily_court_cap    two courts already scored that day
-- Caller holds the per-user advisory lock.
drop function public.award_checkin_points(uuid);
create function public.award_checkin_points(p_checkin_id uuid)
returns table (points integer, new_court boolean, reason text)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  k record;
  c public.courts;
  v_courts_today integer;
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
  if not public.court_scores_points(c, k.played_on) then
    v_reason := 'court_not_scoring';
  elsif not public.court_open_at(c.hours, k.checked_in_at) then
    v_reason := 'outside_hours';
  elsif exists (
    select 1 from public.points_ledger pl join public.checkins x on x.id = pl.checkin_id
    where pl.user_id = k.user_id and pl.rule = 'played' and x.court_id = k.court_id and x.id <> k.id
      and x.checked_in_at > k.checked_in_at - interval '12 hours'
      and x.checked_in_at < k.checked_in_at + interval '12 hours'
  ) then
    v_reason := 'points_cooldown';
  else
    select count(distinct x.court_id)::int into v_courts_today
      from public.points_ledger pl join public.checkins x on x.id = pl.checkin_id
      where pl.user_id = k.user_id and pl.rule = 'played' and x.played_on = k.played_on;
    if v_courts_today >= 2 then v_reason := 'daily_court_cap'; end if;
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
    where x.user_id = k.user_id and x.court_id = k.court_id and x.status = 'verified' and x.id <> k.id
  ) then
    insert into public.points_ledger (user_id, checkin_id, rule, points) values (k.user_id, k.id, 'new_court', 25);
    v_points := v_points + 25;
    v_new := true;
  end if;
  return query select v_points, v_new, null::text;
end;
$$;

-- Travel check: the fastest speed implied between a fix and any of the player's verified or
-- pending check-ins within 6 hours either side, counting only moves over 1 km (below that,
-- fix noise and neighboring courts dominate). Checking every neighbor in the window is at
-- least as strict as checking the consecutive ones (triangle inequality). Null when none.
-- Reads checkin_location, so it is service role only and returns a speed, never a place.
create function public.checkin_travel_kmh(
  p_user_id uuid, p_checked_in_at timestamptz, p_lat double precision, p_lng double precision
) returns double precision
language sql stable security definer set search_path = '' as $$
  select max(case when d.s < 1 then 'Infinity'::float8 else d.m / d.s * 3.6 end)
  from (
    select
      extensions.st_distance(
        l.location, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography
      ) as m,
      abs(extract(epoch from x.checked_in_at - p_checked_in_at))::float8 as s
    from public.checkins x join public.checkin_location l on l.checkin_id = x.id
    where x.user_id = p_user_id and x.status in ('verified', 'pending')
      and x.checked_in_at > p_checked_in_at - interval '6 hours'
      and x.checked_in_at < p_checked_in_at + interval '6 hours'
  ) d
  where d.m > 1000
$$;

-- Writes a scored check-in, its precise fix, points, and any review item in one
-- transaction. A second live check-in at the same court on the same day returns the
-- first one with repeat = true and writes nothing. Returns the final status and reasons
-- (the database may lower verified to pending) and, for a verified check-in with no
-- points, the reason code.
drop function public.record_checkin(
  uuid, uuid, uuid, timestamptz, public.checkin_status, real, text[], jsonb, double precision, double precision, real
);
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
  checkin_id uuid, played_on date, points integer, repeat boolean, status public.checkin_status,
  new_court boolean, reasons text[], points_reason text
)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_on date := (p_checked_in_at at time zone 'America/New_York')::date;
  v_existing public.checkins;
  v_points int := 0;
  v_new boolean := false;
  v_reason text;
  v_kmh double precision;
  c public.courts;
begin
  -- One check-in at a time per user, so points, the hourly cap and the travel check cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  p_reasons := coalesce(p_reasons, '{}');

  if p_status <> 'rejected' and (
    select count(*) from public.checkins x where x.user_id = p_user_id and x.received_at > now() - interval '1 hour'
  ) >= 12 then
    p_status := 'rejected';
    p_reasons := array['rate_limited'];
  end if;

  if p_court_id is null and p_status <> 'rejected' then
    p_status := 'rejected';
    p_reasons := array_append(p_reasons, 'no_court');
  end if;

  if p_status <> 'rejected' then
    select * into v_existing from public.checkins x
      where x.user_id = p_user_id and x.court_id = p_court_id and x.played_on = v_on
        and x.status in ('verified', 'pending');
    if found then
      return query select v_existing.id, v_existing.played_on, 0, true, v_existing.status, false,
        v_existing.reasons, null::text;
      return;
    end if;
  end if;

  if p_status <> 'rejected' and p_lat is not null and p_lng is not null then
    v_kmh := public.checkin_travel_kmh(p_user_id, p_checked_in_at, p_lat, p_lng);
    if v_kmh > 80 then
      p_status := 'pending';
      if not ('fast_travel' = any (p_reasons)) then p_reasons := array_append(p_reasons, 'fast_travel'); end if;
    end if;
  end if;

  insert into public.checkins (
    id, user_id, court_id, session_id, checked_in_at, played_on, status, score, reasons, signals
  ) values (
    v_id, p_user_id, p_court_id, p_session_id, p_checked_in_at, v_on, p_status, p_score,
    p_reasons, coalesce(p_signals, '{}')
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
    select a.points, a.new_court, a.reason into v_points, v_new, v_reason from public.award_checkin_points(v_id) a;
    -- Someone played at a court we list as closed, out of season, or shut at that hour:
    -- evidence for a status review, never a reward.
    select * into c from public.courts where id = p_court_id;
    if c.id is not null and (
      c.status = 'closed' or not public.court_in_season(c.season_open_md, c.season_close_md, v_on)
      or v_reason = 'outside_hours'
    ) then
      insert into public.review_queue (kind, checkin_id, court_id, payload)
      values ('court_status', v_id, p_court_id, jsonb_build_object(
        'listed_status', c.status, 'played_on', v_on, 'outside_hours', v_reason = 'outside_hours'
      ));
    end if;
  elsif p_status = 'pending' then
    insert into public.review_queue (kind, checkin_id, court_id, payload)
    values ('pending_checkin', v_id, p_court_id, jsonb_build_object(
      'score', p_score, 'reasons', p_reasons,
      'travel_kmh', case when v_kmh > 80 then least(v_kmh, 9999)::int end
    ));
  end if;

  return query select v_id, v_on, v_points, false, p_status, v_new,
    (select x.reasons from public.checkins x where x.id = v_id), v_reason;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'award_checkin_points(uuid)',
    'checkin_travel_kmh(uuid, timestamptz, double precision, double precision)',
    'record_checkin(uuid, uuid, uuid, timestamptz, public.checkin_status, real, text[], jsonb, double precision, double precision, real)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
end $$;

-- Ratings -----------------------------------------------------------------------------

alter table public.court_ratings
  add column hold_reason text check (hold_reason in ('rater_burst', 'young_accounts', 'low_new_accounts')),
  add column reviewed_at timestamptz;

-- Low rating: the scale meters average 2 or less.
create function public.rating_is_low(m jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce((
    select avg((m ->> k)::numeric) <= 2
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value']) k
    where m ? k
  ), false)
$$;

-- Burst quarantine for one court, over the last 24 hours (docs/specs/ratings.md section 4).
-- Three triggers, each holding a set of counted, not yet reviewed ratings:
--   rater_burst       more raters than max(5, 3 x the court's daily average over the 28
--                     days before): every rating in the window
--   young_accounts    3 or more ratings from accounts under 48 hours old: those ratings
--   low_new_accounts  more than 5 low ratings from accounts under 14 days old: those ratings
-- Held ratings are quarantined, never deleted, and leave the public summary and score until
-- a reviewer calls resolve_rating_hold. One open rating_burst review item per court.
create function public.hold_rating_bursts(p_court_id uuid) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_raters int;
  v_young int;
  v_low_new int;
  v_baseline numeric;
  v_triggers text[] := '{}';
  v_held int := 0;
  n int;
begin
  -- Serialize per court, so concurrent ratings see each other and open one review item.
  perform pg_advisory_xact_lock(hashtextextended('rating_burst:' || p_court_id::text, 0));

  select count(distinct r.user_id),
         count(*) filter (where u.created_at > now() - interval '48 hours'),
         count(*) filter (where u.created_at > now() - interval '14 days' and public.rating_is_low(r.meters))
    into v_raters, v_young, v_low_new
    from public.court_ratings r join auth.users u on u.id = r.user_id
    where r.court_id = p_court_id and r.created_at > now() - interval '24 hours' and r.status <> 'removed';
  select count(*)::numeric / 28 into v_baseline
    from public.court_ratings r
    where r.court_id = p_court_id and r.status = 'counted'
      and r.created_at > now() - interval '29 days' and r.created_at <= now() - interval '24 hours';

  if v_raters > greatest(5, 3 * v_baseline) then
    v_triggers := array_append(v_triggers, 'rater_burst');
    update public.court_ratings r set status = 'quarantined', hold_reason = 'rater_burst'
      where r.court_id = p_court_id and r.status = 'counted' and r.reviewed_at is null
        and r.created_at > now() - interval '24 hours';
    get diagnostics n = row_count;
    v_held := v_held + n;
  end if;
  if v_young >= 3 then
    v_triggers := array_append(v_triggers, 'young_accounts');
    update public.court_ratings r set status = 'quarantined', hold_reason = 'young_accounts'
      from auth.users u
      where u.id = r.user_id and r.court_id = p_court_id and r.status = 'counted' and r.reviewed_at is null
        and r.created_at > now() - interval '24 hours' and u.created_at > now() - interval '48 hours';
    get diagnostics n = row_count;
    v_held := v_held + n;
  end if;
  if v_low_new > 5 then
    v_triggers := array_append(v_triggers, 'low_new_accounts');
    update public.court_ratings r set status = 'quarantined', hold_reason = 'low_new_accounts'
      from auth.users u
      where u.id = r.user_id and r.court_id = p_court_id and r.status = 'counted' and r.reviewed_at is null
        and r.created_at > now() - interval '24 hours' and u.created_at > now() - interval '14 days'
        and public.rating_is_low(r.meters);
    get diagnostics n = row_count;
    v_held := v_held + n;
  end if;

  if cardinality(v_triggers) > 0 then
    update public.review_queue q
      set payload = jsonb_build_object(
        'triggers', v_triggers, 'raters_24h', v_raters, 'young_24h', v_young, 'low_new_24h', v_low_new,
        'baseline_per_day', round(v_baseline, 2)
      )
      where q.kind = 'rating_burst' and q.court_id = p_court_id and q.status = 'open';
    if not found then
      insert into public.review_queue (kind, court_id, payload)
        values ('rating_burst', p_court_id, jsonb_build_object(
          'triggers', v_triggers, 'raters_24h', v_raters, 'young_24h', v_young, 'low_new_24h', v_low_new,
          'baseline_per_day', round(v_baseline, 2)
        ));
    end if;
  end if;
  return v_held;
end;
$$;

-- A reviewer's decision on a court's held ratings (SQL editor until there is a review
-- screen): p_count true counts them again, false removes them (kept, never deleted).
-- Reviewed ratings are not held again by the same burst. Returns how many were decided.
create function public.resolve_rating_hold(p_court_id uuid, p_count boolean) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if p_count is null then raise exception 'p_count must be true or false'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rating_burst:' || p_court_id::text, 0));
  update public.court_ratings r
    set status = case when p_count then 'counted'::public.rating_status else 'removed'::public.rating_status end,
        reviewed_at = now()
    where r.court_id = p_court_id and r.status = 'quarantined' and r.reviewed_at is null;
  get diagnostics n = row_count;
  update public.review_queue q set status = 'resolved'
    where q.kind = 'rating_burst' and q.court_id = p_court_id and q.status = 'open';
  return n;
end;
$$;

create or replace function public.rate_court(p_checkin_id uuid, p_meters jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  m jsonb := p_meters;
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
  if c.lit is not true then m := m - 'lighting'; end if;
  if c.indoor is true then m := m - 'wind' - 'shade'; end if;
  if c.access not in ('permit', 'pay_and_play', 'members') then m := m - 'booking' - 'value'; end if;
  if m = '{}'::jsonb then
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

  insert into public.court_ratings (user_id, court_id, checkin_id, meters)
    values (me, c.id, ci.id, m) returning id into rid;
  perform public.hold_rating_bursts(c.id);
  return rid;
end;
$$;

revoke all on function public.rating_is_low(jsonb) from public, anon, authenticated;
revoke all on function public.hold_rating_bursts(uuid) from public, anon, authenticated;
revoke all on function public.resolve_rating_hold(uuid, boolean) from public, anon, authenticated;
revoke all on function public.rate_court(uuid, jsonb) from public, anon;
grant execute on function public.rate_court(uuid, jsonb) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.resolve_rating_hold(uuid, boolean) to service_role;
  end if;
end $$;

-- Scores ------------------------------------------------------------------------------

-- Same Bradley-Terry fit as 20261215010000_ranking.sql, now leaving out a player's
-- comparisons that involve a court where that player's rating is held for review, so a
-- burst moves neither the meters nor the score until a reviewer decides.
create or replace function public.compute_court_scores(p_iterations integer default 100) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  n int;
  i int;
begin
  if to_regclass('pg_temp._bt_games') is not null then
    drop table pg_temp._bt_games, pg_temp._bt_pairs, pg_temp._bt_strength;
  end if;
  create temp table pg_temp._bt_games on commit drop as
    select distinct on (rc.user_id, least(rc.winner_court_id, rc.loser_court_id), greatest(rc.winner_court_id, rc.loser_court_id))
      rc.user_id, rc.winner_court_id as winner, rc.loser_court_id as loser, rc.tie
    from public.ranking_comparisons rc
    join public.courts cw on cw.id = rc.winner_court_id
    join public.courts cl on cl.id = rc.loser_court_id
    where rc.created_at > now() - interval '12 months'
      and public.court_is_public(cw) and public.court_is_public(cl)
      and not exists (
        select 1 from public.court_ratings q
        where q.user_id = rc.user_id and q.court_id in (rc.winner_court_id, rc.loser_court_id)
          and q.status = 'quarantined'
      )
    order by rc.user_id, least(rc.winner_court_id, rc.loser_court_id), greatest(rc.winner_court_id, rc.loser_court_id),
      rc.created_at desc, rc.id desc;

  create temp table pg_temp._bt_pairs on commit drop as
    select least(winner, loser) as a, greatest(winner, loser) as b, count(*)::float8 as games
    from pg_temp._bt_games group by 1, 2;

  create temp table pg_temp._bt_strength on commit drop as
    select s.court_id,
      sum(s.win) + 1.0 as wins,
      count(distinct s.user_id) as players,
      count(*) as comparisons,
      1.0::float8 as p
    from (
      select user_id, winner as court_id, case when tie then 0.5 else 1.0 end as win from pg_temp._bt_games
      union all
      select user_id, loser, case when tie then 0.5 else 0.0 end from pg_temp._bt_games
    ) s
    group by s.court_id;
  alter table pg_temp._bt_strength add primary key (court_id);

  for i in 1..p_iterations loop
    update pg_temp._bt_strength t
      set p = t.wins / (d.denom + 2.0 / (t.p + 1.0))
      from (
        select x.court_id, sum(x.games / (x.p_self + x.p_other)) as denom
        from (
          select pr.a as court_id, pr.games, sa.p as p_self, sb.p as p_other
            from pg_temp._bt_pairs pr join pg_temp._bt_strength sa on sa.court_id = pr.a join pg_temp._bt_strength sb on sb.court_id = pr.b
          union all
          select pr.b, pr.games, sb.p, sa.p
            from pg_temp._bt_pairs pr join pg_temp._bt_strength sa on sa.court_id = pr.a join pg_temp._bt_strength sb on sb.court_id = pr.b
        ) x
        group by x.court_id
      ) d
      where d.court_id = t.court_id;
    update pg_temp._bt_strength set p = p / (select exp(avg(ln(p))) from pg_temp._bt_strength);
  end loop;

  delete from public.court_scores s where not exists (select 1 from pg_temp._bt_strength b where b.court_id = s.court_id);
  insert into public.court_scores (court_id, score, players, comparisons, computed_at)
    select court_id, round((10 * p / (1 + p))::numeric, 1), players, comparisons, now() from pg_temp._bt_strength
    on conflict (court_id) do update
      set score = excluded.score, players = excluded.players, comparisons = excluded.comparisons,
          computed_at = excluded.computed_at;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.compute_court_scores(integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.compute_court_scores(integer) to service_role;
  end if;
end $$;

-- Citywide list: courts with a score from 25 players or more, best first. SECURITY
-- INVOKER, so the court_scores and courts policies still apply (public courts only).
create function public.top_courts(p_limit integer default 20)
returns table (court_id uuid, name text, surfaces public.court_surface[], borough text, score numeric, players integer)
language sql stable set search_path = '' as $$
  select s.court_id, c.name, c.surfaces, c.borough, s.score, s.players
  from public.court_scores s join public.courts c on c.id = s.court_id
  where s.players >= 25
  order by s.score desc, s.players desc, s.court_id
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;
revoke all on function public.top_courts(integer) from public;
grant execute on function public.top_courts(integer) to anon, authenticated;

-- Court summary: unchanged from 20261215010000_ranking.sql except score_new, true while
-- the score rests on 10 to 24 players (shown with a "new" flag, kept off the citywide list).
create or replace function public.court_summary(p_court_id uuid) returns jsonb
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
  ),
  score as (
    select s.score, s.players from public.court_scores s join court on court.id = s.court_id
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
    ),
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
