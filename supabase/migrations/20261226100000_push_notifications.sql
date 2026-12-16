-- Push notifications (docs/specs/notifications.md; founder decision 2026-12-16, "lean on
-- adding", and the Batch 3 brief: the native module lands before the December 20 binary).
--
-- Kinds at launch, each with its own switch (notification_prefs):
--   friend_request   someone asked to be your friend (follows insert, or a re-request)
--   friend_accepted  someone accepted your request, or followed you back from your invite
--   hit_joined       a player said "I'm in" to a hit you host
--   hit_left         a player who was in said "Can't make it"
--   hit_cancelled    the host called off a hit you are in
--   hit_reminder     2 hours before a hit you host or are in
--   weekly_open      Friday 9 AM: up to 3 want-to-play or nearby venues open this weekend
--                    (off by default; the app asks once)
--
-- Rules enforced here:
--   Rule 1 and location privacy: no notification is ever about a check-in, so nothing here
--     reveals where a friend is or was (friends_activity keeps its two-day delay). A
--     notification names only a username, a public court and a planned time the people in
--     that hit already share. "Nearby" for the weekly note means the boroughs of the
--     player's own verified check-ins in the last 180 days: no coordinate is read or kept.
--   Privacy: push_tokens and notification_prefs are own rows only (RLS) and go with the
--     account (on delete cascade). The outbox and receipt tickets are service role only. A
--     message's title and body are cleared once it is sent, expired or skipped, and outbox
--     rows are purged after 30 days, tickets after a day.
--   Rule 5: blocks stop every notification between two players, both ways.
--   Quiet hours: 10 PM to 8 AM New York by default. A message due in quiet hours waits for
--     8 AM and is dropped if it would arrive after its hit has started.
--
-- Sending: triggers and the scheduled jobs below write notification_outbox; pg_cron calls
-- the push-send Edge Function every minute (pg_net, x-cron-secret from Vault, as the
-- area-weather job does); it posts to the Expo Push API, records tickets, reads receipts
-- 15 minutes later and deletes tokens Expo reports as DeviceNotRegistered.

-- Tables -------------------------------------------------------------------------------

create table public.push_tokens (
  -- One device token belongs to one account at a time: signing in as someone else on the
  -- same phone moves it (register_push_token), so the first account stops getting pushes.
  token text primary key
    check (char_length(token) <= 200 and token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);

create table public.notification_prefs (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  friend_request boolean not null default true,
  friend_accepted boolean not null default true,
  hit_joined boolean not null default true,
  hit_left boolean not null default true,
  hit_cancelled boolean not null default true,
  hit_reminder boolean not null default true,
  weekly_open boolean not null default false,
  -- When the app asked about the weekly note, so it asks once.
  weekly_prompted_at timestamptz,
  quiet_hours boolean not null default true,
  -- Minutes after midnight, New York time. Fixed defaults for now (no client grant).
  quiet_start smallint not null default 1320 check (quiet_start between 0 and 1439),
  quiet_end smallint not null default 480 check (quiet_end between 0 and 1439),
  updated_at timestamptz not null default now()
);
create trigger notification_prefs_touch before update on public.notification_prefs
  for each row execute function public.touch_updated_at();

create table public.notification_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in (
    'friend_request', 'friend_accepted', 'hit_joined', 'hit_left', 'hit_cancelled', 'hit_reminder', 'weekly_open'
  )),
  -- Cleared once the row is done, so message text never outlives its delivery.
  title text check (char_length(title) <= 80),
  body text check (char_length(body) <= 240),
  -- An app route, checked again by the app before it navigates.
  url text not null check (url ~ '^/(friends|home|h/[A-Za-z0-9]{12}|court/[0-9a-f-]{36})$'),
  -- One row per event: a repeat (a second join after leaving, a rerun job) is dropped.
  dedupe_key text not null unique check (char_length(dedupe_key) <= 200),
  send_after timestamptz not null default now(),
  expires_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'skipped', 'expired', 'failed')),
  attempts smallint not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  error text check (char_length(error) <= 200),
  created_at timestamptz not null default now()
);
create index notification_outbox_due_idx on public.notification_outbox (send_after) where status = 'pending';
create index notification_outbox_sending_idx on public.notification_outbox (claimed_at) where status = 'sending';
create index notification_outbox_user_idx on public.notification_outbox (user_id);
create index notification_outbox_created_idx on public.notification_outbox (created_at);

-- Expo push tickets waiting for their receipt (about 15 minutes after sending).
create table public.push_tickets (
  ticket_id text primary key check (char_length(ticket_id) <= 100),
  token text not null,
  outbox_id bigint references public.notification_outbox (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index push_tickets_created_idx on public.push_tickets (created_at);
create index push_tickets_outbox_idx on public.push_tickets (outbox_id);

-- Row-level security ------------------------------------------------------------------

alter table public.push_tokens enable row level security;
alter table public.notification_prefs enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.push_tickets enable row level security;
revoke all on public.push_tokens, public.notification_prefs, public.notification_outbox, public.push_tickets
  from anon, authenticated;

-- Tokens: read and delete your own (sign out removes this device's). Writes go through
-- register_push_token, which may take a token over from another account.
create policy push_tokens_own_read on public.push_tokens
  for select to authenticated using (user_id = (select auth.uid()));
create policy push_tokens_own_delete on public.push_tokens
  for delete to authenticated using (user_id = (select auth.uid()));
grant select (token, platform, created_at, last_seen), delete on public.push_tokens to authenticated;

-- Preferences: your own row. Quiet hour times are not client writable yet.
create policy notification_prefs_own_read on public.notification_prefs
  for select to authenticated using (user_id = (select auth.uid()));
create policy notification_prefs_own_insert on public.notification_prefs
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy notification_prefs_own_update on public.notification_prefs
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select (
  user_id, friend_request, friend_accepted, hit_joined, hit_left, hit_cancelled, hit_reminder, weekly_open,
  weekly_prompted_at, quiet_hours, quiet_start, quiet_end
) on public.notification_prefs to authenticated;
grant insert (
  user_id, friend_request, friend_accepted, hit_joined, hit_left, hit_cancelled, hit_reminder, weekly_open,
  weekly_prompted_at, quiet_hours
) on public.notification_prefs to authenticated;
grant update (
  friend_request, friend_accepted, hit_joined, hit_left, hit_cancelled, hit_reminder, weekly_open,
  weekly_prompted_at, quiet_hours
) on public.notification_prefs to authenticated;

-- Registering a device ------------------------------------------------------------------

-- Saves this device's Expo push token for the caller and refreshes last_seen. Takes the
-- token over from any other account (the phone changed hands or accounts). Keeps the 10
-- most recently seen tokens per account. Called after the OS permission is granted.
create function public.register_push_token(p_token text, p_platform text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if p_token is null or char_length(p_token) > 200 or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'not an Expo push token' using errcode = 'invalid_parameter_value';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'platform must be ios or android' using errcode = 'invalid_parameter_value';
  end if;
  perform public.bump_rate('push_token', 30, 100);
  insert into public.push_tokens (token, user_id, platform)
    values (p_token, me, p_platform)
    on conflict (token) do update
      set user_id = excluded.user_id, platform = excluded.platform, last_seen = now(),
          created_at = case when public.push_tokens.user_id = excluded.user_id
                            then public.push_tokens.created_at else now() end;
  delete from public.push_tokens t
    where t.user_id = me
      and t.token not in (
        select x.token from public.push_tokens x where x.user_id = me order by x.last_seen desc, x.token limit 10
      );
  insert into public.notification_prefs (user_id) values (me) on conflict (user_id) do nothing;
end;
$$;
revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

-- Helpers (no client may call them) ------------------------------------------------------

-- Whether a player wants this kind. No row means the defaults: everything on but weekly_open.
create function public.notification_wanted(p_user uuid, p_kind text) returns boolean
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
    end
    from public.notification_prefs p where p.user_id = p_user
  ), p_kind in ('friend_request', 'friend_accepted', 'hit_joined', 'hit_left', 'hit_cancelled', 'hit_reminder'))
$$;

-- The first moment at or after p_at outside the quiet window [p_start, p_end), in New York
-- minutes after midnight. A window that wraps midnight (22:00 to 08:00) ends the next morning.
create function public.quiet_release_at(p_at timestamptz, p_start integer, p_end integer) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  lt timestamp := p_at at time zone 'America/New_York';
  m integer := extract(hour from lt)::int * 60 + extract(minute from lt)::int;
  d date := lt::date;
begin
  if p_start = p_end then return p_at; end if;
  if p_start < p_end then
    if m >= p_start and m < p_end then
      return (d + make_interval(mins => p_end)) at time zone 'America/New_York';
    end if;
    return p_at;
  end if;
  if m >= p_start then
    return (d + 1 + make_interval(mins => p_end)) at time zone 'America/New_York';
  elsif m < p_end then
    return (d + make_interval(mins => p_end)) at time zone 'America/New_York';
  end if;
  return p_at;
end;
$$;

-- When a message to this player may go out: now, or the end of their quiet hours.
create function public.notification_send_at(p_user uuid, p_at timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when p.quiet_hours then public.quiet_release_at(p_at, p.quiet_start, p.quiet_end) else p_at end
    from public.notification_prefs p where p.user_id = p_user
  ), public.quiet_release_at(p_at, 1320, 480))
$$;

-- Queues one notification, or does nothing (returns null) when the player turned the kind
-- off, has no device, is blocked with the actor, or the message would arrive too late.
create function public.notify_enqueue(
  p_user uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_url text,
  p_dedupe text,
  p_expires timestamptz default null,
  p_actor uuid default null
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_at timestamptz; v_id bigint;
begin
  if p_user is null or not public.notification_wanted(p_user, p_kind) then return null; end if;
  if not exists (select 1 from public.push_tokens t where t.user_id = p_user) then return null; end if;
  if p_actor is not null and (p_actor = p_user or public.is_blocked_between(p_user, p_actor)) then return null; end if;
  v_at := public.notification_send_at(p_user, now());
  if p_expires is not null and v_at >= p_expires then return null; end if;
  -- A notification must never undo the action behind it (a join, an accept): on any error
  -- the message is dropped with a warning and the caller's transaction goes on.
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

-- "Sat, Jan 3 at 10:00 AM" in New York time.
create function public.notify_when(p_at timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'America/New_York', 'Dy, Mon FMDD "at" FMHH12:MI AM')
$$;

-- A hit's place as players know it: "Venue, Court" or the court name.
create function public.notify_hit_place(h public.hits) returns text
language sql stable security definer set search_path = '' as $$
  select case when v.name is not null and v.name <> c.name then v.name || ', ' || c.name else c.name end
  from public.courts c left join public.venues v on v.id = h.venue_id
  where c.id = h.court_id
$$;

create function public.notify_username(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.username from public.profiles p where p.id = p_user), 'A player')
$$;

revoke all on function public.notification_wanted(uuid, text) from public, anon, authenticated;
revoke all on function public.quiet_release_at(timestamptz, integer, integer) from public, anon, authenticated;
revoke all on function public.notification_send_at(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.notify_enqueue(uuid, text, text, text, text, text, timestamptz, uuid)
  from public, anon, authenticated;
revoke all on function public.notify_when(timestamptz) from public, anon, authenticated;
revoke all on function public.notify_hit_place(public.hits) from public, anon, authenticated;
revoke all on function public.notify_username(uuid) from public, anon, authenticated;

-- Event triggers ------------------------------------------------------------------------

-- Friend requests and acceptances. A decline is never notified.
create function public.notify_follow_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status <> 'pending') then
    perform public.notify_enqueue(
      new.followee_id, 'friend_request', 'Friend request',
      public.notify_username(new.follower_id) || ' wants to be friends on Paume.',
      '/friends',
      format('friend_request:%s:%s:%s', new.follower_id, new.followee_id, extract(epoch from new.created_at)::bigint),
      null, new.follower_id);
  elsif new.status = 'accepted' and (tg_op = 'INSERT' or new.follower_id = (select auth.uid())) then
    -- Followed back from an invite link (a new row, or the caller's own pending request
    -- turned accepted by redeem_invite): the person followed hears about it, never the caller.
    perform public.notify_enqueue(
      new.followee_id, 'friend_accepted', 'New friend',
      public.notify_username(new.follower_id) || ' followed you back.',
      '/friends',
      format('friend_accepted:%s:%s', new.follower_id, new.followee_id),
      null, new.follower_id);
  elsif new.status = 'accepted' and old.status <> 'accepted' then
    perform public.notify_enqueue(
      new.follower_id, 'friend_accepted', 'Request accepted',
      public.notify_username(new.followee_id) || ' accepted your friend request.',
      '/friends',
      format('friend_accepted:%s:%s', new.followee_id, new.follower_id),
      null, new.followee_id);
  end if;
  return null;
end;
$$;
create trigger follows_notify after insert or update of status on public.follows
  for each row execute function public.notify_follow_change();

-- Joins and leaves, to the host. Only the first join and the first leave of each player
-- are notified (dedupe), so toggling cannot flood the host.
create function public.notify_hit_player_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare h public.hits;
begin
  select * into h from public.hits where id = new.hit_id;
  if h.id is null or h.status <> 'open' or h.starts_at <= now() then return null; end if;
  if new.status = 'in' and (tg_op = 'INSERT' or old.status <> 'in') then
    perform public.notify_enqueue(
      h.host_id, 'hit_joined', 'A player is in',
      public.notify_username(new.user_id) || ' is in for ' || public.notify_hit_place(h) || ', '
        || public.notify_when(h.starts_at) || '.',
      '/h/' || h.code, format('hit_joined:%s:%s', h.id, new.user_id), h.starts_at, new.user_id);
  elsif new.status = 'out' and tg_op = 'UPDATE' and old.status = 'in' then
    perform public.notify_enqueue(
      h.host_id, 'hit_left', 'A player dropped out',
      public.notify_username(new.user_id) || ' can''t make ' || public.notify_hit_place(h) || ', '
        || public.notify_when(h.starts_at) || '.',
      '/h/' || h.code, format('hit_left:%s:%s', h.id, new.user_id), h.starts_at, new.user_id);
  end if;
  return null;
end;
$$;
create trigger hit_players_notify after insert or update of status on public.hit_players
  for each row execute function public.notify_hit_player_change();

-- A cancelled hit, to every player who was in.
create function public.notify_hit_cancelled() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and new.starts_at > now() then
    for p in select hp.user_id from public.hit_players hp where hp.hit_id = new.id and hp.status = 'in' loop
      perform public.notify_enqueue(
        p.user_id, 'hit_cancelled', 'Hit cancelled',
        public.notify_username(new.host_id) || ' cancelled ' || public.notify_hit_place(new) || ', '
          || public.notify_when(new.starts_at) || '.',
        '/h/' || new.code, format('hit_cancelled:%s:%s', new.id, p.user_id), new.starts_at, new.host_id);
    end loop;
  end if;
  return null;
end;
$$;
create trigger hits_notify_cancelled after update of status on public.hits
  for each row execute function public.notify_hit_cancelled();

revoke all on function public.notify_follow_change() from public, anon, authenticated;
revoke all on function public.notify_hit_player_change() from public, anon, authenticated;
revoke all on function public.notify_hit_cancelled() from public, anon, authenticated;

-- Scheduled jobs ------------------------------------------------------------------------

-- Reminders for open hits starting within 2 hours, to the host and every player in. Only
-- for hits planned more than 2 hours ahead (a last-minute hit needs no reminder). Runs
-- every 5 minutes; the dedupe key makes reruns harmless. Returns how many were queued.
create function public.enqueue_hit_reminders(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare h public.hits; u uuid; n int := 0; v_in int;
begin
  for h in
    select x.* from public.hits x join public.courts c on c.id = x.court_id
    where x.status = 'open' and x.starts_at > p_now and x.starts_at <= p_now + interval '2 hours'
      and x.created_at < x.starts_at - interval '2 hours' and public.court_is_public(c)
  loop
    select count(*) into v_in from public.hit_players p where p.hit_id = h.id and p.status = 'in';
    for u in
      select h.host_id union select p.user_id from public.hit_players p where p.hit_id = h.id and p.status = 'in'
    loop
      if public.notify_enqueue(
        u, 'hit_reminder', 'Hit today',
        public.notify_hit_place(h) || ' at '
          || to_char(h.starts_at at time zone 'America/New_York', 'FMHH12:MI AM') || '. '
          || case when v_in = 0 then 'Nobody else is in yet.' else (v_in + 1) || ' players in, host included.' end,
        '/h/' || h.code, format('hit_reminder:%s:%s', h.id, u), h.starts_at, null) is not null then
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;

-- Whether weekly hours list any time on Saturday or Sunday.
create function public.hours_open_weekend(p_hours jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_array_length(p_hours -> 'sat'), 0) > 0 or coalesce(jsonb_array_length(p_hours -> 'sun'), 0) > 0
$$;

-- Up to 3 venues open this weekend for one player: their want-to-play list first, then
-- public, permit or pay-and-play venues in boroughs where they played (verified) in the
-- last 180 days, busiest first. One row per venue. A want-to-play court with unknown hours
-- may show; a nearby one needs known weekend hours. Never private, removed, rejected,
-- opted out, closed or out of season that weekend.
create function public.weekly_open_courts(p_user uuid, p_saturday date)
returns table (court_id uuid, place text)
language sql stable security definer set search_path = '' as $$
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
        where k.court_id = x.id and k.status = 'verified' and k.checked_in_at > now() - interval '60 days') as plays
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
$$;

-- Friday 9 AM New York: "Open this weekend" for players who turned it on. Hourly on Fridays
-- through pg_cron (UTC), it acts only between 9 AM and noon New York time, and once per
-- player per Friday. A player with nothing open gets nothing.
create function public.enqueue_weekly_open(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  v_sat date := lt::date + 1;
  u uuid;
  names text[];
  ids uuid[];
  n int := 0;
begin
  if extract(isodow from lt) <> 5 or extract(hour from lt) not between 9 and 11 then return 0; end if;
  for u in
    select p.user_id from public.notification_prefs p
    where p.weekly_open and exists (select 1 from public.push_tokens t where t.user_id = p.user_id)
  loop
    select array_agg(w.place), array_agg(w.court_id) into names, ids from public.weekly_open_courts(u, v_sat) w;
    continue when names is null;
    if public.notify_enqueue(
      u, 'weekly_open', 'Open this weekend',
      case array_length(names, 1)
        when 1 then names[1] || ' is open this weekend.'
        when 2 then names[1] || ' and ' || names[2] || ' are open this weekend.'
        else names[1] || ', ' || names[2] || ' and ' || names[3] || ' are open this weekend.'
      end,
      case when array_length(ids, 1) = 1 then '/court/' || ids[1] else '/home' end,
      format('weekly_open:%s:%s', u, lt::date), p_now + interval '12 hours', null) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

revoke all on function public.enqueue_hit_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.hours_open_weekend(jsonb) from public, anon, authenticated;
revoke all on function public.weekly_open_courts(uuid, date) from public, anon, authenticated;
revoke all on function public.enqueue_weekly_open(timestamptz) from public, anon, authenticated;

-- push-send (service role) ---------------------------------------------------------------

-- Claims due messages and returns one row per message and device. Before claiming:
-- expires late messages, skips ones whose kind was turned off or whose player has no
-- device left, and returns messages stuck in 'sending' for 10 minutes to the queue (up to
-- 3 attempts). Rows are locked with skip locked, so two runs never send the same message.
create function public.push_claim(p_limit integer default 500)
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

-- Applies one push-send run:
--   p_sent     outbox ids Expo accepted for at least one device
--   p_retry    outbox ids to try again next minute (Expo was down or rate limited)
--   p_failed   outbox ids that cannot be delivered
--   p_tickets  [{"id": ticket id, "token": token, "outbox_id": id}] to check receipts for
--   p_dead     tokens Expo called DeviceNotRegistered, deleted at once
-- A retry past 3 attempts fails. Done rows lose their title and body.
create function public.push_record(
  p_sent bigint[], p_retry bigint[], p_failed bigint[], p_tickets jsonb, p_dead text[], p_error text default null
) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.notification_outbox o set status = 'sent', sent_at = now(), title = null, body = null, error = null
    where o.id = any (coalesce(p_sent, '{}')) and o.status = 'sending';
  update public.notification_outbox o
    set status = case when o.attempts >= 3 then 'failed' else 'pending' end,
        send_after = now() + interval '1 minute',
        error = left(p_error, 200),
        title = case when o.attempts >= 3 then null else o.title end,
        body = case when o.attempts >= 3 then null else o.body end
    where o.id = any (coalesce(p_retry, '{}')) and o.status = 'sending';
  update public.notification_outbox o set status = 'failed', title = null, body = null, error = left(p_error, 200)
    where o.id = any (coalesce(p_failed, '{}')) and o.status = 'sending';
  insert into public.push_tickets (ticket_id, token, outbox_id)
    select t ->> 'id', t ->> 'token', (t ->> 'outbox_id')::bigint
    from jsonb_array_elements(coalesce(p_tickets, '[]'::jsonb)) t
    where t ->> 'id' is not null and t ->> 'token' is not null
      and exists (select 1 from public.notification_outbox o where o.id = (t ->> 'outbox_id')::bigint)
    on conflict (ticket_id) do nothing;
  delete from public.push_tokens where token = any (coalesce(p_dead, '{}'));
end;
$$;

-- Tickets old enough to have a receipt (15 minutes), oldest first.
create function public.push_receipts_due(p_limit integer default 1000)
returns table (ticket_id text, token text)
language sql stable security definer set search_path = '' as $$
  select t.ticket_id, t.token from public.push_tickets t
  where t.created_at <= now() - interval '15 minutes'
  order by t.created_at, t.ticket_id
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
$$;

-- Removes checked tickets, deletes dead tokens, and drops tickets older than a day (Expo
-- keeps receipts for 24 hours, so they can no longer be read).
create function public.push_receipts_done(p_ticket_ids text[], p_dead text[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.push_tickets where ticket_id = any (coalesce(p_ticket_ids, '{}'))
    or created_at < now() - interval '1 day';
  delete from public.push_tokens where token = any (coalesce(p_dead, '{}'));
end;
$$;

-- For push-send: is this the cron secret? Null when Vault or the secret is missing (CI),
-- so the function answers 503.
create function public.push_secret_ok(p_secret text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_cron_secret';
  if v_secret is null or char_length(v_secret) < 32 then return null; end if;
  -- Compare digests, so the time taken says nothing about how much of the secret matched.
  return coalesce(extensions.digest(p_secret, 'sha256') = extensions.digest(v_secret, 'sha256'), false);
end;
$$;

-- Retention: outbox rows 30 days after they were queued (long enough to dedupe a hit
-- planned two weeks ahead), tickets after a day.
create function public.purge_notifications() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from public.notification_outbox where created_at < now() - interval '30 days';
  get diagnostics n = row_count;
  delete from public.push_tickets where created_at < now() - interval '1 day';
  return n;
end;
$$;

revoke all on function public.push_claim(integer) from public, anon, authenticated;
revoke all on function public.push_record(bigint[], bigint[], bigint[], jsonb, text[], text) from public, anon, authenticated;
revoke all on function public.push_receipts_due(integer) from public, anon, authenticated;
revoke all on function public.push_receipts_done(text[], text[]) from public, anon, authenticated;
revoke all on function public.push_secret_ok(text) from public, anon, authenticated;
revoke all on function public.purge_notifications() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.push_claim(integer), public.push_record(bigint[], bigint[], bigint[], jsonb, text[], text),
      public.push_receipts_due(integer), public.push_receipts_done(text[], text[]), public.push_secret_ok(text),
      public.purge_notifications(), public.enqueue_hit_reminders(timestamptz), public.enqueue_weekly_open(timestamptz)
      to service_role;
  end if;
end $$;

-- Scheduling (pg_cron, pg_net and Vault on hosted Supabase; CI has none of them) ---------

-- Asks push-send to run. Returns the pg_net request id, or null without pg_net, Vault or
-- the secrets (CI, or a project before setup).
create function public.request_push_send() returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_secret text; v_id bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  -- Nothing due: skip the call, so an idle minute costs no Edge Function invocation.
  if not exists (
    select 1 from public.notification_outbox o where o.status = 'pending' and o.send_after <= now()
  ) and not exists (
    select 1 from public.push_tickets t where t.created_at <= now() - interval '15 minutes'
  ) then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_cron_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    raise notice 'push-send: add the project_url and push_cron_secret Vault secrets';
    return null;
  end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 60000)'
    into v_id
    using v_url || '/functions/v1/push-send',
      jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret);
  return v_id;
end;
$$;
revoke all on function public.request_push_send() from public, anon, authenticated;

-- Creates the push_cron_secret Vault secret where Vault exists and it is missing (two random
-- UUIDs, 64 hex characters, made here so it is never typed or committed). project_url was
-- made by the area-weather migrations. Finds create_secret by name (hosted Supabase adds a
-- fourth, defaulted argument). Returns how many secrets it created.
create function public.ensure_push_vault() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'vault' and p.proname = 'create_secret'
  ) or to_regclass('vault.secrets') is null then
    return 0;
  end if;
  if exists (select 1 from vault.secrets where name = 'push_cron_secret') then return 0; end if;
  perform vault.create_secret(
    replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    'push_cron_secret',
    'Lets pg_cron ask the push-send Edge Function to deliver queued notifications');
  return 1;
end;
$$;
revoke all on function public.ensure_push_vault() from public, anon, authenticated;
select public.ensure_push_vault();

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('push-send', '* * * * *', 'select public.request_push_send()');
    perform cron.schedule('hit-reminders', '*/5 * * * *', 'select public.enqueue_hit_reminders()');
    -- Hourly on Fridays (UTC); the function acts from 9 AM New York, whatever the DST offset.
    perform cron.schedule('weekly-open', '2 * * * 5', 'select public.enqueue_weekly_open()');
    perform cron.schedule('purge-notifications', '41 4 * * *', 'select public.purge_notifications()');
  end if;
end $$;
