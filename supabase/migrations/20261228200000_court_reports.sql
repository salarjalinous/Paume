-- Court reports from players (docs/specs/court-reports.md): one-line tips, one-tap condition
-- reports (nets up, clay condition) and crowd price reports, from the blind tester review of
-- 2026-12-16 (founder: "lean on adding"). New tables, so a data model change for check-in
-- linked content; the founder's 2026-12-16 instruction covers adding what the review proposed.
--
-- Rules enforced here:
--   Rule 1: only at courts anyone can play (public, permit, pay and play). Members clubs,
--     schools, unknown access and courts clients cannot read take nothing and show nothing.
--     A tip names its author and month only, and shows to others no sooner than the author's
--     check-in would reach friends (New York midnight two days after the day played, and at
--     least 24 hours after), so a tip never says where someone is right now. Conditions and
--     prices never name anyone: counts, hours ago (rounded down) and days only.
--   Rule 2: everything is shown as what players say, with counts and recency. Crowd prices
--     never overwrite curated court_prices; big gaps go to the review queue.
--   Rule 3: every write needs the caller's own verified check-in at that court (today for
--     conditions, the last 7 days for tips and prices), rate limits, and the functions below.
--   Rule 5: tips need the Social gate (18+, terms, username, not suspended), pass the word
--     filter (a match holds the tip for a moderator instead of refusing it), can be reported
--     (sexual, stalking, privacy, harassment and hate hold at once, any other reason after 2
--     people), hide both ways on blocks, and moderators can take them down.
--   Clients never read these tables; everything goes through court_reports and the writers.

alter type public.review_kind add value if not exists 'price_gap';

-- Where players may leave reports: courts clients can read and anyone can play.
create function public.court_reports_ok(c public.courts) returns boolean
language sql immutable set search_path = '' as $$
  select c.id is not null and public.court_is_public(c) and c.access in ('public', 'permit', 'pay_and_play')
$$;
revoke all on function public.court_reports_ok(public.courts) from public, anon, authenticated;

-- When a check-in may show publicly: the friends release time (social migration).
create function public.checkin_release_at(k public.checkins) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(
    ((k.played_on + 2)::timestamp at time zone 'America/New_York'),
    k.checked_in_at + interval '24 hours'
  )
$$;
revoke all on function public.checkin_release_at(public.checkins) from public, anon, authenticated;

-- Tables -------------------------------------------------------------------------------------

create table public.court_tips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  checkin_id uuid not null references public.checkins (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 140 and body !~ '[[:cntrl:]]'),
  state text not null default 'live' check (state in ('live', 'held', 'deleted', 'removed', 'expired')),
  -- Why a tip is held: the word filter or reports.
  held_reason text check (held_reason in ('filter', 'reports')),
  created_at timestamptz not null default now(),
  shows_from timestamptz not null,
  expires_at timestamptz not null default now() + interval '60 days',
  deleted_at timestamptz
);
comment on table public.court_tips is
  'One-line tips from players with a verified check-in at the court. Shown with username and month, from the check-in release time, for 60 days. Read only through court_reports.';
-- One live tip per player per court.
create unique index court_tips_one_live_idx on public.court_tips (user_id, court_id) where state in ('live', 'held');
create index court_tips_court_idx on public.court_tips (court_id, created_at desc) where state = 'live';
create index court_tips_checkin_idx on public.court_tips (checkin_id);

create table public.court_conditions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  checkin_id uuid not null references public.checkins (id) on delete cascade,
  kind text not null check (kind in ('nets', 'clay')),
  value text not null,
  -- New York day of the report: one answer per player, court and kind a day (the latest wins).
  reported_on date not null,
  reported_at timestamptz not null default now(),
  constraint court_conditions_value check (
    (kind = 'nets' and value in ('up', 'down')) or (kind = 'clay' and value in ('good', 'wet', 'rough'))
  ),
  unique (user_id, court_id, kind, reported_on)
);
comment on table public.court_conditions is
  'One-tap condition reports (nets up, clay condition) from players checked in at the court that day. Counted for 24 hours, purged after 2 days.';
create index court_conditions_court_idx on public.court_conditions (court_id, reported_at desc);
create index court_conditions_checkin_idx on public.court_conditions (checkin_id);

create table public.court_price_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  -- One report per session.
  checkin_id uuid not null unique references public.checkins (id) on delete cascade,
  -- What one court hour cost, in cents: $5 to $500.
  amount_cents integer not null check (amount_cents between 500 and 50000),
  peak boolean not null,
  played_on date not null,
  created_at timestamptz not null default now()
);
comment on table public.court_price_reports is
  'What players paid for a court hour at pay-and-play venues, from a verified check-in. Shown only as a median of 3 or more players over 180 days. Purged after a year.';
create index court_price_reports_court_idx on public.court_price_reports (court_id, peak, played_on desc);

alter table public.court_tips enable row level security;
alter table public.court_conditions enable row level security;
alter table public.court_price_reports enable row level security;
-- No policies and no grants: clients use court_reports and the writers below.
revoke all on public.court_tips, public.court_conditions, public.court_price_reports from anon, authenticated;

-- Moderation plumbing ------------------------------------------------------------------------

alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('user', 'checkin', 'photo', 'brief', 'ratings', 'tip'));
-- 'ratings' comes from 20261228000000_rate_rank_polish (a court's ratings as a whole); keep it.
alter table public.moderation_removals drop constraint moderation_removals_target_kind_check;
alter table public.moderation_removals add constraint moderation_removals_target_kind_check
  check (target_kind in ('checkin', 'photo', 'tip'));
-- A tip the word filter held files a report with no reporter, so it reaches the moderator
-- inbox and the email alert like any other report.
alter table public.content_reports alter column reporter_id drop not null;
-- Only the word filter files a report with no reporter, and only on a tip.
alter table public.content_reports add constraint content_reports_reporter_or_filter
  check (reporter_id is not null or target_kind = 'tip');

create function public.court_tips_on_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.target_kind = 'tip' then
    update public.court_tips set state = 'removed' where id = new.target_id;
  end if;
  return null;
end;
$$;
create trigger moderation_removals_tips after insert on public.moderation_removals
  for each row execute function public.court_tips_on_removal();

-- Whether viewer (null when signed out) sees tip t on the court page. The author's own tip is
-- shown separately, in the caller's part of court_reports.
create function public.court_tip_visible(t public.court_tips, viewer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    t.state = 'live' and t.expires_at > now() and t.shows_from <= now()
    and public.social_eligible(t.user_id)
    and (viewer is null or not public.is_blocked_between(viewer, t.user_id))
    and exists (
      select 1 from public.checkins k join public.courts c on c.id = t.court_id
      where k.id = t.checkin_id and k.status = 'verified' and not k.hide_from_activity
        and public.court_reports_ok(c)
    )
    -- A tip says "this username played here", so it follows the author's activity choices:
    -- a hidden check-in or a muted court keeps it off the page.
    and not exists (select 1 from public.activity_court_mutes m where m.user_id = t.user_id and m.court_id = t.court_id)
    and not exists (select 1 from public.moderation_removals r where r.target_kind = 'tip' and r.target_id = t.id)
    and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = t.checkin_id),
  false)
$$;
revoke all on function public.court_tip_visible(public.court_tips, uuid) from public, anon, authenticated;

-- Reading ------------------------------------------------------------------------------------

-- Counted condition reports: the last 24 hours, from check-ins still verified.
create function public.court_condition_summary(p_court_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  with r as (
    select x.kind, x.value, x.user_id, x.reported_at
    from public.court_conditions x join public.checkins k on k.id = x.checkin_id
    where x.court_id = p_court_id and x.reported_at > now() - interval '24 hours' and k.status = 'verified'
  ),
  per_value as (
    select kind, value, count(distinct user_id) as players, max(reported_at) as latest from r group by kind, value
  ),
  per_kind as (
    select kind, count(distinct user_id) as players, max(reported_at) as latest from r group by kind
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', k.kind,
      'players', k.players,
      'hours_ago', floor(extract(epoch from now() - k.latest) / 3600)::int,
      'values', (select jsonb_object_agg(v.value, v.players) from per_value v where v.kind = k.kind)
    ) order by k.kind), '[]'::jsonb)
  from per_kind k
$$;
revoke all on function public.court_condition_summary(uuid) from public, anon, authenticated;

-- Crowd prices per peak and off peak: each player's latest report in 180 days, from check-ins
-- still verified, shown only from 3 players. A median, so one odd answer does not move it.
create function public.court_price_summary(p_court_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  with latest as (
    select distinct on (x.user_id, x.peak) x.peak, x.amount_cents, x.played_on
    from public.court_price_reports x join public.checkins k on k.id = x.checkin_id
    where x.court_id = p_court_id and x.played_on > (now() at time zone 'America/New_York')::date - 180
      and k.status = 'verified'
    order by x.user_id, x.peak, x.played_on desc, x.created_at desc
  ),
  agg as (
    select peak, count(*) as players,
      (percentile_cont(0.5) within group (order by amount_cents))::int as median_cents,
      max(played_on) as latest_on
    from latest group by peak
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'peak', peak, 'players', players, 'median_cents', median_cents, 'latest_on', latest_on
    ) order by peak desc), '[]'::jsonb)
  from agg where players >= 3
$$;
revoke all on function public.court_price_summary(uuid) from public, anon, authenticated;

-- Everything the court page shows from players here, in one call. Null for a court where
-- reports are not taken (members clubs, schools, hidden courts).
--   tips        live tips others can see, newest first, at most 20: body, month (YYYY-MM), and
--               the author's username only for a caller who passes the Social gate (so
--               signed-out visitors and minors cannot collect usernames), rate limited.
--   conditions  per kind: players in 24 hours, hours since the latest, players per answer.
--   prices      per peak or off peak, from 3 players: median, players, latest day.
--   clay        whether the clay question applies here.
--   mine        signed in only: the check-in that may answer conditions today, the one that
--               may leave a tip or a price, the caller's own tip (any state but deleted and
--               expired), today's answers, and whether the Social gate is passed.
create function public.court_reports(p_court_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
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
        where k.user_id = me and k.court_id = c.id and k.status = 'verified' and k.played_on = today
          and k.checked_in_at > now() - interval '24 hours'
        order by k.checked_in_at desc limit 1),
      'tip_checkin_id', (
        select k.id from public.checkins k
        where k.user_id = me and k.court_id = c.id and k.status = 'verified'
          and k.checked_in_at > now() - interval '7 days'
        order by k.checked_in_at desc limit 1),
      'price_checkin_id', case when c.access = 'pay_and_play' then (
        select k.id from public.checkins k
        where k.user_id = me and k.court_id = c.id and k.status = 'verified'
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
$$;

-- Writing ------------------------------------------------------------------------------------

-- Collapses whitespace; null for an empty tip.
create function public.clean_tip_text(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(p, ''), '[[:space:][:cntrl:]]+', ' ', 'g')), '')
$$;
revoke all on function public.clean_tip_text(text) from public, anon, authenticated;

-- Leaves a tip from one of the caller's verified check-ins in the last 7 days. A word filter
-- match holds it for a moderator (with a report in the inbox) instead of refusing it.
create function public.post_court_tip(p_checkin_id uuid, p_body text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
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
  if ci.id is null or ci.status <> 'verified' then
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
$$;

-- The author takes their tip down. The row stays (hidden) until the purge, so a report on it
-- can still be reviewed.
create function public.delete_court_tip(p_tip_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); n int;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  update public.court_tips set state = 'deleted', deleted_at = now()
    where id = p_tip_id and user_id = me and state in ('live', 'held');
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- One tap: nets up or down, or clay good, wet or rough, from a verified check-in at this court
-- today. Answering again the same day replaces the answer.
create function public.report_court_condition(p_checkin_id uuid, p_kind text, p_value text) returns void
language plpgsql volatile security definer set search_path = '' as $$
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
  if ci.id is null or ci.status <> 'verified' or ci.played_on <> today or ci.checked_in_at <= now() - interval '24 hours' then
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
$$;

-- What a court hour cost, from a verified check-in in the last 7 days at a pay-and-play venue.
-- Once 3 players agree on a median far from the venue's published hourly price (under 70% of
-- the lowest or over 130% of the highest), or the venue publishes none, the court goes to the
-- review queue for the court-data researcher. Curated prices are never changed here.
create function public.report_court_price(p_checkin_id uuid, p_amount_cents integer, p_peak boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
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
  if ci.id is null or ci.status <> 'verified' or ci.checked_in_at < now() - interval '7 days' then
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
$$;

-- Reports ------------------------------------------------------------------------------------
--
-- report_content is the court briefs migration's function with a 'tip' branch: a report from
-- someone who can see the tip holds it at once for sexual, stalking, privacy, harassment or
-- hate, and once 2 different people reported it for anything else.

create or replace function public.report_content(p_kind text, p_target uuid, p_reason text, p_details text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  owner uuid;
  rid uuid;
  target uuid := p_target;
  ph public.checkin_photos;
  g public.court_gallery;
  b public.court_briefs;
  t public.court_tips;
  can_see boolean := false;
  reporters int;
begin
  perform public.bump_rate('report', null, 20);
  if p_target is null then return null; end if;
  if p_kind = 'photo' then
    select * into ph from public.checkin_photos where id = p_target;
    if ph.id is not null then
      can_see := public.photo_visible_to(ph, me);
    else
      select * into g from public.court_gallery where id = p_target;
      if g.id is not null then
        select * into ph from public.checkin_photos where id = g.photo_id;
        can_see := public.gallery_entry_visible(g);
      end if;
    end if;
    if ph.id is not null then
      target := ph.id;
      owner := ph.user_id;
    end if;
  elsif p_kind = 'brief' then
    select br.* into b from public.court_briefs br join public.courts c on c.id = br.court_id
      where br.id = p_target and br.state <> 'held'
        and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected';
  elsif p_kind = 'tip' then
    select * into t from public.court_tips where id = p_target;
    owner := t.user_id;
    can_see := t.id is not null and t.user_id <> me and public.court_tip_visible(t, me);
  else
    owner := case p_kind
      when 'user' then (select id from public.profiles where id = p_target)
      when 'checkin' then (select user_id from public.checkins where id = p_target)
    end;
  end if;
  insert into public.content_reports (reporter_id, target_kind, target_id, target_user_id, reason, details)
    values (me, p_kind, target, owner, p_reason, nullif(btrim(p_details), ''))
    returning id into rid;

  if ph.id is not null and can_see and ph.user_id <> me and ph.state = 'ready' then
    select count(distinct r.reporter_id) into reporters
      from public.content_reports r
      where r.target_kind = 'photo' and r.target_id = ph.id and r.status = 'open';
    if p_reason in ('sexual', 'child_safety', 'privacy') or reporters >= 2 then
      update public.checkin_photos set state = 'held' where id = ph.id and state = 'ready';
      if not exists (
        select 1 from public.review_queue q where q.photo_id = ph.id and q.kind = 'photo_held' and q.status = 'open'
      ) then
        insert into public.review_queue (kind, court_id, photo_id, payload)
          values ('photo_held', ph.court_id, ph.id, jsonb_build_object('source', 'report', 'reason', p_reason));
      end if;
    end if;
  end if;

  if b.id is not null then
    select count(distinct r.reporter_id) into reporters
      from public.content_reports r
      where r.target_kind = 'brief' and r.target_id = b.id and r.status = 'open';
    if p_reason in ('privacy', 'harassment', 'hate') or reporters >= 2 then
      update public.court_briefs set state = 'held' where id = b.id;
    end if;
  end if;

  if t.id is not null and can_see then
    select count(distinct r.reporter_id) into reporters
      from public.content_reports r
      where r.target_kind = 'tip' and r.target_id = t.id and r.status = 'open' and r.reporter_id is not null;
    -- One report holds a tip at once only from an account at least 7 days old, so a new account
    -- cannot blank a court's tips; younger accounts need a second reporter.
    if (p_reason in ('sexual', 'stalking', 'privacy', 'harassment', 'hate', 'child_safety')
        and exists (select 1 from public.profiles pr where pr.id = me and pr.created_at < now() - interval '7 days'))
       or reporters >= 2 then
      update public.court_tips set state = 'held', held_reason = 'reports' where id = t.id and state = 'live';
    end if;
  end if;
  return rid;
end;
$$;

-- The inbox previews a tip with its words and court. Otherwise as in the photos migration.
create or replace function public.mod_reports(p_status text default 'open')
returns table (
  id uuid,
  created_at timestamptz,
  status text,
  target_kind text,
  target_id uuid,
  reason text,
  details text,
  reporter text,
  target_user text,
  target_suspended boolean,
  preview text,
  removed boolean,
  open_reports_on_target bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_moderator();
  if p_status not in ('open', 'actioned', 'dismissed') then
    raise exception 'unknown status' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select r.id, r.created_at, r.status, r.target_kind, r.target_id, r.reason, r.details,
      coalesce(rp.username, case when r.reporter_id is null then 'word filter' end), tp.username,
      tp.suspended_at is not null,
      case r.target_kind
        when 'checkin' then (select c.name from public.checkins k join public.courts c on c.id = k.court_id where k.id = r.target_id)
        when 'photo' then (select c.name from public.checkin_photos ph join public.courts c on c.id = ph.court_id where ph.id = r.target_id)
        when 'tip' then (select format('"%s" at %s', t.body, c.name) from public.court_tips t join public.courts c on c.id = t.court_id where t.id = r.target_id)
        when 'ratings' then (select 'Ratings at ' || c.name from public.courts c where c.id = r.target_id)
        else tp.bio
      end,
      exists (select 1 from public.moderation_removals m where m.target_kind = r.target_kind and m.target_id = r.target_id),
      (select count(*) from public.content_reports o where o.target_user_id = r.target_user_id and o.status = 'open')
    from public.content_reports r
    left join public.profiles rp on rp.id = r.reporter_id
    left join public.profiles tp on tp.id = r.target_user_id
    where r.status = p_status
    order by case when p_status = 'open' then r.created_at end asc, r.created_at desc
    limit 200;
end;
$$;

-- As in the social migration, plus: dismissing the last open report on a held tip puts it back
-- (a moderator read it and let it stand).
create or replace function public.mod_act(p_report uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_moderator(); rep public.content_reports; mod_name text;
begin
  if p_action not in ('dismiss', 'remove_content', 'suspend', 'unsuspend') then
    raise exception 'unknown action' using errcode = 'invalid_parameter_value';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'note too long' using errcode = 'string_data_right_truncation';
  end if;
  select * into rep from public.content_reports where id = p_report for update;
  if rep.id is null then raise exception 'no such report' using errcode = 'no_data_found'; end if;
  select coalesce(username, me::text) into mod_name from public.profiles where id = me;

  if p_action = 'remove_content' then
    if rep.target_kind = 'user' then
      raise exception 'remove a check-in, or suspend the person' using errcode = 'invalid_parameter_value';
    end if;
    if rep.target_kind = 'ratings' then
      -- A court's ratings are never removed from a report; the ratings_reported review item handles them.
      raise exception 'ratings are reviewed in the review queue' using errcode = 'invalid_parameter_value';
    end if;
    insert into public.moderation_removals (target_kind, target_id, report_id)
      values (rep.target_kind, rep.target_id, rep.id) on conflict do nothing;
  elsif p_action = 'suspend' then
    if rep.target_user_id is null then raise exception 'no one to suspend' using errcode = 'no_data_found'; end if;
    if rep.target_user_id = me then raise exception 'cannot suspend yourself' using errcode = 'invalid_parameter_value'; end if;
    update public.profiles set suspended_at = now(), suspended_reason = left(nullif(btrim(p_note), ''), 200)
      where id = rep.target_user_id and suspended_at is null;
    delete from public.follows where follower_id = rep.target_user_id or followee_id = rep.target_user_id;
  elsif p_action = 'unsuspend' then
    update public.profiles set suspended_at = null, suspended_reason = null where id = rep.target_user_id;
  end if;

  update public.content_reports
    set status = case p_action when 'dismiss' then 'dismissed' when 'unsuspend' then status else 'actioned' end
    where id = rep.id;
  if p_action = 'remove_content' then
    update public.content_reports set status = 'actioned'
      where target_kind = rep.target_kind and target_id = rep.target_id and status = 'open';
  end if;
  if p_action = 'dismiss' and rep.target_kind = 'tip' and not exists (
    select 1 from public.content_reports o where o.target_kind = 'tip' and o.target_id = rep.target_id and o.status = 'open'
  ) then
    update public.court_tips set state = 'live', held_reason = null
      where id = rep.target_id and state = 'held'
        and not exists (select 1 from public.moderation_removals m where m.target_kind = 'tip' and m.target_id = rep.target_id);
  end if;
  insert into public.moderation_actions (report_id, target_user_id, action, note, moderator)
    values (rep.id, rep.target_user_id, p_action, nullif(btrim(p_note), ''), mod_name);
end;
$$;

-- Retention ----------------------------------------------------------------------------------

-- Daily: conditions after 2 days; tips 30 days after they expire or were deleted, unless a
-- report on them is still open; price reports after a year.
create function public.purge_court_reports() returns void
language sql security definer set search_path = '' as $$
  delete from public.court_conditions where reported_at < now() - interval '2 days';
  delete from public.court_tips t
    where (t.expires_at < now() - interval '30 days' or (t.state = 'deleted' and t.deleted_at < now() - interval '30 days'))
      and not exists (
        select 1 from public.content_reports r where r.target_kind = 'tip' and r.target_id = t.id and r.status = 'open'
      );
  delete from public.court_price_reports where created_at < now() - interval '365 days';
$$;

-- Grants -------------------------------------------------------------------------------------

revoke all on function public.court_tips_on_removal() from public, anon, authenticated;
revoke all on function public.court_condition_summary(uuid) from public, anon, authenticated;
revoke all on function public.court_price_summary(uuid) from public, anon, authenticated;
revoke all on function public.court_reports(uuid) from public;
grant execute on function public.court_reports(uuid) to anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'post_court_tip(uuid, text)', 'delete_court_tip(uuid)', 'report_court_condition(uuid, text, text)',
    'report_court_price(uuid, integer, boolean)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.purge_court_reports() from public, anon, authenticated;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.purge_court_reports() to service_role;
  end if;
end $$;

-- Daily at 04:47 UTC where pg_cron exists (hosted Supabase). CI has none.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-court-reports', '47 4 * * *', 'select public.purge_court_reports()');
  end if;
end $$;
