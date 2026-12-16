-- App Review check-in mode and the deletion counters (founder approval 2026-12-16 18:03Z,
-- docs/decisions.md; docs/specs/checkin.md section 4.3).
--
-- verify-checkin records a check-in from an account listed in the REVIEW_ACCOUNT_IDS function
-- secret at the court the reviewer tapped, whatever the distance, as verified with the reason
-- review_mode. Such a check-in is the reviewer's own record (Stadium, the stamp, the list of
-- check-ins) and nothing else: no points, no ratings or rankings (so no top courts), no tips,
-- condition, price or busyness reports, no gallery photos, no friends activity, no streak
-- reminder, and it never counts in typical busyness or a court's play count.
--
-- checkin_counts(status, reasons) is the one test for "a verified check-in that counts beyond
-- its owner's record". Every function below that reads verified check-ins for anything public
-- or for a reward now uses it. supabase/tests/review_mode_test.sql lists the functions that
-- still compare status to 'verified' directly, so a new one has to choose.
--
-- No new column: the reason is already in checkins.reasons. No client can write it: check-ins
-- are written only by record_checkin, service role only.

create function public.checkin_counts(p_status public.checkin_status, p_reasons text[]) returns boolean
language sql immutable set search_path = '' as $$
  select p_status = 'verified' and not ('review_mode' = any (coalesce(p_reasons, '{}')))
$$;

-- The court a review account tapped, when a check-in there could count today: listed in
-- public, approved, open, in season, and a public, permit or pay-and-play court (never a
-- members club or a school). Hours are not checked: review happens in other time zones, and
-- review check-ins earn nothing anyway. Service role only.
create function public.review_checkin_court(p_court_id uuid)
returns table (court_id uuid, court_name text, venue_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.venue_id from public.courts c
  where c.id = p_court_id
    and public.court_scores_points(c, (now() at time zone 'America/New_York')::date)
    and c.access in ('public', 'permit', 'pay_and_play')
$$;

-- Daily counts of operational events, for the SQL editor: Sign in with Apple revocation
-- outcomes on account deletion and review-mode check-ins. Counts only: no user, no token, no
-- court. Service role only.
create table public.ops_counts (
  day date not null,
  name text not null check (name in (
    'apple_revoke_revoked', 'apple_revoke_failed', 'apple_revoke_not_configured',
    'apple_revoke_no_code', 'apple_revoke_mismatch', 'review_mode_checkin'
  )),
  count integer not null default 0 check (count >= 0),
  primary key (day, name)
);
alter table public.ops_counts enable row level security;
revoke all on public.ops_counts from public, anon, authenticated;

create function public.bump_ops_count(p_name text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.ops_counts (day, name, count)
    values ((now() at time zone 'America/New_York')::date, p_name, 1)
    on conflict (day, name) do update set count = public.ops_counts.count + 1
$$;

do $$
declare f text;
begin
  foreach f in array array['review_checkin_court(uuid)', 'bump_ops_count(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.ops_counts to service_role;
  end if;
end $$;

-- The functions below are their live definitions with review-mode check-ins left out.
-- Grants are unchanged (create or replace keeps them).

-- award_checkin_points: No points: answers points_reason review_mode.
create or replace function public.award_checkin_points(p_checkin_id uuid)
returns table(points integer, new_court boolean, reason text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  k record;
  c public.courts;
  v_place uuid[];
  v_venues_today integer;
  v_points integer := 0;
  v_new boolean := false;
  v_reason text;
begin
  select ck.id, ck.user_id, ck.court_id, ck.played_on, ck.checked_in_at, ck.reasons into k
    from public.checkins ck where ck.id = p_checkin_id and ck.status = 'verified';
  if not found or k.court_id is null then
    return query select 0, false, null::text;
    return;
  end if;
  -- App Review accounts (verify-checkin review mode) never earn points.
  if 'review_mode' = any (k.reasons) then
    return query select 0, false, 'review_mode'::text;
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
$function$;

-- busyness_cell_visits: Typical busyness and its counts leave review check-ins out.
create or replace function public.busyness_cell_visits(p_court_id uuid, p_from timestamp with time zone, p_to timestamp with time zone)
returns table(court_id uuid, dow smallint, hour smallint, user_id uuid, day date)
language sql
stable
set search_path = ''
as $function$
  select distinct
    k.court_id,
    extract(dow from k.checked_in_at at time zone 'America/New_York')::smallint,
    extract(hour from k.checked_in_at at time zone 'America/New_York')::smallint,
    k.user_id,
    (k.checked_in_at at time zone 'America/New_York')::date
  from public.checkins k
  join public.courts c on c.id = k.court_id
  where public.checkin_counts(k.status, k.reasons)
    and (p_court_id is null or k.court_id = p_court_id)
    and k.checked_in_at >= p_from and k.checked_in_at <= p_to
    and public.court_is_public(c)
    and c.access in ('public', 'permit', 'pay_and_play')
    and not exists (
      select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id
    )
$function$;

-- checkin_visible_to_friend: Friends never see a review check-in (activity, feed, court page, photos).
create or replace function public.checkin_visible_to_friend(k public.checkins, viewer uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(viewer is not null and k.user_id <> viewer and exists (
    select 1
    from public.follows f
    join public.courts c on c.id = k.court_id
    where f.follower_id = viewer and f.followee_id = k.user_id and f.status = 'accepted'
      and public.social_eligible(viewer)
      and public.social_eligible(k.user_id)
      and not public.is_blocked_between(viewer, k.user_id)
      and public.checkin_counts(k.status, k.reasons) and not k.hide_from_activity
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id)
      and not exists (
        select 1 from public.activity_court_mutes m
        join public.courts mc on mc.id = m.court_id
        where m.user_id = k.user_id
          and (m.court_id = k.court_id or (c.venue_id is not null and mc.venue_id = c.venue_id))
      )
      and k.played_on <= (now() at time zone 'America/New_York')::date - 2
      and k.checked_in_at <= now() - interval '24 hours'
      and public.court_is_public(c)
      and c.access in ('public', 'permit', 'pay_and_play')
  ), false)
$function$;

-- court_gallery_check: No gallery photo from a review check-in.
create or replace function public.court_gallery_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare p public.checkin_photos; k public.checkins; c public.courts; earliest timestamptz;
begin
  select * into p from public.checkin_photos where id = new.photo_id;
  select * into k from public.checkins where id = p.checkin_id;
  select * into c from public.courts where id = p.court_id;
  if p.id is null or k.id is null or c.id is null then
    raise exception 'no such photo' using errcode = 'check_violation';
  end if;
  if p.kind <> 'court' or p.source <> 'camera' or not p.gallery_opt_in then
    raise exception 'only opted-in camera court photos reach the gallery' using errcode = 'check_violation';
  end if;
  if p.state <> 'ready' or coalesce((p.screen ->> 'face_count')::int, 1) <> 0 then
    raise exception 'photo has not passed screening with no face' using errcode = 'check_violation';
  end if;
  if not public.checkin_counts(k.status, k.reasons) or p.created_at > k.checked_in_at + interval '3 hours' then
    raise exception 'gallery photos come from verified check-ins within 3 hours' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.moderation_removals r
    where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
  ) then
    raise exception 'removed content cannot reach the gallery' using errcode = 'check_violation';
  end if;
  if not public.court_allows_gallery(c) then
    raise exception 'this court does not allow a gallery' using errcode = 'check_violation';
  end if;
  if new.approved_by is null then
    raise exception 'a moderator must approve gallery photos' using errcode = 'check_violation';
  end if;
  earliest := public.checkin_release_at(k.played_on, k.checked_in_at);
  new.court_id := p.court_id;
  new.month := date_trunc('month', p.played_on)::date;
  new.release_at := greatest(coalesce(new.release_at, earliest), earliest);
  update public.checkin_photos set gallery_state = 'approved' where id = p.id;
  return new;
end;
$function$;

-- court_reports: The court page offers no tip, condition or price report from a review check-in.
create or replace function public.court_reports(p_court_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  c public.courts;
  social boolean := false;
  names boolean := false;
  today date := (now() at time zone 'America/New_York')::date;
  mine jsonb := null;
begin
  select * into c from public.courts where id = p_court_id;
  if not public.court_reports_ok(c) then return null; end if;
  if me is not null then
    social := public.social_eligible(me);
  end if;
  -- Usernames are rate limited (like find_user), so a Social account cannot sweep every court
  -- for names. Past the limit the page still loads, without usernames.
  if social then
    begin
      perform public.bump_rate('court_reports', 300, 2000);
      names := true;
    exception when program_limit_exceeded then
      names := false;
    end;
  end if;

  if me is not null then
    select jsonb_build_object(
      'social', social,
      'condition_checkin_id', (
        select k.id from public.checkins k
        where k.user_id = me and k.court_id = c.id and public.checkin_counts(k.status, k.reasons) and k.played_on = today
          and k.checked_in_at > now() - interval '24 hours'
        order by k.checked_in_at desc limit 1),
      'tip_checkin_id', (
        select k.id from public.checkins k
        where k.user_id = me and k.court_id = c.id and public.checkin_counts(k.status, k.reasons)
          and k.checked_in_at > now() - interval '7 days'
        order by k.checked_in_at desc limit 1),
      'price_checkin_id', case when c.access = 'pay_and_play' then (
        select k.id from public.checkins k
        where k.user_id = me and k.court_id = c.id and public.checkin_counts(k.status, k.reasons)
          and k.checked_in_at > now() - interval '7 days'
          and not exists (select 1 from public.court_price_reports p where p.checkin_id = k.id)
        order by k.checked_in_at desc limit 1) end,
      'tip', (
        select jsonb_build_object('id', t.id, 'body', t.body, 'state', t.state,
          'shows_from', t.shows_from, 'expires_at', t.expires_at)
        from public.court_tips t
        where t.user_id = me and t.court_id = c.id and t.state in ('live', 'held', 'removed')
          and t.expires_at > now()
        order by t.created_at desc limit 1),
      'conditions', (
        select coalesce(jsonb_object_agg(x.kind, x.value), '{}'::jsonb) from public.court_conditions x
        where x.user_id = me and x.court_id = c.id and x.reported_on = today)
    ) into mine;
  end if;

  return jsonb_build_object(
    'court_id', c.id,
    'clay', c.surfaces && array['clay', 'green_clay']::public.court_surface[],
    'paid', c.access = 'pay_and_play',
    'tips', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'body', s.body, 'month', s.month, 'username', s.username) order by s.created_at desc), '[]'::jsonb)
      from (
        select t.id, t.body, t.created_at,
          to_char(t.created_at at time zone 'America/New_York', 'YYYY-MM') as month,
          case when names then p.username end as username
        from public.court_tips t join public.profiles p on p.id = t.user_id
        where t.court_id = c.id and (me is null or t.user_id <> me) and public.court_tip_visible(t, me)
        order by t.created_at desc
        limit 20
      ) s),
    'conditions', public.court_condition_summary(c.id),
    'prices', public.court_price_summary(c.id),
    'mine', mine
  );
end;
$function$;

-- court_tip_visible: Matches post_court_tip.
create or replace function public.court_tip_visible(t public.court_tips, viewer uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(
    t.state = 'live' and t.expires_at > now() and t.shows_from <= now()
    and public.social_eligible(t.user_id)
    and (viewer is null or not public.is_blocked_between(viewer, t.user_id))
    and exists (
      select 1 from public.checkins k join public.courts c on c.id = t.court_id
      where k.id = t.checkin_id and public.checkin_counts(k.status, k.reasons) and not k.hide_from_activity
        and public.court_reports_ok(c)
    )
    -- A tip says "this username played here", so it follows the author's activity choices:
    -- a hidden check-in or a muted court keeps it off the page.
    and not exists (select 1 from public.activity_court_mutes m where m.user_id = t.user_id and m.court_id = t.court_id)
    and not exists (select 1 from public.moderation_removals r where r.target_kind = 'tip' and r.target_id = t.id)
    and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = t.checkin_id),
  false)
$function$;

-- enqueue_rate_nudges: No rating nudge for a review check-in.
create or replace function public.enqueue_rate_nudges(p_now timestamp with time zone default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  r record;
  n int := 0;
begin
  if extract(hour from lt) not between 9 and 11 then return 0; end if;
  for r in
    select distinct on (ck.user_id) ck.id, ck.user_id, ck.court_id, ck.checked_in_at
    from public.checkins ck join public.courts c on c.id = ck.court_id
    where public.checkin_counts(ck.status, ck.reasons)
      and (ck.checked_in_at at time zone 'America/New_York')::date = lt::date - 1
      and ck.checked_in_at > p_now - interval '47 hours'
      and ck.checked_in_at <= p_now
      and public.court_is_public(c)
      and not ('outside_hours' = any (ck.reasons)) and public.court_open_at(c.hours, ck.checked_in_at)
      and not exists (select 1 from public.court_ratings x where x.checkin_id = ck.id)
      and not exists (
        select 1 from public.court_ratings x
        where x.user_id = ck.user_id and x.court_id = ck.court_id and x.created_at > p_now - interval '7 days'
      )
      and not exists (select 1 from public.profiles p where p.id = ck.user_id and p.suspended_at is not null)
    order by ck.user_id, ck.checked_in_at desc, ck.id
  loop
    if public.notify_enqueue_planned(
      r.user_id, 'rate_nudge', 'Rate yesterday''s court?',
      'Ratings stay open for 48 hours after you play.',
      '/rate/' || r.id, format('rate_nudge:%s', r.id), r.checked_in_at + interval '48 hours', p_now) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$function$;

-- enqueue_streak_reminders: Review check-ins make no streak.
create or replace function public.enqueue_streak_reminders(p_now timestamp with time zone default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  v_week date := lt::date - (extract(isodow from lt)::int - 1);
  r record;
  n int := 0;
begin
  if extract(isodow from lt) <> 6 or extract(hour from lt) not between 9 and 11 then return 0; end if;
  for r in
    with players as (
      select distinct t.user_id from public.push_tokens t
    ),
    weeks as (
      select distinct k.user_id, k.played_on - (extract(isodow from k.played_on)::int - 1) as ws
      from public.checkins k join players p on p.user_id = k.user_id
      where public.checkin_counts(k.status, k.reasons) and k.played_on >= v_week - 7 * 104 and k.played_on < v_week
    ),
    ranked as (
      select w.user_id, w.ws, row_number() over (partition by w.user_id order by w.ws desc) as rn from weeks w
    ),
    streaks as (
      select x.user_id, count(*) filter (where x.ws = v_week - 7 * x.rn::int) as weeks from ranked x group by x.user_id
    )
    select s.user_id, s.weeks from streaks s
    where s.weeks >= 2
      and not exists (
        select 1 from public.checkins k
        where k.user_id = s.user_id and k.status in ('verified', 'pending') and k.played_on >= v_week
      )
    order by s.user_id
  loop
    if public.notify_enqueue_planned(
      r.user_id, 'streak_reminder', 'Keep your streak',
      format('Your %s-week streak ends Sunday night. One match this weekend keeps it.', r.weeks),
      '/home', format('streak_reminder:%s:%s', r.user_id, lt::date), p_now + interval '12 hours', p_now) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$function$;

-- follow_requests_context: The check-in count beside a follow request leaves them out.
create or replace function public.follow_requests_context()
returns table(username text, mutual_friends integer, joined_month text, checkins integer)
language plpgsql
security definer
set search_path = ''
as $function$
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
        where k.user_id = r.id and public.checkin_counts(k.status, k.reasons) and not k.hide_from_activity
          and k.played_on <= (now() at time zone 'America/New_York')::date - 2
          and k.checked_in_at <= now() - interval '24 hours')
    from req r
    order by r.username;
end;
$function$;

-- gallery_entry_eligible: Matches court_gallery_check.
create or replace function public.gallery_entry_eligible(g public.court_gallery)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.checkin_photos p
    join public.checkins k on k.id = p.checkin_id
    join public.courts c on c.id = g.court_id
    where p.id = g.photo_id and p.state = 'ready' and p.gallery_state = 'approved' and p.gallery_opt_in
      and public.checkin_counts(k.status, k.reasons)
      and not exists (
        select 1 from public.moderation_removals r
        where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
      )
      and public.court_allows_gallery(c)
  )
$function$;

-- mark_photo_released: No friends copy of a review check-in photo.
create or replace function public.mark_photo_released(p_photo_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare p public.checkin_photos; k public.checkins; rel timestamptz; t timestamptz; n text;
begin
  select * into p from public.checkin_photos where id = p_photo_id for update;
  if p.id is null then return false; end if;
  if p.released_at is not null then return true; end if;
  select * into k from public.checkins where id = p.checkin_id;
  rel := public.checkin_release_at(k.played_on, k.checked_in_at);
  if p.state <> 'ready' or not p.share_friends or not public.checkin_counts(k.status, k.reasons) or rel > now()
     or exists (
       select 1 from public.moderation_removals r
       where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
     ) then
    return false;
  end if;
  foreach n in array array[p.friends_full_path, p.friends_thumb_path] loop
    if public.storage_object_times('court-photos', n) is null then
      raise exception 'copy_missing' using errcode = 'no_data_found';
    end if;
    foreach t in array public.storage_object_times('court-photos', n) loop
      if t < rel then
        raise exception 'copy_before_release' using errcode = 'check_violation';
      end if;
      if not public.friends_copy_window(t) then
        raise exception 'copy_outside_window' using errcode = 'check_violation';
      end if;
    end loop;
  end loop;
  update public.checkin_photos set released_at = now() where id = p.id;
  return true;
end;
$function$;

-- move_ranked_court: Ranking (and so top courts) needs a check-in that counts.
create or replace function public.move_ranked_court(p_court_id uuid, p_steps integer)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid;
  cur int;
  n int;
  target int;
begin
  if p_court_id is null or p_steps is null or p_steps = 0 or abs(p_steps) > 20 then
    raise exception 'That move is not valid.' using errcode = 'invalid_parameter_value';
  end if;
  me := public.ranking_edit_guard();
  -- Start from a clean 1..n, whatever an older client left.
  perform public.ranking_renumber(me);
  select r.position into cur from public.court_rankings r where r.user_id = me and r.court_id = p_court_id;
  if cur is null then
    raise exception 'That court is not on your list.' using errcode = 'no_data_found';
  end if;
  select count(*) into n from public.court_rankings r where r.user_id = me;
  target := greatest(1, least(n, cur + p_steps));
  if target = cur then return public.ranking_renumber(me); end if;

  -- Picks against each court passed, only where both courts are rankable now (Rule 3).
  insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, tie)
    select me,
      case when target < cur then p_court_id else r.court_id end,
      case when target < cur then r.court_id else p_court_id end,
      false
    from public.court_rankings r
    join public.courts c on c.id = r.court_id
    join public.courts self on self.id = p_court_id
    where r.user_id = me and r.court_id <> p_court_id
      and r.position between least(cur, target) and greatest(cur, target)
      and public.court_is_public(c) and public.court_is_public(self)
      and exists (select 1 from public.checkins k where k.user_id = me and k.court_id = r.court_id and public.checkin_counts(k.status, k.reasons))
      and exists (select 1 from public.checkins k where k.user_id = me and k.court_id = p_court_id and public.checkin_counts(k.status, k.reasons));

  update public.court_rankings r
    set position = case
      when r.court_id = p_court_id then target
      when target < cur then r.position + 1
      else r.position - 1
    end,
    updated_at = now()
    where r.user_id = me
      and (r.court_id = p_court_id or r.position between least(cur, target) and greatest(cur, target));
  return public.ranking_renumber(me);
end;
$function$;

-- my_court_rating: The court page offers no rating or ranking from a review check-in.
create or replace function public.my_court_rating(p_court_id uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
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
    where ck.user_id = (select id from me) and public.checkin_counts(ck.status, ck.reasons)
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
    where ck.user_id = (select id from me) and public.checkin_counts(ck.status, ck.reasons)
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
$function$;

-- photo_releases_due_at: Matches mark_photo_released.
create or replace function public.photo_releases_due_at(p_at timestamp with time zone, p_limit integer default 100)
returns table(photo_id uuid, source_full text, source_thumb text, copy_full text, copy_thumb text)
language sql
stable security definer
set search_path = ''
as $function$
  select p.id, p.full_path, p.thumb_path, p.friends_full_path, p.friends_thumb_path
  from public.checkin_photos p
  join public.checkins k on k.id = p.checkin_id
  where public.friends_copy_window(p_at)
    and p.released_at is null and p.state = 'ready' and p.share_friends
    and public.checkin_counts(k.status, k.reasons)
    and public.checkin_release_at(k.played_on, k.checked_in_at) <= p_at
    and not exists (
      select 1 from public.moderation_removals r
      where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
    )
  order by p.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$function$;

-- post_court_tip: No tip from a review check-in.
create or replace function public.post_court_tip(p_checkin_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := public.require_social();
  ci public.checkins;
  c public.courts;
  body text := public.clean_tip_text(p_body);
  held boolean;
  t public.court_tips;
begin
  perform pg_advisory_xact_lock(hashtextextended('court_tip:' || me::text, 0));
  select * into ci from public.checkins where id = p_checkin_id and user_id = me;
  if ci.id is null or not public.checkin_counts(ci.status, ci.reasons) then
    raise exception 'Tips come from one of your own verified check-ins.' using errcode = 'invalid_parameter_value';
  end if;
  if ci.checked_in_at < now() - interval '7 days' then
    raise exception 'Tips close 7 days after you play.' using errcode = 'invalid_parameter_value';
  end if;
  select * into c from public.courts where id = ci.court_id;
  if not public.court_reports_ok(c) then
    raise exception 'Tips are not taken at this court.' using errcode = 'invalid_parameter_value';
  end if;
  if body is null or char_length(body) > 140 then
    raise exception 'Keep a tip to one line of 140 characters.' using errcode = 'invalid_parameter_value';
  end if;

  update public.court_tips set state = 'expired'
    where user_id = me and court_id = c.id and state in ('live', 'held') and expires_at <= now();
  if exists (select 1 from public.court_tips where user_id = me and court_id = c.id and state in ('live', 'held')) then
    raise exception 'You already have a tip here. Delete it to leave a new one.' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('court_tip', 5, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most tips for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;

  held := not public.text_is_allowed(body);
  insert into public.court_tips (user_id, court_id, checkin_id, body, state, held_reason, shows_from)
    values (me, c.id, ci.id, body, case when held then 'held' else 'live' end,
            case when held then 'filter' end, greatest(now(), public.checkin_release_at(ci)))
    returning * into t;
  if held then
    insert into public.content_reports (reporter_id, target_kind, target_id, target_user_id, reason, details)
      values (null, 'tip', t.id, me, 'other', 'Held by the word filter before anyone saw it.');
  end if;
  return jsonb_build_object('id', t.id, 'state', t.state, 'shows_from', t.shows_from, 'expires_at', t.expires_at);
end;
$function$;

-- rate_court: No rating from a review check-in (Rule 3), with a plain message.
create or replace function public.rate_court(p_checkin_id uuid, p_meters jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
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
  if 'review_mode' = any (ci.reasons) then
    raise exception 'Check-ins from an App Review account do not open ratings.' using errcode = 'invalid_parameter_value';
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
$function$;

-- rating_form: No rating form for a review check-in.
create or replace function public.rating_form(p_checkin_id uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'court_id', c.id,
    'kind', public.court_kind(c),
    'access', c.access,
    'lit', c.lit,
    'surfaces', case when cardinality(public.rating_surface_choices(c)) >= 2
      then to_jsonb(public.rating_surface_choices(c)) else '[]'::jsonb end
  )
  from public.checkins ck join public.courts c on c.id = ck.court_id
  where ck.id = p_checkin_id and ck.user_id = auth.uid() and not ('review_mode' = any (ck.reasons)) and public.court_is_public(c)
$function$;

-- report_busyness: No live busyness report from a review check-in.
create or replace function public.report_busyness(p_checkin_id uuid, p_courts_free smallint default null::smallint, p_level text default null::text, p_waiting boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
  if 'review_mode' = any (ci.reasons) then
    raise exception 'review_mode' using errcode = 'invalid_parameter_value',
      detail = 'Check-ins from an App Review account do not add reports.';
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
$function$;

-- report_court_condition: No condition report from a review check-in.
create or replace function public.report_court_condition(p_checkin_id uuid, p_kind text, p_value text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then raise exception 'Sign in to report.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot report right now.' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('court_condition:' || me::text, 0));
  select * into ci from public.checkins where id = p_checkin_id and user_id = me;
  if ci.id is null or not public.checkin_counts(ci.status, ci.reasons) or ci.played_on <> today or ci.checked_in_at <= now() - interval '24 hours' then
    raise exception 'Condition reports come from your own verified check-in today.' using errcode = 'invalid_parameter_value';
  end if;
  select * into c from public.courts where id = ci.court_id;
  if not public.court_reports_ok(c) then
    raise exception 'Reports are not taken at this court.' using errcode = 'invalid_parameter_value';
  end if;
  if not ((p_kind = 'nets' and p_value in ('up', 'down'))
       or (p_kind = 'clay' and p_value in ('good', 'wet', 'rough')
           and c.surfaces && array['clay', 'green_clay']::public.court_surface[])) then
    raise exception 'That report does not fit this court.' using errcode = 'invalid_parameter_value';
  end if;
  begin
    perform public.bump_rate('court_condition', 20, 60);
  exception when program_limit_exceeded then
    raise exception 'That is a lot of reports for now. Try again later.' using errcode = 'program_limit_exceeded';
  end;
  insert into public.court_conditions (user_id, court_id, checkin_id, kind, value, reported_on)
    values (me, c.id, ci.id, p_kind, p_value, today)
    on conflict (user_id, court_id, kind, reported_on)
    do update set value = excluded.value, checkin_id = excluded.checkin_id, reported_at = now();
end;
$function$;

-- report_court_price: No price report from a review check-in.
create or replace function public.report_court_price(p_checkin_id uuid, p_amount_cents integer, p_peak boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  ci public.checkins;
  c public.courts;
  med int;
  n int;
  lo int;
  hi int;
begin
  if me is null then raise exception 'Sign in to report.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot report right now.' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('court_price:' || me::text, 0));
  select * into ci from public.checkins where id = p_checkin_id and user_id = me;
  if ci.id is null or not public.checkin_counts(ci.status, ci.reasons) or ci.checked_in_at < now() - interval '7 days' then
    raise exception 'Prices come from one of your own verified check-ins in the last 7 days.' using errcode = 'invalid_parameter_value';
  end if;
  select * into c from public.courts where id = ci.court_id;
  if not public.court_reports_ok(c) or c.access <> 'pay_and_play' then
    raise exception 'Prices are for pay and play venues.' using errcode = 'invalid_parameter_value';
  end if;
  if p_amount_cents is null or p_amount_cents not between 500 and 50000 or p_peak is null then
    raise exception 'Enter what one court hour cost, from $5 to $500.' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.court_price_reports where checkin_id = ci.id) then
    raise exception 'You already reported a price for this session.' using errcode = 'unique_violation';
  end if;
  begin
    perform public.bump_rate('court_price', null, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most price reports for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;
  insert into public.court_price_reports (user_id, court_id, checkin_id, amount_cents, peak, played_on)
    values (me, c.id, ci.id, p_amount_cents, p_peak, ci.played_on);

  select (e ->> 'median_cents')::int, (e ->> 'players')::int into med, n
    from jsonb_array_elements(public.court_price_summary(c.id)) e
    where (e ->> 'peak')::boolean = p_peak;
  if n is null or n < 3 then return; end if;
  select min(p.amount_cents), max(coalesce(p.max_cents, p.amount_cents)) into lo, hi
    from public.court_prices p where p.court_id = c.id and p.kind = 'court_time' and p.unit = 'hour';
  if (lo is null or med < lo * 0.7 or med > hi * 1.3)
     and not exists (
       select 1 from public.review_queue q
       where q.kind::text = 'price_gap' and q.court_id = c.id and q.status = 'open'
     ) then
    insert into public.review_queue (kind, court_id, payload)
      values ('price_gap', c.id, jsonb_build_object(
        'median_cents', med, 'players', n, 'peak', p_peak,
        'published_low_cents', lo, 'published_high_cents', hi,
        'reason', case when lo is null then 'no_published_hourly_price' else 'gap' end));
  end if;
end;
$function$;

-- save_ranking: Ranking (and so top courts) needs a check-in that counts.
create or replace function public.save_ranking(p_list uuid[], p_comparisons jsonb default '[]'::jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  saved int;
begin
  if me is null then raise exception 'Sign in to rank courts.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot rank courts right now.' using errcode = 'insufficient_privilege';
  end if;
  if p_list is null or cardinality(p_list) > 500 or array_position(p_list, null) is not null then
    raise exception 'That list is not valid.' using errcode = 'invalid_parameter_value';
  end if;
  if p_comparisons is null or jsonb_typeof(p_comparisons) <> 'array' or jsonb_array_length(p_comparisons) > 20 then
    raise exception 'Those answers are not valid.' using errcode = 'invalid_parameter_value';
  end if;
  begin
    perform public.bump_rate('save_ranking', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'Too many changes to your list. Try again later.' using errcode = 'program_limit_exceeded';
  end;

  if to_regclass('pg_temp._ranking_eligible') is null then
    create temp table pg_temp._ranking_eligible (court_id uuid primary key, pos int) on commit drop;
  else
    truncate pg_temp._ranking_eligible;
  end if;
  insert into pg_temp._ranking_eligible (court_id, pos)
    select l.court_id, row_number() over (order by l.first_ord)
    from (
      select x.court_id, min(x.ord) as first_ord
      from unnest(p_list) with ordinality x(court_id, ord)
      group by x.court_id
    ) l
    join public.courts c on c.id = l.court_id
    where public.court_is_public(c)
      and exists (
        select 1 from public.checkins ci
        where ci.user_id = me and ci.court_id = l.court_id and public.checkin_counts(ci.status, ci.reasons)
      );

  delete from public.court_rankings where user_id = me;
  insert into public.court_rankings (user_id, court_id, position)
    select me, e.court_id, e.pos from pg_temp._ranking_eligible e;
  get diagnostics saved = row_count;

  insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, tie)
    select me, w.court_id, l.court_id, coalesce((x ->> 'tie')::boolean, false)
    from jsonb_array_elements(p_comparisons) x
    join pg_temp._ranking_eligible w on w.court_id::text = x ->> 'winner'
    join pg_temp._ranking_eligible l on l.court_id::text = x ->> 'loser'
    where jsonb_typeof(x) = 'object' and w.court_id <> l.court_id
      and coalesce(jsonb_typeof(x -> 'tie'), 'boolean') = 'boolean';
  return saved;
end;
$function$;

-- set_photo_sharing: Matches court_gallery_check.
create or replace function public.set_photo_sharing(p_photo_id uuid, p_share_friends boolean default null::boolean, p_gallery boolean default null::boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare me uuid := auth.uid(); p public.checkin_photos; k public.checkins; c public.courts;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('photo_sharing', 60, 300);
  select * into p from public.checkin_photos where id = p_photo_id and user_id = me for update;
  if p.id is null or p.state = 'removed' then
    raise exception 'no_photo' using errcode = 'invalid_parameter_value';
  end if;

  if p_share_friends is not null then
    update public.checkin_photos set share_friends = p_share_friends where id = p.id;
  end if;

  if p_gallery is false and (p.gallery_opt_in or p.gallery_state <> 'none') then
    update public.checkin_photos
      set gallery_opt_in = false,
          gallery_state = case when gallery_state = 'rejected' then 'rejected' else 'none' end
      where id = p.id;
    update public.review_queue set status = 'dismissed'
      where photo_id = p.id and kind = 'photo_gallery' and status = 'open';
    delete from public.court_gallery where photo_id = p.id;
  elsif p_gallery is true and not p.gallery_opt_in then
    select * into k from public.checkins where id = p.checkin_id;
    select * into c from public.courts where id = p.court_id;
    if not (
      public.social_eligible(me)
      and p.kind = 'court' and p.source = 'camera'
      and p.state in ('uploading', 'screening', 'ready')
      and p.gallery_state in ('none')
      and coalesce((p.screen ->> 'face_count')::int, 0) = 0
      and public.checkin_counts(k.status, k.reasons) and p.created_at <= k.checked_in_at + interval '3 hours'
      and public.court_allows_gallery(c)
    ) then
      raise exception 'not_gallery_eligible' using errcode = 'invalid_parameter_value';
    end if;
    update public.checkin_photos set gallery_opt_in = true where id = p.id;
    -- Already screened: queue it for a person now. Otherwise photo-process queues it.
    if p.state = 'ready' and p.screened_at is not null then
      update public.checkin_photos set gallery_state = 'queued' where id = p.id;
      insert into public.review_queue (kind, court_id, photo_id, payload)
        values ('photo_gallery', p.court_id, p.id, '{}');
    end if;
  end if;
end;
$function$;

-- start_photo: A review check-in photo is never offered to the gallery.
create or replace function public.start_photo(p_checkin_id uuid, p_kind public.photo_kind, p_source public.photo_source, p_share_friends boolean default true, p_gallery boolean default false)
returns table(photo_id uuid, full_path text, thumb_path text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  k public.checkins;
  c public.courts;
  window_len interval;
  gallery boolean;
  v_id uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if not public.app_flag('photos_enabled') then
    raise exception 'photos_off' using errcode = 'feature_not_supported';
  end if;
  if not public.social_eligible(me) then
    raise exception 'not_eligible' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_source is null then
    raise exception 'no_checkin' using errcode = 'invalid_parameter_value';
  end if;

  select * into k from public.checkins ck
    where ck.id = p_checkin_id and ck.user_id = me and ck.status in ('verified', 'pending')
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = ck.id);
  if k.id is null or k.court_id is null then
    raise exception 'no_checkin' using errcode = 'invalid_parameter_value';
  end if;

  select * into c from public.courts where id = k.court_id;
  if c.id is null or not public.court_is_public(c) or public.court_photo_policy_of(c) = 'forbidden' then
    raise exception 'venue_forbids' using errcode = 'invalid_parameter_value';
  end if;

  window_len := case
    when p_source = 'library' then interval '48 hours'
    when p_kind = 'me' then interval '6 hours'
    else interval '3 hours'
  end;
  if now() > k.checked_in_at + window_len then
    raise exception 'window_closed' using errcode = 'invalid_parameter_value';
  end if;

  if exists (select 1 from public.checkin_photos x where x.checkin_id = k.id and x.kind = p_kind) then
    raise exception 'already_has_photo' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('photo', 6, 12);
  exception when program_limit_exceeded then
    raise exception 'rate_limited' using errcode = 'program_limit_exceeded';
  end;

  gallery := coalesce(p_gallery, false) and p_kind = 'court' and p_source = 'camera'
    and public.checkin_counts(k.status, k.reasons) and public.court_allows_gallery(c);

  insert into public.checkin_photos (user_id, checkin_id, court_id, played_on, kind, source, share_friends, gallery_opt_in)
    values (me, k.id, k.court_id, k.played_on, p_kind, p_source, coalesce(p_share_friends, true), gallery)
    returning id into v_id;

  return query select p.id, p.full_path, p.thumb_path from public.checkin_photos p where p.id = v_id;
end;
$function$;

-- weekly_open_courts: A court's play count leaves review check-ins out (the home borough is the player's own).
create or replace function public.weekly_open_courts(p_user uuid, p_saturday date)
returns table(court_id uuid, place text)
language sql
stable security definer
set search_path = ''
as $function$
  with home as (
    select distinct c.borough
    from public.checkins k join public.courts c on c.id = k.court_id
    where k.user_id = p_user and k.status = 'verified' and k.checked_in_at > now() - interval '180 days'
      and c.borough is not null
  ),
  cand as (
    select c.id, c.venue_id, c.name, c.hours, 1 as pri from public.saved_courts s
      join public.courts c on c.id = s.court_id
      where s.user_id = p_user and s.kind = 'want_to_play'
    union all
    select c.id, c.venue_id, c.name, c.hours, 2 from public.courts c
      where c.borough in (select borough from home) and c.hours is not null
        and c.access in ('public', 'permit', 'pay_and_play')
  ),
  ok as (
    select x.*,
      (select count(*) from public.checkins k
        where k.court_id = x.id and public.checkin_counts(k.status, k.reasons) and k.checked_in_at > now() - interval '60 days') as plays
    from cand x join public.courts c on c.id = x.id
    where public.court_is_public(c) and c.status = 'open'
      and (public.court_in_season(c.season_open_md, c.season_close_md, p_saturday)
        or public.court_in_season(c.season_open_md, c.season_close_md, p_saturday + 1))
      and (x.hours is null or public.hours_open_weekend(x.hours))
  ),
  one as (
    select distinct on (coalesce(o.venue_id, o.id)) o.id, coalesce(v.name, o.name) as place, o.pri, o.plays
    from ok o left join public.venues v on v.id = o.venue_id
    order by coalesce(o.venue_id, o.id), o.pri, o.plays desc, o.name
  )
  select one.id, one.place from one order by one.pri, one.plays desc, one.place limit 3
$function$;
