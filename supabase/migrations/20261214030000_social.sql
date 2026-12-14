-- Social safety core, ported from Fuit (social, S9 hardening, S7 moderation; defaults
-- approved there 2026-12-13/14). docs/specs/social-safety.md.
--
-- Rule 1: friends only and delayed. A follow needs the other person's approval.
-- Activity shows court and day, never a time or a point, released at New York midnight
-- two calendar days after the check-in (so at least 24 h, never the hour), and never
-- from a court the player muted. Blocks hide both ways and end follows.
-- Rule 5: report, block, text filter, moderator inbox with audit trail, suspension,
-- terms acceptance and an 18+ age gate, all before any public content.
-- Clients never read these tables directly; every read and write goes through the
-- functions below, which act only as auth.uid().

-- Follows and blocks -------------------------------------------------------------

create table public.follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee_idx on public.follows (followee_id, status);

create table public.blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_blocked_idx on public.blocks (blocked_id);

-- Home-court privacy: courts whose check-ins never appear in friends' activity.
create table public.activity_court_mutes (
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, court_id)
);

alter table public.follows enable row level security;
alter table public.blocks enable row level security;
alter table public.activity_court_mutes enable row level security;
revoke all on public.follows, public.blocks, public.activity_court_mutes from anon, authenticated;

create policy mutes_own on public.activity_court_mutes
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, delete on public.activity_court_mutes to authenticated;
grant insert (user_id, court_id) on public.activity_court_mutes to authenticated;

-- Reports and moderation ---------------------------------------------------------

create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  target_kind text not null check (target_kind in ('user', 'checkin')),
  target_id uuid not null,
  target_user_id uuid references auth.users (id) on delete set null,
  reason text not null check (reason in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'other')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  alerted_at timestamptz,
  created_at timestamptz not null default now()
);
create index content_reports_open_idx on public.content_reports (created_at) where status = 'open';
create index content_reports_unalerted_idx on public.content_reports (created_at) where alerted_at is null;

create table public.moderation_actions (
  id bigint generated always as identity primary key,
  report_id uuid references public.content_reports (id) on delete set null,
  target_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('dismiss', 'remove_content', 'warn', 'suspend', 'unsuspend', 'ban')),
  note text,
  moderator text not null,
  created_at timestamptz not null default now()
);

create table public.moderators (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- Content a moderator took down. Separate, so owners cannot undo a removal.
create table public.moderation_removals (
  target_kind text not null check (target_kind in ('checkin')),
  target_id uuid not null,
  report_id uuid references public.content_reports (id) on delete set null,
  removed_at timestamptz not null default now(),
  primary key (target_kind, target_id)
);

alter table public.content_reports enable row level security;
alter table public.moderation_actions enable row level security;
alter table public.moderators enable row level security;
alter table public.moderation_removals enable row level security;
revoke all on public.content_reports, public.moderation_actions, public.moderators, public.moderation_removals
  from anon, authenticated;

-- Text filter. Terms live in a table so trust and safety can update the list without a
-- migration; matching is on normalized whole words.
create table public.blocked_terms (term text primary key check (term = lower(term)));
alter table public.blocked_terms enable row level security;
revoke all on public.blocked_terms from anon, authenticated;

create function public.text_is_allowed(p_text text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_text is null or not exists (
    select 1 from public.blocked_terms t
    where regexp_replace(lower(p_text), '[^a-z0-9]+', ' ', 'g') ~ ('(^| )' || t.term || '( |$)')
       or regexp_replace(lower(p_text), '[^a-z0-9]+', '', 'g') = t.term
  )
$$;
revoke all on function public.text_is_allowed(text) from public, anon, authenticated;

create function public.enforce_text_filter() returns trigger
language plpgsql security definer set search_path = '' as $$
declare col text; val text;
begin
  foreach col in array tg_argv loop
    val := to_jsonb(new) ->> col;
    if not public.text_is_allowed(val) then
      raise exception 'text not allowed' using errcode = 'check_violation', hint = col;
    end if;
  end loop;
  return new;
end;
$$;
create trigger profiles_text_filter before insert or update of username, bio on public.profiles
  for each row execute function public.enforce_text_filter('username', 'bio');

-- Helpers ------------------------------------------------------------------------

create function public.current_terms_version() returns text
language sql immutable set search_path = '' as $$ select '2026-12-14'::text $$;

create function public.social_eligible(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.age_band = '18_plus' and p.username is not null
      and p.terms_accepted_at is not null and p.terms_version = public.current_terms_version()
      and p.suspended_at is null
  )
$$;
revoke all on function public.social_eligible(uuid) from public, anon, authenticated;

create function public.is_blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  )
$$;
revoke all on function public.is_blocked_between(uuid, uuid) from public, anon, authenticated;

create function public.require_social() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if not public.social_eligible(me) then
    raise exception 'social needs 18+ and accepted terms' using errcode = 'insufficient_privilege';
  end if;
  return me;
end;
$$;
revoke all on function public.require_social() from public, anon, authenticated;

-- Age band and terms ---------------------------------------------------------------

-- The band comes from Apple's Declared Age Range on device (or a plain question). It
-- can be set once and only lowered afterwards, so a minor cannot flip to 18+.
create function public.set_age_band(p_band text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); cur text; rank_new int; rank_cur int;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if p_band is null or p_band not in ('under_13', '13_17', '18_plus') then
    raise exception 'bad age band' using errcode = 'check_violation';
  end if;
  select age_band into cur from public.profiles where id = me;
  rank_new := array_position(array['under_13', '13_17', '18_plus'], p_band);
  rank_cur := array_position(array['under_13', '13_17', '18_plus'], cur);
  if cur is not null and rank_new > rank_cur then
    raise exception 'age band can only be lowered here; contact support' using errcode = 'insufficient_privilege';
  end if;
  update public.profiles set age_band = p_band where id = me;
  if p_band <> '18_plus' then
    delete from public.follows where follower_id = me or followee_id = me;
  end if;
end;
$$;

create function public.accept_terms(p_version text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if p_version is distinct from public.current_terms_version() then
    raise exception 'terms version is not current' using errcode = 'check_violation';
  end if;
  update public.profiles set terms_accepted_at = now(), terms_version = p_version where id = auth.uid();
end;
$$;

-- Follows ---------------------------------------------------------------------------

-- Exact username only (no prefix search, to slow scraping). Returns nothing for blocked,
-- ineligible or unknown users. Declined requests look pending to the requester.
create function public.find_user(p_username text)
returns table (username text, relation text)
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid;
begin
  perform public.bump_rate('find_user', 30, 100);
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me or not public.social_eligible(them) or public.is_blocked_between(me, them) then
    return;
  end if;
  return query
    select lower(btrim(p_username)),
      coalesce((select case f.status when 'declined' then 'pending' else f.status end
                from public.follows f where f.follower_id = me and f.followee_id = them), 'none');
end;
$$;

-- A declined requester sees "pending" again and nothing changes for 30 days.
create function public.request_follow(p_username text) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid; cur public.follows;
begin
  perform public.bump_rate('request_follow', null, 50);
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me or not public.social_eligible(them) or public.is_blocked_between(me, them) then
    raise exception 'no such user' using errcode = 'no_data_found';
  end if;
  select * into cur from public.follows where follower_id = me and followee_id = them;
  if cur.status = 'declined' then
    if cur.declined_at > now() - interval '30 days' then return 'pending'; end if;
    update public.follows set status = 'pending', declined_at = null, created_at = now()
      where follower_id = me and followee_id = them;
    return 'pending';
  end if;
  insert into public.follows (follower_id, followee_id) values (me, them) on conflict do nothing;
  return (select status from public.follows where follower_id = me and followee_id = them);
end;
$$;

create function public.respond_follow(p_username text, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid;
begin
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null then return; end if;
  if p_accept then
    update public.follows set status = 'accepted', accepted_at = now()
      where follower_id = them and followee_id = me and status = 'pending'
        and public.social_eligible(them) and not public.is_blocked_between(me, them);
  else
    update public.follows set status = 'declined', declined_at = now(), accepted_at = null
      where follower_id = them and followee_id = me and status = 'pending';
  end if;
end;
$$;

-- Stop following someone, or remove a follower. No social gate, so anyone can cut ties.
create function public.end_follow(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); them uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  delete from public.follows
    where (follower_id = me and followee_id = them) or (follower_id = them and followee_id = me);
end;
$$;

create function public.block_user(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); them uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me then return; end if;
  insert into public.blocks (blocker_id, blocked_id) values (me, them) on conflict do nothing;
  delete from public.follows
    where (follower_id = me and followee_id = them) or (follower_id = them and followee_id = me);
end;
$$;

create function public.unblock_user(p_username text) returns void
language sql security definer set search_path = '' as $$
  delete from public.blocks b using public.profiles p
  where b.blocker_id = auth.uid() and b.blocked_id = p.id and p.username = lower(btrim(p_username))
$$;

-- Declined rows show as "requested" to the requester and not at all to the decliner.
create function public.my_connections()
returns table (username text, kind text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.username, 'request', f.created_at from public.follows f join public.profiles p on p.id = f.follower_id
    where f.followee_id = auth.uid() and f.status = 'pending'
  union all
  select p.username, 'follower', f.accepted_at from public.follows f join public.profiles p on p.id = f.follower_id
    where f.followee_id = auth.uid() and f.status = 'accepted'
  union all
  select p.username, case f.status when 'accepted' then 'following' else 'requested' end, f.created_at
    from public.follows f join public.profiles p on p.id = f.followee_id
    where f.follower_id = auth.uid()
  union all
  select p.username, 'blocked', b.created_at from public.blocks b join public.profiles p on p.id = b.blocked_id
    where b.blocker_id = auth.uid()
$$;

-- Activity ---------------------------------------------------------------------------

-- Verified check-ins by people the caller follows (accepted): court and day only.
-- Released at New York midnight two days on (at least 24 h, never the hour). Skips
-- hidden or removed check-ins, muted courts, courts that are not public, blocks either
-- way, and ineligible accounts.
create function public.friends_activity(p_limit integer default 50)
returns table (
  checkin_id uuid,
  username text,
  played_on date,
  court_id uuid,
  court_name text,
  borough text,
  surfaces public.court_surface[]
)
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social();
begin
  perform public.bump_rate('friends_activity', 120, 1000);
  return query
    select k.id, p.username, k.played_on, c.id, c.name, c.borough, c.surfaces
    from public.follows f
    join public.profiles p on p.id = f.followee_id
    join public.checkins k on k.user_id = f.followee_id
    join public.courts c on c.id = k.court_id
    where f.follower_id = me and f.status = 'accepted'
      and public.social_eligible(f.followee_id)
      and not public.is_blocked_between(me, f.followee_id)
      and k.status = 'verified' and not k.hide_from_activity
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id)
      and not exists (select 1 from public.activity_court_mutes m where m.user_id = k.user_id and m.court_id = k.court_id)
      and k.played_on <= (now() at time zone 'America/New_York')::date - 2
      and k.checked_in_at <= now() - interval '24 hours'
      and public.court_is_public(c)
      and c.access in ('public', 'permit', 'pay_and_play')
    order by k.played_on desc, k.id
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

-- Reports ---------------------------------------------------------------------------

-- Every attempt counts toward the cap, including unknown targets.
create function public.report_content(p_kind text, p_target uuid, p_reason text, p_details text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare owner uuid; rid uuid;
begin
  perform public.bump_rate('report', null, 20);
  if p_target is null then return null; end if;
  owner := case p_kind
    when 'user' then (select id from public.profiles where id = p_target)
    when 'checkin' then (select user_id from public.checkins where id = p_target)
  end;
  insert into public.content_reports (reporter_id, target_kind, target_id, target_user_id, reason, details)
    values (auth.uid(), p_kind, p_target, owner, p_reason, nullif(btrim(p_details), ''))
    returning id into rid;
  return rid;
end;
$$;

-- Report by username. Answers the same whether or not the name exists.
create function public.report_user(p_username text, p_reason text, p_details text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare them uuid;
begin
  if p_reason not in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'other') then
    raise exception 'bad reason' using errcode = 'check_violation';
  end if;
  select id into them from public.profiles where username = lower(btrim(p_username));
  perform public.report_content('user', them, p_reason, p_details);
end;
$$;

-- Moderators -------------------------------------------------------------------------

create function public.is_moderator() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.moderators m where m.user_id = auth.uid())
$$;

create function public.require_moderator() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_moderator() then
    raise exception 'moderators only' using errcode = 'insufficient_privilege';
  end if;
  return auth.uid();
end;
$$;
revoke all on function public.require_moderator() from public, anon, authenticated;

-- The inbox. Preview is the court behind a check-in or the person's bio. No locations.
create function public.mod_reports(p_status text default 'open')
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
      rp.username, tp.username, tp.suspended_at is not null,
      case r.target_kind
        when 'checkin' then (select c.name from public.checkins k join public.courts c on c.id = k.court_id where k.id = r.target_id)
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

-- One action on one report, with an audit row. Suspend ends the person's follows.
create function public.mod_act(p_report uuid, p_action text, p_note text default null) returns void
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
  insert into public.moderation_actions (report_id, target_user_id, action, note, moderator)
    values (rep.id, rep.target_user_id, p_action, nullif(btrim(p_note), ''), mod_name);
end;
$$;

-- Email alerts: the report-alert Edge Function (service role) claims unalerted reports,
-- sends one email, and releases the claim if the send fails.
create function public.claim_report_alerts(p_limit integer default 50)
returns table (id uuid, created_at timestamptz, target_kind text, reason text, details text,
  reporter text, target_user text)
language sql security definer set search_path = '' as $$
  with picked as (
    select r.id from public.content_reports r
    where r.alerted_at is null
    order by r.created_at
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
    for update skip locked
  ), marked as (
    update public.content_reports r set alerted_at = now()
    from picked where r.id = picked.id
    returning r.*
  )
  select m.id, m.created_at, m.target_kind, m.reason, m.details, rp.username, tp.username
  from marked m
  left join public.profiles rp on rp.id = m.reporter_id
  left join public.profiles tp on tp.id = m.target_user_id
  order by m.created_at
$$;

create function public.release_report_alerts(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.content_reports set alerted_at = null where id = any (p_ids)
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'set_age_band(text)', 'accept_terms(text)', 'find_user(text)', 'request_follow(text)',
    'respond_follow(text, boolean)', 'end_follow(text)', 'block_user(text)', 'unblock_user(text)',
    'my_connections()', 'friends_activity(integer)', 'report_content(text, uuid, text, text)',
    'report_user(text, text, text)', 'is_moderator()', 'mod_reports(text)', 'mod_act(uuid, text, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['claim_report_alerts(integer)', 'release_report_alerts(uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
end $$;
