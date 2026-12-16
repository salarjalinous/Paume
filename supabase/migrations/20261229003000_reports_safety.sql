-- Reports and moderation after the counsel review of 2026-12-16 (items 2, 3, 5, 6, 7, 8, 10;
-- docs/specs/social-safety.md). Risk review, not legal advice.
--
-- Reports outlive the reporter: reporter_id is set null when the reporter deletes their
--   account, and a `source` column ('user' or 'word_filter') says where a report came from, so
--   the inbox no longer calls a deleted reporter "word filter". At insert time only the word
--   filter may file without a reporter, and only on a tip (trigger), as appsec required.
-- New reasons: report_user takes privacy and child_safety (the table already did).
-- Hit reports: target kind 'hit' through report_hit(code, reason, username, details). The
--   server records what moderators need (court, start, the hit's real note) in `snapshot`, so
--   the preview never trusts the client's details and survives the hit's purge. A hit can be
--   reported for 7 days after it starts by its host and anyone who answered, and by anyone with
--   a live link.
-- Brief takedown: 'brief' (and 'hit') join moderation_removals. Taking a brief down holds it for
--   good; a single 'inaccurate' report now holds a brief at once (the safer option counsel
--   offered), as do sexual and child_safety; dismissing the last open report puts a brief held
--   by reports back as it was. Taking a hit down cancels it.
-- Moderator actions: 'hold_account' (a legal hold for 1 year, legal_holds migration) and
--   'mark_under_18' (age band 13_17; follows, hit answers and tips end). Both audited.
-- The inbox lists child safety first, then stalking, then other urgent reasons, then the rest,
--   oldest first within each, and says who is held or under 18.
-- report-alert runs every 10 minutes from pg_cron, so word filter holds email moderators too.

-- Reports outlive their reporter --------------------------------------------------------------

alter table public.content_reports drop constraint content_reports_reporter_id_fkey;
alter table public.content_reports add constraint content_reports_reporter_id_fkey
  foreign key (reporter_id) references auth.users (id) on delete set null;
alter table public.content_reports
  add column source text not null default 'user' check (source in ('user', 'word_filter'));
update public.content_reports set source = 'word_filter' where reporter_id is null;
alter table public.content_reports drop constraint content_reports_reporter_or_filter;
-- A word filter report never names a reporter. A user report loses its reporter only when that
-- account is deleted (the trigger below checks insert time).
alter table public.content_reports add constraint content_reports_filter_has_no_reporter
  check (source <> 'word_filter' or reporter_id is null);
create index content_reports_reporter_idx on public.content_reports (reporter_id);

-- What the server saw when the report was filed (hits: court, start and note). Never from the client.
alter table public.content_reports
  add column snapshot text check (snapshot is null or char_length(snapshot) <= 500);

alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('user', 'checkin', 'photo', 'brief', 'ratings', 'tip', 'hit'));

create function public.content_reports_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reporter_id is null then
    if new.target_kind <> 'tip' then
      raise exception 'only the word filter files a report without a reporter' using errcode = 'check_violation';
    end if;
    new.source := 'word_filter';
  else
    new.source := 'user';
  end if;
  return new;
end;
$$;
revoke all on function public.content_reports_source() from public, anon, authenticated;
create trigger content_reports_source before insert on public.content_reports
  for each row execute function public.content_reports_source();

-- Takedowns of briefs and hits ---------------------------------------------------------------

alter table public.moderation_removals drop constraint moderation_removals_target_kind_check;
alter table public.moderation_removals add constraint moderation_removals_target_kind_check
  check (target_kind in ('checkin', 'photo', 'tip', 'brief', 'hit'));

-- The state a brief had before reports held it, so a dismissal can put it back. Null when the
-- research run held it (a dismissal never shows those). Not granted to clients.
alter table public.court_briefs add column report_hold_from public.brief_state;

create function public.moderation_removals_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.target_kind = 'brief' then
    update public.court_briefs set state = 'held' where id = new.target_id;
  elsif new.target_kind = 'hit' then
    update public.hits set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now())
      where id = new.target_id and status = 'open';
  end if;
  return null;
end;
$$;
revoke all on function public.moderation_removals_apply() from public, anon, authenticated;
create trigger moderation_removals_briefs_hits after insert on public.moderation_removals
  for each row execute function public.moderation_removals_apply();

alter table public.moderation_actions drop constraint moderation_actions_action_check;
alter table public.moderation_actions add constraint moderation_actions_action_check
  check (action in ('dismiss', 'remove_content', 'warn', 'suspend', 'unsuspend', 'ban', 'evidence_hold',
                    'evidence_release', 'hold_account', 'mark_under_18'));

-- Filing reports -----------------------------------------------------------------------------

-- As in the court reports migration, with: 'hit' refused here (report_hit records the hit
-- itself); a brief held at once for privacy, harassment, hate, inaccurate, sexual or child
-- safety, remembering its state so a dismissal can restore it.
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
  if p_kind = 'hit' then
    raise exception 'report a hit with report_hit' using errcode = 'invalid_parameter_value';
  end if;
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
    -- As for tips, one report holds a brief at once only from an account at least 7 days old.
    if (p_reason in ('privacy', 'harassment', 'hate', 'inaccurate', 'sexual', 'child_safety')
        and exists (select 1 from public.profiles pr where pr.id = me and pr.created_at < now() - interval '7 days'))
       or reporters >= 2 then
      update public.court_briefs set report_hold_from = b.state, state = 'held' where id = b.id and state <> 'held';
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

-- As in the social migration, with privacy and child safety.
create or replace function public.report_user(p_username text, p_reason text, p_details text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare them uuid;
begin
  if p_reason not in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'privacy', 'child_safety', 'other') then
    raise exception 'bad reason' using errcode = 'check_violation';
  end if;
  select id into them from public.profiles where username = lower(btrim(p_username));
  perform public.report_content('user', them, p_reason, p_details);
end;
$$;

-- Reports a hit from its link: the hit itself, naming its host, or one of its players by
-- username. Allowed for 7 days after the start to the host and anyone who answered, and to
-- anyone while the link is live. Answers the same (nothing) for unknown codes, names and
-- callers who may not report it, so it reveals nothing about a hit.
create function public.report_hit(p_code text, p_reason text, p_username text default null, p_details text default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
  them uuid;
  snap text;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if p_reason is null or p_reason not in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'privacy',
                                          'child_safety', 'other') then
    raise exception 'bad reason' using errcode = 'check_violation';
  end if;
  perform public.bump_rate('report', null, 20);
  if h.id is null or h.starts_at <= now() - interval '7 days' then return; end if;
  if not (h.host_id = me
          or exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me)
          or public.hit_preview_json(h) is not null) then
    return;
  end if;
  if nullif(btrim(coalesce(p_username, '')), '') is null then
    them := h.host_id;
  else
    select pr.id into them from public.profiles pr
      where pr.username = lower(btrim(p_username))
        and (pr.id = h.host_id or exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = pr.id));
    if them is null then return; end if;
  end if;
  if them = me then return; end if;
  select left(format('Hit at %s, %s. Host %s. Note: %s',
      c.name, to_char(h.starts_at at time zone 'America/New_York', 'Mon FMDD FMHH12:MI AM'),
      coalesce(hp.username, 'a deleted account'), coalesce(h.note, 'none')), 500)
    into snap
    from public.courts c left join public.profiles hp on hp.id = h.host_id
    where c.id = h.court_id;
  insert into public.content_reports (reporter_id, target_kind, target_id, target_user_id, reason, details, snapshot)
    values (me, 'hit', h.id, them, p_reason, left(nullif(btrim(p_details), ''), 500), snap);
end;
$$;
revoke all on function public.report_hit(text, text, text, text) from public, anon;
grant execute on function public.report_hit(text, text, text, text) to authenticated;

-- The inbox ----------------------------------------------------------------------------------

-- Urgency for the inbox and the email: child safety, then stalking, then other harm, then the rest.
create function public.report_urgency(p_reason text) returns integer
language sql immutable set search_path = '' as $$
  select case
    when p_reason = 'child_safety' then 0
    when p_reason = 'stalking' then 1
    when p_reason in ('harassment', 'hate', 'sexual', 'privacy') then 2
    else 3
  end
$$;
revoke all on function public.report_urgency(text) from public, anon, authenticated;

-- New columns (source, held, under 18), so the old function goes first. reporter is the
-- reporter's username, or null for the word filter (source) or a deleted account.
drop function public.mod_reports(text);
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
  source text,
  target_user text,
  target_suspended boolean,
  target_held_until timestamptz,
  target_minor boolean,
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
      rp.username, r.source, tp.username,
      tp.suspended_at is not null,
      (select l.keep_until from public.legal_holds l where l.user_id = r.target_user_id and l.keep_until > now()),
      coalesce(tp.age_band <> '18_plus', false),
      case r.target_kind
        when 'checkin' then (select c.name from public.checkins k join public.courts c on c.id = k.court_id where k.id = r.target_id)
        when 'photo' then (select c.name from public.checkin_photos ph join public.courts c on c.id = ph.court_id where ph.id = r.target_id)
        when 'tip' then (select format('"%s" at %s', t.body, c.name) from public.court_tips t join public.courts c on c.id = t.court_id where t.id = r.target_id)
        when 'ratings' then (select 'Ratings at ' || c.name from public.courts c where c.id = r.target_id)
        when 'brief' then (select format('%s: %s', c.name, left(b.summary, 300)) from public.court_briefs b join public.courts c on c.id = b.court_id where b.id = r.target_id)
        when 'hit' then r.snapshot
        else tp.bio
      end,
      exists (select 1 from public.moderation_removals m where m.target_kind = r.target_kind and m.target_id = r.target_id),
      (select count(*) from public.content_reports o where o.target_user_id = r.target_user_id and o.status = 'open')
    from public.content_reports r
    left join public.profiles rp on rp.id = r.reporter_id
    left join public.profiles tp on tp.id = r.target_user_id
    where r.status = p_status
    order by
      case when p_status = 'open' then public.report_urgency(r.reason) end asc,
      case when p_status = 'open' then r.created_at end asc,
      r.created_at desc
    limit 200;
end;
$$;
revoke all on function public.mod_reports(text) from public, anon;
grant execute on function public.mod_reports(text) to authenticated;

-- Acting -------------------------------------------------------------------------------------

-- As in the court reports migration, plus briefs and hits taken down (moderation_removals
-- trigger), a held brief restored on the last dismissal, and two account actions:
--   hold_account   a legal hold for 1 year from now (extends a running hold, never shortens it);
--                  the report stays open.
--   mark_under_18  age band 13_17 (never raises an under-13 band); follows and hit answers end
--                  and tips hide (end_minor_social).
create or replace function public.mod_act(p_report uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_moderator(); rep public.content_reports; mod_name text;
begin
  if p_action not in ('dismiss', 'remove_content', 'suspend', 'unsuspend', 'hold_account', 'mark_under_18') then
    raise exception 'unknown action' using errcode = 'invalid_parameter_value';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'note too long' using errcode = 'string_data_right_truncation';
  end if;
  select * into rep from public.content_reports where id = p_report for update;
  if rep.id is null then raise exception 'no such report' using errcode = 'no_data_found'; end if;
  select coalesce(username, me::text) into mod_name from public.profiles where id = me;

  if p_action in ('suspend', 'hold_account', 'mark_under_18') then
    if rep.target_user_id is null then raise exception 'no account to act on' using errcode = 'no_data_found'; end if;
    if rep.target_user_id = me then raise exception 'cannot act on yourself' using errcode = 'invalid_parameter_value'; end if;
  end if;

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
    update public.profiles set suspended_at = now(), suspended_reason = left(nullif(btrim(p_note), ''), 200)
      where id = rep.target_user_id and suspended_at is null;
    delete from public.follows where follower_id = rep.target_user_id or followee_id = rep.target_user_id;
  elsif p_action = 'unsuspend' then
    update public.profiles set suspended_at = null, suspended_reason = null where id = rep.target_user_id;
  elsif p_action = 'hold_account' then
    insert into public.legal_holds (user_id, reason, created_by, report_id, keep_until)
      values (rep.target_user_id,
              coalesce(left(nullif(btrim(p_note), ''), 500), 'Report ' || rep.id::text || ': ' || rep.reason),
              me, rep.id, now() + interval '1 year')
      on conflict (user_id) do update
        set keep_until = greatest(public.legal_holds.keep_until, excluded.keep_until),
            reason = case when public.legal_holds.keep_until > now() then public.legal_holds.reason else excluded.reason end,
            created_by = case when public.legal_holds.keep_until > now() then public.legal_holds.created_by else excluded.created_by end,
            report_id = coalesce(public.legal_holds.report_id, excluded.report_id);
  elsif p_action = 'mark_under_18' then
    update public.profiles set age_band = '13_17'
      where id = rep.target_user_id and (age_band is null or age_band = '18_plus');
    perform public.end_minor_social(rep.target_user_id);
  end if;

  update public.content_reports
    set status = case p_action when 'dismiss' then 'dismissed' when 'unsuspend' then status
                               when 'hold_account' then status else 'actioned' end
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
  if p_action = 'dismiss' and rep.target_kind = 'brief' and not exists (
    select 1 from public.content_reports o where o.target_kind = 'brief' and o.target_id = rep.target_id and o.status = 'open'
  ) then
    update public.court_briefs set state = report_hold_from, report_hold_from = null
      where id = rep.target_id and state = 'held' and report_hold_from is not null
        and not exists (select 1 from public.moderation_removals m where m.target_kind = 'brief' and m.target_id = rep.target_id);
  end if;
  insert into public.moderation_actions (report_id, target_user_id, action, note, moderator)
    values (rep.id, rep.target_user_id, p_action, nullif(btrim(p_note), ''), mod_name);
end;
$$;

-- Email alerts -------------------------------------------------------------------------------

-- As in the social migration, plus the source, most urgent first.
drop function public.claim_report_alerts(integer);
create function public.claim_report_alerts(p_limit integer default 50)
returns table (id uuid, created_at timestamptz, target_kind text, reason text, details text,
  reporter text, target_user text, source text)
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
  select m.id, m.created_at, m.target_kind, m.reason, m.details, rp.username, tp.username, m.source
  from marked m
  left join public.profiles rp on rp.id = m.reporter_id
  left join public.profiles tp on tp.id = m.target_user_id
  order by public.report_urgency(m.reason), m.created_at
$$;
revoke all on function public.claim_report_alerts(integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_report_alerts(integer) to service_role;
  end if;
end $$;

-- Asks report-alert to email moderators about unalerted reports (word filter holds included,
-- which no app call triggers). Null without pg_net, Vault or the secrets (CI), and when nothing
-- waits, so an idle run costs no invocation.
create function public.request_report_alert() returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_secret text; v_id bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  if not exists (select 1 from public.content_reports r where r.alerted_at is null) then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_cron_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    raise notice 'report-alert: add the project_url and push_cron_secret Vault secrets';
    return null;
  end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 60000)'
    into v_id
    using v_url || '/functions/v1/report-alert',
      jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret);
  return v_id;
end;
$$;
revoke all on function public.request_report_alert() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('report-alert', '*/10 * * * *', 'select public.request_report_alert()');
  end if;
end $$;
