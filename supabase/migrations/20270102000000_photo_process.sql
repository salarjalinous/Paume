-- Court photos for launch: the database side of screening, moderation and the photo button
-- (docs/specs/photos.md sections 5 to 7, tasks P2 and P7). Photos stay off (app_flags) until
-- the founder turns them on. No new personal data: the tables are the ones approved on
-- 2026-12-15, plus review_queue.alerted_at so a held photo is emailed once.
--   - photo_process_begin / _undo / _reject / _finish: the only path from an upload to a photo
--     friends can see. finish decides, not the Edge Function: without a complete, clean
--     screening result a photo is held for a person, never ready (section 6 step 8).
--   - photo_options: what the photo button may offer for a check-in, so the app never asks for
--     a photo the server would refuse.
--   - mod_photos / mod_photo_decide: the moderators' queue and their decisions.
--   - start_photo: a photo the owner deleted, or an upload that failed, frees its slot.
--   - S8 and S9 from the security review, and the 90-day limit on photos a moderator removed.

-- Windows -----------------------------------------------------------------------------

-- How long after the check-in a photo may be added.
create function public.photo_window(p_kind public.photo_kind, p_source public.photo_source) returns interval
language sql immutable set search_path = '' as $$
  select case
    when p_source = 'library' then interval '48 hours'
    when p_kind = 'me' then interval '6 hours'
    else interval '3 hours'
  end
$$;

-- An owner's row whose slot may be used again: deleted by them, or an upload that never
-- finished, and nothing a moderator still needs.
create function public.photo_slot_free(p public.checkin_photos) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p.state = 'uploading' or (p.state = 'removed' and p.removed_reason = 'owner'))
    and cardinality(public.photo_hold_reasons(p)) = 0 and not public.user_on_hold(p.user_id)
$$;

-- What the caller may add to each of these check-ins now. No row: photos are off, the caller
-- may not add photos, or nothing can be added. venue_forbids replaces the buttons with the
-- venue's rule.
create function public.photo_options(p_checkin_ids uuid[])
returns table (
  checkin_id uuid,
  venue_forbids boolean,
  court_camera boolean,
  court_library boolean,
  me_camera boolean,
  me_library boolean,
  gallery boolean
)
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('photo_options', 240, 2000);
  if not public.app_flag('photos_enabled') or not public.social_eligible(me) then return; end if;
  return query
    with mine as (
      select k.id, k.checked_in_at, k.status, k.reasons, c as court,
        (not public.court_is_public(c) or public.court_photo_policy_of(c) = 'forbidden') as forbids
      from public.checkins k join public.courts c on c.id = k.court_id
      where k.id = any (p_checkin_ids[1:200]) and k.user_id = me and k.status in ('verified', 'pending')
        and not exists (select 1 from public.moderation_removals r where r.target_kind = 'checkin' and r.target_id = k.id)
        and now() <= k.checked_in_at + public.photo_window('court', 'library')
    ), slots as (
      select m.*,
        not exists (select 1 from public.checkin_photos p
          where p.checkin_id = m.id and p.kind = 'court' and not public.photo_slot_free(p)) as court_free,
        not exists (select 1 from public.checkin_photos p
          where p.checkin_id = m.id and p.kind = 'me' and not public.photo_slot_free(p)) as me_free
      from mine m
    )
    select s.id, s.forbids,
      not s.forbids and s.court_free and now() <= s.checked_in_at + public.photo_window('court', 'camera'),
      not s.forbids and s.court_free,
      not s.forbids and s.me_free and now() <= s.checked_in_at + public.photo_window('me', 'camera'),
      not s.forbids and s.me_free,
      not s.forbids and s.court_free and now() <= s.checked_in_at + public.photo_window('court', 'camera')
        and public.checkin_counts(s.status, s.reasons) and public.court_allows_gallery(s.court)
    from slots s
    where s.forbids or s.court_free or s.me_free;
end;
$$;

create or replace function public.start_photo(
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

  if now() > k.checked_in_at + public.photo_window(p_kind, p_source) then
    raise exception 'window_closed' using errcode = 'invalid_parameter_value';
  end if;

  if exists (
    select 1 from public.checkin_photos x where x.checkin_id = k.id and x.kind = p_kind and not public.photo_slot_free(x)
  ) then
    raise exception 'already_has_photo' using errcode = 'unique_violation';
  end if;

  begin
    perform public.bump_rate('photo', 6, 12);
  exception when program_limit_exceeded then
    raise exception 'rate_limited' using errcode = 'program_limit_exceeded';
  end;

  -- The old row's files are queued for photo-sweeper by its delete trigger.
  delete from public.checkin_photos x where x.checkin_id = k.id and x.kind = p_kind and public.photo_slot_free(x);

  gallery := coalesce(p_gallery, false) and p_kind = 'court' and p_source = 'camera'
    and public.checkin_counts(k.status, k.reasons) and public.court_allows_gallery(c);

  insert into public.checkin_photos (user_id, checkin_id, court_id, played_on, kind, source, share_friends, gallery_opt_in)
    values (me, k.id, k.court_id, k.played_on, p_kind, p_source, coalesce(p_share_friends, true), gallery)
    returning id into v_id;

  return query select p.id, p.full_path, p.thumb_path from public.checkin_photos p where p.id = v_id;
end;
$$;

-- Screening (photo-process, service role) ------------------------------------------------

-- What the owner is told about a photo, from its row alone.
create function public.photo_note(p public.checkin_photos) returns text
language sql immutable set search_path = '' as $$
  select case
    when p.state = 'held' then 'held_for_review'
    when p.kind = 'court' and p.source = 'camera' and not p.gallery_opt_in
      and coalesce((p.screen ->> 'face_count')::int, 0) > 0 then 'face_found'
    else 'ok'
  end
$$;

-- Queues a photo for a person, once.
create function public.queue_photo_review(p public.checkin_photos, p_kind public.review_kind, p_payload jsonb) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.review_queue (kind, court_id, photo_id, payload)
    select p_kind, p.court_id, p.id, p_payload
    where not exists (
      select 1 from public.review_queue q where q.photo_id = p.id and q.kind = p_kind and q.status = 'open'
    )
$$;

-- One row per photo sent to the paid check, so the daily limit holds whatever happens to the
-- photo afterwards. A time and nothing else. photo_housekeeping clears it after two days.
create table public.photo_screens (
  id bigint generated always as identity primary key,
  at timestamptz not null default now()
);
create index photo_screens_at_idx on public.photo_screens (at);
alter table public.photo_screens enable row level security;
revoke all on public.photo_screens from anon, authenticated;

-- Takes an uploaded photo for screening. go is true exactly once per upload, so a photo is
-- sent to Vision at most once however often the app asks. may_screen is false once
-- p_max_daily photos were sent in 24 hours (the cost cap): those wait for a person.
create function public.photo_process_begin(p_photo_id uuid, p_user_id uuid, p_max_daily integer)
returns table (go boolean, may_screen boolean, full_path text, thumb_path text, state text, gallery_state text, note text)
language plpgsql volatile security definer set search_path = '' as $$
declare p public.checkin_photos; n integer;
begin
  select * into p from public.checkin_photos x where x.id = p_photo_id and x.user_id = p_user_id for update;
  if p.id is null or p.state = 'removed' then
    raise exception 'no_photo' using errcode = 'no_data_found';
  end if;
  if p.state = 'uploading' then
    if not public.app_flag('photos_enabled') then
      raise exception 'photos_off' using errcode = 'feature_not_supported';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'court-photos' and o.name = p.full_path) then
      raise exception 'file_missing' using errcode = 'no_data_found';
    end if;
    -- One at a time, so two uploads together cannot both take the last place.
    perform pg_advisory_xact_lock(hashtextextended('photo_screens', 0));
    select count(*) into n from public.photo_screens where at > now() - interval '1 day';
    if n < coalesce(p_max_daily, 0) then insert into public.photo_screens default values; end if;
    update public.checkin_photos x set state = 'screening' where x.id = p.id;
    return query select true, n < coalesce(p_max_daily, 0), p.full_path, p.thumb_path,
      'screening'::text, p.gallery_state, 'ok'::text;
    return;
  end if;
  return query select false, false, p.full_path, p.thumb_path, p.state::text, p.gallery_state, public.photo_note(p);
end;
$$;

-- Back to uploaded, after a failure before anything was sent out: the app may ask again.
create function public.photo_process_undo(p_photo_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.checkin_photos set state = 'uploading' where id = p_photo_id and state = 'screening'
$$;

-- Not a photo we can use (not a JPEG, too large, damaged). The row goes, its files are queued,
-- and the player can try again.
create function public.photo_process_reject(p_photo_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.checkin_photos where id = p_photo_id and state = 'screening'
$$;

-- When its originals moved to court-evidence (20270102010000_photo_takedown.sql).
alter table public.checkin_photos add column vaulted_at timestamptz;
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

-- Records the processed files and the screening result, and decides. p_screen null means the
-- photo was not screened. Only a photo still in screening moves on: photo-sweeper may have held
-- it, or its owner deleted it, meanwhile.
create function public.photo_process_finish(
  p_photo_id uuid, p_user_id uuid, p_width integer, p_height integer, p_bytes integer, p_screen jsonb
)
returns table (state text, gallery_state text, note text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  p public.checkin_photos;
  s jsonb;
  clean boolean;
  faces integer;
  opt_in boolean;
begin
  select * into p from public.checkin_photos x where x.id = p_photo_id and x.user_id = p_user_id for update;
  if p.id is null or (p.state = 'removed' and p.removed_reason = 'owner') then
    -- Deleted while it was processed: the files just written must go too. The sweeper keeps
    -- them if they are evidence.
    insert into public.storage_sweep (bucket_id, name)
      values ('court-photos', p_user_id::text || '/' || p_photo_id::text || '-full.jpg'),
             ('court-photos', p_user_id::text || '/' || p_photo_id::text || '-thumb.jpg')
      on conflict do nothing;
    return query select 'removed'::text, 'none'::text, 'ok'::text;
    return;
  end if;

  -- Only the five likelihoods and the number of faces are ever stored.
  if jsonb_typeof(p_screen) = 'object' and (p_screen ->> 'face_count') ~ '^[0-9]{1,4}$' then
    faces := (p_screen ->> 'face_count')::integer;
    s := jsonb_build_object(
      'adult', p_screen ->> 'adult', 'spoof', p_screen ->> 'spoof', 'medical', p_screen ->> 'medical',
      'violence', p_screen ->> 'violence', 'racy', p_screen ->> 'racy', 'face_count', faces);
  end if;
  -- Unknown, missing, possible or above is not clean.
  clean := s is not null
    and coalesce(s ->> 'adult', '') in ('VERY_UNLIKELY', 'UNLIKELY')
    and coalesce(s ->> 'violence', '') in ('VERY_UNLIKELY', 'UNLIKELY')
    and coalesce(s ->> 'racy', '') in ('VERY_UNLIKELY', 'UNLIKELY');

  if p.state <> 'screening' then
    if p.state = 'held' and p.width is null then
      update public.checkin_photos x
        set width = p_width, height = p_height, bytes = p_bytes, screen = s,
            screened_at = case when s is null then null else now() end
        where x.id = p.id returning * into p;
    end if;
    return query select p.state::text, p.gallery_state, public.photo_note(p);
    return;
  end if;

  -- A person in the photo, or no way to tell: never the gallery.
  opt_in := p.gallery_opt_in and coalesce(faces, 1) = 0;
  update public.checkin_photos x
    set width = p_width, height = p_height, bytes = p_bytes, screen = s,
        screened_at = case when s is null then null else now() end,
        gallery_opt_in = opt_in,
        state = case when clean then 'ready' else 'held' end::public.photo_state,
        gallery_state = case when clean and opt_in then 'queued' else 'none' end
    where x.id = p.id returning * into p;
  if not clean then
    perform public.queue_photo_review(p, 'photo_held',
      jsonb_build_object('source', 'screening', 'reason', case when s is null then 'not_screened' else 'flagged' end));
  elsif opt_in then
    perform public.queue_photo_review(p, 'photo_gallery', '{}');
  end if;
  return query select p.state::text, p.gallery_state, public.photo_note(p);
end;
$$;

-- Moderation ------------------------------------------------------------------------------

alter table public.moderation_actions drop constraint moderation_actions_action_check;
alter table public.moderation_actions add constraint moderation_actions_action_check check (action in (
  'dismiss', 'remove_content', 'warn', 'suspend', 'unsuspend', 'ban', 'evidence_hold', 'evidence_release',
  'hold_account', 'mark_under_18', 'photo_approve', 'photo_reject', 'photo_release', 'photo_discard'));

-- Everything about photos that waits for a person: held, waiting for the gallery, or reported.
-- Held and reported first, child safety before anything else, then oldest first. The app opens
-- the files with signed URLs, which can_view_photo_object allows moderators.
create function public.mod_photos()
returns table (
  photo_id uuid,
  queued_at timestamptz,
  held boolean,
  held_source text,
  held_reason text,
  gallery_waiting boolean,
  report_reasons text[],
  court_name text,
  played_on date,
  kind public.photo_kind,
  source public.photo_source,
  state public.photo_state,
  processed boolean,
  deleted_by_owner boolean,
  screen jsonb,
  bucket text,
  full_path text,
  username text,
  suspended boolean,
  held_until timestamptz,
  removed_before bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_moderator();
  return query
    with items as (
      select q.photo_id as id, min(q.created_at) as since,
        bool_or(q.kind = 'photo_held') as is_held, bool_or(q.kind = 'photo_gallery') as is_gallery,
        max(q.payload ->> 'source') filter (where q.kind = 'photo_held') as src,
        max(q.payload ->> 'reason') filter (where q.kind = 'photo_held') as why
      from public.review_queue q
      where q.photo_id is not null and q.status = 'open' and q.kind in ('photo_held', 'photo_gallery')
      group by q.photo_id
    ), reports as (
      select r.target_id as id, min(r.created_at) as since,
        array_agg(distinct r.reason) as reasons, min(public.report_urgency(r.reason)) as urgency
      from public.content_reports r
      where r.target_kind = 'photo' and r.status = 'open'
      group by r.target_id
    )
    select p.id, least(i.since, r.since), coalesce(i.is_held, false), i.src, i.why, coalesce(i.is_gallery, false),
      coalesce(r.reasons, '{}'), c.name, p.played_on, p.kind, p.source, p.state, p.width is not null,
      p.state = 'removed' and coalesce(p.removed_reason, '') = 'owner', p.screen,
      case when p.vaulted_at is null then 'court-photos' else 'court-evidence' end, p.full_path, pr.username,
      pr.suspended_at is not null,
      (select l.keep_until from public.legal_holds l where l.user_id = p.user_id and l.keep_until > now()),
      (select count(*) from public.moderation_removals m join public.checkin_photos o on o.id = m.target_id
        where m.target_kind = 'photo' and o.user_id = p.user_id)
    from public.checkin_photos p
    left join items i on i.id = p.id
    left join reports r on r.id = p.id
    join public.courts c on c.id = p.court_id
    left join public.profiles pr on pr.id = p.user_id
    where i.id is not null or r.id is not null
    order by coalesce(r.urgency, 9), (coalesce(i.is_held, false) or r.id is not null) desc, least(i.since, r.since)
    limit 200;
end;
$$;

-- Suspends an account over its photos, once, and logs it.
create function public.suspend_for_photos(p_user_id uuid, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.profiles set suspended_at = now(), suspended_reason = left(coalesce(p_note, 'photos'), 200)
    where id = p_user_id and suspended_at is null;
  if not found then return; end if;
  delete from public.follows where follower_id = p_user_id or followee_id = p_user_id;
  insert into public.moderation_actions (target_user_id, action, note, moderator)
    values (p_user_id, 'suspend', p_note,
      coalesce((select username from public.profiles where id = auth.uid()), auth.uid()::text, 'automatic'));
end;
$$;

-- Decides one photo. Actions:
--   approve_gallery, reject_gallery: the anonymous gallery only; friends are not affected.
--   release: a held or reported photo is fine. It is ready again and its reports are dismissed.
--     Refused for a photo whose files were never processed (they may still carry a location), or
--     changed after they were.
--   discard: only for a photo that was never processed. It goes, and nothing counts against the
--     player.
--   remove: the photo breaks the rules. A second removal suspends the account (section 7).
--   remove_and_suspend: removes it and suspends at once.
--   remove_and_hold: removes it, suspends, and keeps everything for a year (child safety,
--     section 7: preserve, then report to the CyberTipline).
create function public.mod_photo_decide(p_photo_id uuid, p_action text, p_note text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.require_moderator();
  p public.checkin_photos;
  mod_name text;
  v_note text := nullif(btrim(p_note), '');
  logged text;
begin
  if p_action not in ('approve_gallery', 'reject_gallery', 'release', 'discard', 'remove', 'remove_and_suspend',
                      'remove_and_hold') then
    raise exception 'unknown action' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'note too long' using errcode = 'string_data_right_truncation';
  end if;
  select * into p from public.checkin_photos where id = p_photo_id for update;
  if p.id is null then raise exception 'no such photo' using errcode = 'no_data_found'; end if;
  if p_action in ('remove_and_suspend', 'remove_and_hold') and p.user_id = me then
    raise exception 'cannot act on yourself' using errcode = 'invalid_parameter_value';
  end if;

  if p_action = 'approve_gallery' then
    if p.gallery_state <> 'queued' or cardinality(public.photo_hold_reasons(p)) > 0 then
      raise exception 'not waiting for the gallery' using errcode = 'invalid_parameter_value';
    end if;
    -- court_gallery_check refuses anything that is not eligible, and marks the photo approved.
    insert into public.court_gallery (photo_id, court_id, month, release_at, width, height, approved_by)
      values (p.id, p.court_id, date_trunc('month', p.played_on)::date, now(), p.width, p.height, me);
    update public.review_queue set status = 'resolved' where photo_id = p.id and kind = 'photo_gallery' and status = 'open';
    logged := 'photo_approve';

  elsif p_action = 'reject_gallery' then
    if p.gallery_state <> 'queued' then
      raise exception 'not waiting for the gallery' using errcode = 'invalid_parameter_value';
    end if;
    update public.checkin_photos set gallery_state = 'rejected', gallery_opt_in = false where id = p.id;
    update public.review_queue set status = 'resolved' where photo_id = p.id and kind = 'photo_gallery' and status = 'open';
    logged := 'photo_reject';

  elsif p_action = 'release' then
    if exists (select 1 from public.moderation_removals m where m.target_kind = 'photo' and m.target_id = p.id) then
      raise exception 'already removed' using errcode = 'invalid_parameter_value';
    end if;
    if p.state = 'held' and p.width is null then
      raise exception 'not_processed' using errcode = 'invalid_parameter_value';
    end if;
    -- Not the picture that was screened, and it would only be held again.
    if p.state = 'held' and not public.photo_files_unchanged(p) then
      raise exception 'file_changed' using errcode = 'invalid_parameter_value';
    end if;
    update public.content_reports set status = 'dismissed'
      where target_kind = 'photo' and target_id = p.id and status = 'open';
    update public.review_queue set status = 'dismissed' where photo_id = p.id and kind = 'photo_held' and status = 'open';
    if p.state = 'held' then
      update public.checkin_photos
        set state = 'ready',
            gallery_state = case when gallery_opt_in and gallery_state = 'none' then 'queued' else gallery_state end
        where id = p.id returning * into p;
      if p.gallery_state = 'queued' then perform public.queue_photo_review(p, 'photo_gallery', '{}'); end if;
    elsif p.state = 'removed' then
      -- Its owner deleted it while it was held. Nothing needs it now.
      insert into public.storage_sweep (bucket_id, name)
        values ('court-photos', p.full_path), ('court-photos', p.thumb_path) on conflict do nothing;
    end if;
    logged := 'photo_release';

  elsif p_action = 'discard' then
    if p.width is not null or p.state = 'removed' then
      raise exception 'only an unprocessed photo can be discarded' using errcode = 'invalid_parameter_value';
    end if;
    delete from public.review_queue where photo_id = p.id;
    update public.checkin_photos set state = 'uploading' where id = p.id;
    delete from public.checkin_photos where id = p.id;
    logged := 'photo_discard';

  else
    -- moderation_removals_photos hides it, takes the gallery copy down and closes its queue items.
    insert into public.moderation_removals (target_kind, target_id) values ('photo', p.id) on conflict do nothing;
    update public.content_reports set status = 'actioned'
      where target_kind = 'photo' and target_id = p.id and status = 'open';
    logged := 'remove_content';
  end if;

  select coalesce(username, me::text) into mod_name from public.profiles where id = me;
  insert into public.moderation_actions (target_user_id, action, note, moderator) values (p.user_id, logged, v_note, mod_name);
  if p_action in ('remove_and_suspend', 'remove_and_hold') then perform public.suspend_for_photos(p.user_id, v_note); end if;
  if p_action = 'remove_and_hold' then
    insert into public.legal_holds (user_id, reason, created_by, keep_until)
      values (p.user_id, coalesce(v_note, 'Photo ' || p.id::text), me, now() + interval '1 year')
      on conflict (user_id) do update
        set keep_until = greatest(public.legal_holds.keep_until, excluded.keep_until),
            reason = case when public.legal_holds.keep_until > now() then public.legal_holds.reason else excluded.reason end,
            created_by = case when public.legal_holds.keep_until > now() then public.legal_holds.created_by else excluded.created_by end;
    insert into public.moderation_actions (target_user_id, action, note, moderator)
      values (p.user_id, 'hold_account', v_note, mod_name);
  end if;
end;
$$;

-- As before, and a removal also closes the photo's items in the review queue and a second one
-- suspends the account (section 7), whichever screen the moderator used.
create or replace function public.photos_on_removal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  if new.target_kind = 'photo' then
    update public.checkin_photos
      set state = 'removed', removed_at = coalesce(removed_at, now()),
          removed_reason = coalesce(removed_reason, 'moderation'), gallery_opt_in = false,
          gallery_state = case when gallery_state = 'none' then 'none' else 'rejected' end
      where id = new.target_id;
    delete from public.court_gallery where photo_id = new.target_id;
    update public.review_queue set status = 'resolved' where photo_id = new.target_id and status = 'open';
    select user_id into owner from public.checkin_photos where id = new.target_id;
    if owner is not null and owner is distinct from auth.uid() and (
      select count(*) from public.moderation_removals m join public.checkin_photos o on o.id = m.target_id
      where m.target_kind = 'photo' and o.user_id = owner) >= 2 then
      perform public.suspend_for_photos(owner, 'A second photo was taken down');
    end if;
  elsif new.target_kind = 'checkin' then
    delete from public.court_gallery g using public.checkin_photos p
      where p.id = g.photo_id and p.checkin_id = new.target_id;
  end if;
  return null;
end;
$$;

-- S9: the gallery photos of an account that is suspended, or found to be under 18, are hidden with
-- everything else it posted. Not social_eligible: new terms would empty every gallery.
create or replace function public.gallery_entry_eligible(g public.court_gallery) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.checkin_photos p
    join public.checkins k on k.id = p.checkin_id
    join public.courts c on c.id = g.court_id
    where p.id = g.photo_id and p.state = 'ready' and p.gallery_state = 'approved' and p.gallery_opt_in
      and public.checkin_counts(k.status, k.reasons)
      and not exists (
        select 1 from public.moderation_removals r
        where (r.target_kind = 'photo' and r.target_id = p.id) or (r.target_kind = 'checkin' and r.target_id = k.id)
      )
      and exists (
        select 1 from public.profiles pr
        where pr.id = p.user_id and pr.age_band = '18_plus' and pr.suspended_at is null
      )
      and public.court_allows_gallery(c)
  )
$$;

-- Retention (section 9 item 6): a removed photo is kept 90 days for appeals, then it goes. A
-- legal hold on the account keeps it longer (user_on_hold, checked by the sweeper).
create or replace function public.photo_hold_reasons(p public.checkin_photos) returns text[]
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
      select 1 from public.moderation_removals m
      where m.target_kind = 'photo' and m.target_id = p.id and m.removed_at > now() - interval '90 days'
    ) then 'removed' end
  ], null)
$$;

create or replace function public.photo_housekeeping() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.photo_screens where at < now() - interval '2 days';

  delete from public.checkin_photos p
    where p.state = 'uploading' and p.created_at < now() - interval '1 hour' and not public.user_on_hold(p.user_id);

  -- Deleted by the owner or removed by a moderator over 90 days ago, and nothing still needs it.
  delete from public.checkin_photos p
    where p.state = 'removed' and p.removed_at < now() - interval '90 days'
      and cardinality(public.photo_hold_reasons(p)) = 0 and not public.user_on_hold(p.user_id);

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

create or replace function public.report_content(p_kind text, p_target uuid, p_reason text, p_details text default null)
 returns uuid
 language plpgsql
 security definer
 set search_path = ''
as $$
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
    -- A friend's report hides the photo at once, and so does any child safety report. The public
    -- gallery is open to every account, so for the other reasons one report hides a gallery photo
    -- only from an account at least 7 days old, as for tips and briefs: a new account cannot blank
    -- a court's gallery (section 17, S8).
    if (p_reason in ('sexual', 'child_safety', 'privacy')
        and (g.id is null or p_reason = 'child_safety' or exists (
          select 1 from public.profiles pr where pr.id = me and pr.created_at < now() - interval '7 days')))
       or reporters >= 2 then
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

-- Emails to moderators ----------------------------------------------------------------------

alter table public.review_queue add column alerted_at timestamptz;
create index review_queue_photo_alert_idx on public.review_queue (created_at)
  where photo_id is not null and alerted_at is null;

-- A held photo is emailed on the next run. Gallery photos have days to spare, so they wait for
-- up to 12 hours and go out together. A photo held by a report is left out: the report itself is
-- already emailed.
create function public.photo_alert_due() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.review_queue q
    where q.photo_id is not null and q.alerted_at is null and q.status = 'open'
      and ((q.kind = 'photo_held' and q.payload ->> 'source' is distinct from 'report')
        or (q.kind = 'photo_gallery' and q.created_at < now() - interval '12 hours'))
  )
$$;

create function public.claim_photo_alerts() returns table (id bigint, kind text)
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
      returning q.id, q.kind::text;
end;
$$;

create function public.release_photo_alerts(p_ids bigint[]) returns void
language sql volatile security definer set search_path = '' as $$
  update public.review_queue set alerted_at = null where id = any (p_ids)
$$;

create or replace function public.request_report_alert()
 returns bigint
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_url text; v_secret text; v_id bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then return null; end if;
  if not exists (select 1 from public.content_reports r where r.alerted_at is null)
     and not public.photo_alert_due() then
    return null;
  end if;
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

-- Grants ------------------------------------------------------------------------------------

do $$
declare f text;
begin
  -- Internal, or for the Edge Functions' service role.
  foreach f in array array[
    'photo_window(public.photo_kind, public.photo_source)',
    'photo_slot_free(public.checkin_photos)',
    'photo_note(public.checkin_photos)',
    'photo_file_tag(public.checkin_photos)',
    'photos_tag_files()',
    'photo_files_unchanged(public.checkin_photos)',
    'queue_photo_review(public.checkin_photos, public.review_kind, jsonb)',
    'photo_process_begin(uuid, uuid, integer)',
    'photo_process_undo(uuid)',
    'photo_process_reject(uuid)',
    'photo_process_finish(uuid, uuid, integer, integer, integer, jsonb)',
    'suspend_for_photos(uuid, text)',
    'photo_alert_due()',
    'claim_photo_alerts()',
    'release_photo_alerts(bigint[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'photo_process_begin(uuid, uuid, integer)',
    'photo_process_undo(uuid)',
    'photo_process_reject(uuid)',
    'photo_process_finish(uuid, uuid, integer, integer, integer, jsonb)',
    'claim_photo_alerts()',
    'release_photo_alerts(bigint[])'
  ] loop
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
  -- Signed in only. mod_photos and mod_photo_decide check for a moderator inside.
  foreach f in array array['photo_options(uuid[])', 'mod_photos()', 'mod_photo_decide(uuid, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
