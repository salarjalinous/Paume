-- Check-in fixes from the 2026-12-16 blind test (docs/specs/checkin.md, social-safety.md).
--
-- Data model additions approved by the founder on 2026-12-16 ("lean on adding"):
--   checkins.deleted_at       when the owner deleted the check-in (soft delete, row kept)
--   checkins.deleted_status   the status it had before (verified or pending)
--   checkins.played_surface   the surface played, asked only at mixed venues
--   checkin_status 'deleted'  a deleted check-in; every reader that wants verified or
--                             pending rows already filters on status, so it drops out
--   rating_status 'withdrawn' a rating whose check-in was deleted
--
-- Rules enforced here:
--   Rule 3: a deleted check-in cannot rate (rate_court needs verified), its rating is
--     withdrawn, and its points are reversed with a negative ledger row (the ledger stays
--     append only). Its 'played' row stays, so the 12 hour cooldown and the 2 venue daily
--     cap still see it: deleting never frees a cooldown. The travel check still sees its
--     fix. At most 3 deletes in 7 days. The row is kept for abuse checks.
--   Rule 1: a deleted check-in leaves friends' activity, the feed and court friends at once
--     (checkin_visible_to_friend needs verified). Follow request context is counts only:
--     mutual friends, the month the requester joined, and released check-ins. No courts,
--     no times, nothing newer than the friends delay.
--   Privacy: played_surface is a court fact, not a location. Clients read their own, and
--     set it only through set_checkin_surface, for a surface the venue has.
--
-- The new enum values are used only inside plpgsql bodies or compared as text, so this
-- migration runs in one transaction (as in the ratings and photos migrations).

alter type public.checkin_status add value if not exists 'deleted';
alter type public.rating_status add value if not exists 'withdrawn';

alter table public.checkins
  add column deleted_at timestamptz,
  add column deleted_status public.checkin_status,
  add column played_surface public.court_surface,
  add constraint checkins_deleted_pair check ((deleted_at is null) = (deleted_status is null));
comment on column public.checkins.deleted_at is
  'Owner deleted this check-in (delete_checkin). Kept for abuse checks; hidden from every reader.';
comment on column public.checkins.played_surface is
  'Surface played. Set from the court when its venue has one surface family, else asked. docs/specs/checkin.md';
create index checkins_deleted_idx on public.checkins (user_id, deleted_at) where deleted_at is not null;

-- The owner no longer sees a deleted check-in, and cannot hide or show it.
drop policy checkins_own_read on public.checkins;
create policy checkins_own_read on public.checkins
  for select to authenticated using (user_id = (select auth.uid()) and deleted_at is null);
drop policy checkins_own_hide on public.checkins;
create policy checkins_own_hide on public.checkins
  for update to authenticated
  using (user_id = (select auth.uid()) and deleted_at is null)
  with check (user_id = (select auth.uid()) and deleted_at is null);
grant select (played_surface) on public.checkins to authenticated;

-- Surfaces ----------------------------------------------------------------------------

-- How players group surfaces (app/src/lib/courts/types.ts surfaceFamily).
create function public.surface_family(s public.court_surface) returns text
language sql immutable set search_path = '' as $$
  select case s::text
    when 'hard' then 'hard'
    when 'clay' then 'clay' when 'green_clay' then 'clay'
    when 'grass' then 'grass' when 'artificial_grass' then 'grass'
    when 'carpet' then 'carpet'
  end
$$;

-- Known surfaces at a court's place: the public rows of its venue, or the court alone.
create function public.place_surfaces(c public.courts) returns public.court_surface[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(d.s order by d.s), '{}')
  from (
    select distinct s
    from public.courts x cross join lateral unnest(x.surfaces) s
    where (x.id = c.id or (c.venue_id is not null and x.venue_id = c.venue_id))
      and public.court_is_public(x) and public.surface_family(s) is not null
  ) d
$$;

-- The surfaces a player picks from: only when the place has 2 surface families or more.
create function public.checkin_surface_choices(c public.courts) returns public.court_surface[]
language sql stable set search_path = '' as $$
  select case
    when (select count(distinct public.surface_family(s)) from unnest(public.place_surfaces(c)) s) >= 2
      then public.place_surfaces(c)
    else '{}'::public.court_surface[]
  end
$$;

-- The surface a check-in gets without asking: at a place with one surface family, the
-- court's own surface in it, else the place's. Null at a mixed or unknown place.
create function public.checkin_default_surface(c public.courts) returns public.court_surface
language sql stable set search_path = '' as $$
  select case
    when (select count(distinct public.surface_family(s)) from unnest(public.place_surfaces(c)) s) = 1 then coalesce(
      (select s from unnest(c.surfaces) with ordinality u(s, i) where public.surface_family(s) is not null order by i limit 1),
      (public.place_surfaces(c))[1]
    )
  end
$$;

create function public.checkins_default_surface() returns trigger
language plpgsql set search_path = '' as $$
declare c public.courts;
begin
  if new.played_surface is null and new.court_id is not null then
    select * into c from public.courts where id = new.court_id;
    if c.id is not null then new.played_surface := public.checkin_default_surface(c); end if;
  end if;
  return new;
end;
$$;
create trigger checkins_default_surface before insert on public.checkins
  for each row execute function public.checkins_default_surface();

-- Existing check-ins at one-surface places get their surface; mixed places stay unknown.
update public.checkins k set played_surface = public.checkin_default_surface(c)
  from public.courts c
  where c.id = k.court_id and k.played_surface is null;

-- The rate screen's "Which surface did you play?" answer also lands on the check-in.
create function public.court_ratings_surface_to_checkin() returns trigger
language plpgsql set search_path = '' as $$
declare c public.courts;
begin
  if new.meters ? 'surface_played' then
    select * into c from public.courts where id = new.court_id;
    if c.id is not null and (new.meters ->> 'surface_played') = any (public.place_surfaces(c)::text[]) then
      update public.checkins set played_surface = (new.meters ->> 'surface_played')::public.court_surface
        where id = new.checkin_id and deleted_at is null;
    end if;
  end if;
  return null;
end;
$$;
create trigger court_ratings_surface_to_checkin after insert on public.court_ratings
  for each row execute function public.court_ratings_surface_to_checkin();

-- What the result screen asks: the choices (empty unless the place is mixed) and the
-- current answer. Own check-ins only.
create function public.checkin_surface_form(p_checkin_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'choices', to_jsonb(public.checkin_surface_choices(c)::text[]),
    'played', k.played_surface
  )
  from public.checkins k join public.courts c on c.id = k.court_id
  where k.id = p_checkin_id and k.user_id = auth.uid() and k.deleted_at is null
$$;

-- Sets the surface played on one of the caller's own check-ins at a mixed place, within
-- 30 days. Points, streaks and status never change here.
create function public.set_checkin_surface(p_checkin_id uuid, p_surface text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k public.checkins;
  c public.courts;
begin
  if me is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  select * into k from public.checkins where id = p_checkin_id and user_id = me for update;
  if k.id is null or k.deleted_at is not null or k.status::text not in ('verified', 'pending') then
    raise exception 'That check-in is not on your record.' using errcode = 'invalid_parameter_value';
  end if;
  if k.checked_in_at < now() - interval '30 days' then
    raise exception 'The surface can be set for 30 days after you play.' using errcode = 'invalid_parameter_value';
  end if;
  select * into c from public.courts where id = k.court_id;
  if c.id is null or p_surface is null or not (p_surface = any (public.checkin_surface_choices(c)::text[])) then
    raise exception 'That surface is not played here.' using errcode = 'invalid_parameter_value';
  end if;
  begin
    perform public.bump_rate('checkin_surface', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'That is a lot of changes for now. Try again later.' using errcode = 'program_limit_exceeded';
  end;
  update public.checkins set played_surface = p_surface::public.court_surface where id = k.id;
end;
$$;

-- Delete ------------------------------------------------------------------------------

-- The owner deletes a wrong check-in (docs/specs/checkin.md section 6). It leaves the
-- record, Stadium, streaks and goals (all read only live rows), friends' activity, rating
-- eligibility and the player's ranked list (when no other verified check-in at that court
-- remains), and its rating is withdrawn. Points are reversed with one negative ledger row.
-- When the deleted check-in carried the new-venue bonus and another scoring check-in at
-- the same venue remains, the bonus moves to the earliest of those, so the venue still
-- counts once. Check-ins it blocked (cooldown, daily cap) are not re-scored. Returns the
-- points taken off, the ratings withdrawn, and whether the court left the ranked list.
create function public.delete_checkin(p_checkin_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k public.checkins;
  c public.courts;
  v_place uuid[];
  v_total int;
  v_new int;
  v_heir uuid;
  v_ratings int := 0;
  v_unranked boolean := false;
begin
  if me is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  -- The check-in lock (record_checkin, confirm_checkin): points cannot be raced.
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));

  select * into k from public.checkins where id = p_checkin_id and user_id = me for update;
  if k.id is null or k.deleted_at is not null or k.status::text not in ('verified', 'pending') then
    raise exception 'That check-in is not on your record.' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.checkins x where x.user_id = me and x.deleted_at > now() - interval '7 days') >= 3 then
    raise exception 'You can delete 3 check-ins a week. Try again in a few days.' using errcode = 'program_limit_exceeded';
  end if;

  -- Points.
  select coalesce(sum(pl.points), 0), coalesce(sum(pl.points) filter (where pl.rule = 'new_court'), 0)
    into v_total, v_new
    from public.points_ledger pl where pl.checkin_id = k.id;
  if v_new > 0 and k.court_id is not null then
    select * into c from public.courts where id = k.court_id;
    v_place := case
      when c.venue_id is null then array[k.court_id]
      else (select array_agg(x.id) from public.courts x where x.venue_id = c.venue_id)
    end;
    select x.id into v_heir from public.checkins x
      where x.user_id = me and x.id <> k.id and x.status::text = 'verified' and x.court_id = any (v_place)
        and exists (select 1 from public.points_ledger pl where pl.checkin_id = x.id and pl.rule = 'played')
      order by x.checked_in_at, x.id
      limit 1;
  end if;
  if v_total <> 0 then
    insert into public.points_ledger (user_id, checkin_id, rule, points) values (me, k.id, 'checkin_deleted', -v_total);
  end if;
  if v_heir is not null then
    insert into public.points_ledger (user_id, checkin_id, rule, points) values (me, v_heir, 'new_court', v_new);
  end if;

  update public.checkins
    set status = 'deleted', deleted_at = now(), deleted_status = k.status
    where id = k.id;

  -- Ratings from it: withdrawn, still counted against the player's 7 days at the court.
  update public.court_ratings set status = 'withdrawn'
    where checkin_id = k.id and status::text in ('counted', 'quarantined');
  get diagnostics v_ratings = row_count;

  -- The ranked list holds courts with a verified check-in (save_ranking); so do the answers.
  if k.court_id is not null and not exists (
    select 1 from public.checkins x
    where x.user_id = me and x.court_id = k.court_id and x.status::text = 'verified' and x.id <> k.id
  ) then
    delete from public.court_rankings where user_id = me and court_id = k.court_id;
    v_unranked := found;
    if v_unranked then
      update public.court_rankings r set position = n.pos
        from (
          select x.court_id, row_number() over (order by x.position, x.court_id)::int as pos
          from public.court_rankings x where x.user_id = me
        ) n
        where r.user_id = me and r.court_id = n.court_id and r.position <> n.pos;
    end if;
    delete from public.ranking_comparisons
      where user_id = me and (winner_court_id = k.court_id or loser_court_id = k.court_id);
  end if;

  -- Live busyness reports from it stop counting; open review items for it are moot.
  update public.busyness_reports set status = 'held'
    where checkin_id = k.id and status in ('counted', 'quarantined');
  -- The item keeps a note that the player, not a reviewer, closed it, so a reviewer looking
  -- back at a pending check-in (mock location, fast travel) sees that it was deleted.
  update public.review_queue
    set status = 'dismissed', payload = payload || jsonb_build_object('owner_deleted_at', now())
    where checkin_id = k.id and status = 'open';
  -- A "Rate X?" nudge for it that has not gone out yet is dropped.
  update public.notification_outbox set status = 'skipped', title = null, body = null
    where dedupe_key = 'rate_nudge:' || k.id::text and status = 'pending';

  return jsonb_build_object(
    'points_removed', v_total - case when v_heir is not null then v_new else 0 end,
    'ratings_withdrawn', v_ratings,
    'unranked', v_unranked
  );
end;
$$;

-- confirm_checkin as in 20261214020000_checkins.sql, but it takes the check-in lock before it
-- reads the status, so a reviewer's confirm racing the owner's delete cannot turn a deleted
-- check-in back into a verified one with points.
create or replace function public.confirm_checkin(p_checkin_id uuid)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare k record; v_points int;
begin
  select ck.user_id into k from public.checkins ck where ck.id = p_checkin_id;
  if found then
    perform pg_advisory_xact_lock(hashtextextended(k.user_id::text, 0));
  end if;
  select ck.id, ck.user_id into k
    from public.checkins ck where ck.id = p_checkin_id and ck.status = 'pending' and ck.court_id is not null
    for update;
  if not found then
    raise exception 'check-in % is not pending with a court', p_checkin_id;
  end if;
  update public.checkins set status = 'verified' where id = k.id;
  update public.review_queue set status = 'resolved'
    where checkin_id = k.id and kind = 'pending_checkin' and status = 'open';
  select a.points into v_points from public.award_checkin_points(k.id) a;
  return v_points;
end;
$$;

-- A deleted check-in cannot report busyness.
create function public.busyness_reports_live_checkin() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.checkins k where k.id = new.checkin_id and k.deleted_at is not null) then
    raise exception 'checkin_deleted' using errcode = 'invalid_parameter_value', detail = 'This check-in was deleted.';
  end if;
  return new;
end;
$$;
create trigger busyness_reports_live_checkin before insert on public.busyness_reports
  for each row execute function public.busyness_reports_live_checkin();

-- Travel check: a deleted check-in still counts, so deleting cannot hide a fast move.
-- Same as 20261224200000_score_integrity.sql otherwise.
create or replace function public.checkin_travel_kmh(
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
    where x.user_id = p_user_id and (x.status in ('verified', 'pending') or x.deleted_at is not null)
      and x.checked_in_at > p_checked_in_at - interval '6 hours'
      and x.checked_in_at < p_checked_in_at + interval '6 hours'
  ) d
  where d.m > 1000
$$;

-- "Your rating" leaves out a withdrawn one. Same as 20261225000000_ratings_v2.sql otherwise.
create or replace function public.my_court_rating(p_court_id uuid) returns jsonb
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
    where r.user_id = (select id from me) and r.status::text <> 'withdrawn'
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

-- Follow request context ----------------------------------------------------------------

-- For each follow request waiting on the caller: how many friends you share (accepted
-- follows either way, counted only), the month the requester joined ("2026-12"), and how
-- many check-ins they have that friends could see by now (verified, not hidden, past the
-- friends delay). No courts, no days, no times.
create function public.follow_requests_context()
returns table (username text, mutual_friends integer, joined_month text, checkins integer)
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := public.require_social();
begin
  perform public.bump_rate('follow_requests_context', 120, 1000);
  return query
    with mine as (
      select case when f.follower_id = me then f.followee_id else f.follower_id end as id
      from public.follows f
      where f.status = 'accepted' and (f.follower_id = me or f.followee_id = me)
    ),
    req as (
      select f.follower_id as id, p.username, p.created_at
      from public.follows f join public.profiles p on p.id = f.follower_id
      where f.followee_id = me and f.status = 'pending' and not public.is_blocked_between(me, f.follower_id)
    )
    select r.username,
      (select count(distinct m.id)::int from mine m
        where m.id <> r.id and exists (
          select 1 from public.follows g
          where g.status = 'accepted'
            and ((g.follower_id = r.id and g.followee_id = m.id) or (g.follower_id = m.id and g.followee_id = r.id))
        )),
      to_char(r.created_at at time zone 'America/New_York', 'YYYY-MM'),
      (select count(*)::int from public.checkins k
        where k.user_id = r.id and k.status::text = 'verified' and not k.hide_from_activity
          and k.played_on <= (now() at time zone 'America/New_York')::date - 2
          and k.checked_in_at <= now() - interval '24 hours')
    from req r
    order by r.username;
end;
$$;

-- Grants ------------------------------------------------------------------------------

do $$
declare f text;
begin
  -- Helpers and trigger functions: no client may call them.
  foreach f in array array[
    'surface_family(public.court_surface)',
    'place_surfaces(public.courts)',
    'checkin_surface_choices(public.courts)',
    'checkin_default_surface(public.courts)',
    'checkins_default_surface()',
    'court_ratings_surface_to_checkin()',
    'busyness_reports_live_checkin()',
    'checkin_travel_kmh(uuid, timestamptz, double precision, double precision)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.checkin_travel_kmh(uuid, timestamptz, double precision, double precision)
      to service_role;
  end if;
  -- Signed-in players, acting only on their own rows.
  foreach f in array array[
    'checkin_surface_form(uuid)',
    'set_checkin_surface(uuid, text)',
    'delete_checkin(uuid)',
    'my_court_rating(uuid)',
    'follow_requests_context()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
