-- Court photos: a takedown that reaches links already made, and evidence a moderator can see
-- (docs/specs/photos.md sections 4.6 and 7; security review of 2026-12-28).
--
-- Storage lets a signed-in client choose how long a signed link lasts, and serves it without
-- asking the database again. So a file stops being readable only when it stops being at that
-- path. Until now a photo a moderator removed kept its originals in court-photos as evidence, and
-- a link its owner had made kept working for as long as the evidence was kept.
--   - court-evidence, a bucket only moderators read. photo-sweeper moves the originals of removed
--     photos and of photo_evidence there within 10 minutes: photo_vault_due, then
--     mark_photo_vaulted, which checks both files arrived before the old ones are queued.
--   - Friends copies go as soon as a photo is held, removed or no longer shared, and are never
--     kept for a legal hold: the originals are the evidence.
--   - file_tag: the files friends and the gallery get are the ones that were screened. A file
--     that changed afterwards is never copied, and its photo goes to a person.
--   - mod_photo_evidence says where the file is, its decisions close the photo's reports, and new
--     evidence is in the moderators' email.

-- The evidence bucket -------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('court-evidence', 'court-evidence', false, 2097152, array['image/jpeg'])
  on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy court_evidence_select on storage.objects
  for select to authenticated
  using (bucket_id = 'court-evidence' and public.is_moderator());

alter table public.storage_sweep drop constraint storage_sweep_bucket_id_check;
alter table public.storage_sweep add constraint storage_sweep_bucket_id_check
  check (bucket_id in ('court-photos', 'court-gallery', 'court-evidence'));

-- When mark_photo_vaulted checked the originals are in court-evidence, under the same names.
alter table public.checkin_photos add column vaulted_at timestamptz;
alter table public.photo_evidence add column vaulted_at timestamptz;
alter table public.photo_evidence add column alerted_at timestamptz;

-- What the two processed files were when photo-process finished with them.
alter table public.checkin_photos add column file_tag text;

create function public.photo_file_tag(p public.checkin_photos) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(coalesce(o.metadata ->> 'eTag', o.updated_at::text), ' ' order by o.name)
  from storage.objects o
  where o.bucket_id = 'court-photos' and o.name in (p.full_path, p.thumb_path)
$$;

-- photo_process_finish is the only way to set width, so the tag is taken there.
create function public.photos_tag_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- old: the paths are generated columns, still empty in new.
  new.file_tag := public.photo_file_tag(old);
  return new;
end;
$$;
create trigger checkin_photos_tag before update of width on public.checkin_photos
  for each row when (new.width is not null) execute function public.photos_tag_files();

-- A photo that was never processed has no tag, and is never ready.
create function public.photo_files_unchanged(p public.checkin_photos) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.width is null or coalesce(p.file_tag = public.photo_file_tag(p), false)
$$;

-- Friends copies -------------------------------------------------------------------------

create or replace function public.photo_releases_due_at(p_at timestamptz, p_limit integer default 100)
returns table (photo_id uuid, source_full text, source_thumb text, copy_full text, copy_thumb text)
language sql stable security definer set search_path = '' as $$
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
    and public.photo_files_unchanged(p)
  order by p.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create or replace function public.mark_photo_released(p_photo_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare p public.checkin_photos; k public.checkins; rel timestamptz; t timestamptz; n text;
begin
  select * into p from public.checkin_photos where id = p_photo_id for update;
  if p.id is null then return false; end if;
  if p.released_at is not null then return true; end if;
  select * into k from public.checkins where id = p.checkin_id;
  rel := public.checkin_release_at(k.played_on, k.checked_in_at);
  if p.state <> 'ready' or not p.share_friends or not public.checkin_counts(k.status, k.reasons) or rel > now()
     or not public.photo_files_unchanged(p)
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
  -- Queued when an earlier copy was withdrawn. These are new files.
  delete from public.storage_sweep
    where bucket_id = 'court-photos' and name in (p.friends_full_path, p.friends_thumb_path);
  return true;
end;
$$;

-- The copies go when the photo is removed, and now also when it is held or no longer shared. If
-- it is shared again, new ones are written in the next window.
drop trigger checkin_photos_unrelease on public.checkin_photos;
create trigger checkin_photos_unrelease before update of state, share_friends on public.checkin_photos
  for each row when (
    (new.state = 'removed' and old.state <> 'removed')
    or (old.released_at is not null and (new.state <> 'ready' or not new.share_friends))
  )
  execute function public.photos_unrelease_on_removal();

create or replace function public.gallery_copies_due_at(p_at timestamptz, p_limit integer default 100)
returns table (gallery_id uuid, source_full text, source_thumb text, dest_full text, dest_thumb text)
language sql stable security definer set search_path = '' as $$
  select g.id, p.full_path, p.thumb_path, g.full_path, g.thumb_path
  from public.court_gallery g
  join public.checkin_photos p on p.id = g.photo_id
  where public.gallery_batch_window(p_at)
    and g.copied_at is null
    and g.month < date_trunc('month', p_at at time zone 'America/New_York')::date
    and g.release_at <= p_at
    and public.gallery_entry_eligible(g)
    and public.photo_files_unchanged(p)
  order by g.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create or replace function public.mark_gallery_copied(p_gallery_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare g public.court_gallery; t timestamptz; n text;
begin
  select * into g from public.court_gallery where id = p_gallery_id for update;
  if g.id is null then return false; end if;
  if g.copied_at is not null then return true; end if;
  if g.release_at > now() or not public.gallery_entry_eligible(g)
     or not (select public.photo_files_unchanged(p) from public.checkin_photos p where p.id = g.photo_id) then
    return false;
  end if;
  foreach n in array array[g.full_path, g.thumb_path] loop
    if public.storage_object_times('court-gallery', n) is null then
      raise exception 'copy_missing' using errcode = 'no_data_found';
    end if;
    foreach t in array public.storage_object_times('court-gallery', n) loop
      if t < g.release_at then
        raise exception 'copy_before_release' using errcode = 'check_violation';
      end if;
      if not public.gallery_batch_window(t)
         or date_trunc('month', t at time zone 'America/New_York')::date <= g.month then
        raise exception 'copy_outside_batch' using errcode = 'check_violation';
      end if;
    end loop;
  end loop;
  update public.court_gallery set copied_at = now() where id = g.id;
  return true;
end;
$$;

-- Moving the originals ----------------------------------------------------------------------

-- Photos whose originals must leave court-photos: removed by a moderator, or evidence of a
-- deleted account. A path is null when that file does not exist (a photo never processed has no
-- thumbnail).
create function public.photo_vault_due(p_limit integer default 100)
returns table (photo_id uuid, full_path text, thumb_path text)
language sql stable security definer set search_path = '' as $$
  with due as (
    select p.id, p.full_path as f, p.thumb_path as t, p.removed_at as since
      from public.checkin_photos p
      where p.vaulted_at is null and p.state = 'removed'
        and exists (select 1 from public.moderation_removals m where m.target_kind = 'photo' and m.target_id = p.id)
    union all
    select e.photo_id, e.full_path, e.thumb_path, e.held_at from public.photo_evidence e where e.vaulted_at is null
  )
  select d.id,
    (select o.name from storage.objects o where o.bucket_id = 'court-photos' and o.name = d.f),
    (select o.name from storage.objects o where o.bucket_id = 'court-photos' and o.name = d.t)
  from due d
  order by d.since, d.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- Records that every original still in court-photos is also in court-evidence, at the same size,
-- and queues the old files. False when the photo is no longer due; raises when a file is missing.
create function public.mark_photo_vaulted(p_photo_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare names text[];
begin
  select array[p.full_path, p.thumb_path] into names from public.checkin_photos p
    where p.id = p_photo_id and p.vaulted_at is null and p.state = 'removed'
      and exists (select 1 from public.moderation_removals m where m.target_kind = 'photo' and m.target_id = p.id)
    for update;
  if names is null then
    select array[e.full_path, e.thumb_path] into names from public.photo_evidence e
      where e.photo_id = p_photo_id and e.vaulted_at is null for update;
  end if;
  if names is null then
    -- Already moved (a lost answer), or released meanwhile.
    return exists (select 1 from public.checkin_photos where id = p_photo_id and vaulted_at is not null)
      or exists (select 1 from public.photo_evidence where photo_id = p_photo_id and vaulted_at is not null);
  end if;
  if exists (
    select 1 from storage.objects o
    where o.bucket_id = 'court-photos' and o.name = any (names)
      and not exists (
        select 1 from storage.objects v
        where v.bucket_id = 'court-evidence' and v.name = o.name
          and (v.metadata ->> 'size') is not distinct from (o.metadata ->> 'size')
      )
  ) then
    raise exception 'evidence_missing' using errcode = 'no_data_found';
  end if;
  update public.checkin_photos set vaulted_at = now() where id = p_photo_id;
  update public.photo_evidence set vaulted_at = now() where photo_id = p_photo_id;
  insert into public.storage_sweep (bucket_id, name)
    select 'court-photos', n from unnest(names) n on conflict do nothing;
  return true;
end;
$$;

-- photo_evidence has it, or its photo has a reason to be held.
create function public.photo_file_needed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.photo_evidence e where e.full_path = p_name or e.thumb_path = p_name)
    or exists (
      select 1 from public.checkin_photos p
      where (p.full_path = p_name or p.thumb_path = p_name) and cardinality(public.photo_hold_reasons(p)) > 0
    )
$$;

-- What must stay for now. In court-photos: originals that are evidence, or whose owner is on a
-- legal hold, until they are in court-evidence. Copies are never evidence.
create or replace function public.photo_file_kept(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_bucket
    when 'court-photos' then
      p_name !~ '-friends-(full|thumb)\.jpg$'
      and not exists (
        select 1 from public.checkin_photos p
        where (p.full_path = p_name or p.thumb_path = p_name) and p.vaulted_at is not null)
      and not exists (
        select 1 from public.photo_evidence e
        where (e.full_path = p_name or e.thumb_path = p_name) and e.vaulted_at is not null)
      and (public.photo_file_needed(p_name) or public.user_on_hold(public.photo_path_owner(p_name)))
    when 'court-evidence' then
      public.photo_file_needed(p_name) or public.user_on_hold(public.photo_path_owner(p_name))
    else false
  end
$$;

-- As before, for a photo that may already have moved.
create or replace function public.photos_hold_evidence() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reasons text[] := public.photo_hold_reasons(old);
begin
  if cardinality(reasons) > 0 then
    insert into public.photo_evidence (
      photo_id, former_user_id, court_id, played_on, kind, source, state_at_hold, hold_reasons,
      screen, uploaded_at, removed_at, removed_reason, full_path, thumb_path, vaulted_at
    ) values (
      old.id, old.user_id, old.court_id, old.played_on, old.kind, old.source, old.state, reasons,
      old.screen, old.created_at, old.removed_at, old.removed_reason, old.full_path, old.thumb_path, old.vaulted_at
    ) on conflict (photo_id) do nothing;
    delete from public.storage_sweep
      where bucket_id = case when old.vaulted_at is null then 'court-photos' else 'court-evidence' end
        and name in (old.full_path, old.thumb_path);
  end if;
  return old;
end;
$$;

create or replace function public.sweep_photo_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_sweep (bucket_id, name)
    values ('court-photos', old.friends_full_path), ('court-photos', old.friends_thumb_path)
    on conflict do nothing;
  if not exists (select 1 from public.photo_evidence e where e.photo_id = old.id) then
    insert into public.storage_sweep (bucket_id, name)
      values ('court-photos', old.full_path), ('court-photos', old.thumb_path)
      on conflict do nothing;
    if old.vaulted_at is not null then
      insert into public.storage_sweep (bucket_id, name)
        values ('court-evidence', old.full_path), ('court-evidence', old.thumb_path)
        on conflict do nothing;
    end if;
  end if;
  return null;
end;
$$;

create or replace function public.sweep_evidence_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_sweep (bucket_id, name)
    select b, n
    from unnest(array['court-photos'] || case when old.vaulted_at is null then '{}'::text[] else array['court-evidence'] end) b,
         unnest(array[old.full_path, old.thumb_path]) n
    on conflict do nothing;
  return null;
end;
$$;

-- delete-account keeps these in court-photos. A file that already moved is not among them, and
-- delete-account never touches court-evidence.
create or replace function public.account_evidence_paths(p_user_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select x.path from (
    select unnest(array[p.full_path, p.thumb_path]) as path
      from public.checkin_photos p
      where p.user_id = p_user_id and p.vaulted_at is null and cardinality(public.photo_hold_reasons(p)) > 0
    union
    select unnest(array[e.full_path, e.thumb_path])
      from public.photo_evidence e
      where e.former_user_id = p_user_id and e.vaulted_at is null
  ) x
  order by x.path
$$;

-- A ready photo whose file is not the one that was screened goes to a person. Friends never had it.
create function public.hold_changed_photos() returns void
language sql volatile security definer set search_path = '' as $$
  with changed as (
    update public.checkin_photos p set state = 'held'
      where p.state = 'ready' and p.released_at is null and p.created_at > now() - interval '7 days'
        and not public.photo_files_unchanged(p)
      returning p.*
  )
  insert into public.review_queue (kind, court_id, photo_id, payload)
    select 'photo_held', c.court_id, c.id, jsonb_build_object('source', 'sweeper', 'reason', 'file_changed')
    from changed c
$$;

create or replace function public.request_photo_sweep() returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare v_url text; v_secret text; v_id bigint;
begin
  perform public.photo_housekeeping();
  perform public.hold_changed_photos();
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  if not exists (select 1 from public.photo_sweep_due('court-photos', 1))
     and not exists (select 1 from public.photo_sweep_due('court-gallery', 1))
     and not exists (select 1 from public.photo_sweep_due('court-evidence', 1))
     and not exists (select 1 from public.photo_vault_due(1))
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

-- Moderators: evidence from deleted accounts -----------------------------------------------

drop function public.mod_photo_evidence();
create function public.mod_photo_evidence()
returns table (
  photo_id uuid,
  former_user_id uuid,
  court_name text,
  played_on date,
  kind public.photo_kind,
  source public.photo_source,
  state_at_hold public.photo_state,
  hold_reasons text[],
  report_reasons text[],
  screen jsonb,
  uploaded_at timestamptz,
  removed_reason text,
  held_at timestamptz,
  keep_until timestamptz,
  legal_hold_at timestamptz,
  bucket text,
  full_path text,
  thumb_path text,
  open_reports bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_moderator();
  return query
    select e.photo_id, e.former_user_id, c.name, e.played_on, e.kind, e.source, e.state_at_hold, e.hold_reasons,
      coalesce((select array_agg(distinct r.reason) from public.content_reports r
        where r.target_kind = 'photo' and r.target_id = e.photo_id and r.status = 'open'), '{}'),
      e.screen, e.uploaded_at, e.removed_reason, e.held_at, e.keep_until, e.legal_hold_at,
      case when e.vaulted_at is null then 'court-photos' else 'court-evidence' end, e.full_path, e.thumb_path,
      (select count(*) from public.content_reports r
        where r.target_kind = 'photo' and r.target_id = e.photo_id and r.status = 'open')
    from public.photo_evidence e
    left join public.courts c on c.id = e.court_id
    order by e.legal_hold_at is not null, e.held_at, e.photo_id
    limit 500;
end;
$$;

-- As before, and the decision also closes the photo's reports: nothing else can, once the account
-- is gone.
create or replace function public.mod_evidence_decide(p_photo_id uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_moderator(); e public.photo_evidence; mod_name text;
begin
  if p_action not in ('legal_hold', 'release') then
    raise exception 'unknown action' using errcode = 'invalid_parameter_value';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'note too long' using errcode = 'string_data_right_truncation';
  end if;
  select * into e from public.photo_evidence where photo_id = p_photo_id for update;
  if e.photo_id is null then raise exception 'no such evidence' using errcode = 'no_data_found'; end if;
  select coalesce(username, me::text) into mod_name from public.profiles where id = me;
  if p_action = 'legal_hold' then
    update public.photo_evidence
      set legal_hold_at = now(), legal_hold_by = me, keep_until = greatest(keep_until, now() + interval '1 year')
      where photo_id = e.photo_id;
  else
    if e.legal_hold_at is not null and e.keep_until > now() then
      raise exception 'legal_hold' using errcode = 'insufficient_privilege';
    end if;
    delete from public.photo_evidence where photo_id = e.photo_id;
  end if;
  update public.content_reports set status = case p_action when 'legal_hold' then 'actioned' else 'dismissed' end
    where target_kind = 'photo' and target_id = e.photo_id and status = 'open';
  insert into public.moderation_actions (action, note, moderator)
    values (case p_action when 'legal_hold' then 'evidence_hold' else 'evidence_release' end,
            left(concat_ws(': ', e.photo_id::text, nullif(btrim(p_note), '')), 500), mod_name);
end;
$$;

-- Emails to moderators -----------------------------------------------------------------------

-- Evidence nobody decided about before the account went. A photo a moderator had already removed
-- needs no second look.
create function public.photo_evidence_waiting(e public.photo_evidence) returns boolean
language sql immutable set search_path = '' as $$
  select e.legal_hold_at is null and e.hold_reasons && array['held', 'reported', 'review']
$$;

create or replace function public.photo_alert_due() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.review_queue q
    where q.photo_id is not null and q.alerted_at is null and q.status = 'open'
      and ((q.kind = 'photo_held' and q.payload ->> 'source' is distinct from 'report')
        or (q.kind = 'photo_gallery' and q.created_at < now() - interval '12 hours'))
  ) or exists (
    select 1 from public.photo_evidence e where e.alerted_at is null and public.photo_evidence_waiting(e)
  )
$$;

-- Ids are text: a review_queue id, or the photo id of evidence.
drop function public.claim_photo_alerts();
create function public.claim_photo_alerts() returns table (id text, kind text)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.photo_alert_due() then return; end if;
  return query
    with picked as (
      select q.id from public.review_queue q
      where q.photo_id is not null and q.alerted_at is null and q.status = 'open'
        and (q.kind = 'photo_gallery' or (q.kind = 'photo_held' and q.payload ->> 'source' is distinct from 'report'))
      order by q.created_at limit 200 for update skip locked
    )
    update public.review_queue q set alerted_at = now() from picked where q.id = picked.id
      returning q.id::text, q.kind::text;
  return query
    update public.photo_evidence e set alerted_at = now()
      where e.alerted_at is null and public.photo_evidence_waiting(e)
      returning e.photo_id::text, 'photo_evidence'::text;
end;
$$;

drop function public.release_photo_alerts(bigint[]);
create function public.release_photo_alerts(p_ids text[]) returns void
language sql volatile security definer set search_path = '' as $$
  update public.review_queue set alerted_at = null where photo_id is not null and id::text = any (p_ids);
  update public.photo_evidence set alerted_at = null where photo_id::text = any (p_ids);
$$;

-- Grants ------------------------------------------------------------------------------------

do $$
declare f text;
begin
  foreach f in array array[
    'photo_file_tag(public.checkin_photos)', 'photo_files_unchanged(public.checkin_photos)', 'photos_tag_files()',
    'photo_vault_due(integer)', 'mark_photo_vaulted(uuid)', 'photo_file_needed(text)', 'hold_changed_photos()',
    'photo_evidence_waiting(public.photo_evidence)', 'claim_photo_alerts()', 'release_photo_alerts(text[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.photo_vault_due(integer), public.mark_photo_vaulted(uuid),
      public.claim_photo_alerts(), public.release_photo_alerts(text[]) to service_role;
  end if;
  revoke all on function public.mod_photo_evidence() from public, anon;
  grant execute on function public.mod_photo_evidence() to authenticated;
end $$;
