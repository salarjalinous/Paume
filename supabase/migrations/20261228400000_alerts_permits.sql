-- Planning notifications and the permit wallet (docs/specs/notifications.md section 8,
-- docs/specs/seasons-permits.md; blind tester review 2026-12-16; founder decision
-- 2026-12-16, "lean on adding").
--
-- Four new kinds, each with its own switch in notification_prefs:
--   court_alert      a court you saved (or a row of its venue) reopens, changes its listed
--                    hours, or changes its listed prices. At most once per venue per week.
--   rate_nudge       the morning after a verified check-in you have not rated, while
--                    rate_court would still take the rating (48 hours). Never for pending.
--   streak_reminder  Saturday 9 AM: your weekly streak of 2 or more weeks ends Sunday unless
--                    you play this weekend.
--   permit_reminder  one note a week before the season permit in your wallet runs out.
--
-- Shared limits for these "planning" kinds (notify_enqueue_planned):
--   Quiet hours: never delivered between 9 PM and 8 AM New York, whatever the player's own
--     quiet hours switch says. Checked when queued, again when push_claim picks messages
--     (defer_planning_quiet), and once more in push-send (push_defer).
--   Daily caps: court_alert 2, the others 1 each, and 3 planning messages in all, per player
--     per New York day.
--
-- Privacy and rules:
--   Rule 1: every message goes only to the player it is about. A rate nudge names the court
--     of the player's own check-in, to that player, the next morning; nothing tells anyone
--     else where they played, and the check-in tables still have no notify trigger.
--   Saved courts stay private: alerts are computed on the server and only the saver hears.
--   court_alert_state holds public catalog facts only (status, season, hours, a price
--     digest), no player data, and has no client grant.
--   permit_wallet keeps only that a player holds an NYC Parks season permit and its expiry
--     date: no permit number, no photo, no name. Own row only (RLS), deleted with the
--     account, and purged 60 days after the permit expires.

-- Preferences ---------------------------------------------------------------------------

alter table public.notification_prefs
  add column court_alert boolean not null default true,
  add column rate_nudge boolean not null default true,
  -- On by default (docs/decisions.md, "Planning notifications"): it is about the player's
  -- own record, at most once a week, and only when the streak is about to end.
  add column streak_reminder boolean not null default true,
  add column permit_reminder boolean not null default true;

grant select (court_alert, rate_nudge, streak_reminder, permit_reminder) on public.notification_prefs to authenticated;
grant insert (court_alert, rate_nudge, streak_reminder, permit_reminder) on public.notification_prefs to authenticated;
grant update (court_alert, rate_nudge, streak_reminder, permit_reminder) on public.notification_prefs to authenticated;

-- Outbox: new kinds and routes ------------------------------------------------------------

alter table public.notification_outbox drop constraint notification_outbox_kind_check;
alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in (
  'friend_request', 'friend_accepted', 'hit_joined', 'hit_left', 'hit_cancelled', 'hit_reminder', 'weekly_open',
  'court_alert', 'rate_nudge', 'streak_reminder', 'permit_reminder'
));
alter table public.notification_outbox drop constraint notification_outbox_url_check;
alter table public.notification_outbox add constraint notification_outbox_url_check check (
  url ~ '^/(friends|home|seasons|permit|h/[A-Za-z0-9]{12}|court/[0-9a-f-]{36}|rate/[0-9a-f-]{36})$'
);

-- Whether a player wants this kind. No row means the defaults: everything on but weekly_open.
create or replace function public.notification_wanted(p_user uuid, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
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
$$;

-- Planning kinds: quiet window and caps ----------------------------------------------------

create function public.notify_planning_kind(p_kind text) returns boolean
language sql immutable set search_path = '' as $$
  select p_kind in ('court_alert', 'rate_nudge', 'streak_reminder', 'permit_reminder')
$$;

-- Most messages of one planning kind per player per New York day.
create function public.notify_planning_cap(p_kind text) returns integer
language sql immutable set search_path = '' as $$
  select case p_kind when 'court_alert' then 2 else 1 end
$$;

-- When a planning message may go out: after the player's own quiet hours and never between
-- 9 PM (1260) and 8 AM (480) New York.
create function public.notify_planning_at(p_user uuid, p_at timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select greatest(public.notification_send_at(p_user, p_at), public.quiet_release_at(p_at, 1260, 480))
$$;

-- Queues one planning message, or does nothing (returns null) when the kind is off, the
-- player has no device, it would arrive after it expires, or the daily caps are reached.
create function public.notify_enqueue_planned(
  p_user uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_url text,
  p_dedupe text,
  p_expires timestamptz,
  p_now timestamptz default now()
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_at timestamptz; v_day date; v_id bigint;
begin
  if p_user is null or not public.notify_planning_kind(p_kind) or not public.notification_wanted(p_user, p_kind) then
    return null;
  end if;
  if not exists (select 1 from public.push_tokens t where t.user_id = p_user) then return null; end if;
  v_at := public.notify_planning_at(p_user, p_now);
  if p_expires is not null and v_at >= p_expires then return null; end if;
  v_day := (v_at at time zone 'America/New_York')::date;
  if (
    select count(*) from public.notification_outbox o
    where o.user_id = p_user and o.kind = p_kind and o.status in ('pending', 'sending', 'sent')
      and (o.send_after at time zone 'America/New_York')::date = v_day
  ) >= public.notify_planning_cap(p_kind) then
    return null;
  end if;
  if (
    select count(*) from public.notification_outbox o
    where o.user_id = p_user and public.notify_planning_kind(o.kind) and o.status in ('pending', 'sending', 'sent')
      and (o.send_after at time zone 'America/New_York')::date = v_day
  ) >= 3 then
    return null;
  end if;
  begin
    insert into public.notification_outbox (user_id, kind, title, body, url, dedupe_key, send_after, expires_at)
      values (p_user, p_kind, left(p_title, 80), left(p_body, 240), p_url, left(p_dedupe, 200), v_at, p_expires)
      on conflict (dedupe_key) do nothing
      returning id into v_id;
  exception when others then
    raise warning 'notification dropped (%): %', p_kind, sqlerrm;
    return null;
  end;
  return v_id;
end;
$$;

-- Moves planning messages that fall due inside 9 PM to 8 AM New York to 8 AM. Called by
-- push_claim before it picks messages. Returns how many moved.
create function public.defer_planning_quiet(p_at timestamptz) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare v_release timestamptz := public.quiet_release_at(p_at, 1260, 480); n int;
begin
  if v_release <= p_at then return 0; end if;
  update public.notification_outbox o set send_after = v_release
    where o.status = 'pending' and public.notify_planning_kind(o.kind) and o.send_after <= p_at;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- push-send's own guard: messages it claimed but will not send now (a planning message in
-- quiet hours) go back to the queue for 8 AM, without spending an attempt.
create function public.push_defer(p_ids bigint[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.notification_outbox o
    set status = 'pending', attempts = greatest(o.attempts - 1, 0), claimed_at = null,
        send_after = greatest(public.quiet_release_at(now(), 1260, 480), now() + interval '1 minute')
    where o.id = any (coalesce(p_ids, '{}')) and o.status = 'sending';
end;
$$;

-- push_claim as in 20261226100000_push_notifications.sql, now deferring planning messages
-- that are due inside 9 PM to 8 AM New York before it picks.
create or replace function public.push_claim(p_limit integer default 500)
returns table (outbox_id bigint, token text, title text, body text, url text, kind text)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update public.notification_outbox o
    set status = case when o.attempts >= 3 then 'failed' else 'pending' end,
        error = case when o.attempts >= 3 then 'stuck in sending' else o.error end
    where o.status = 'sending' and o.claimed_at < now() - interval '10 minutes';
  update public.notification_outbox o set status = 'expired'
    where o.status = 'pending' and o.expires_at is not null and o.expires_at <= now();
  update public.notification_outbox o set status = 'skipped'
    where o.status = 'pending' and o.send_after <= now()
      and (not public.notification_wanted(o.user_id, o.kind)
        or not exists (select 1 from public.push_tokens t where t.user_id = o.user_id));
  update public.notification_outbox o set title = null, body = null
    where o.status in ('expired', 'skipped', 'failed') and (o.title is not null or o.body is not null);
  perform public.defer_planning_quiet(now());

  return query
    with picked as (
      select x.id from public.notification_outbox x
      where x.status = 'pending' and x.send_after <= now()
      order by x.send_after, x.id
      limit least(greatest(coalesce(p_limit, 500), 1), 1000)
      for update skip locked
    ),
    claimed as (
      update public.notification_outbox o
        set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
        from picked where o.id = picked.id
        returning o.id, o.user_id, o.title, o.body, o.url, o.kind
    )
    select c.id, t.token, c.title, c.body, c.url, c.kind
    from claimed c join public.push_tokens t on t.user_id = c.user_id
    order by c.id, t.token;
end;
$$;

-- How players know a court: its venue's name when it has one, else the court's.
create function public.notify_court_place(p_court uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(v.name, ''), c.name)
  from public.courts c left join public.venues v on v.id = c.venue_id
  where c.id = p_court
$$;

-- 1. Saved-court alerts -------------------------------------------------------------------

-- The catalog facts an alert compares, per court that someone saved (or that shares a
-- venue with a saved court). Public catalog data only; service role only.
create table public.court_alert_state (
  court_id uuid primary key references public.courts (id) on delete cascade,
  status text not null,
  in_season boolean not null,
  hours jsonb,
  -- md5 of the court's listed prices (kind, unit, amounts), null when none are listed.
  price_sig text,
  updated_at timestamptz not null default now()
);
alter table public.court_alert_state enable row level security;
revoke all on public.court_alert_state from anon, authenticated;

-- A digest of a court's listed prices. Labels and notes are left out, so rewording a price
-- is not a change; a new amount, range, unit or kind is.
create function public.court_price_sig(p_court uuid) returns text
language sql stable security definer set search_path = '' as $$
  select md5(string_agg(
    format('%s|%s|%s|%s', p.kind, p.unit, p.amount_cents, coalesce(p.max_cents::text, '')), ';'
    order by p.kind, p.unit, p.amount_cents, p.max_cents nulls first))
  from public.court_prices p where p.court_id = p_court
  having count(*) > 0
$$;

-- Today's facts for every public court that a saved court stands for (itself and its venue).
create function public.court_alert_current(p_today date)
returns table (court_id uuid, venue_id uuid, status text, in_season boolean, hours jsonb, price_sig text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.venue_id, c.status::text,
    public.court_in_season(c.season_open_md, c.season_close_md, p_today), c.hours, public.court_price_sig(c.id)
  from public.courts c
  where public.court_is_public(c)
    and (
      exists (select 1 from public.saved_courts s where s.court_id = c.id)
      or (c.venue_id is not null and exists (
        select 1 from public.saved_courts s join public.courts sc on sc.id = s.court_id where sc.venue_id = c.venue_id))
    )
$$;

-- Compares today's facts with the last run and tells each player who saved the court (or a
-- row of its venue) about a reopening, new listed prices, or new listed hours, in that order
-- of importance and once per venue per week. The first run for a court only records it.
-- Hourly through pg_cron; a message queued at night waits for 8 AM. Returns how many queued.
create function public.enqueue_court_alerts(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := (p_now at time zone 'America/New_York')::date;
  r record;
  u uuid;
  v_key uuid;
  v_place text;
  v_title text;
  v_body text;
  n int := 0;
begin
  for r in
    select cur.court_id, cur.venue_id,
      (s.status = 'closed' or not s.in_season) and cur.status = 'open' and cur.in_season as reopened,
      not s.in_season and cur.in_season as season_start,
      s.hours is not null and cur.hours is not null and s.hours <> cur.hours as hours_changed,
      s.price_sig is not null and cur.price_sig is not null and s.price_sig <> cur.price_sig as price_changed
    from public.court_alert_current(v_today) cur
    join public.court_alert_state s on s.court_id = cur.court_id
    order by cur.court_id
  loop
    continue when not (r.reopened or r.hours_changed or r.price_changed);
    v_place := public.notify_court_place(r.court_id);
    if r.reopened and r.season_start then
      v_title := 'Open for the season';
      v_body := v_place || ' is open for the season.';
    elsif r.reopened then
      v_title := 'Open again';
      v_body := v_place || ' is open again.';
    elsif r.price_changed then
      v_title := 'Prices changed';
      v_body := 'The listed prices at ' || v_place || ' changed. See what it costs now.';
    else
      v_title := 'New hours';
      v_body := 'The listed hours at ' || v_place || ' changed. See when it is open.';
    end if;
    v_key := coalesce(r.venue_id, r.court_id);
    for u in
      select distinct s.user_id from public.saved_courts s join public.courts sc on sc.id = s.court_id
      where s.court_id = r.court_id or (r.venue_id is not null and sc.venue_id = r.venue_id)
      order by s.user_id
    loop
      continue when exists (
        select 1 from public.notification_outbox o
        where o.user_id = u and o.kind = 'court_alert'
          and o.dedupe_key like format('court_alert:%s:%s:%%', u, v_key)
          and o.created_at > p_now - interval '7 days'
      );
      if public.notify_enqueue_planned(
        u, 'court_alert', v_title, v_body, '/court/' || r.court_id,
        format('court_alert:%s:%s:%s', u, v_key, v_today), p_now + interval '3 days', p_now) is not null then
        n := n + 1;
      end if;
    end loop;
  end loop;

  insert into public.court_alert_state as s (court_id, status, in_season, hours, price_sig, updated_at)
    select cur.court_id, cur.status, cur.in_season, cur.hours, cur.price_sig, p_now
    from public.court_alert_current(v_today) cur
    on conflict (court_id) do update
      set status = excluded.status, in_season = excluded.in_season, hours = excluded.hours,
          price_sig = excluded.price_sig, updated_at = excluded.updated_at;
  -- Courts nobody saves any more: forget them, so a later save starts fresh.
  delete from public.court_alert_state s
    where not exists (select 1 from public.court_alert_current(v_today) cur where cur.court_id = s.court_id);
  return n;
end;
$$;

-- 2. "Rate X?" nudge ----------------------------------------------------------------------

-- 9 AM to noon New York: for each player, their latest verified check-in from yesterday
-- that rate_court would still take (my_court_rating's gates: 48 hours, inside listed hours,
-- not rated, no rating at that court in 7 days, not suspended, a public court) and that
-- leaves at least an hour to rate. Pending and rejected check-ins never count. One per
-- check-in (dedupe) and one a day (cap). Hourly through pg_cron.
create function public.enqueue_rate_nudges(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  r record;
  n int := 0;
begin
  if extract(hour from lt) not between 9 and 11 then return 0; end if;
  for r in
    select distinct on (ck.user_id) ck.id, ck.user_id, ck.court_id, ck.checked_in_at
    from public.checkins ck join public.courts c on c.id = ck.court_id
    where ck.status = 'verified'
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
      r.user_id, 'rate_nudge', 'Rate ' || public.notify_court_place(r.court_id) || '?',
      'You played there yesterday. Ratings stay open for 48 hours after you play.',
      '/rate/' || r.id, format('rate_nudge:%s', r.id), r.checked_in_at + interval '48 hours', p_now) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- 3. Saturday streak reminder ---------------------------------------------------------------

-- Saturday 9 AM to noon New York: players whose weekly streak (consecutive Monday-to-Sunday
-- weeks with a verified check-in, as lib/streak/weekly.ts counts it) is 2 weeks or more
-- through last week and who have no verified or pending check-in this week. Hourly on
-- Saturdays through pg_cron; once per player per Saturday.
create function public.enqueue_streak_reminders(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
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
      where k.status = 'verified' and k.played_on >= v_week - 7 * 104 and k.played_on < v_week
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
$$;

-- 4. Permit wallet --------------------------------------------------------------------------

-- That a player holds an NYC Parks tennis season permit, and when it runs out. Nothing
-- else: no permit number, no photo, no name. One row per player.
create table public.permit_wallet (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  permit text not null default 'nyc_parks_tennis_season' check (permit in ('nyc_parks_tennis_season')),
  expires_on date not null,
  -- The expiry the reminder was queued for, so it is sent once; a new date re-arms it.
  reminded_for date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.permit_wallet enable row level security;
revoke all on public.permit_wallet from anon, authenticated;
grant select (user_id, permit, expires_on, reminded_for, created_at, updated_at), delete
  on public.permit_wallet to authenticated;
grant insert (user_id, permit, expires_on) on public.permit_wallet to authenticated;
grant update (permit, expires_on) on public.permit_wallet to authenticated;

create policy permit_wallet_own_read on public.permit_wallet
  for select to authenticated using (user_id = (select auth.uid()));
create policy permit_wallet_own_insert on public.permit_wallet
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy permit_wallet_own_update on public.permit_wallet
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy permit_wallet_own_delete on public.permit_wallet
  for delete to authenticated using (user_id = (select auth.uid()));

-- A sane expiry (from 30 days ago to 2 years ahead, New York date), the reminder re-armed
-- when the date changes, and updated_at kept.
create function public.permit_wallet_check() returns trigger
language plpgsql set search_path = '' as $$
declare v_today date := (now() at time zone 'America/New_York')::date;
begin
  if tg_op = 'INSERT' or new.expires_on is distinct from old.expires_on then
    if new.expires_on < v_today - 30 or new.expires_on > v_today + 730 then
      raise exception 'permit expiry must be within two years' using errcode = 'check_violation';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if new.expires_on is distinct from old.expires_on then new.reminded_for := null; end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger permit_wallet_check before insert or update on public.permit_wallet
  for each row execute function public.permit_wallet_check();
revoke all on function public.permit_wallet_check() from public, anon, authenticated;

-- 9 AM to noon New York: one reminder when the permit runs out within 7 days (today
-- included), once per expiry date. Hourly through pg_cron.
create function public.enqueue_permit_reminders(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  r public.permit_wallet;
  n int := 0;
begin
  if extract(hour from lt) not between 9 and 11 then return 0; end if;
  for r in
    select w.* from public.permit_wallet w
    where w.expires_on between lt::date and lt::date + 7 and w.reminded_for is distinct from w.expires_on
    order by w.user_id
  loop
    if public.notify_enqueue_planned(
      r.user_id, 'permit_reminder', 'Permit reminder',
      case when r.expires_on = lt::date then 'Your NYC Parks tennis permit runs out today.'
        else 'Your NYC Parks tennis permit runs out ' || to_char(r.expires_on, 'Dy, Mon FMDD') || '.' end,
      '/permit', format('permit_reminder:%s:%s', r.user_id, r.expires_on),
      ((r.expires_on + 1)::timestamp at time zone 'America/New_York'), p_now) is not null then
      update public.permit_wallet set reminded_for = r.expires_on where user_id = r.user_id;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- Retention: a wallet entry goes 60 days after its permit ran out.
create function public.purge_permit_wallet() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from public.permit_wallet where expires_on < (now() at time zone 'America/New_York')::date - 60;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Grants -----------------------------------------------------------------------------------

revoke all on function public.notify_planning_kind(text) from public, anon, authenticated;
revoke all on function public.notify_planning_cap(text) from public, anon, authenticated;
revoke all on function public.notify_planning_at(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.notify_enqueue_planned(uuid, text, text, text, text, text, timestamptz, timestamptz)
  from public, anon, authenticated;
revoke all on function public.defer_planning_quiet(timestamptz) from public, anon, authenticated;
revoke all on function public.push_defer(bigint[]) from public, anon, authenticated;
revoke all on function public.notify_court_place(uuid) from public, anon, authenticated;
revoke all on function public.court_price_sig(uuid) from public, anon, authenticated;
revoke all on function public.court_alert_current(date) from public, anon, authenticated;
revoke all on function public.enqueue_court_alerts(timestamptz) from public, anon, authenticated;
revoke all on function public.enqueue_rate_nudges(timestamptz) from public, anon, authenticated;
revoke all on function public.enqueue_streak_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.enqueue_permit_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.purge_permit_wallet() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.push_defer(bigint[]), public.enqueue_court_alerts(timestamptz),
      public.enqueue_rate_nudges(timestamptz), public.enqueue_streak_reminders(timestamptz),
      public.enqueue_permit_reminders(timestamptz), public.purge_permit_wallet()
      to service_role;
  end if;
end $$;

-- Scheduling (pg_cron on hosted Supabase; CI has none) ---------------------------------------

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('court-alerts', '17 * * * *', 'select public.enqueue_court_alerts()');
    perform cron.schedule('rate-nudges', '7 * * * *', 'select public.enqueue_rate_nudges()');
    -- Hourly on Saturdays (UTC); the function acts from 9 AM New York, whatever the DST offset.
    perform cron.schedule('streak-reminders', '12 * * * 6', 'select public.enqueue_streak_reminders()');
    perform cron.schedule('permit-reminders', '27 * * * *', 'select public.enqueue_permit_reminders()');
    perform cron.schedule('purge-permit-wallet', '51 4 * * *', 'select public.purge_permit_wallet()');
  end if;
end $$;
