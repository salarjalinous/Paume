-- Legal holds, the account deletion queue, and acting on age (counsel review 2026-12-16,
-- items 3, 10 and 11; docs/specs/social-safety.md "Holds, minors and deletion").
-- Risk review, not legal advice: an attorney confirms the hold period (docs/decisions.md).
--
-- legal_holds: a moderator puts an account on hold from a report (mod_act 'hold_account', in
--   the reports migration that follows). While a hold runs (keep_until in the future):
--     - the account cannot be deleted: delete-account queues the request and says deletion
--       completes after the hold, and the foreign key refuses a delete from anywhere else;
--     - the daily purges keep the account's tips, condition and price reports, and hits it
--       hosts or answered. (Photo evidence of a deleted account has its own legal hold,
--       mod_evidence_decide; a held account cannot be deleted, so it never gets there.)
--   The default keep is 1 year from the hold (18 USC 2258A(h) preservation after a CyberTipline
--   report). Acting again extends it; nothing shortens it. Moderators only, through functions.
-- account_deletions: requests the delete-account Edge Function has not finished, because of a
--   hold, a failure halfway, or an under-13 age band. The function retries due rows every 10
--   minutes (pg_cron through pg_net, like push-send). A row goes when its account does.
-- end_minor_social: what happens when an account is under 18, by its own answer or a
--   moderator's "Mark under 18": follows end, upcoming hit answers turn to "out", upcoming
--   hits it hosts are cancelled; tips already hide because social_eligible needs 18_plus.
-- set_age_band('under_13') also queues the account for deletion (the privacy policy promise).

create table public.legal_holds (
  -- Restrict: a held account cannot be deleted, even from the dashboard. Expired holds are
  -- removed by the deletion path before it deletes the account.
  user_id uuid primary key references auth.users (id) on delete restrict,
  reason text not null check (char_length(reason) between 1 and 500),
  created_by uuid references auth.users (id) on delete set null,
  report_id uuid references public.content_reports (id) on delete set null,
  created_at timestamptz not null default now(),
  keep_until timestamptz not null
);
comment on table public.legal_holds is
  'Accounts under a legal hold: no deletion and no purge of their content until keep_until. Moderators only, through functions.';
create index legal_holds_created_by_idx on public.legal_holds (created_by);
create index legal_holds_report_idx on public.legal_holds (report_id);

create table public.account_deletions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  reason text not null check (reason in ('user', 'under_13')),
  requested_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  attempts integer not null default 0
);
comment on table public.account_deletions is
  'Account deletions asked for and not finished yet (a hold, an interrupted run, or an under-13 age band). Service role only.';

alter table public.legal_holds enable row level security;
alter table public.account_deletions enable row level security;
revoke all on public.legal_holds, public.account_deletions from anon, authenticated;

-- Helpers --------------------------------------------------------------------------------------

create function public.user_on_hold(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.legal_holds h where h.user_id = p_user and h.keep_until > now())
$$;
revoke all on function public.user_on_hold(uuid) from public, anon, authenticated;

-- Social ends for an account under 18. Safe to run more than once.
create function public.end_minor_social(p_user uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.follows where follower_id = p_user or followee_id = p_user;
  update public.hit_players p set status = 'out', updated_at = now()
    from public.hits h
    where p.hit_id = h.id and p.user_id = p_user and p.status = 'in'
      and h.starts_at + make_interval(mins => h.duration_min::int) > now();
  update public.hits set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now())
    where host_id = p_user and status = 'open'
      and starts_at + make_interval(mins => duration_min::int) > now();
  delete from public.notification_outbox
    where user_id = p_user and status = 'pending' and kind in ('hit_reminder', 'friend_request', 'friend_accepted');
end;
$$;
revoke all on function public.end_minor_social(uuid) from public, anon, authenticated;

-- Age band -------------------------------------------------------------------------------------

-- As in the social migration (one way, only lowered), plus: under 18 ends hits too, and under 13
-- queues the account for deletion. The app then calls delete-account and signs out; if that
-- fails, the queue finishes it.
create or replace function public.set_age_band(p_band text) returns void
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
    perform public.end_minor_social(me);
  end if;
  if p_band = 'under_13' then
    insert into public.account_deletions (user_id, reason) values (me, 'under_13')
      on conflict (user_id) do update set reason = 'under_13';
  end if;
end;
$$;

-- Deletion queue (service role: the delete-account Edge Function) ------------------------------

-- Called by delete-account before it deletes anything. Records the request (so an interrupted
-- run is finished by the queue) and answers 'held' while a hold runs, else 'ok'. An expired hold
-- is removed here, so the foreign key lets the deletion through.
create function public.account_deletion_begin(p_user_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_user_id is null or not exists (select 1 from auth.users u where u.id = p_user_id) then
    return 'gone';
  end if;
  delete from public.legal_holds where user_id = p_user_id and keep_until <= now();
  -- Claimed from the start (last_attempt_at), so the cron queue does not delete the same account
  -- while this request is still running.
  insert into public.account_deletions (user_id, reason, last_attempt_at, attempts) values (p_user_id, 'user', now(), 1)
    on conflict (user_id) do update set last_attempt_at = now(), attempts = public.account_deletions.attempts + 1;
  return case when public.user_on_hold(p_user_id) then 'held' else 'ok' end;
end;
$$;

-- Accounts the queue should delete now: not held, and not tried in the last 10 minutes. Claims
-- them (attempt time and count) and removes their expired holds.
create function public.account_deletions_due(p_limit integer default 20) returns setof uuid
language plpgsql volatile security definer set search_path = '' as $$
begin
  return query
    with picked as (
      select d.user_id from public.account_deletions d
      where not public.user_on_hold(d.user_id)
        and (d.last_attempt_at is null or d.last_attempt_at < now() - interval '10 minutes')
      order by d.requested_at
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
      for update skip locked
    ), cleared as (
      delete from public.legal_holds h using picked where h.user_id = picked.user_id and h.keep_until <= now()
    ), claimed as (
      update public.account_deletions d set last_attempt_at = now(), attempts = d.attempts + 1
        from picked where d.user_id = picked.user_id
        returning d.user_id
    )
    select c.user_id from claimed c;
end;
$$;

-- Shared check for Edge Functions that pg_cron calls with the x-cron-secret header (push-send's
-- Vault secret, push_cron_secret). The secret only starts work that is already queued.
create function public.cron_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.push_secret_ok(p_secret)
$$;

revoke all on function public.account_deletion_begin(uuid) from public, anon, authenticated;
revoke all on function public.account_deletions_due(integer) from public, anon, authenticated;
revoke all on function public.cron_secret_ok(text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.account_deletion_begin(uuid), public.account_deletions_due(integer),
      public.cron_secret_ok(text) to service_role;
  end if;
end $$;

-- Purges keep a held account's rows ------------------------------------------------------------

-- As in the court reports migration, skipping held accounts.
create or replace function public.purge_court_reports() returns void
language sql security definer set search_path = '' as $$
  delete from public.court_conditions x
    where x.reported_at < now() - interval '2 days' and not public.user_on_hold(x.user_id);
  delete from public.court_tips t
    where (t.expires_at < now() - interval '30 days' or (t.state = 'deleted' and t.deleted_at < now() - interval '30 days'))
      and not exists (
        select 1 from public.content_reports r where r.target_kind = 'tip' and r.target_id = t.id and r.status = 'open'
      )
      and not public.user_on_hold(t.user_id);
  delete from public.court_price_reports x
    where x.created_at < now() - interval '365 days' and not public.user_on_hold(x.user_id);
$$;

-- Scheduling -----------------------------------------------------------------------------------

-- Asks delete-account to work the queue. Null without pg_net, Vault or the secrets (CI), and
-- when nothing is due, so an idle run costs no invocation.
create function public.request_account_deletions() returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_secret text; v_id bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  if not exists (
    select 1 from public.account_deletions d
    where not public.user_on_hold(d.user_id)
      and (d.last_attempt_at is null or d.last_attempt_at < now() - interval '10 minutes')
  ) then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_cron_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    raise notice 'delete-account: add the project_url and push_cron_secret Vault secrets';
    return null;
  end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 120000)'
    into v_id
    using v_url || '/functions/v1/delete-account',
      jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret);
  return v_id;
end;
$$;
revoke all on function public.request_account_deletions() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('account-deletions', '*/10 * * * *', 'select public.request_account_deletions()');
  end if;
end $$;
