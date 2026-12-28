-- photo-sweeper, the cleanup job for court photos (docs/specs/photos.md, "photo-sweeper
-- contract", task P2a, findings S3 and S5). Photos stay switched off (app_flags); the job must
-- exist before they are turned on. The rules it works under (copy windows, evidence, release)
-- are already in 20261218000000_photo_evidence_release.sql. This adds what drives it:
--   - photo_sweep_due / photo_sweep_done: the storage_sweep queue, minus files that must be
--     kept. A file waits in the queue, and is not deleted, while photo_evidence holds it, while
--     its photo has a reason to be held (photo_hold_reasons), or while its owner is on a legal
--     hold. It becomes due by itself when that ends.
--   - photo_housekeeping: abandoned uploads (over 1 hour) are deleted and their files queued;
--     photos stuck in screening go to held with a review item, never to ready (section 6 step 8).
--     Accounts on a legal hold are left alone.
--   - request_photo_sweep: every 10 minutes, runs the housekeeping and calls the Edge Function
--     only when there is a file to delete or a copy to write.

-- Court-photos names start with the owner's id. Null for anything else.
create function public.photo_path_owner(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/' then split_part(p_name, '/', 1)::uuid end
$$;

-- Whether a queued file must stay for now. Gallery copies carry no evidence: the originals do.
create function public.photo_file_kept(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_bucket = 'court-photos' and (
    exists (select 1 from public.photo_evidence e where e.full_path = p_name or e.thumb_path = p_name)
    or exists (
      select 1 from public.checkin_photos p
      where (p.full_path = p_name or p.thumb_path = p_name) and cardinality(public.photo_hold_reasons(p)) > 0
    )
    or public.user_on_hold(public.photo_path_owner(p_name))
  )
$$;

-- Files to delete from one bucket now, oldest first.
create function public.photo_sweep_due(p_bucket text, p_limit integer default 500) returns setof text
language sql stable security definer set search_path = '' as $$
  select s.name
  from public.storage_sweep s
  where s.bucket_id = p_bucket and not public.photo_file_kept(s.bucket_id, s.name)
  order by s.enqueued_at, s.name
  limit least(greatest(coalesce(p_limit, 500), 1), 1000)
$$;

-- Takes deleted files off the queue. Returns how many.
create function public.photo_sweep_done(p_bucket text, p_names text[]) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.storage_sweep where bucket_id = p_bucket and name = any (p_names);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Database-only duties. An upload may start until 15 minutes after its row was made
-- (photo_upload_allowed), so a row still in screening at 25 minutes has been there at least 10.
create function public.photo_housekeeping() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.checkin_photos p
    where p.state = 'uploading' and p.created_at < now() - interval '1 hour' and not public.user_on_hold(p.user_id);

  with stuck as (
    update public.checkin_photos p set state = 'held'
      where p.state = 'screening' and p.created_at < now() - interval '25 minutes'
      returning p.id, p.court_id
  )
  insert into public.review_queue (kind, court_id, photo_id, payload)
    select 'photo_held', s.court_id, s.id, jsonb_build_object('source', 'sweeper', 'reason', 'screening_stalled')
    from stuck s
    where not exists (
      select 1 from public.review_queue q where q.photo_id = s.id and q.kind = 'photo_held' and q.status = 'open'
    );
end;
$$;

-- Runs the housekeeping, then asks photo-sweeper to run when a file is due. Returns the pg_net
-- request id; null when nothing is due, or without pg_net, Vault or the secrets (CI).
create function public.request_photo_sweep() returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_secret text; v_id bigint;
begin
  perform public.photo_housekeeping();
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  if not exists (select 1 from public.photo_sweep_due('court-photos', 1))
     and not exists (select 1 from public.photo_sweep_due('court-gallery', 1))
     and not exists (select 1 from public.photo_releases_due(1))
     and not exists (select 1 from public.gallery_copies_due(1)) then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'push_cron_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    raise notice 'photo-sweeper: add the project_url and push_cron_secret Vault secrets';
    return null;
  end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 90000)'
    into v_id
    using v_url || '/functions/v1/photo-sweeper',
      jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret);
  return v_id;
end;
$$;

revoke all on function public.photo_path_owner(text) from public, anon, authenticated;
revoke all on function public.photo_file_kept(text, text) from public, anon, authenticated;
revoke all on function public.photo_sweep_due(text, integer) from public, anon, authenticated;
revoke all on function public.photo_sweep_done(text, text[]) from public, anon, authenticated;
revoke all on function public.photo_housekeeping() from public, anon, authenticated;
revoke all on function public.request_photo_sweep() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.photo_sweep_due(text, integer), public.photo_sweep_done(text, text[]) to service_role;
  end if;
end $$;

-- Minutes 4, 14, ... 54: the last run inside the 00:00 to 03:00 copy window starts at 2:54.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('photo-sweeper', '4-59/10 * * * *', 'select public.request_photo_sweep()');
  end if;
end $$;
