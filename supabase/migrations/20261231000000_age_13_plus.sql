-- Paume stays 13+, with adult-only social (founder decision 2026-12-17 00:03Z; privacy counsel's
-- conditions of 2026-12-16; docs/decisions.md; docs/specs/social-safety.md "Teens").
-- Risk review, not legal advice: an attorney confirms the state law reading.
--
-- What the database enforces for an account whose age band is not '18_plus':
--   - Friends, follow requests, invites, hits and tips already need social_eligible (18_plus,
--     a username, the current terms, not suspended). This migration closes the two readers that
--     did not check: rotate_invite_code (an invite code is a Friends feature) and the hit link
--     readers hit_view and hit_preview, which now return nothing to a signed-in teen, so a teen
--     never sees who plans to be at a court and when. hit_preview stays open to signed-out
--     callers: that is the link preview the host chose to send.
--   - Notifications (notification_wanted, which notify_enqueue, notify_enqueue_planned and
--     push_claim all ask): no streak reminder unless the band is 18_plus (Connecticut's rule on
--     features that push minors to keep using an app; an unanswered band counts as not yet
--     known, so it gets none either), and no friend or hit pushes unless 18_plus (a teen cannot
--     have any; this is the backstop). Court alerts, rate nudges, permit reminders and the weekly
--     open-courts note stay: they are about the player's own play and saved courts. An
--     under-13 account (queued for deletion) gets nothing.
--   - end_minor_social also drops pending streak reminders and hit pushes.
-- Condition and price reports stay open to teens: they never carry a username, count players,
-- and show prices only from 3 players (court_condition_summary, court_price_summary), like
-- busyness. Check-ins, ratings, rankings, Stadium, saved courts, the hit log without friends,
-- the permit wallet, the passport and the year in review need no age check.

-- Helper: the account's band is known and 18 or over. Internal.
create function public.age_band_adult(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.age_band = '18_plus')
$$;
revoke all on function public.age_band_adult(uuid) from public, anon, authenticated;

-- Helper: the account said (or a moderator marked) it is under 18. Internal.
create function public.age_band_minor(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.age_band in ('13_17', 'under_13'))
$$;
revoke all on function public.age_band_minor(uuid) from public, anon, authenticated;

-- Notifications -------------------------------------------------------------------------------

create or replace function public.notification_wanted(p_user uuid, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    -- Under 13: the account is on its way out; nothing is sent.
    when exists (select 1 from public.profiles p where p.id = p_user and p.age_band = 'under_13') then false
    -- 18+ only: streaks (no streak pushes for teens, or before the age is known), and every
    -- friend and hit push (teens never have Friends or hits).
    when p_kind in ('streak_reminder', 'friend_request', 'friend_accepted', 'hit_joined', 'hit_left',
                    'hit_cancelled', 'hit_reminder')
         and not public.age_band_adult(p_user) then false
    else coalesce((
      select case p_kind
        when 'friend_request' then p.friend_request
        when 'friend_accepted' then p.friend_accepted
        when 'hit_joined' then p.hit_joined
        when 'hit_left' then p.hit_left
        when 'hit_cancelled' then p.hit_cancelled
        when 'hit_reminder' then p.hit_reminder
        when 'weekly_open' then p.weekly_open
        when 'court_alert' then p.court_alert
        when 'rate_nudge' then p.rate_nudge
        when 'streak_reminder' then p.streak_reminder
        when 'permit_reminder' then p.permit_reminder
      end
      from public.notification_prefs p where p.user_id = p_user
    ), p_kind in ('friend_request', 'friend_accepted', 'hit_joined', 'hit_left', 'hit_cancelled', 'hit_reminder',
                  'court_alert', 'rate_nudge', 'streak_reminder', 'permit_reminder'))
  end
$$;
revoke all on function public.notification_wanted(uuid, text) from public, anon, authenticated;

create or replace function public.end_minor_social(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.follows where follower_id = p_user or followee_id = p_user;
  -- Friends tagged in hit logs, both ways: a minor is never shown to adults or adults to a minor.
  delete from public.hit_log_partners where partner_id = p_user or user_id = p_user;
  update public.hit_players p set status = 'out', updated_at = now()
    from public.hits h
    where p.hit_id = h.id and p.user_id = p_user and p.status = 'in'
      and h.starts_at + make_interval(mins => h.duration_min::int) > now();
  update public.hits set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now())
    where host_id = p_user and status = 'open'
      and starts_at + make_interval(mins => duration_min::int) > now();
  delete from public.notification_outbox
    where user_id = p_user and status = 'pending'
      and kind in ('hit_reminder', 'hit_joined', 'hit_left', 'hit_cancelled', 'friend_request', 'friend_accepted',
                   'streak_reminder');
end;
$$;
revoke all on function public.end_minor_social(uuid) from public, anon, authenticated;

-- Invites -------------------------------------------------------------------------------------

-- my_invite_code already needs the social gate; a new code does too.
create or replace function public.rotate_invite_code() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social();
begin
  perform public.bump_rate('invite_rotate', 10, 30);
  return public.set_invite_code(me);
end;
$$;

-- Hit links -----------------------------------------------------------------------------------

create or replace function public.hit_preview(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h public.hits := public.hit_by_code(p_code); me uuid := auth.uid();
begin
  if h.id is null then return null; end if;
  -- A signed-in account that is not a known adult (teen, or age not answered yet) never sees
  -- who plans to play where and when; the app asks the age first.
  if me is not null and not public.age_band_adult(me) then return null; end if;
  if me is not null and public.is_blocked_between(me, h.host_id) then return null; end if;
  return public.hit_preview_json(h);
end;
$$;

create or replace function public.hit_view(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
  base jsonb;
  v_role text;
  v_removed boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if not public.age_band_adult(me) then return null; end if;
  if h.id is null or public.is_blocked_between(me, h.host_id) then return null; end if;
  base := public.hit_preview_json(h);
  if base is null then return null; end if;
  v_role := case when h.host_id = me then 'host'
    else (select p.status from public.hit_players p where p.hit_id = h.id and p.user_id = me) end;
  v_removed := exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me and p.removed_at is not null);
  base := base || jsonb_build_object(
    'role', v_role,
    'joinable', h.status = 'open' and h.host_id <> me and not v_removed
      and now() < h.starts_at + make_interval(mins => h.duration_min)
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
