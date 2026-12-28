-- Court photos (docs/specs/photos.md section 12, acceptance 2, 3, 6, 7, 8, 10): a friend
-- sees a photo exactly when they see its check-in; court-photos objects follow the same
-- rule; the gallery is anonymous and takes only eligible, approved, released photos;
-- sensitive reports hide at once; only eligible adults start photos; clients never
-- write photo tables. Friends read only copies written in the 00:00 to 03:00 New York
-- window on or after the release, and the gallery only copies written in the monthly
-- batch (section 17, S3). Deleting an account keeps held, reported and removed photos as
-- evidence and deletes the rest (S2, acceptance 9). Storage is the stand-in from
-- scripts/test-db.sh: an upload is an insert and a signed URL a select on storage.objects
-- under the caller's role; object timestamps are set by hand to play the photo-sweeper.
\set ON_ERROR_STOP on
begin;

-- People. olga posts; fred and gus follow her; bea follows but olga blocked her; pat's
-- request is pending; sam is a stranger; moe is a minor; nia has no terms; uma is
-- suspended; dee is a moderator.
insert into auth.users (id) values
  ('a7000000-0000-0000-0000-000000000001'), ('a7000000-0000-0000-0000-000000000002'),
  ('a7000000-0000-0000-0000-000000000003'), ('a7000000-0000-0000-0000-000000000004'),
  ('a7000000-0000-0000-0000-000000000005'), ('a7000000-0000-0000-0000-000000000006'),
  ('a7000000-0000-0000-0000-000000000007'), ('a7000000-0000-0000-0000-000000000008'),
  ('a7000000-0000-0000-0000-000000000009'), ('a7000000-0000-0000-0000-00000000000a');
update public.profiles p set username = v.name, age_band = v.band, terms_accepted_at = v.terms, terms_version = case when v.terms is null then null else '2026-12-14' end,
    suspended_at = v.susp, created_at = now() - interval '30 days'
  from (values
    ('a7000000-0000-0000-0000-000000000001'::uuid, 'olga', '18_plus', now(), null::timestamptz),
    ('a7000000-0000-0000-0000-000000000002', 'fred', '18_plus', now(), null),
    ('a7000000-0000-0000-0000-000000000003', 'gus', '18_plus', now(), null),
    ('a7000000-0000-0000-0000-000000000004', 'sam', '18_plus', now(), null),
    ('a7000000-0000-0000-0000-000000000005', 'bea', '18_plus', now(), null),
    ('a7000000-0000-0000-0000-000000000006', 'pat', '18_plus', now(), null),
    ('a7000000-0000-0000-0000-000000000007', 'moe', '13_17', now(), null),
    ('a7000000-0000-0000-0000-000000000008', 'nia', '18_plus', null, null),
    ('a7000000-0000-0000-0000-000000000009', 'uma', '18_plus', now(), now()),
    ('a7000000-0000-0000-0000-00000000000a', 'dee', '18_plus', now(), null)
  ) v(id, name, band, terms, susp)
  where p.id = v.id;
insert into public.moderators (user_id) values ('a7000000-0000-0000-0000-00000000000a');
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('a7000000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-000000000001', 'accepted', now()),
  ('a7000000-0000-0000-0000-000000000003', 'a7000000-0000-0000-0000-000000000001', 'accepted', now()),
  ('a7000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000001', 'accepted', now()),
  ('a7000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000001', 'pending', null);
-- Block row without ending the follow, so the predicate itself must catch it.
insert into public.blocks (blocker_id, blocked_id) values
  ('a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005');

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, photo_policy) values
  ('a7100000-0000-0000-0000-000000000001', 'Park', 'SRID=4326;POINT(-73.95 40.72)', 'permit', 'open', 'approved', 't', 'p1', 'test', null),
  ('a7100000-0000-0000-0000-000000000002', 'Club', 'SRID=4326;POINT(-73.96 40.77)', 'members', 'open', 'approved', 't', 'p2', 'test', null),
  ('a7100000-0000-0000-0000-000000000003', 'Muted', 'SRID=4326;POINT(-73.94 40.73)', 'public', 'open', 'approved', 't', 'p3', 'test', null),
  ('a7100000-0000-0000-0000-000000000004', 'NoPhotos', 'SRID=4326;POINT(-73.93 40.74)', 'public', 'open', 'approved', 't', 'p4', 'test', 'forbidden'),
  ('a7100000-0000-0000-0000-000000000005', 'OwnOnly', 'SRID=4326;POINT(-73.92 40.75)', 'public', 'open', 'approved', 't', 'p5', 'test', 'own_only'),
  ('a7100000-0000-0000-0000-000000000006', 'Fresh', 'SRID=4326;POINT(-73.91 40.76)', 'public', 'open', 'approved', 't', 'p6', 'test', null),
  ('a7100000-0000-0000-0000-000000000007', 'Fresh2', 'SRID=4326;POINT(-73.90 40.77)', 'permit', 'open', 'approved', 't', 'p7', 'test', null);
insert into public.activity_court_mutes (user_id, court_id) values
  ('a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000003');

-- olga's check-ins, one per case.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score, hide_from_activity)
select v.id, 'a7000000-0000-0000-0000-000000000001', v.court, now() - v.ago, ((now() - v.ago) at time zone 'America/New_York')::date, v.status::public.checkin_status, 0.9, v.hidden
from (values
  ('a7200000-0000-0000-0000-000000000001'::uuid, 'a7100000-0000-0000-0000-000000000001'::uuid, interval '4 days', 'verified', false),  -- released
  ('a7200000-0000-0000-0000-000000000002', 'a7100000-0000-0000-0000-000000000001', interval '2 hours', 'verified', false),           -- before release
  ('a7200000-0000-0000-0000-000000000003', 'a7100000-0000-0000-0000-000000000002', interval '4 days', 'verified', false),            -- members club
  ('a7200000-0000-0000-0000-000000000004', 'a7100000-0000-0000-0000-000000000003', interval '4 days', 'verified', false),            -- muted court
  ('a7200000-0000-0000-0000-000000000005', 'a7100000-0000-0000-0000-000000000001', interval '5 days', 'verified', true),             -- hidden
  ('a7200000-0000-0000-0000-000000000006', 'a7100000-0000-0000-0000-000000000001', interval '6 days', 'pending', false),             -- pending
  ('a7200000-0000-0000-0000-000000000007', 'a7100000-0000-0000-0000-000000000001', interval '7 days', 'verified', false),            -- removed by a moderator
  ('a7200000-0000-0000-0000-000000000008', 'a7100000-0000-0000-0000-000000000001', interval '8 days', 'verified', false),            -- photo held
  ('a7200000-0000-0000-0000-000000000009', 'a7100000-0000-0000-0000-000000000005', interval '9 days', 'verified', false),            -- own_only court
  ('a7200000-0000-0000-0000-000000000010', 'a7100000-0000-0000-0000-000000000001', interval '10 days', 'verified', false),           -- photo removed
  ('a7200000-0000-0000-0000-000000000011', 'a7100000-0000-0000-0000-000000000001', interval '11 days', 'verified', false),           -- library photo
  ('a7200000-0000-0000-0000-000000000012', 'a7100000-0000-0000-0000-000000000001', interval '12 days', 'verified', false),           -- photo 5 h after
  ('a7200000-0000-0000-0000-000000000013', 'a7100000-0000-0000-0000-000000000001', interval '13 days', 'verified', false)            -- face in photo
) v(id, court, ago, status, hidden);
insert into public.moderation_removals (target_kind, target_id) values ('checkin', 'a7200000-0000-0000-0000-000000000007');

insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state, share_friends, gallery_opt_in, screen, screened_at)
select v.id, 'a7000000-0000-0000-0000-000000000001', v.k, v.kind::public.photo_kind, v.src::public.photo_source, v.state::public.photo_state, v.share, v.gal,
  case when v.face is null then null else jsonb_build_object('face_count', v.face) end,
  case when v.face is null then null else now() end
from (values
  ('a7300000-0000-0000-0000-000000000001'::uuid, 'a7200000-0000-0000-0000-000000000001'::uuid, 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-0000000000b1', 'a7200000-0000-0000-0000-000000000001', 'me', 'camera', 'ready', false, false, 0),
  ('a7300000-0000-0000-0000-000000000002', 'a7200000-0000-0000-0000-000000000002', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000003', 'a7200000-0000-0000-0000-000000000003', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000004', 'a7200000-0000-0000-0000-000000000004', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000005', 'a7200000-0000-0000-0000-000000000005', 'court', 'camera', 'ready', true, false, 0),
  ('a7300000-0000-0000-0000-000000000006', 'a7200000-0000-0000-0000-000000000006', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000007', 'a7200000-0000-0000-0000-000000000007', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000008', 'a7200000-0000-0000-0000-000000000008', 'court', 'camera', 'held', true, true, 0),
  ('a7300000-0000-0000-0000-000000000009', 'a7200000-0000-0000-0000-000000000009', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000010', 'a7200000-0000-0000-0000-000000000010', 'court', 'camera', 'removed', true, false, 0),
  ('a7300000-0000-0000-0000-000000000011', 'a7200000-0000-0000-0000-000000000011', 'court', 'library', 'ready', true, false, 0),
  ('a7300000-0000-0000-0000-000000000012', 'a7200000-0000-0000-0000-000000000012', 'court', 'camera', 'ready', true, true, 0),
  ('a7300000-0000-0000-0000-000000000013', 'a7200000-0000-0000-0000-000000000013', 'court', 'camera', 'ready', true, true, 1)
) v(id, k, kind, src, state, share, gal, face);
update public.checkin_photos p set created_at = k.checked_in_at + interval '1 hour'
  from public.checkins k where k.id = p.checkin_id;
update public.checkin_photos set created_at = created_at + interval '4 hours' where id = 'a7300000-0000-0000-0000-000000000012';
insert into storage.objects (bucket_id, name)
  select 'court-photos', full_path from public.checkin_photos
  union all select 'court-photos', thumb_path from public.checkin_photos;
update public.app_flags set enabled = true where key = 'photos_enabled';

do $$ begin
  assert (select court_id from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000009') = 'a7100000-0000-0000-0000-000000000005',
    'court not copied from the check-in';
  assert (select full_path from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000001')
    = 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-full.jpg', 'photo path format';
  begin
    insert into public.checkin_photos (user_id, checkin_id, kind, source)
      values ('a7000000-0000-0000-0000-000000000002', 'a7200000-0000-0000-0000-000000000001', 'me', 'camera');
    raise exception 'photo attached to someone else''s check-in';
  exception when check_violation then null; end;
  begin
    insert into public.checkin_photos (user_id, checkin_id, kind, source, gallery_opt_in)
      values ('a7000000-0000-0000-0000-000000000001', 'a7200000-0000-0000-0000-000000000011', 'me', 'camera', true);
    raise exception 'gallery opt-in on a me photo';
  exception when check_violation then null; end;
end $$;

-- S3: friends copies, written by the photo-sweeper ---------------------------------

-- W is yesterday 01:00 New York, inside a copy window and always in the past.
create temp table clock as
  select ((date_trunc('day', now() at time zone 'America/New_York') - interval '23 hours') at time zone 'America/New_York') as w;

-- Plays the sweeper's upload: a fresh object with the given timestamps.
create function pg_temp.put(p_bucket text, p_name text, p_created timestamptz,
  p_updated timestamptz default null, p_last_modified timestamptz default null) returns void
language sql as $$
  delete from storage.objects where bucket_id = p_bucket and name = p_name;
  insert into storage.objects (bucket_id, name, created_at, updated_at, metadata)
    values (p_bucket, p_name, p_created, coalesce(p_updated, p_created),
            case when p_last_modified is null then null else jsonb_build_object('lastModified', p_last_modified) end);
$$;

create function pg_temp.mark_refused(p_photo uuid, p_code text) returns void language plpgsql as $$
begin
  perform public.mark_photo_released(p_photo);
  raise exception 'mark_photo_released % accepted, wanted %', p_photo, p_code;
exception when others then
  if sqlerrm <> p_code then raise exception 'mark_photo_released %: expected %, got %', p_photo, p_code, sqlerrm; end if;
end;
$$;

do $$
declare w timestamptz := (select clock.w from clock); p record;
begin
  assert public.friends_copy_window(w) and not public.friends_copy_window(w + interval '3 hours'), 'copy window';
  -- Due at W: ready, shared, verified, released, nothing removed. Not the photo before
  -- release (2), unshared (b1), pending (6), removed check-in (7), held (8), removed (10).
  assert (select array_agg(photo_id order by photo_id) from public.photo_releases_due_at(w, 100)) = array[
    'a7300000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000003', 'a7300000-0000-0000-0000-000000000004',
    'a7300000-0000-0000-0000-000000000005', 'a7300000-0000-0000-0000-000000000009', 'a7300000-0000-0000-0000-000000000011',
    'a7300000-0000-0000-0000-000000000012', 'a7300000-0000-0000-0000-000000000013']::uuid[], 'friends copies due at W';
  assert not exists (select 1 from public.photo_releases_due_at(w + interval '11 hours', 100)), 'friends copies due outside the window';
  assert (select coalesce(array_agg(photo_id order by photo_id), '{}') from public.photo_releases_due(500))
       = (select coalesce(array_agg(photo_id order by photo_id), '{}') from public.photo_releases_due_at(now(), 500)), 'due list is not now';
  assert (select copy_full from public.photo_releases_due_at(w, 100) where photo_id = 'a7300000-0000-0000-0000-000000000001')
    = 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-friends-full.jpg', 'copy path format';

  -- The database refuses a copy that is missing, written before the release, outside
  -- the window, overwritten later, or carrying a later Last-Modified.
  perform pg_temp.mark_refused('a7300000-0000-0000-0000-000000000013', 'copy_missing');
  select * into p from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000012';
  perform pg_temp.put('court-photos', p.friends_full_path, w - interval '11 days');
  perform pg_temp.put('court-photos', p.friends_thumb_path, w - interval '11 days');
  perform pg_temp.mark_refused(p.id, 'copy_before_release');
  select * into p from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000011';
  perform pg_temp.put('court-photos', p.friends_full_path, w);
  perform pg_temp.put('court-photos', p.friends_thumb_path, w + interval '5 hours');
  perform pg_temp.mark_refused(p.id, 'copy_outside_window');
  perform pg_temp.put('court-photos', p.friends_thumb_path, w, w + interval '5 hours');
  perform pg_temp.mark_refused(p.id, 'copy_outside_window');
  perform pg_temp.put('court-photos', p.friends_thumb_path, w, w, w + interval '14 hours');
  perform pg_temp.mark_refused(p.id, 'copy_outside_window');
  assert (select count(*) from public.checkin_photos where released_at is not null) = 0, 'a refused copy was marked';

  -- No copy is released before the release time, even if one was written early.
  perform pg_temp.put('court-photos', 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000002-friends-full.jpg', w);
  perform pg_temp.put('court-photos', 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000002-friends-thumb.jpg', w);
  assert not public.mark_photo_released('a7300000-0000-0000-0000-000000000002'), 'copy released before the release time';

  -- The sweeper's run at W.
  for p in select * from public.photo_releases_due_at(w, 100) loop
    perform pg_temp.put('court-photos', p.copy_full, w + interval '7 minutes');
    perform pg_temp.put('court-photos', p.copy_thumb, w + interval '7 minutes');
    assert public.mark_photo_released(p.photo_id), format('copy of %s not released', p.photo_id);
  end loop;
  assert public.mark_photo_released('a7300000-0000-0000-0000-000000000001'), 'marking twice is not idempotent';
  assert not exists (select 1 from public.photo_releases_due_at(w, 100)), 'released photos still due';
  assert (select released_at is null from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000002'), 'photo 2 released';
end $$;

-- Acceptance 2 and 3 over every fixture ------------------------------------------

create temp table photo_fx as
  select id, checkin_id, state, share_friends, full_path, thumb_path, friends_full_path, friends_thumb_path,
    released_at is not null as released
  from public.checkin_photos
  where user_id = 'a7000000-0000-0000-0000-000000000001';
create temp table seen (viewer text, what text, id uuid, name text);
grant select on photo_fx to authenticated, anon;
grant select, insert on seen to authenticated, anon;

set local role authenticated;
do $$
declare v record;
begin
  for v in select * from (values
    ('fred', 'a7000000-0000-0000-0000-000000000002'), ('gus', 'a7000000-0000-0000-0000-000000000003'),
    ('sam', 'a7000000-0000-0000-0000-000000000004'), ('bea', 'a7000000-0000-0000-0000-000000000005'),
    ('pat', 'a7000000-0000-0000-0000-000000000006'), ('dee', 'a7000000-0000-0000-0000-00000000000a'),
    ('olga', 'a7000000-0000-0000-0000-000000000001')
  ) x(name, id) loop
    perform set_config('request.jwt.claims', json_build_object('sub', v.id)::text, true);
    insert into seen select v.name, 'activity', a.checkin_id, null from public.friends_activity() a;
    insert into seen select v.name, 'photo', f.photo_id, null
      from public.friends_photos(array(select checkin_id from photo_fx)) f;
    insert into seen select v.name, 'object', null, o.name from storage.objects o where o.bucket_id = 'court-photos';
  end loop;
end $$;
reset role;
set local role anon;
set local request.jwt.claims = '{}';
insert into seen select 'anon', 'object', null, o.name from storage.objects o where o.bucket_id = 'court-photos';
reset role;

do $$
declare v text; want uuid[]; got uuid[]; want_obj text[]; got_obj text[];
begin
  foreach v in array array['fred', 'gus', 'sam', 'bea', 'pat', 'dee'] loop
    -- A friend sees a photo if and only if they see its check-in and the photo is ready,
    -- shared and released.
    select coalesce(array_agg(p.id order by p.id), '{}') into want from photo_fx p
      where p.state = 'ready' and p.share_friends and p.released
        and p.checkin_id in (select s.id from seen s where s.viewer = v and s.what = 'activity');
    select coalesce(array_agg(s.id order by s.id), '{}') into got from seen s where s.viewer = v and s.what = 'photo';
    assert got = want, format('%s photos: got %s want %s', v, got, want);
    assert not exists (
      select 1 from seen s join photo_fx p on p.id = s.id
      where s.viewer = v and s.what = 'photo'
        and p.checkin_id not in (select a.id from seen a where a.viewer = v and a.what = 'activity')
    ), format('%s sees a photo whose check-in is hidden', v);
    -- Storage objects follow the same rule, through the released copies only. The
    -- moderator reads every original and every released copy.
    if v = 'dee' then
      select array_agg(n order by n) into want_obj from (
        select full_path n from photo_fx union all select thumb_path from photo_fx
        union all select friends_full_path from photo_fx where released
        union all select friends_thumb_path from photo_fx where released) x;
    else
      select coalesce(array_agg(n order by n), '{}') into want_obj from (
        select friends_full_path n from photo_fx where id = any (want)
        union all select friends_thumb_path from photo_fx where id = any (want)) x;
      assert not exists (select 1 from seen s join photo_fx p on s.name in (p.full_path, p.thumb_path)
                         where s.viewer = v and s.what = 'object'), format('%s reads an original', v);
    end if;
    select coalesce(array_agg(s.name order by s.name), '{}') into got_obj from seen s where s.viewer = v and s.what = 'object';
    assert got_obj = want_obj, format('%s objects: got %s want %s', v, got_obj, want_obj);
  end loop;

  -- The cases by name (acceptance 3).
  assert (select array_agg(id order by id) from seen where viewer = 'fred' and what = 'photo') = array[
    'a7300000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000009', 'a7300000-0000-0000-0000-000000000011',
    'a7300000-0000-0000-0000-000000000012', 'a7300000-0000-0000-0000-000000000013']::uuid[],
    'friend after release: wrong photos';
  assert not exists (select 1 from seen where viewer = 'fred' and id in (
    'a7300000-0000-0000-0000-000000000002',  -- before release
    'a7300000-0000-0000-0000-000000000003',  -- members club
    'a7300000-0000-0000-0000-000000000004',  -- muted court
    'a7300000-0000-0000-0000-000000000005',  -- hidden check-in
    'a7300000-0000-0000-0000-000000000006',  -- pending check-in
    'a7300000-0000-0000-0000-000000000007',  -- removed check-in
    'a7300000-0000-0000-0000-000000000008',  -- held photo
    'a7300000-0000-0000-0000-0000000000b1',  -- not shared
    'a7300000-0000-0000-0000-000000000010'   -- removed photo
  )), 'friend sees a photo that must stay hidden';
  assert not exists (select 1 from seen where viewer in ('sam', 'bea', 'pat') and what in ('photo', 'object')),
    'stranger, blocked friend or pending follower sees a photo';
  assert not exists (select 1 from seen where viewer = 'anon'), 'signed-out client reads court-photos';
  assert (select count(*) from seen where viewer = 'olga' and what = 'object')
       = 2 * (select count(*) from photo_fx where state <> 'removed') + 2 * (select count(*) from photo_fx where released),
    'owner cannot read her own photos, or reads a removed one';
  -- The early copy of photo 2 exists, yet nobody but the service role can read it.
  assert not exists (select 1 from seen where name like '%a7300000-0000-0000-0000-000000000002-friends%'),
    'a copy written before the release is readable';
  assert not exists (select 1 from seen where viewer = 'olga' and what = 'photo'), 'friends_photos returned own photos';
end $$;

-- A friend who sees photo 1 reads its copy, never the original, and nothing at all while
-- the copy is not yet released.
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert (select count(*) from storage.objects where name like '%a7300000-0000-0000-0000-000000000001-friends-%') = 2,
    'friend cannot read the released copy';
  assert (select count(*) from storage.objects where name in (
    'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-full.jpg',
    'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-thumb.jpg')) = 0, 'friend reads the original';
  assert (select full_path from public.friends_photos(array['a7200000-0000-0000-0000-000000000001'::uuid]) where kind = 'court')
    = 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-friends-full.jpg', 'friends_photos returns the original';
end $$;
reset role;
update public.checkin_photos set released_at = null where id = 'a7300000-0000-0000-0000-000000000001';
set local role authenticated;
do $$ begin
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000001'::uuid]) where kind = 'court'),
    'photo listed before its copy is released';
  assert (select count(*) from storage.objects where name like '%a7300000-0000-0000-0000-000000000001%') = 0,
    'copy readable before it is released';
end $$;
reset role;
update public.checkin_photos set released_at = now() where id = 'a7300000-0000-0000-0000-000000000001';

-- Acceptance 6 and 7: the gallery ------------------------------------------------

update public.app_flags set enabled = true where key = 'gallery_enabled';
update public.checkin_photos set gallery_opt_in = true where id = 'a7300000-0000-0000-0000-000000000004';

create function pg_temp.gallery_refused(p_photo uuid, p_fragment text, p_mod uuid default 'a7000000-0000-0000-0000-00000000000a')
returns void language plpgsql as $$
begin
  insert into public.court_gallery (photo_id, approved_by) values (p_photo, p_mod);
  raise exception 'gallery accepted %', p_photo;
exception when check_violation then
  if position(p_fragment in sqlerrm) = 0 then
    raise exception 'gallery refused % for the wrong reason: %', p_photo, sqlerrm;
  end if;
end;
$$;

do $$ begin
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000002', 'moderator', null);         -- no approval
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000011', 'camera court');            -- library
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-0000000000b1', 'camera court');            -- me photo
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000006', 'verified');                -- pending check-in
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000012', 'within 3 hours');          -- taken too late
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000013', 'no face');                 -- face
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000008', 'no face');                 -- held, not ready
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000003', 'does not allow');          -- members club
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000009', 'does not allow');          -- own_only court
  perform pg_temp.gallery_refused('a7300000-0000-0000-0000-000000000007', 'removed');                 -- removed check-in
end $$;

-- Eligible: released (photo 1, court Park; photo 4, court Muted) and not yet released
-- (photo 2: a release time in the past is pushed to the friends release time).
insert into public.court_gallery (photo_id, approved_by, release_at, width, height) values
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-00000000000a', null, 1600, 1200),
  ('a7300000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-00000000000a', null, 1600, 1200),
  ('a7300000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-00000000000a', now() - interval '1 day', 1600, 1200);
-- Photo 14 at Fresh2 was played on the 1st of last month, so its release (the 3rd) comes
-- before the 8th of its own month: only the month rule can refuse a copy written then.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select 'a7200000-0000-0000-0000-000000000014', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000007',
  t, (t at time zone 'America/New_York')::date, 'verified', 0.9
from (select ((date_trunc('month', now() at time zone 'America/New_York') - interval '1 month' + interval '10 hours')
              at time zone 'America/New_York') as t) x;
insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state, gallery_opt_in, screen, screened_at)
  values ('a7300000-0000-0000-0000-000000000014', 'a7000000-0000-0000-0000-000000000001', 'a7200000-0000-0000-0000-000000000014',
          'court', 'camera', 'ready', true, '{"face_count": 0}', now());
update public.checkin_photos p set created_at = k.checked_in_at + interval '1 hour'
  from public.checkins k where k.id = p.checkin_id and p.id = 'a7300000-0000-0000-0000-000000000014';
insert into public.court_gallery (photo_id, approved_by, width, height)
  values ('a7300000-0000-0000-0000-000000000014', 'a7000000-0000-0000-0000-00000000000a', 1600, 1200);

-- S3: gallery copies come only from the monthly batch (the 8th, New York). Nothing shows
-- before the batch copy is checked.
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  assert (select count(*) from public.court_gallery('a7100000-0000-0000-0000-000000000001')) = 0, 'gallery shown before its batch copy';
end $$;
reset role;

create function pg_temp.batch_of(p_month date) returns timestamptz language sql as $$
  select ((p_month + interval '1 month' + interval '7 days' + interval '12 hours')::timestamp) at time zone 'America/New_York'
$$;
create function pg_temp.gallery_mark_refused(p_gallery uuid, p_code text) returns void language plpgsql as $$
begin
  perform public.mark_gallery_copied(p_gallery);
  raise exception 'mark_gallery_copied % accepted, wanted %', p_gallery, p_code;
exception when others then
  if sqlerrm <> p_code then raise exception 'mark_gallery_copied %: expected %, got %', p_gallery, p_code, sqlerrm; end if;
end;
$$;

do $$
declare g1 public.court_gallery; g2 public.court_gallery; g4 public.court_gallery; g14 public.court_gallery; b timestamptz; r record;
begin
  select * into g1 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000001';
  select * into g2 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000002';
  select * into g4 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000004';
  select * into g14 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000014';
  b := pg_temp.batch_of(g1.month);
  assert public.gallery_batch_window(b) and not public.gallery_batch_window(b + interval '1 day'), 'batch window';
  -- Due on the batch day after the photo's month; not the day after, not in its own month.
  assert (select array_agg(gallery_id) from public.gallery_copies_due_at(b, 100)) @> array[g1.id, g4.id], 'gallery copies due at the batch';
  assert not exists (select 1 from public.gallery_copies_due_at(b + interval '1 day', 100)), 'gallery copies due off the batch day';
  assert not exists (select 1 from public.gallery_copies_due_at(pg_temp.batch_of(g14.month) - interval '1 month', 100)
                     where gallery_id = g14.id), 'gallery copy due in its own month';
  assert exists (select 1 from public.gallery_copies_due_at(pg_temp.batch_of(g14.month), 100) where gallery_id = g14.id),
    'gallery copy not due at its batch';
  assert (select source_full from public.gallery_copies_due_at(b, 100) where gallery_id = g1.id)
    = 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-full.jpg', 'gallery copy source';
  assert (select coalesce(array_agg(gallery_id order by gallery_id), '{}') from public.gallery_copies_due(500))
       = (select coalesce(array_agg(gallery_id order by gallery_id), '{}') from public.gallery_copies_due_at(now(), 500)), 'gallery due list is not now';

  -- The database refuses gallery copies that are missing, off the batch day, or written in
  -- the photo's own month.
  perform pg_temp.gallery_mark_refused(g1.id, 'copy_missing');
  perform pg_temp.put('court-gallery', g1.full_path, b + interval '1 day');
  perform pg_temp.put('court-gallery', g1.thumb_path, b + interval '1 day');
  perform pg_temp.gallery_mark_refused(g1.id, 'copy_outside_batch');
  perform pg_temp.put('court-gallery', g1.thumb_path, b, b, b + interval '1 day');
  perform pg_temp.gallery_mark_refused(g1.id, 'copy_outside_batch');
  perform pg_temp.put('court-gallery', g14.full_path, pg_temp.batch_of(g14.month) - interval '1 month');
  perform pg_temp.put('court-gallery', g14.thumb_path, pg_temp.batch_of(g14.month) - interval '1 month');
  perform pg_temp.gallery_mark_refused(g14.id, 'copy_outside_batch');
  assert not exists (select 1 from public.court_gallery where copied_at is not null), 'a refused gallery copy was marked';

  -- The sweeper's batch runs. Photo 2 is not released yet, so it is not marked.
  foreach r in array array[g1, g2, g4] loop
    perform pg_temp.put('court-gallery', r.full_path, b + interval '3 minutes');
    perform pg_temp.put('court-gallery', r.thumb_path, b + interval '3 minutes');
  end loop;
  perform pg_temp.put('court-gallery', g14.full_path, pg_temp.batch_of(g14.month));
  perform pg_temp.put('court-gallery', g14.thumb_path, pg_temp.batch_of(g14.month));
  assert public.mark_gallery_copied(g1.id) and public.mark_gallery_copied(g4.id) and public.mark_gallery_copied(g14.id),
    'batch copies not marked';
  assert not public.mark_gallery_copied(g2.id), 'unreleased gallery entry marked';
end $$;

do $$ begin
  assert (select release_at > now() + interval '20 hours' from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000002'),
    'gallery release earlier than the friends release';
  assert (select month = date_trunc('month', (now() - interval '4 days') at time zone 'America/New_York')::date
          from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000001'), 'gallery month wrong';
  assert (select gallery_state from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000001') = 'approved',
    'approval not recorded on the photo';
end $$;

create temp table gal (who text, row jsonb, obj text);
grant select, insert on gal to anon, authenticated;
set local role anon;
set local request.jwt.claims = '{}';
insert into gal select 'anon', to_jsonb(g), null from public.court_gallery('a7100000-0000-0000-0000-000000000001') g;
insert into gal select 'anon', null, o.name from storage.objects o
  where o.bucket_id = 'court-gallery' and o.name like 'a7100000-0000-0000-0000-000000000001/%';
do $$ begin
  begin perform 1 from public.court_gallery; raise exception 'anon read the gallery table';
  exception when insufficient_privilege then null; end;
  begin perform public.friends_photos(array['a7200000-0000-0000-0000-000000000001'::uuid]); raise exception 'anon called friends_photos';
  exception when insufficient_privilege then null; end;
  begin perform public.start_photo('a7200000-0000-0000-0000-000000000001', 'court', 'camera'); raise exception 'anon started a photo';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$
declare r jsonb; g public.court_gallery;
begin
  assert (select count(*) from gal where who = 'anon' and row is not null) = 1, 'anon gallery: wrong number of photos';
  select row into r from gal where who = 'anon' and row is not null;
  select * into g from public.court_gallery where id = (r ->> 'gallery_id')::uuid;
  -- Acceptance 6: nothing but these keys; no user id, photo id or exact day anywhere.
  assert (select array_agg(k order by k) from jsonb_object_keys(r) k) = array['full_path', 'gallery_id', 'height', 'month', 'thumb_path', 'width'],
    format('gallery keys: %s', r);
  assert g.photo_id = 'a7300000-0000-0000-0000-000000000001' and (r ->> 'gallery_id')::uuid <> g.photo_id, 'gallery id is the photo id';
  assert r::text not like '%a7000000-0000-0000-0000-000000000001%' and r::text not like '%a7300000-0000-0000-0000-000000000001%',
    'gallery response carries a user or photo id';
  assert r::text not like '%' || ((now() - interval '4 days') at time zone 'America/New_York')::date::text || '%'
    or extract(day from (now() - interval '4 days') at time zone 'America/New_York') = 1, 'gallery response carries the exact day';
  assert r ->> 'full_path' = 'a7100000-0000-0000-0000-000000000001/' || (r ->> 'gallery_id') || '-full.jpg', 'gallery path format';
  assert (select array_agg(obj order by obj) from gal where who = 'anon' and obj is not null)
    = array[g.full_path, g.thumb_path], 'anon gallery objects wrong (unreleased or other court leaked?)';
end $$;

-- Switch off, court opted out, check-in rejected: the entry disappears.
update public.app_flags set enabled = false where key = 'gallery_enabled';
set local role anon;
do $$ begin
  assert (select count(*) from public.court_gallery('a7100000-0000-0000-0000-000000000001')) = 0, 'gallery shown while switched off';
  assert (select count(*) from storage.objects where bucket_id = 'court-gallery') = 0, 'gallery objects while switched off';
end $$;
reset role;
update public.app_flags set enabled = true where key = 'gallery_enabled';
update public.courts set opted_out = true where id = 'a7100000-0000-0000-0000-000000000001';
set local role anon;
do $$ begin
  assert (select count(*) from public.court_gallery('a7100000-0000-0000-0000-000000000001')) = 0, 'gallery of an opted-out court';
end $$;
reset role;
update public.courts set opted_out = false where id = 'a7100000-0000-0000-0000-000000000001';
update public.checkins set status = 'rejected' where id = 'a7200000-0000-0000-0000-000000000002';
do $$ begin
  assert not exists (select 1 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000002'),
    'gallery row survived a rejected check-in';
  assert (select count(*) from public.storage_sweep s join storage.objects o on o.name = s.name and o.bucket_id = s.bucket_id
          where s.bucket_id = 'court-gallery') = 2, 'gallery files of a rejected check-in not queued';
end $$;

-- Acceptance 10 and the start_photo rules ----------------------------------------

insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select v.id, v.u, v.court, now() - v.ago, ((now() - v.ago) at time zone 'America/New_York')::date, v.status::public.checkin_status, 0.9
from (values
  ('a7200000-0000-0000-0000-0000000000a1'::uuid, 'a7000000-0000-0000-0000-000000000001'::uuid, 'a7100000-0000-0000-0000-000000000006'::uuid, interval '1 hour', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a2', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000007', interval '4 hours', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a3', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000004', interval '1 hour', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a4', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000005', interval '1 hour', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a5', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000003', interval '1 hour', 'pending'),
  ('a7200000-0000-0000-0000-0000000000a6', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000006', interval '50 hours', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a7', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000007', interval '30 hours', 'verified'),
  ('a7200000-0000-0000-0000-0000000000a8', 'a7000000-0000-0000-0000-000000000001', 'a7100000-0000-0000-0000-000000000001', interval '1 hour', 'rejected'),
  ('a7200000-0000-0000-0000-0000000000c7', 'a7000000-0000-0000-0000-000000000007', 'a7100000-0000-0000-0000-000000000006', interval '1 hour', 'verified'),
  ('a7200000-0000-0000-0000-0000000000c8', 'a7000000-0000-0000-0000-000000000008', 'a7100000-0000-0000-0000-000000000006', interval '1 hour', 'verified'),
  ('a7200000-0000-0000-0000-0000000000c9', 'a7000000-0000-0000-0000-000000000009', 'a7100000-0000-0000-0000-000000000006', interval '1 hour', 'verified')
) v(id, u, court, ago, status);

create function pg_temp.start_fails(p_checkin uuid, p_kind public.photo_kind, p_source public.photo_source, p_code text)
returns void language plpgsql as $$
begin
  perform public.start_photo(p_checkin, p_kind, p_source);
  raise exception 'start_photo % % % should fail with %', p_checkin, p_kind, p_source, p_code;
exception when others then
  if sqlerrm <> p_code then raise exception 'start_photo % % %: expected %, got %', p_checkin, p_kind, p_source, p_code, sqlerrm; end if;
end;
$$;
grant execute on function pg_temp.start_fails(uuid, public.photo_kind, public.photo_source, text) to authenticated;

set local role authenticated;
-- Minor, no terms, suspended (acceptance 10).
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000007"}';
do $$ begin perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000c7', 'court', 'camera', 'not_eligible'); end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000008"}';
do $$ begin perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000c8', 'court', 'camera', 'not_eligible'); end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000009"}';
do $$ begin perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000c9', 'court', 'camera', 'not_eligible'); end $$;

set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000004"}';
do $$ begin perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a1', 'me', 'camera', 'no_checkin'); end $$;

set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$
declare r record;
begin
  select * into r from public.start_photo('a7200000-0000-0000-0000-0000000000a1', 'court', 'camera', true, true);
  assert r.full_path = 'a7000000-0000-0000-0000-000000000001/' || r.photo_id || '-full.jpg'
     and r.thumb_path = 'a7000000-0000-0000-0000-000000000001/' || r.photo_id || '-thumb.jpg', 'start_photo paths';
  assert (select gallery_opt_in and state = 'uploading' and share_friends from public.checkin_photos where id = r.photo_id),
    'camera court photo not opted in to the gallery';

  select * into r from public.start_photo('a7200000-0000-0000-0000-0000000000a1', 'me', 'library', false, true);
  assert (select not gallery_opt_in and not share_friends from public.checkin_photos where id = r.photo_id), 'library me photo in the gallery';

  perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a2', 'court', 'camera', 'window_closed');   -- 4 h > 3 h
  perform public.start_photo('a7200000-0000-0000-0000-0000000000a2', 'me', 'camera');                        -- 4 h < 6 h
  perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a3', 'court', 'camera', 'venue_forbids');
  perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a8', 'court', 'camera', 'no_checkin');      -- rejected

  select * into r from public.start_photo('a7200000-0000-0000-0000-0000000000a4', 'court', 'camera', true, true);
  assert (select not gallery_opt_in from public.checkin_photos where id = r.photo_id), 'own_only court photo in the gallery';
  select * into r from public.start_photo('a7200000-0000-0000-0000-0000000000a5', 'court', 'camera', true, true);
  assert (select not gallery_opt_in from public.checkin_photos where id = r.photo_id), 'pending check-in photo in the gallery';

  perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a6', 'court', 'library', 'window_closed');  -- 50 h > 48 h
  perform public.start_photo('a7200000-0000-0000-0000-0000000000a7', 'me', 'library');                       -- 30 h < 48 h
  -- Six photos this hour: the seventh is refused.
  perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a5', 'me', 'camera', 'rate_limited');
end $$;
reset role;

update public.app_flags set enabled = false where key = 'photos_enabled';
set local role authenticated;
do $$ begin perform pg_temp.start_fails('a7200000-0000-0000-0000-0000000000a5', 'me', 'camera', 'photos_off'); end $$;
reset role;
update public.app_flags set enabled = true where key = 'photos_enabled';

-- Uploads: only the caller's own uploading names, under 15 minutes old; no overwrite,
-- update or delete. Another user's folder or the gallery bucket are refused.
update public.checkin_photos set created_at = now() - interval '20 minutes'
  where checkin_id = 'a7200000-0000-0000-0000-0000000000a4';
create temp table up as select checkin_id, kind, full_path, thumb_path from public.checkin_photos
  where checkin_id in ('a7200000-0000-0000-0000-0000000000a1', 'a7200000-0000-0000-0000-0000000000a4');
grant select on up to authenticated;

create function pg_temp.upload_refused(p_bucket text, p_name text) returns void language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name) values (p_bucket, p_name);
  raise exception 'upload accepted: % %', p_bucket, p_name;
exception when insufficient_privilege then null;
end;
$$;
grant execute on function pg_temp.upload_refused(text, text) to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000004"}';
do $$ begin
  perform pg_temp.upload_refused('court-photos', (select full_path from up where checkin_id = 'a7200000-0000-0000-0000-0000000000a1' and kind = 'court'));
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$
declare n int; court_full text; court_thumb text;
begin
  select full_path, thumb_path into court_full, court_thumb from up where checkin_id = 'a7200000-0000-0000-0000-0000000000a1' and kind = 'court';
  insert into storage.objects (bucket_id, name) values ('court-photos', court_full), ('court-photos', court_thumb);
  perform pg_temp.upload_refused('court-photos', 'a7000000-0000-0000-0000-000000000001/' || gen_random_uuid() || '-full.jpg');
  perform pg_temp.upload_refused('court-photos', 'a7000000-0000-0000-0000-000000000002/' || split_part(court_full, '/', 2));
  perform pg_temp.upload_refused('court-gallery', 'a7100000-0000-0000-0000-000000000006/' || split_part(court_full, '/', 2));
  perform pg_temp.upload_refused('court-photos', (select full_path from up where checkin_id = 'a7200000-0000-0000-0000-0000000000a4'));  -- 20 min old
  -- A client never writes a friends copy, even of its own uploading photo: an early copy
  -- would carry the hour in its timestamps.
  perform pg_temp.upload_refused('court-photos', replace(court_full, '-full.jpg', '-friends-full.jpg'));
  perform pg_temp.upload_refused('court-photos', replace(court_thumb, '-thumb.jpg', '-friends-thumb.jpg'));
  -- A ready photo is closed for uploads.
  perform pg_temp.upload_refused('court-photos', 'a7000000-0000-0000-0000-000000000001/a7300000-0000-0000-0000-000000000001-full.jpg');
  update storage.objects set name = name || 'x' where name = court_full;
  get diagnostics n = row_count;
  assert n = 0, 'client renamed an object';
  delete from storage.objects where bucket_id = 'court-photos';
  get diagnostics n = row_count;
  assert n = 0, 'client deleted objects';
  -- The owner can sign her uploading photo; nobody else can yet.
  assert (select count(*) from storage.objects where name in (court_full, court_thumb)) = 2, 'owner cannot read her upload';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert (select count(*) from storage.objects o join up on o.name in (up.full_path, up.thumb_path)) = 0, 'friend reads an unscreened upload';
end $$;
reset role;

-- Acceptance 8: reports --------------------------------------------------------------

set local role authenticated;
-- A signed-in stranger reports a gallery photo by its gallery id: hidden at once.
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000004"}';
do $$
declare gid uuid;
begin
  select g.gallery_id into gid from public.court_gallery('a7100000-0000-0000-0000-000000000001') g;
  assert gid is not null, 'gallery empty before the report';
  perform public.report_content('photo', gid, 'child_safety');
  assert (select count(*) from public.court_gallery('a7100000-0000-0000-0000-000000000001')) = 0,
    'child_safety report did not hide the gallery photo before returning';
  assert (select count(*) from storage.objects where bucket_id = 'court-gallery'
          and name like 'a7100000-0000-0000-0000-000000000001/%') = 0, 'gallery object readable after the report';
  -- A stranger who cannot see a friends-only photo cannot hide it.
  perform public.report_content('photo', 'a7300000-0000-0000-0000-000000000013', 'sexual');
end $$;

-- Fred reports a photo with "I'm in this photo": gone before the call returns.
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000009'::uuid])), 'photo 9 not visible before report';
  perform public.report_content('photo', 'a7300000-0000-0000-0000-000000000009', 'privacy', 'that is me');
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000009'::uuid])),
    'privacy report did not hide the photo before returning';
  assert (select count(*) from storage.objects where name like '%a7300000-0000-0000-0000-000000000009%') = 0,
    'held photo object still readable';
  -- Other reasons need two different people.
  perform public.report_content('photo', 'a7300000-0000-0000-0000-000000000012', 'spam');
  perform public.report_content('photo', 'a7300000-0000-0000-0000-000000000012', 'spam');
  assert exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000012'::uuid])), 'one reporter hid a photo';
  assert exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000013'::uuid])), 'stranger report hid a photo';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000003"}';
do $$ begin
  perform public.report_content('photo', 'a7300000-0000-0000-0000-000000000012', 'other');
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000012'::uuid])),
    'second reporter did not hide the photo';
end $$;
reset role;

do $$ begin
  assert (select array_agg(id order by id) from public.checkin_photos where state = 'held') = array[
    'a7300000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000008',
    'a7300000-0000-0000-0000-000000000009', 'a7300000-0000-0000-0000-000000000012']::uuid[], 'held photos wrong';
  assert (select array_agg(photo_id order by photo_id) from public.review_queue where kind = 'photo_held' and status = 'open') = array[
    'a7300000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000009', 'a7300000-0000-0000-0000-000000000012']::uuid[],
    'held review items wrong';
  assert (select target_id from public.content_reports where reason = 'child_safety') = 'a7300000-0000-0000-0000-000000000001',
    'gallery report not mapped to the photo';
  assert (select target_user_id from public.content_reports where reason = 'privacy') = 'a7000000-0000-0000-0000-000000000001',
    'photo report has no owner';
end $$;

-- A moderator removes the reported photos. The gallery copy and its files go.
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$
declare rid uuid;
begin
  assert (select preview from public.mod_reports() where reason = 'privacy') = 'OwnOnly', 'photo report preview';
  select id into rid from public.mod_reports() where reason = 'child_safety';
  perform public.mod_act(rid, 'remove_content', 'gallery report');
  select id into rid from public.mod_reports() where target_id = 'a7300000-0000-0000-0000-000000000013';
  perform public.mod_act(rid, 'remove_content');
end $$;
reset role;
do $$ begin
  assert (select state = 'removed' and removed_reason = 'moderation' and gallery_state = 'rejected'
          from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000001'), 'removal did not reach the photo';
  -- The second removal suspends the owner, from the Reports screen too.
  assert (select suspended_at is not null from public.profiles where id = 'a7000000-0000-0000-0000-000000000001')
    and not exists (select 1 from public.follows where followee_id = 'a7000000-0000-0000-0000-000000000001')
    and (select count(*) from public.moderation_actions
         where target_user_id = 'a7000000-0000-0000-0000-000000000001' and action = 'suspend') = 1,
    'a second photo removal did not suspend';
  assert not exists (select 1 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000001'), 'gallery row survived removal';
  assert (select count(*) from public.storage_sweep where bucket_id = 'court-gallery' and name like 'a7100000-0000-0000-0000-000000000001/%') = 4,
    'gallery files not queued after removal';
  -- Moderation keeps the original files until a person decides; the friends copies go.
  assert not exists (select 1 from public.storage_sweep s join public.checkin_photos p on s.name in (p.full_path, p.thumb_path)
                     where p.id = 'a7300000-0000-0000-0000-000000000001'), 'removed original queued for deletion';
  assert (select count(*) from public.storage_sweep s join public.checkin_photos p on s.name in (p.friends_full_path, p.friends_thumb_path)
          where p.id = 'a7300000-0000-0000-0000-000000000001') = 2, 'friends copies of a removed photo not queued';
  assert (select released_at is null from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000001'),
    'removed photo still released';
  -- Lifted on appeal, so the rest of this file can use the account.
  update public.profiles set suspended_at = null, suspended_reason = null where id = 'a7000000-0000-0000-0000-000000000001';
  insert into public.follows (follower_id, followee_id, status, accepted_at)
    values ('a7000000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-000000000001', 'accepted', now());
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000013'::uuid])), 'removed photo visible';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$ begin
  assert (select count(*) from storage.objects where name like '%a7300000-0000-0000-0000-000000000013%') = 0,
    'owner reads a removed photo';
end $$;
reset role;

-- Sharing switches, my_photos, delete_photo ----------------------------------------

update public.checkin_photos set screened_at = now() where id = 'a7300000-0000-0000-0000-000000000005';
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$ begin
  perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000011', false);
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000011'::uuid])), 'unshared photo visible';
  assert (select count(*) from storage.objects where name like '%a7300000-0000-0000-0000-000000000011%') = 0, 'unshared object readable';
  -- Fred cannot change or delete olga's photo.
  begin perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000011', true); raise exception 'fred changed olga''s photo';
  exception when invalid_parameter_value then null; end;
  perform public.delete_photo('a7300000-0000-0000-0000-000000000011');
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$
declare n int;
begin
  perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000011', true);
  begin perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000011', null, true); raise exception 'library photo opted in to the gallery';
  exception when invalid_parameter_value then
    assert sqlerrm = 'not_gallery_eligible', sqlerrm; end;
  -- Gallery on for a screened camera court photo queues it for a person; off withdraws it.
  perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000005', null, true);
  assert (select gallery_opt_in and gallery_state = 'queued' from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000005'),
    'gallery opt-in not queued';
  perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000005', null, false);
  assert (select not gallery_opt_in and gallery_state = 'none' from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000005'),
    'gallery opt-out not recorded';
  -- Off after approval deletes the gallery row.
  perform public.set_photo_sharing('a7300000-0000-0000-0000-000000000004', null, false);
  -- my_photos: own photos, removed ones without paths.
  select count(*) into n from public.my_photos(array['a7200000-0000-0000-0000-000000000010'::uuid]) where full_path is null and state = 'removed';
  assert n = 1, 'removed photo should come back without paths';
  assert (select count(*) from public.my_photos()) = (select count(*) from public.checkin_photos where user_id = auth.uid()), 'my_photos count';
  perform public.delete_photo('a7300000-0000-0000-0000-000000000011');
  perform public.delete_photo('a7300000-0000-0000-0000-000000000009');  -- held by a report
  assert not exists (select 1 from public.my_photos() where photo_id in ('a7300000-0000-0000-0000-000000000011', 'a7300000-0000-0000-0000-000000000009')),
    'deleted photos still listed';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert not exists (select 1 from public.friends_photos(array['a7200000-0000-0000-0000-000000000011'::uuid])), 'deleted photo visible';
end $$;
reset role;
do $$ begin
  assert (select review.status from public.review_queue review where review.photo_id = 'a7300000-0000-0000-0000-000000000005') = 'dismissed',
    'gallery review item not withdrawn';
  assert not exists (select 1 from public.court_gallery where photo_id = 'a7300000-0000-0000-0000-000000000004'), 'gallery row survived opt-out';
  assert (select count(*) from public.storage_sweep where bucket_id = 'court-photos' and name like '%a7300000-0000-0000-0000-000000000011%') = 4,
    'deleted photo files (originals and copies) not queued';
  assert not exists (select 1 from public.storage_sweep s join public.checkin_photos p on s.name in (p.full_path, p.thumb_path)
                     where p.id = 'a7300000-0000-0000-0000-000000000009'), 'files of a photo under review queued for deletion';
  assert (select state from public.checkin_photos where id = 'a7300000-0000-0000-0000-000000000009') = 'removed', 'held photo not deleted for the owner';
end $$;

-- Kill switch: photos off hides friend photos at once; the owner keeps hers.
update public.app_flags set enabled = false where key = 'photos_enabled';
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert (select count(*) from public.friends_photos(array(select checkin_id from photo_fx))) = 0, 'friend photos while switched off';
  assert (select count(*) from storage.objects where bucket_id = 'court-photos') = 0, 'friend objects while switched off';
end $$;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000001"}';
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'court-photos') > 0, 'owner lost her photos';
end $$;
reset role;

-- Tables closed to clients -----------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  assert (select count(*) from public.checkin_photos) = 0, 'client reads another player''s photo rows';
  begin perform screen from public.checkin_photos; raise exception 'client read screening results'; exception when insufficient_privilege then null; end;
  begin perform created_at from public.checkin_photos; raise exception 'client read photo created_at'; exception when insufficient_privilege then null; end;
  begin insert into public.checkin_photos (user_id, checkin_id, kind, source)
      values (auth.uid(), 'a7200000-0000-0000-0000-000000000001', 'me', 'camera');
    raise exception 'client inserted a photo'; exception when insufficient_privilege then null; end;
  begin update public.checkin_photos set state = 'ready'; raise exception 'client updated a photo'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.court_gallery; raise exception 'client read court_gallery'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.app_flags; raise exception 'client read app_flags'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.storage_sweep; raise exception 'client read storage_sweep'; exception when insufficient_privilege then null; end;
  begin perform 1 from storage.buckets where id = 'court-photos'; exception when insufficient_privilege then null; end;
  assert not exists (select 1 from storage.buckets), 'client can list buckets';
end $$;
reset role;
do $$ begin
  assert (select not public and file_size_limit = 2097152 and allowed_mime_types = array['image/jpeg'] from storage.buckets where id = 'court-photos'),
    'court-photos bucket settings';
  assert (select not public and file_size_limit = 1048576 and allowed_mime_types = array['image/jpeg'] from storage.buckets where id = 'court-gallery'),
    'court-gallery bucket settings';
end $$;

-- S2: account deletion keeps evidence (acceptance 9) ----------------------------------

-- Before olga deletes her account: 1 and 13 were removed by moderation, 8 is held by
-- screening, 9 she deleted herself while a privacy report was open, 12 is held by two
-- reports. Everything else of hers goes. A delete already queued for photo 8's
-- originals (as a stale sweep could leave) must be withdrawn by the hold.
create temp table olga_photos as
  select id, full_path, thumb_path, friends_full_path, friends_thumb_path
  from public.checkin_photos where user_id = 'a7000000-0000-0000-0000-000000000001';
create temp table kept (id uuid primary key);
insert into kept values ('a7300000-0000-0000-0000-000000000001'), ('a7300000-0000-0000-0000-000000000008'),
  ('a7300000-0000-0000-0000-000000000009'), ('a7300000-0000-0000-0000-000000000012'), ('a7300000-0000-0000-0000-000000000013');
insert into public.storage_sweep (bucket_id, name)
  select 'court-photos', unnest(array[full_path, thumb_path]) from olga_photos where id = 'a7300000-0000-0000-0000-000000000008';
grant select on olga_photos, kept to authenticated;

do $$ begin
  assert (select array_agg(x order by x) from public.account_evidence_paths('a7000000-0000-0000-0000-000000000001') x)
       = (select array_agg(n order by n) from (select full_path n from olga_photos join kept using (id)
                                               union all select thumb_path from olga_photos join kept using (id)) y),
    'evidence paths before deletion';
end $$;

delete from auth.users where id = 'a7000000-0000-0000-0000-000000000001';

do $$ begin
  assert not exists (select 1 from public.checkin_photos where user_id = 'a7000000-0000-0000-0000-000000000001'), 'photo rows survived';
  assert (select array_agg(photo_id order by photo_id) from public.photo_evidence) = (select array_agg(id order by id) from kept),
    format('evidence rows: %s', (select array_agg(photo_id order by photo_id) from public.photo_evidence));
  assert (select hold_reasons from public.photo_evidence where photo_id = 'a7300000-0000-0000-0000-000000000008') = array['held'],
    'held reason';
  assert (select hold_reasons @> array['reported', 'review'] from public.photo_evidence where photo_id = 'a7300000-0000-0000-0000-000000000009'),
    'reported reason';
  assert (select hold_reasons @> array['removed'] and state_at_hold = 'removed' and removed_reason = 'moderation'
          from public.photo_evidence where photo_id = 'a7300000-0000-0000-0000-000000000013'), 'removed reason';
  assert (select former_user_id = 'a7000000-0000-0000-0000-000000000001' and court_id = 'a7100000-0000-0000-0000-000000000001'
            and keep_until between now() + interval '89 days' and now() + interval '91 days' and screen ? 'face_count'
          from public.photo_evidence where photo_id = 'a7300000-0000-0000-0000-000000000012'), 'evidence row contents';
  -- No username, no tie to the account.
  assert not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'photo_evidence' and column_name in ('username', 'user_id')),
    'evidence keeps a username or user_id column';
  assert not exists (select 1 from pg_constraint where conrelid = 'public.photo_evidence'::regclass and confrelid = 'auth.users'::regclass),
    'evidence references auth.users';
  -- Evidence originals stay; every other file of hers is queued, and copies always are.
  assert not exists (select 1 from public.storage_sweep s join olga_photos p on s.name in (p.full_path, p.thumb_path) join kept k on k.id = p.id),
    'evidence originals queued for deletion';
  assert (select count(*) from olga_photos p where p.id not in (select id from kept)
            and (select count(*) from public.storage_sweep s where s.bucket_id = 'court-photos'
                 and s.name in (p.full_path, p.thumb_path, p.friends_full_path, p.friends_thumb_path)) <> 4) = 0,
    'a non-evidence file of the deleted account was not queued';
  assert (select count(*) from public.storage_sweep s join olga_photos p on s.name in (p.friends_full_path, p.friends_thumb_path)
          join kept k on k.id = p.id) = 10, 'friends copies of evidence photos not queued';
  -- delete-account asks again after the user is gone and gets the same paths.
  assert (select array_agg(x order by x) from public.account_evidence_paths('a7000000-0000-0000-0000-000000000001') x)
       = (select array_agg(n order by n) from (select full_path n from olga_photos join kept using (id)
                                               union all select thumb_path from olga_photos join kept using (id)) y),
    'evidence paths after deletion';
  -- Reports still point at the kept photo.
  assert exists (select 1 from public.content_reports where target_kind = 'photo' and target_id = 'a7300000-0000-0000-0000-000000000009'
                 and status = 'open' and target_user_id is null), 'report lost with the account';
end $$;

-- Only moderators read evidence: rows through mod_photo_evidence, files through the
-- court-photos policy. Nobody else, not even a former friend.
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-000000000002"}';
do $$ begin
  begin perform 1 from public.photo_evidence; raise exception 'client read photo_evidence'; exception when insufficient_privilege then null; end;
  begin perform public.mod_photo_evidence(); raise exception 'non-moderator read evidence'; exception when insufficient_privilege then null; end;
  begin perform public.mod_evidence_decide('a7300000-0000-0000-0000-000000000008', 'release'); raise exception 'non-moderator released evidence';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from storage.objects where name like 'a7000000-0000-0000-0000-000000000001/%') = 0, 'friend reads evidence files';
end $$;
set local role anon;
set local request.jwt.claims = '{}';
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'court-photos') = 0, 'anon reads evidence files';
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub": "a7000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select array_agg(photo_id order by photo_id) from public.mod_photo_evidence()) = (select array_agg(id order by id) from kept),
    'moderator evidence list';
  assert (select open_reports from public.mod_photo_evidence() where photo_id = 'a7300000-0000-0000-0000-000000000012') = 3, 'open report count';
  assert (select array_agg(name order by name) from storage.objects where name like 'a7000000-0000-0000-0000-000000000001/%')
       = (select array_agg(n order by n) from (select full_path n from olga_photos join kept using (id)
                                               union all select thumb_path from olga_photos join kept using (id)) y),
    'moderator evidence files';
  perform public.mod_evidence_decide('a7300000-0000-0000-0000-000000000001', 'legal_hold', 'CyberTipline report');
  assert (select keep_until > now() + interval '364 days' and legal_hold_at is not null
          from public.mod_photo_evidence() where photo_id = 'a7300000-0000-0000-0000-000000000001'), 'legal hold not a year';
  begin perform public.mod_evidence_decide('a7300000-0000-0000-0000-000000000001', 'release'); raise exception 'legal hold released';
  exception when insufficient_privilege then assert sqlerrm = 'legal_hold', sqlerrm; end;
  perform public.mod_evidence_decide('a7300000-0000-0000-0000-000000000008', 'release', 'screening false positive');
  assert not exists (select 1 from public.mod_photo_evidence() where photo_id = 'a7300000-0000-0000-0000-000000000008'), 'release kept the row';
end $$;
reset role;

-- Retention: past keep_until the daily purge deletes the row and queues its files; a
-- legal hold keeps its year.
update public.photo_evidence set keep_until = now() - interval '1 second' where photo_id = 'a7300000-0000-0000-0000-000000000012';
do $$ begin
  assert public.purge_photo_evidence() = 1, 'purge count';
  assert (select array_agg(photo_id order by photo_id) from public.photo_evidence) = array[
    'a7300000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000009', 'a7300000-0000-0000-0000-000000000013']::uuid[],
    'evidence after release and purge';
  assert (select count(*) from public.storage_sweep s join olga_photos p on s.name in (p.full_path, p.thumb_path)
          where p.id in ('a7300000-0000-0000-0000-000000000008', 'a7300000-0000-0000-0000-000000000012')) = 4,
    'released or purged evidence files not queued';
  assert (select array_agg(action order by action) from public.moderation_actions where action like 'evidence%')
    = array['evidence_hold', 'evidence_release'], 'evidence decisions not audited';
end $$;

\echo 'photos_test: all assertions passed'
rollback;
