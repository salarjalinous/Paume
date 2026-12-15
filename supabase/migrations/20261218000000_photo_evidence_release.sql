-- Photo evidence hold and release-time files (docs/specs/photos.md section 17, findings
-- S2 and S3; founder approved both fixes on 2026-12-15). Photos are deployed but switched
-- off (app_flags.photos_enabled false), so no photo data exists yet.
--
-- S2, evidence hold. Deleting an account used to cascade away every checkin_photos row
-- and delete-account removed every file under <user_id>/, so an offender could destroy
-- the evidence of a held, reported or removed photo. Now, when a checkin_photos row is
-- deleted while it is held, has an open report, has an open photo_held review item, or
-- is in moderation_removals, a BEFORE DELETE trigger copies what moderation needs into
-- photo_evidence first and its two original files stay where they are in court-photos.
--   - photo_evidence has no foreign key to auth.users and no username: the former owner
--     id only groups one account's items. No location, no check-in time.
--   - Readable by the service role, and by moderators through mod_photo_evidence() and a
--     court-photos storage policy branch. No client role has any table privilege.
--   - Retention: 90 days from the hold (the appeal window in section 9 item 6). A
--     moderator's legal hold (a CyberTipline report or a law enforcement request) keeps
--     it at least 1 year from that moment, the preservation period of 18 U.S.C. 2258A(h)
--     since the REPORT Act of 2024; a legal hold cannot be released early. After
--     keep_until, purge_photo_evidence() (daily) deletes the row and queues the files.
--     Risk review, not legal advice; general-counsel confirms the periods.
--   - delete-account asks account_evidence_paths(user_id) before each sweep and never
--     removes those paths. It lists the folder in pages (S5).
--
-- S3, release-time files. Hosted Storage shows object created_at, updated_at,
-- last_accessed_at and metadata through list(), and Last-Modified on download, so a file
-- written when the player uploads tells a friend the hour played. Now:
--   - Friends never read an original. They read a copy, <user_id>/<photo_id>-friends-full.jpg
--     and -friends-thumb.jpg in court-photos, written only between 00:00 and 03:00 New York
--     time on or after the check-in's friends release (New York midnight two days on), so
--     its timestamps say only a day the friend already sees. released_at records that the
--     copies were checked; until then friends_photos returns nothing and the storage
--     policy refuses the copy names. Owners and moderators read the originals.
--   - Gallery copies (court-gallery, unchanged paths) are written once a month, on the 8th
--     in New York, for approved photos from earlier months, so their timestamps say only
--     the batch, never more than the month the gallery already shows. copied_at records
--     the check; court_gallery() and the court-gallery policy show nothing before it.
--   - The database enforces both: mark_photo_released() and mark_gallery_copied() read the
--     objects' created_at, updated_at and metadata lastModified from storage.objects and
--     refuse a copy written outside its window, before the release, or (gallery) in the
--     photo's own month.
--
-- photo-sweeper contract (Edge Function, service role, pg_cron every 10 minutes; tasks P2 and P2a):
--   1. Friends copies: call photo_releases_due(limit). For each row, download source_full
--      and source_thumb from court-photos, remove copy_full and copy_thumb if they exist,
--      then upload the downloaded bytes as new objects at copy_full and copy_thumb
--      (upsert false, image/jpeg). Never use Storage copy() or move(), which may carry the
--      source's timestamps or metadata. Then call mark_photo_released(photo_id). If it
--      raises copy_outside_window or copy_before_release, remove both copies and let the
--      next window retry; on copy_missing, upload again; if it returns false (the photo
--      changed meanwhile), remove both.
--      Rows come in random (photo id) order and only inside the 00:00 to 03:00 window.
--   2. Gallery copies: call gallery_copies_due(limit) (only on the 8th in New York). For
--      each, download the original from court-photos and upload new objects at dest_full
--      and dest_thumb in court-gallery the same way, then mark_gallery_copied(gallery_id).
--   3. Deletions: remove every storage_sweep object, then its row. Before removing a
--      court-photos name, skip it if photo_evidence holds that path (the hold also takes
--      its originals off the queue, so this is a second check).
--   4. Existing duties (spec section 5): stuck screening rows, uploading rows over 1 hour.
--   pg_cron runs purge_photo_evidence() daily; the sweeper does not.

-- Helpers ----------------------------------------------------------------------------

-- Friends copies are written only between 00:00 and 03:00 New York time.
create function public.friends_copy_window(p_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select (p_at at time zone 'America/New_York')::time < time '03:00'
$$;

-- Gallery copies are written only on the 8th of a month, New York time.
create function public.gallery_batch_window(p_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select extract(day from (p_at at time zone 'America/New_York')) = 8
$$;

-- Every timestamp Storage can show for an object: created, updated and the stored
-- lastModified (the Last-Modified header). Null when the object does not exist.
create function public.storage_object_times(p_bucket text, p_name text) returns timestamptz[]
language sql stable security definer set search_path = '' as $$
  select array[o.created_at, o.updated_at, coalesce((o.metadata ->> 'lastModified')::timestamptz, o.created_at)]
  from storage.objects o
  where o.bucket_id = p_bucket and o.name = p_name
$$;

revoke all on function public.friends_copy_window(timestamptz) from public, anon, authenticated;
revoke all on function public.gallery_batch_window(timestamptz) from public, anon, authenticated;
revoke all on function public.storage_object_times(text, text) from public, anon, authenticated;

-- S2: the evidence table (its triggers and functions are further down) ------------

create table public.photo_evidence (
  -- The original photo id, so content_reports and moderation_removals still point at it.
  photo_id uuid primary key,
  -- No foreign key: the account is gone. Groups one account's items. No username.
  former_user_id uuid not null,
  court_id uuid references public.courts (id) on delete set null,
  played_on date,
  kind public.photo_kind not null,
  source public.photo_source not null,
  state_at_hold public.photo_state not null,
  -- Why it was kept: held, reported, review, removed.
  hold_reasons text[] not null check (cardinality(hold_reasons) > 0
    and hold_reasons <@ array['held', 'reported', 'review', 'removed']),
  -- SafeSearch likelihoods and face_count only, as on checkin_photos.
  screen jsonb,
  uploaded_at timestamptz not null,
  removed_at timestamptz,
  removed_reason text,
  -- The original objects in court-photos, left in place.
  full_path text not null unique,
  thumb_path text not null unique,
  held_at timestamptz not null default now(),
  keep_until timestamptz not null default now() + interval '90 days',
  legal_hold_at timestamptz,
  legal_hold_by uuid references public.moderators (user_id) on delete set null
);
create index photo_evidence_user_idx on public.photo_evidence (former_user_id);
create index photo_evidence_keep_idx on public.photo_evidence (keep_until);
alter table public.photo_evidence enable row level security;
revoke all on public.photo_evidence from anon, authenticated;

-- S3: friends copies -------------------------------------------------------------------

-- Flat under the owner's id, like the originals, so the delete-account sweep finds them.
alter table public.checkin_photos
  add column friends_full_path text not null unique
    generated always as (user_id::text || '/' || id::text || '-friends-full.jpg') stored,
  add column friends_thumb_path text not null unique
    generated always as (user_id::text || '/' || id::text || '-friends-thumb.jpg') stored,
  -- When mark_photo_released checked both copies. Never granted to clients.
  add column released_at timestamptz;

-- Originals: the owner (unless removed) and moderators. Friends copies: only once
-- released, for a viewer who sees the photo (photo_visible_to, unchanged). Evidence
-- originals of deleted accounts: moderators only.
create or replace function public.can_view_photo_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (
      select case
        when p_name = p.full_path or p_name = p.thumb_path then
          public.is_moderator() or (p.user_id = auth.uid() and p.state <> 'removed')
        else
          p.released_at is not null and (public.is_moderator() or public.photo_visible_to(p, auth.uid()))
      end
      from public.checkin_photos p
      where p.full_path = p_name or p.thumb_path = p_name
         or p.friends_full_path = p_name or p.friends_thumb_path = p_name
      limit 1
    ),
    (
      select public.is_moderator()
      from public.photo_evidence e
      where e.full_path = p_name or e.thumb_path = p_name
      limit 1
    ),
    false)
$$;

-- Same columns as before; the paths are now the released copies, and a photo is listed
-- only once they exist.
create or replace function public.friends_photos(p_checkin_ids uuid[])
returns table (
  photo_id uuid,
  checkin_id uuid,
  kind public.photo_kind,
  thumb_path text,
  full_path text,
  width integer,
  height integer
)
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social();
begin
  perform public.bump_rate('friends_photos', 120, 1000);
  return query
    select p.id, p.checkin_id, p.kind, p.friends_thumb_path, p.friends_full_path, p.width, p.height
    from public.checkin_photos p
    where p.checkin_id = any (p_checkin_ids[1:200])
      and p.user_id <> me
      and p.released_at is not null
      and public.photo_visible_to(p, me)
    order by p.checkin_id, p.kind;
end;
$$;

-- Photos whose friends copies are due at p_at: ready, shared, on a verified check-in that
-- is not removed, past the friends release, inside the window. Random order.
create function public.photo_releases_due_at(p_at timestamptz, p_limit integer default 100)
returns table (photo_id uuid, source_full text, source_thumb text, copy_full text, copy_thumb text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_path, p.thumb_path, p.friends_full_path, p.friends_thumb_path
  from public.checkin_photos p
  join public.checkins k on k.id = p.checkin_id
  where public.friends_copy_window(p_at)
    and p.released_at is null and p.state = 'ready' and p.share_friends
    and k.status = 'verified'
    and public.checkin_release_at(k.played_on, k.checked_in_at) <= p_at
    and not exists (
      select 1 from public.moderation_removals r
      where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
    )
  order by p.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create function public.photo_releases_due(p_limit integer default 100)
returns table (photo_id uuid, source_full text, source_thumb text, copy_full text, copy_thumb text)
language sql stable security definer set search_path = '' as $$
  select * from public.photo_releases_due_at(now(), p_limit)
$$;

-- Records that both friends copies exist and were written in a window on or after the
-- release. Returns false (and marks nothing) if the photo is no longer due; raises if a
-- copy is missing or any of its timestamps falls outside the rule.
create function public.mark_photo_released(p_photo_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare p public.checkin_photos; k public.checkins; rel timestamptz; t timestamptz; n text;
begin
  select * into p from public.checkin_photos where id = p_photo_id for update;
  if p.id is null then return false; end if;
  if p.released_at is not null then return true; end if;
  select * into k from public.checkins where id = p.checkin_id;
  rel := public.checkin_release_at(k.played_on, k.checked_in_at);
  if p.state <> 'ready' or not p.share_friends or k.status <> 'verified' or rel > now()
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
  return true;
end;
$$;

-- A removed photo loses its copies (they are not evidence; the originals are).
create function public.photos_unrelease_on_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.released_at := null;
  insert into public.storage_sweep (bucket_id, name)
    values ('court-photos', old.friends_full_path), ('court-photos', old.friends_thumb_path)
    on conflict do nothing;
  return new;
end;
$$;
create trigger checkin_photos_unrelease before update of state on public.checkin_photos
  for each row when (new.state = 'removed' and old.state <> 'removed')
  execute function public.photos_unrelease_on_removal();

-- S3: gallery batches ------------------------------------------------------------------

-- When mark_gallery_copied checked both gallery files.
alter table public.court_gallery add column copied_at timestamptz;

-- The parts of gallery visibility that do not depend on time or the switch.
create function public.gallery_entry_eligible(g public.court_gallery) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.checkin_photos p
    join public.checkins k on k.id = p.checkin_id
    join public.courts c on c.id = g.court_id
    where p.id = g.photo_id and p.state = 'ready' and p.gallery_state = 'approved' and p.gallery_opt_in
      and k.status = 'verified'
      and not exists (
        select 1 from public.moderation_removals r
        where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
      )
      and public.court_allows_gallery(c)
  )
$$;
revoke all on function public.gallery_entry_eligible(public.court_gallery) from public, anon, authenticated;

-- As before, plus: the batch copy exists.
create or replace function public.gallery_entry_visible(g public.court_gallery) returns boolean
language sql stable security definer set search_path = '' as $$
  select g.release_at <= now() and g.copied_at is not null and public.app_flag('gallery_enabled')
    and public.gallery_entry_eligible(g)
$$;

-- Gallery entries due for their copy at p_at: on a batch day, from an earlier month,
-- released, still eligible. Random order.
create function public.gallery_copies_due_at(p_at timestamptz, p_limit integer default 100)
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
  order by g.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create function public.gallery_copies_due(p_limit integer default 100)
returns table (gallery_id uuid, source_full text, source_thumb text, dest_full text, dest_thumb text)
language sql stable security definer set search_path = '' as $$
  select * from public.gallery_copies_due_at(now(), p_limit)
$$;

-- Records that both gallery files exist and were written on a batch day after the
-- photo's month and release. False if no longer eligible; raises on a bad copy.
create function public.mark_gallery_copied(p_gallery_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare g public.court_gallery; t timestamptz; n text;
begin
  select * into g from public.court_gallery where id = p_gallery_id for update;
  if g.id is null then return false; end if;
  if g.copied_at is not null then return true; end if;
  if g.release_at > now() or not public.gallery_entry_eligible(g) then return false; end if;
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

-- S2: evidence hold --------------------------------------------------------------------

-- Why a photo must be kept as evidence; empty when it need not be.
create function public.photo_hold_reasons(p public.checkin_photos) returns text[]
language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when p.state = 'held' then 'held' end,
    case when exists (
      select 1 from public.content_reports r where r.target_kind = 'photo' and r.target_id = p.id and r.status = 'open'
    ) then 'reported' end,
    case when exists (
      select 1 from public.review_queue q where q.photo_id = p.id and q.kind::text = 'photo_held' and q.status = 'open'
    ) then 'review' end,
    case when exists (
      select 1 from public.moderation_removals m where m.target_kind = 'photo' and m.target_id = p.id
    ) then 'removed' end
  ], null)
$$;
revoke all on function public.photo_hold_reasons(public.checkin_photos) from public, anon, authenticated;

-- Before the row goes (and before its review items cascade away), keep the evidence and
-- take its originals off the deletion queue.
create function public.photos_hold_evidence() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reasons text[] := public.photo_hold_reasons(old);
begin
  if cardinality(reasons) > 0 then
    insert into public.photo_evidence (
      photo_id, former_user_id, court_id, played_on, kind, source, state_at_hold, hold_reasons,
      screen, uploaded_at, removed_at, removed_reason, full_path, thumb_path
    ) values (
      old.id, old.user_id, old.court_id, old.played_on, old.kind, old.source, old.state, reasons,
      old.screen, old.created_at, old.removed_at, old.removed_reason, old.full_path, old.thumb_path
    ) on conflict (photo_id) do nothing;
    delete from public.storage_sweep
      where bucket_id = 'court-photos' and name in (old.full_path, old.thumb_path);
  end if;
  return old;
end;
$$;
create trigger checkin_photos_evidence before delete on public.checkin_photos
  for each row execute function public.photos_hold_evidence();

-- Replaces the deployed version: copies always go; originals go unless held as evidence.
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
  end if;
  return null;
end;
$$;

-- When an evidence row goes (release or purge), its files are queued.
create function public.sweep_evidence_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_sweep (bucket_id, name)
    values ('court-photos', old.full_path), ('court-photos', old.thumb_path)
    on conflict do nothing;
  return null;
end;
$$;
create trigger photo_evidence_sweep after delete on public.photo_evidence
  for each row execute function public.sweep_evidence_files();

-- The court-photos names delete-account must not remove for this user: originals of
-- photos that would be held if deleted now, and those already in photo_evidence. Works
-- before and after the auth user is deleted. Service role only.
create function public.account_evidence_paths(p_user_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select x.path from (
    select unnest(array[p.full_path, p.thumb_path]) as path
      from public.checkin_photos p
      where p.user_id = p_user_id and cardinality(public.photo_hold_reasons(p)) > 0
    union
    select unnest(array[e.full_path, e.thumb_path])
      from public.photo_evidence e
      where e.former_user_id = p_user_id
  ) x
  order by x.path
$$;

-- Daily: evidence past keep_until is deleted and its files queued. Returns the count.
create function public.purge_photo_evidence() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.photo_evidence where keep_until <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Moderators: the evidence list. No location; the court name and day for context.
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
  screen jsonb,
  uploaded_at timestamptz,
  removed_reason text,
  held_at timestamptz,
  keep_until timestamptz,
  legal_hold_at timestamptz,
  full_path text,
  thumb_path text,
  open_reports bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_moderator();
  return query
    select e.photo_id, e.former_user_id, c.name, e.played_on, e.kind, e.source, e.state_at_hold, e.hold_reasons,
      e.screen, e.uploaded_at, e.removed_reason, e.held_at, e.keep_until, e.legal_hold_at, e.full_path, e.thumb_path,
      (select count(*) from public.content_reports r
        where r.target_kind = 'photo' and r.target_id = e.photo_id and r.status = 'open')
    from public.photo_evidence e
    left join public.courts c on c.id = e.court_id
    order by e.held_at, e.photo_id
    limit 500;
end;
$$;

alter table public.moderation_actions drop constraint moderation_actions_action_check;
alter table public.moderation_actions add constraint moderation_actions_action_check
  check (action in ('dismiss', 'remove_content', 'warn', 'suspend', 'unsuspend', 'ban', 'evidence_hold', 'evidence_release'));

-- legal_hold: keep at least 1 year from now. release: end the hold now (files queued);
-- refused while a legal hold runs. Both leave an audit row.
create function public.mod_evidence_decide(p_photo_id uuid, p_action text, p_note text default null) returns void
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
  insert into public.moderation_actions (action, note, moderator)
    values (case p_action when 'legal_hold' then 'evidence_hold' else 'evidence_release' end,
            left(concat_ws(': ', e.photo_id::text, nullif(btrim(p_note), '')), 500), mod_name);
end;
$$;

-- Grants -------------------------------------------------------------------------------

do $$
declare f text;
begin
  -- Service role only (photo-sweeper, delete-account, the daily purge).
  foreach f in array array[
    'photo_releases_due(integer)', 'mark_photo_released(uuid)',
    'gallery_copies_due(integer)', 'mark_gallery_copied(uuid)',
    'account_evidence_paths(uuid)', 'purge_photo_evidence()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  -- Time-travel variants exist for tests; nobody but the owner calls them.
  foreach f in array array['photo_releases_due_at(timestamptz, integer)', 'gallery_copies_due_at(timestamptz, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
  -- Moderators only (checked inside); signed in.
  foreach f in array array['mod_photo_evidence()', 'mod_evidence_decide(uuid, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Daily evidence purge where pg_cron exists (hosted Supabase). CI has none.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-photo-evidence', '41 4 * * *', 'select public.purge_photo_evidence()');
  end if;
end $$;
