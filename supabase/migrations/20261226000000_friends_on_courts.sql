-- Friends on courts (docs/specs/social-safety.md, "Friends on courts"). No new tables:
-- two readers over follows, check-ins and rankings, both behind the one visibility
-- predicate checkin_visible_to_friend, so the court page, the grouped feed,
-- friends_activity and photos cannot drift apart.
--
-- Rules enforced here:
--   Rule 1: friends only (accepted follow, 18+ and current terms on both sides, no block
--     either way) and delayed (New York midnight two days after the day played, and at
--     least 24 hours after the check-in). Court and day only, never a time. Members
--     clubs, schools, hidden and removed check-ins never count. A court the friend muted
--     never counts, and neither does any court of the same venue (a Parks site and its
--     bubble are one place, so muting one mutes the place).
--   Rankings stay private: court_friends returns only how many friends have the court (or
--     its venue) in their top 10, never who or where, and only from 3 friends up. A
--     friend counts only once one of their check-ins there is released to the caller, so
--     a fresh ranking cannot reveal where someone played today.
--   Rule 5: both readers need the social gate (require_social) and are rate limited.

-- One visibility predicate, now muting the whole venue ------------------------------

-- Same as before except the mute check: a mute on any row of the check-in court's venue
-- hides it. CREATE OR REPLACE keeps the existing privileges (none for clients).
create or replace function public.checkin_visible_to_friend(k public.checkins, viewer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(viewer is not null and k.user_id <> viewer and exists (
    select 1
    from public.follows f
    join public.courts c on c.id = k.court_id
    where f.follower_id = viewer and f.followee_id = k.user_id and f.status = 'accepted'
      and public.social_eligible(viewer)
      and public.social_eligible(k.user_id)
      and not public.is_blocked_between(viewer, k.user_id)
      and k.status = 'verified' and not k.hide_from_activity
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
$$;
revoke all on function public.checkin_visible_to_friend(public.checkins, uuid) from public, anon, authenticated;

-- Court page -------------------------------------------------------------------------

-- Friends who played at this court or its venue, and how many friends rank it.
-- Returns {"played": [{"username", "last_played_on", "days"}] (at most 5, latest first),
--          "more": friends beyond those 5,
--          "ranked_top10": friends with it in their top 10, or null under 3}.
-- A court that is not public, or is a members club or school, returns the empty answer.
create function public.court_friends(p_court_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.require_social();
  c public.courts;
  played jsonb;
  total int;
  ranked int;
begin
  perform public.bump_rate('court_friends', 240, 2000);
  select * into c from public.courts x where x.id = p_court_id;
  if c.id is null or not public.court_is_public(c) or c.access not in ('public', 'permit', 'pay_and_play') then
    return jsonb_build_object('played', '[]'::jsonb, 'more', 0, 'ranked_top10', null);
  end if;

  with here as (
    select x.id from public.courts x
    where x.id = c.id or (c.venue_id is not null and x.venue_id = c.venue_id)
  ),
  per_friend as (
    select k.user_id, max(k.played_on) as last_day, count(distinct k.played_on) as days
    from public.follows f
    join public.checkins k on k.user_id = f.followee_id
    where f.follower_id = me and f.status = 'accepted'
      and k.court_id in (select id from here)
      and public.checkin_visible_to_friend(k, me)
    group by k.user_id
  ),
  ranked_rows as (
    select pf.days, pf.last_day, p.username,
      row_number() over (order by pf.last_day desc, p.username) as rn
    from per_friend pf join public.profiles p on p.id = pf.user_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object('username', r.username, 'last_played_on', r.last_day, 'days', r.days)
      order by r.rn) filter (where r.rn <= 5), '[]'::jsonb),
    count(*)
  into played, total
  from ranked_rows r;

  select count(distinct cr.user_id) into ranked
  from public.follows f
  join public.court_rankings cr on cr.user_id = f.followee_id
  where f.follower_id = me and f.status = 'accepted'
    and cr.position <= 10
    and cr.court_id in (
      select x.id from public.courts x
      where x.id = c.id or (c.venue_id is not null and x.venue_id = c.venue_id)
    )
    and exists (
      select 1 from public.checkins k
      where k.user_id = cr.user_id and k.court_id = cr.court_id
        and public.checkin_visible_to_friend(k, me)
    );

  return jsonb_build_object(
    'played', played,
    'more', greatest(total - 5, 0),
    'ranked_top10', case when ranked >= 3 then ranked end
  );
end;
$$;

-- Friends feed -----------------------------------------------------------------------

-- Released activity grouped by friend and day, newest day first, the last 30 days only.
-- One row per friend and day: the places played (a venue once, by its name) and the
-- check-in ids behind them (for reports). Keyset pages: pass the last row's played_on and
-- username to get the next page.
create function public.friends_feed(
  p_before_day date default null,
  p_after_username text default null,
  p_limit integer default 20
)
returns table (username text, played_on date, places jsonb, checkin_ids uuid[])
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social();
begin
  perform public.bump_rate('friends_feed', 120, 1000);
  return query
    with vis as (
      select k.user_id, k.id as checkin_id, k.played_on,
        coalesce(c.venue_id, c.id) as place, coalesce(v.name, c.name) as label, c.id as court_id
      from public.follows f
      join public.checkins k on k.user_id = f.followee_id
      join public.courts c on c.id = k.court_id
      left join public.venues v on v.id = c.venue_id
      where f.follower_id = me and f.status = 'accepted'
        and k.played_on >= (now() at time zone 'America/New_York')::date - 30
        and public.checkin_visible_to_friend(k, me)
    ),
    days as (
      select vis.user_id, vis.played_on, pr.username, array_agg(vis.checkin_id order by vis.checkin_id) as ids
      from vis join public.profiles pr on pr.id = vis.user_id
      group by vis.user_id, vis.played_on, pr.username
    ),
    page as (
      select d.* from days d
      where p_before_day is null
         or d.played_on < p_before_day
         or (d.played_on = p_before_day and d.username > coalesce(p_after_username, ''))
      order by d.played_on desc, d.username
      limit least(greatest(coalesce(p_limit, 20), 1), 50)
    )
    select pg.username, pg.played_on,
      (select jsonb_agg(jsonb_build_object('court_id', pl.court_id, 'name', pl.label) order by pl.label)
       from (
         select min(x.label) as label, (array_agg(x.court_id order by x.label, x.court_id))[1] as court_id
         from vis x where x.user_id = pg.user_id and x.played_on = pg.played_on
         group by x.place
       ) pl),
      pg.ids
    from page pg
    order by pg.played_on desc, pg.username;
end;
$$;

revoke all on function public.court_friends(uuid) from public, anon;
revoke all on function public.friends_feed(date, text, integer) from public, anon;
grant execute on function public.court_friends(uuid) to authenticated;
grant execute on function public.friends_feed(date, text, integer) to authenticated;
