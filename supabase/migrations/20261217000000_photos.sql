-- Court photos (docs/specs/photos.md sections 4, 5 and 7). Data model approved by the
-- founder as written on 2026-12-15.
--
-- A player may add one "court" and one "me" photo to their own verified or pending
-- check-in. Photos never change a check-in's score, status or points.
--
-- Rules enforced here:
--   Rule 1: a friend sees a photo only through checkin_visible_to_friend, the same
--     predicate friends_activity now uses (accepted follow, eligible both sides, no
--     block, verified, not hidden, not removed, court not muted, released at New York
--     midnight two days on and at least 24 h, public court, public, permit or pay and
--     play access). Photos with people are never public. The public gallery holds only
--     anonymous copies of approved camera court photos: no user id, photo id or exact
--     day in any column or path, month only, never before the friends release time.
--   Rule 5: 18+, current terms, not suspended (social_eligible) to start a photo.
--     Reports gain the photo target and the reasons privacy ("I'm in this photo") and
--     child_safety; sexual, child_safety and privacy reports hide the photo at once.
--   Privacy: no location of any kind here. Files live in private buckets; clients reach
--     them only through signed URLs, which Storage authorizes with the policies below.
--   Writes: clients never write these tables. Every change goes through the functions
--     below (acting only as auth.uid()) or the service role (photo-process, moderators).
--
-- Kill switches: app_flags.photos_enabled and app_flags.gallery_enabled start off, so
-- nothing changes for players until the founder turns them on (docs/decisions.md).
--
-- review_kind gains two values. As in the ratings migration they are used only inside
-- plpgsql bodies, at run time, so the migration works inside one transaction.

alter type public.review_kind add value if not exists 'photo_held';
alter type public.review_kind add value if not exists 'photo_gallery';

create type public.photo_kind as enum ('court', 'me');
create type public.photo_source as enum ('camera', 'library');
create type public.photo_state as enum (
  'uploading',   -- row created, files not yet processed
  'screening',   -- files uploaded, server strip and screen running
  'ready',       -- passed screening; visible to the owner and, if shared, to friends
  'held',        -- screening unsure or auto-hidden by a report; owner only until a person decides
  'removed'      -- removed by the owner, moderation, or failed screening
);
create type public.court_photo_policy as enum ('allowed', 'own_only', 'forbidden');

-- Null means the default by access (court_photo_policy_of). Curated rows set
-- 'forbidden' when the venue's own site bans photography.
alter table public.courts add column photo_policy public.court_photo_policy;
-- The app needs it to replace the photo button with the venue's rule.
grant select (photo_policy) on public.courts to anon, authenticated;

create function public.court_photo_policy_of(c public.courts) returns public.court_photo_policy
language sql immutable set search_path = '' as $$
  select coalesce(
    c.photo_policy,
    case when c.access in ('public', 'permit', 'pay_and_play') then 'allowed'
         else 'own_only' end::public.court_photo_policy
  )
$$;

-- Decision 2: the gallery takes photos only from public, permit or pay and play courts
-- whose policy is allowed (a curated 'allowed' at a club still does not qualify).
create function public.court_allows_gallery(c public.courts) returns boolean
language sql immutable set search_path = '' as $$
  select public.court_is_public(c)
    and c.access in ('public', 'permit', 'pay_and_play')
    and public.court_photo_policy_of(c) = 'allowed'
$$;

-- When friends may first see a check-in: New York midnight two calendar days after the
-- day played, and at least 24 hours after the check-in. Same rule as friends_activity.
create function public.checkin_release_at(p_played_on date, p_checked_in_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(((p_played_on + 2)::timestamp at time zone 'America/New_York'), p_checked_in_at + interval '24 hours')
$$;

revoke all on function public.court_photo_policy_of(public.courts) from public, anon, authenticated;
revoke all on function public.court_allows_gallery(public.courts) from public, anon, authenticated;
revoke all on function public.checkin_release_at(date, timestamptz) from public, anon, authenticated;

-- Server-side kill switches -------------------------------------------------------

create table public.app_flags (
  key text primary key,
  enabled boolean not null
);
alter table public.app_flags enable row level security;
revoke all on public.app_flags from anon, authenticated;
insert into public.app_flags (key, enabled) values ('photos_enabled', false), ('gallery_enabled', false);

-- A missing flag is off.
create function public.app_flag(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select f.enabled from public.app_flags f where f.key = p_key), false)
$$;
revoke all on function public.app_flag(text) from public, anon, authenticated;

-- Photos ----------------------------------------------------------------------------

create table public.checkin_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  checkin_id uuid not null references public.checkins (id) on delete cascade,
  -- Copied from the check-in by a trigger, never from the client.
  court_id uuid not null references public.courts (id),
  played_on date not null,
  kind public.photo_kind not null,
  -- Claimed by the client: a label, not proof.
  source public.photo_source not null,
  share_friends boolean not null default true,
  gallery_opt_in boolean not null default false,
  state public.photo_state not null default 'uploading',
  -- Object names in bucket court-photos. Flat under the owner's id, so the delete-account
  -- sweep of <user_id>/ finds every file.
  full_path text not null unique generated always as (user_id::text || '/' || id::text || '-full.jpg') stored,
  thumb_path text not null unique generated always as (user_id::text || '/' || id::text || '-thumb.jpg') stored,
  width integer check (width is null or width between 1 and 10000),
  height integer check (height is null or height between 1 and 10000),
  bytes integer check (bytes is null or bytes between 1 and 2097152),
  -- SafeSearch likelihoods and face_count only. Never face boxes, landmarks or templates.
  screen jsonb,
  screened_at timestamptz,
  gallery_state text not null default 'none' check (gallery_state in ('none', 'queued', 'approved', 'rejected')),
  -- Used for limits and windows; never shown to anyone.
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_reason text check (removed_reason is null or char_length(removed_reason) <= 200),
  unique (checkin_id, kind),
  constraint gallery_only_camera_court check (not gallery_opt_in or (kind = 'court' and source = 'camera'))
);
create index checkin_photos_user_idx on public.checkin_photos (user_id, created_at desc);
create index checkin_photos_uploading_idx on public.checkin_photos (created_at) where state in ('uploading', 'screening');

alter table public.checkin_photos enable row level security;
revoke all on public.checkin_photos from anon, authenticated;
create policy checkin_photos_own_read on public.checkin_photos
  for select to authenticated using (user_id = (select auth.uid()));
-- Not screen, screened_at or created_at.
grant select (
  id, user_id, checkin_id, court_id, played_on, kind, source, share_friends, gallery_opt_in, state,
  full_path, thumb_path, width, height, bytes, gallery_state, removed_at, removed_reason
) on public.checkin_photos to authenticated;

-- Court, day and owner always come from the check-in.
create function public.checkin_photos_from_checkin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k public.checkins;
begin
  select * into k from public.checkins where id = new.checkin_id;
  if k.id is null or k.user_id <> new.user_id or k.court_id is null then
    raise exception 'photo must belong to the owner''s check-in at a court' using errcode = 'check_violation';
  end if;
  new.court_id := k.court_id;
  new.played_on := k.played_on;
  return new;
end;
$$;
create trigger checkin_photos_from_checkin before insert or update of checkin_id, user_id, court_id, played_on
  on public.checkin_photos for each row execute function public.checkin_photos_from_checkin();

-- Review items for photos point at the photo.
alter table public.review_queue add column photo_id uuid references public.checkin_photos (id) on delete cascade;
create index review_queue_photo_idx on public.review_queue (photo_id) where photo_id is not null;

-- Gallery ---------------------------------------------------------------------------

create table public.court_gallery (
  -- Random, unrelated to the photo id or the user.
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null unique references public.checkin_photos (id) on delete cascade,
  court_id uuid not null references public.courts (id),
  month date not null check (extract(day from month) = 1),
  release_at timestamptz not null,
  -- Object names in bucket court-gallery. No user id in the path.
  full_path text not null unique generated always as (court_id::text || '/' || id::text || '-full.jpg') stored,
  thumb_path text not null unique generated always as (court_id::text || '/' || id::text || '-thumb.jpg') stored,
  width integer check (width is null or width between 1 and 10000),
  height integer check (height is null or height between 1 and 10000),
  approved_by uuid references public.moderators (user_id) on delete set null,
  approved_at timestamptz not null default now()
);
create index court_gallery_court_idx on public.court_gallery (court_id, month desc);
alter table public.court_gallery enable row level security;
revoke all on public.court_gallery from anon, authenticated;

-- Acceptance 7, enforced for every writer including the service role: only a camera
-- court photo, opted in, ready, screened with no face, taken within 3 hours of a
-- verified check-in at a court that allows the gallery, approved by a moderator.
-- Court, month and release time are derived here, never trusted from the caller.
create function public.court_gallery_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.checkin_photos; k public.checkins; c public.courts; earliest timestamptz;
begin
  select * into p from public.checkin_photos where id = new.photo_id;
  select * into k from public.checkins where id = p.checkin_id;
  select * into c from public.courts where id = p.court_id;
  if p.id is null or k.id is null or c.id is null then
    raise exception 'no such photo' using errcode = 'check_violation';
  end if;
  if p.kind <> 'court' or p.source <> 'camera' or not p.gallery_opt_in then
    raise exception 'only opted-in camera court photos reach the gallery' using errcode = 'check_violation';
  end if;
  if p.state <> 'ready' or coalesce((p.screen ->> 'face_count')::int, 1) <> 0 then
    raise exception 'photo has not passed screening with no face' using errcode = 'check_violation';
  end if;
  if k.status <> 'verified' or p.created_at > k.checked_in_at + interval '3 hours' then
    raise exception 'gallery photos come from verified check-ins within 3 hours' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.moderation_removals r
    where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
  ) then
    raise exception 'removed content cannot reach the gallery' using errcode = 'check_violation';
  end if;
  if not public.court_allows_gallery(c) then
    raise exception 'this court does not allow a gallery' using errcode = 'check_violation';
  end if;
  if new.approved_by is null then
    raise exception 'a moderator must approve gallery photos' using errcode = 'check_violation';
  end if;
  earliest := public.checkin_release_at(k.played_on, k.checked_in_at);
  new.court_id := p.court_id;
  new.month := date_trunc('month', p.played_on)::date;
  new.release_at := greatest(coalesce(new.release_at, earliest), earliest);
  update public.checkin_photos set gallery_state = 'approved' where id = p.id;
  return new;
end;
$$;
create trigger court_gallery_check before insert or update of photo_id, court_id, month, release_at, approved_by
  on public.court_gallery for each row execute function public.court_gallery_check();

-- Files to delete ---------------------------------------------------------------------

-- The photo-sweeper (service role) deletes these objects and then the rows. Gallery
-- copies are queued whenever their row goes; originals are queued when their row goes
-- or the owner deletes a photo that no moderator is holding. A photo removed by
-- moderation keeps its files until a moderator decides (evidence may need preserving,
-- docs/specs/photos.md section 7).
create table public.storage_sweep (
  bucket_id text not null check (bucket_id in ('court-photos', 'court-gallery')),
  name text not null,
  enqueued_at timestamptz not null default now(),
  primary key (bucket_id, name)
);
alter table public.storage_sweep enable row level security;
revoke all on public.storage_sweep from anon, authenticated;

create function public.sweep_gallery_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_sweep (bucket_id, name)
    values ('court-gallery', old.full_path), ('court-gallery', old.thumb_path)
    on conflict do nothing;
  return null;
end;
$$;
create trigger court_gallery_sweep after delete on public.court_gallery
  for each row execute function public.sweep_gallery_files();

create function public.sweep_photo_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_sweep (bucket_id, name)
    values ('court-photos', old.full_path), ('court-photos', old.thumb_path)
    on conflict do nothing;
  return null;
end;
$$;
create trigger checkin_photos_sweep after delete on public.checkin_photos
  for each row execute function public.sweep_photo_files();

-- Removals and check-in changes reach photos and the gallery ------------------------

create function public.photos_on_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.target_kind = 'photo' then
    update public.checkin_photos
      set state = 'removed', removed_at = coalesce(removed_at, now()),
          removed_reason = coalesce(removed_reason, 'moderation'), gallery_opt_in = false,
          gallery_state = case when gallery_state = 'none' then 'none' else 'rejected' end
      where id = new.target_id;
    delete from public.court_gallery where photo_id = new.target_id;
  elsif new.target_kind = 'checkin' then
    delete from public.court_gallery g using public.checkin_photos p
      where p.id = g.photo_id and p.checkin_id = new.target_id;
  end if;
  return null;
end;
$$;
create trigger moderation_removals_photos after insert on public.moderation_removals
  for each row execute function public.photos_on_removal();

-- A check-in that stops being verified takes its gallery copy down.
create function public.photos_on_checkin_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.court_gallery g using public.checkin_photos p
    where p.id = g.photo_id and p.checkin_id = new.id;
  return null;
end;
$$;
create trigger checkins_photo_gallery after update of status on public.checkins
  for each row when (old.status = 'verified' and new.status <> 'verified')
  execute function public.photos_on_checkin_status();

-- One visibility predicate ----------------------------------------------------------

-- Whether viewer sees check-in k in friends activity. friends_activity and every photo
-- read call this, so photos cannot drift from check-ins.
create function public.checkin_visible_to_friend(k public.checkins, viewer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(viewer is not null and k.user_id <> viewer and exists (
    select 1
    from public.follows f
    join public.courts c on c.id = k.court_id
    where f.follower_id = viewer and f.followee_id = k.user_id and f.status = 'accepted'
      and public.social_eligible(viewer)
      and public.social_eligible(k.user_id)
      and not public.is_blocked_between(viewer, k.user_id)
      and k.status = 'verified' and not k.hide_from_activity
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id)
      and not exists (select 1 from public.activity_court_mutes m where m.user_id = k.user_id and m.court_id = k.court_id)
      and k.played_on <= (now() at time zone 'America/New_York')::date - 2
      and k.checked_in_at <= now() - interval '24 hours'
      and public.court_is_public(c)
      and c.access in ('public', 'permit', 'pay_and_play')
  ), false)
$$;
revoke all on function public.checkin_visible_to_friend(public.checkins, uuid) from public, anon, authenticated;

-- Same columns, order and limit as before; the conditions moved into the predicate.
create or replace function public.friends_activity(p_limit integer default 50)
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
      and public.checkin_visible_to_friend(k, me)
    order by k.played_on desc, k.id
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

-- The owner sees their own photo unless it was removed. Anyone else: ready, shared,
-- not removed, photos on, and the check-in is visible to them as a friend.
create function public.photo_visible_to(p public.checkin_photos, viewer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (p.user_id = viewer and p.state <> 'removed')
    or (
      p.state = 'ready' and p.share_friends
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'photo' and r.target_id = p.id)
      and public.app_flag('photos_enabled')
      and exists (select 1 from public.checkins k where k.id = p.checkin_id and public.checkin_visible_to_friend(k, viewer))
    ),
    false)
$$;
revoke all on function public.photo_visible_to(public.checkin_photos, uuid) from public, anon, authenticated;

-- A gallery entry anyone may see: released, gallery on, photo still ready and approved,
-- check-in still verified, nothing removed, court still allows the gallery.
create function public.gallery_entry_visible(g public.court_gallery) returns boolean
language sql stable security definer set search_path = '' as $$
  select g.release_at <= now() and public.app_flag('gallery_enabled') and exists (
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
revoke all on function public.gallery_entry_visible(public.court_gallery) from public, anon, authenticated;

-- Storage ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('court-photos', 'court-photos', false, 2097152, array['image/jpeg']),
  ('court-gallery', 'court-gallery', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Signed URLs for court-photos: the owner, a moderator, or a viewer who sees the photo.
create function public.can_view_photo_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.is_moderator() or public.photo_visible_to(p, auth.uid())
    from public.checkin_photos p
    where p.full_path = p_name or p.thumb_path = p_name
    limit 1
  ), false)
$$;

-- Uploads to court-photos: only the two names of one of the caller's own photos still
-- in 'uploading', started under 15 minutes ago, while photos are on.
create function public.photo_upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select true
    from public.checkin_photos p
    where (p.full_path = p_name or p.thumb_path = p_name)
      and p.user_id = auth.uid() and p.state = 'uploading' and p.created_at > now() - interval '15 minutes'
    limit 1
  ), false)
  and public.app_flag('photos_enabled') and public.social_eligible(auth.uid())
$$;

-- Signed URLs for court-gallery: anyone, for visible entries only.
create function public.gallery_object_visible(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.gallery_entry_visible(g)
    from public.court_gallery g
    where g.full_path = p_name or g.thumb_path = p_name
    limit 1
  ), false)
$$;

-- No client update or delete policies: files change only through the service role.
create policy court_photos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'court-photos' and public.can_view_photo_object(name));
create policy court_photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'court-photos'
    and split_part(name, '/', 1) = (select auth.uid())::text
    and public.photo_upload_allowed(name)
  );
create policy court_gallery_select on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'court-gallery' and public.gallery_object_visible(name));

-- Player functions ------------------------------------------------------------------

-- Opens a photo slot on the caller's own check-in and returns where to upload.
-- Errors (message is the code the app maps): photos_off, not_eligible, no_checkin,
-- venue_forbids, window_closed, already_has_photo, rate_limited.
create function public.start_photo(
  p_checkin_id uuid,
  p_kind public.photo_kind,
  p_source public.photo_source,
  p_share_friends boolean default true,
  p_gallery boolean default false
)
returns table (photo_id uuid, full_path text, thumb_path text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k public.checkins;
  c public.courts;
  window_len interval;
  gallery boolean;
  v_id uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if not public.app_flag('photos_enabled') then
    raise exception 'photos_off' using errcode = 'feature_not_supported';
  end if;
  if not public.social_eligible(me) then
    raise exception 'not_eligible' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_source is null then
    raise exception 'no_checkin' using errcode = 'invalid_parameter_value';
  end if;

  select * into k from public.checkins ck
    where ck.id = p_checkin_id and ck.user_id = me and ck.status in ('verified', 'pending')
      and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = ck.id);
  if k.id is null or k.court_id is null then
    raise exception 'no_checkin' using errcode = 'invalid_parameter_value';
  end if;

  select * into c from public.courts where id = k.court_id;
  if c.id is null or not public.court_is_public(c) or public.court_photo_policy_of(c) = 'forbidden' then
    raise exception 'venue_forbids' using errcode = 'invalid_parameter_value';
  end if;

  window_len := case
    when p_source = 'library' then interval '48 hours'
    when p_kind = 'me' then interval '6 hours'
    else interval '3 hours'
  end;
  if now() > k.checked_in_at + window_len then
    raise exception 'window_closed' using errcode = 'invalid_parameter_value';
  end if;

  if exists (select 1 from public.checkin_photos x where x.checkin_id = k.id and x.kind = p_kind) then
    raise exception 'already_has_photo' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('photo', 6, 12);
  exception when program_limit_exceeded then
    raise exception 'rate_limited' using errcode = 'program_limit_exceeded';
  end;

  gallery := coalesce(p_gallery, false) and p_kind = 'court' and p_source = 'camera'
    and k.status = 'verified' and public.court_allows_gallery(c);

  insert into public.checkin_photos (user_id, checkin_id, court_id, played_on, kind, source, share_friends, gallery_opt_in)
    values (me, k.id, k.court_id, k.played_on, p_kind, p_source, coalesce(p_share_friends, true), gallery)
    returning id into v_id;

  return query select p.id, p.full_path, p.thumb_path from public.checkin_photos p where p.id = v_id;
end;
$$;

-- The caller's own photos on the given check-ins (all of them when null), without
-- photos the owner deleted. Paths are null once a photo is removed.
create function public.my_photos(p_checkin_ids uuid[] default null)
returns table (
  photo_id uuid,
  checkin_id uuid,
  kind public.photo_kind,
  source public.photo_source,
  state public.photo_state,
  share_friends boolean,
  gallery_opt_in boolean,
  gallery_state text,
  full_path text,
  thumb_path text,
  width integer,
  height integer
)
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('my_photos', 240, 2000);
  return query
    select p.id, p.checkin_id, p.kind, p.source, p.state, p.share_friends, p.gallery_opt_in, p.gallery_state,
      case when p.state = 'removed' then null else p.full_path end,
      case when p.state = 'removed' then null else p.thumb_path end,
      p.width, p.height
    from public.checkin_photos p
    where p.user_id = me
      and (p_checkin_ids is null or p.checkin_id = any (p_checkin_ids[1:200]))
      and p.removed_reason is distinct from 'owner'
    order by p.played_on desc, p.checkin_id, p.kind
    limit 500;
end;
$$;

-- Either switch can always be turned off. Gallery on only while still eligible.
-- Null leaves a switch as it is.
create function public.set_photo_sharing(p_photo_id uuid, p_share_friends boolean default null, p_gallery boolean default null)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); p public.checkin_photos; k public.checkins; c public.courts;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('photo_sharing', 60, 300);
  select * into p from public.checkin_photos where id = p_photo_id and user_id = me for update;
  if p.id is null or p.state = 'removed' then
    raise exception 'no_photo' using errcode = 'invalid_parameter_value';
  end if;

  if p_share_friends is not null then
    update public.checkin_photos set share_friends = p_share_friends where id = p.id;
  end if;

  if p_gallery is false and (p.gallery_opt_in or p.gallery_state <> 'none') then
    update public.checkin_photos
      set gallery_opt_in = false,
          gallery_state = case when gallery_state = 'rejected' then 'rejected' else 'none' end
      where id = p.id;
    update public.review_queue set status = 'dismissed'
      where photo_id = p.id and kind = 'photo_gallery' and status = 'open';
    delete from public.court_gallery where photo_id = p.id;
  elsif p_gallery is true and not p.gallery_opt_in then
    select * into k from public.checkins where id = p.checkin_id;
    select * into c from public.courts where id = p.court_id;
    if not (
      public.social_eligible(me)
      and p.kind = 'court' and p.source = 'camera'
      and p.state in ('uploading', 'screening', 'ready')
      and p.gallery_state in ('none')
      and coalesce((p.screen ->> 'face_count')::int, 0) = 0
      and k.status = 'verified' and p.created_at <= k.checked_in_at + interval '3 hours'
      and public.court_allows_gallery(c)
    ) then
      raise exception 'not_gallery_eligible' using errcode = 'invalid_parameter_value';
    end if;
    update public.checkin_photos set gallery_opt_in = true where id = p.id;
    -- Already screened: queue it for a person now. Otherwise photo-process queues it.
    if p.state = 'ready' and p.screened_at is not null then
      update public.checkin_photos set gallery_state = 'queued' where id = p.id;
      insert into public.review_queue (kind, court_id, photo_id, payload)
        values ('photo_gallery', p.court_id, p.id, '{}');
    end if;
  end if;
end;
$$;

-- The owner deletes a photo: gone for everyone at once. Files are queued for the
-- sweeper, unless a moderator is holding the photo (held, or reported and open).
create function public.delete_photo(p_photo_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); p public.checkin_photos; keep_files boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('photo_delete', 60, 300);
  select * into p from public.checkin_photos where id = p_photo_id and user_id = me for update;
  if p.id is null or p.state = 'removed' then return; end if;
  keep_files := p.state = 'held' or exists (
    select 1 from public.content_reports r where r.target_kind = 'photo' and r.target_id = p.id and r.status = 'open'
  );
  update public.checkin_photos
    set state = 'removed', removed_at = now(), removed_reason = 'owner',
        share_friends = false, gallery_opt_in = false,
        gallery_state = case when gallery_state = 'rejected' then 'rejected' else 'none' end
    where id = p.id;
  delete from public.court_gallery where photo_id = p.id;
  if not keep_files then
    update public.review_queue set status = 'dismissed' where photo_id = p.id and status = 'open';
    insert into public.storage_sweep (bucket_id, name)
      values ('court-photos', p.full_path), ('court-photos', p.thumb_path)
      on conflict do nothing;
  end if;
end;
$$;

-- Photos on the given check-ins that the caller sees as a friend. The app then asks
-- Storage for signed URLs, which the court-photos policy checks again.
create function public.friends_photos(p_checkin_ids uuid[])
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
    select p.id, p.checkin_id, p.kind, p.thumb_path, p.full_path, p.width, p.height
    from public.checkin_photos p
    where p.checkin_id = any (p_checkin_ids[1:200])
      and p.user_id <> me
      and public.photo_visible_to(p, me)
    order by p.checkin_id, p.kind;
end;
$$;

-- The public gallery of one court, for signed-in and signed-out visitors. Anonymous:
-- a random id, the month, the paths (court id and gallery id only) and the size.
create function public.court_gallery(p_court_id uuid, p_limit integer default 30)
returns table (
  gallery_id uuid,
  month date,
  thumb_path text,
  full_path text,
  width integer,
  height integer
)
language sql stable security definer set search_path = '' as $$
  select g.id, g.month, g.thumb_path, g.full_path, g.width, g.height
  from public.court_gallery g
  where g.court_id = p_court_id and public.gallery_entry_visible(g)
  order by g.month desc, g.id
  limit least(greatest(coalesce(p_limit, 30), 1), 60)
$$;

-- Reports ---------------------------------------------------------------------------

alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('user', 'checkin', 'photo'));
alter table public.content_reports drop constraint content_reports_reason_check;
alter table public.content_reports add constraint content_reports_reason_check
  check (reason in ('harassment', 'hate', 'sexual', 'spam', 'impersonation', 'stalking', 'privacy', 'child_safety', 'other'));
alter table public.moderation_removals drop constraint moderation_removals_target_kind_check;
alter table public.moderation_removals add constraint moderation_removals_target_kind_check
  check (target_kind in ('checkin', 'photo'));

-- Photo reports: the target is a photo id (friend photos) or a gallery id (gallery),
-- stored as the photo id. sexual, child_safety and privacy hide the photo before this
-- returns; any other reason hides it once 2 different people have reported it. Only a
-- reporter who can see the photo right now triggers a hide.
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
  return rid;
end;
$$;

-- The inbox previews a photo report with its court name, like a check-in.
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
      rp.username, tp.username, tp.suspended_at is not null,
      case r.target_kind
        when 'checkin' then (select c.name from public.checkins k join public.courts c on c.id = k.court_id where k.id = r.target_id)
        when 'photo' then (select c.name from public.checkin_photos ph join public.courts c on c.id = ph.court_id where ph.id = r.target_id)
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

-- Grants ----------------------------------------------------------------------------

do $$
declare f text;
begin
  -- Signed in only. Each acts as auth.uid().
  foreach f in array array[
    'start_photo(uuid, public.photo_kind, public.photo_source, boolean, boolean)',
    'my_photos(uuid[])',
    'set_photo_sharing(uuid, boolean, boolean)',
    'delete_photo(uuid)',
    'friends_photos(uuid[])',
    'can_view_photo_object(text)',
    'photo_upload_allowed(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- The anonymous gallery, signed in or not.
  foreach f in array array['court_gallery(uuid, integer)', 'gallery_object_visible(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
