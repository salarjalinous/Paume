-- Screening and moderation of court photos (20270102000000_photo_process.sql,
-- docs/specs/photos.md sections 5 to 7): an upload is screened once; nothing is ready without a
-- complete clean result; a face keeps a photo out of the gallery; held, reported and gallery
-- photos wait for a moderator, whose decisions do what they say; a failed or deleted photo frees
-- its slot; the photo button offers only what start_photo accepts. Deno tests cover the function
-- that calls these.
\set ON_ERROR_STOP on
begin;

-- ana posts, fred is her friend, moe is a minor, dee moderates, new joined today.
insert into auth.users (id) values
  ('d9000000-0000-0000-0000-000000000001'), ('d9000000-0000-0000-0000-000000000002'),
  ('d9000000-0000-0000-0000-000000000003'), ('d9000000-0000-0000-0000-00000000000d'), ('d9000000-0000-0000-0000-00000000000e');
update public.profiles p set username = v.name, age_band = v.band, terms_accepted_at = now(),
    terms_version = public.current_terms_version(), created_at = now() - v.age
  from (values
    ('d9000000-0000-0000-0000-000000000001'::uuid, 'ana_p', '18_plus', interval '30 days'),
    ('d9000000-0000-0000-0000-000000000002', 'fred_p', '18_plus', interval '30 days'),
    ('d9000000-0000-0000-0000-000000000003', 'moe_p', '13_17', interval '30 days'),
    ('d9000000-0000-0000-0000-00000000000d', 'dee_p', '18_plus', interval '30 days'),
    ('d9000000-0000-0000-0000-00000000000e', 'new_p', '18_plus', interval '1 hour')
  ) v(id, name, band, age) where p.id = v.id;
insert into public.moderators (user_id) values ('d9000000-0000-0000-0000-00000000000d');
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('d9000000-0000-0000-0000-000000000002', 'd9000000-0000-0000-0000-000000000001', 'accepted', now());
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, photo_policy) values
  ('d9100000-0000-0000-0000-000000000001', 'Park', 'SRID=4326;POINT(-73.95 40.72)', 'permit', 'open', 'approved', 't', 'pp1', 'test', null),
  ('d9100000-0000-0000-0000-000000000002', 'NoPhotos', 'SRID=4326;POINT(-73.93 40.74)', 'public', 'open', 'approved', 't', 'pp2', 'test', 'forbidden');
-- One check-in per court per day, so the recent check-ins each get their own court.
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license)
select ('d9100000-0000-0000-0000-0000000000' || n)::uuid, 'Park ' || n, 'SRID=4326;POINT(-73.95 40.72)', 'permit', 'open', 'approved', 't', 'pp' || n, 'test'
from generate_series(20, 27) n;
-- 1 just now, 2 four hours ago, 3 ten hours ago, 4 three days ago, 5 no photos allowed, 6 pending,
-- 7 moe's; 11 to 18 for the screening cases, four days old.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select ('d9200000-0000-0000-0000-0000000000' || lpad(v.n::text, 2, '0'))::uuid,
  case when v.n = 7 then 'd9000000-0000-0000-0000-000000000003' else 'd9000000-0000-0000-0000-000000000001' end::uuid,
  case when v.n = 5 then 'd9100000-0000-0000-0000-000000000002' else 'd9100000-0000-0000-0000-0000000000' || (20 + v.n) end::uuid,
  now() - v.ago, ((now() - v.ago) at time zone 'America/New_York')::date, v.st::public.checkin_status, 0.9
from (values (1, interval '10 minutes', 'verified'), (2, interval '4 hours', 'verified'), (3, interval '10 hours', 'verified'),
             (4, interval '3 days', 'verified'), (5, interval '10 minutes', 'verified'), (6, interval '10 minutes', 'pending'),
             (7, interval '10 minutes', 'verified')) v(n, ago, st);
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select ('d9200000-0000-0000-0000-0000000000' || n)::uuid, 'd9000000-0000-0000-0000-000000000001', 'd9100000-0000-0000-0000-000000000001',
  now() - make_interval(days => n - 7), ((now() - make_interval(days => n - 7)) at time zone 'America/New_York')::date, 'verified', 0.9
from generate_series(11, 19) n;

create function pg_temp.act(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true)
$$;
create function pg_temp.fails(p_sql text, p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'should have failed: %', p_sql;
exception when others then
  if sqlerrm not like '%' || p_message || '%' then raise exception 'expected %, got % from %', p_message, sqlerrm, p_sql; end if;
end;
$$;
create function pg_temp.checkin(n int) returns uuid language sql immutable as $$
  select ('d9200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.photo(n int) returns uuid language sql immutable as $$
  select ('d9300000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;

-- The photo button -------------------------------------------------------------------------
do $$
declare o record; r record;
begin
  perform pg_temp.act('d9000000-0000-0000-0000-000000000001');
  assert not exists (select 1 from public.photo_options(array[pg_temp.checkin(1)])), 'options while photos are off';
  update public.app_flags set enabled = true where key = 'photos_enabled';
  perform pg_temp.act('d9000000-0000-0000-0000-000000000003');
  assert not exists (select 1 from public.photo_options(array[pg_temp.checkin(7)])), 'a minor is offered photos';
  perform pg_temp.act('d9000000-0000-0000-0000-000000000001');
  assert not exists (select 1 from public.photo_options(array[pg_temp.checkin(7)])), 'someone else''s check-in';

  select * into o from public.photo_options(array[pg_temp.checkin(1)]);
  assert o.court_camera and o.court_library and o.me_camera and o.me_library and o.gallery and not o.venue_forbids, 'fresh check-in';
  select * into o from public.photo_options(array[pg_temp.checkin(2)]);
  assert not o.court_camera and o.court_library and o.me_camera and not o.gallery, 'after 3 hours';
  select * into o from public.photo_options(array[pg_temp.checkin(3)]);
  assert not o.court_camera and not o.me_camera and o.court_library and o.me_library, 'after 6 hours';
  assert not exists (select 1 from public.photo_options(array[pg_temp.checkin(4)])), 'after 48 hours';
  select * into o from public.photo_options(array[pg_temp.checkin(5)]);
  assert o.venue_forbids and not (o.court_camera or o.court_library or o.me_camera or o.me_library or o.gallery), 'venue rule';
  select * into o from public.photo_options(array[pg_temp.checkin(6)]);
  assert o.court_camera and not o.gallery, 'a pending check-in offers the gallery';

  -- A slot is taken by a photo, and freed by a failed upload or the owner deleting it.
  select * into r from public.start_photo(pg_temp.checkin(1), 'court', 'camera', true, true);
  assert (select court_camera from public.photo_options(array[pg_temp.checkin(1)])), 'an unfinished upload blocks the slot';
  select * into r from public.start_photo(pg_temp.checkin(1), 'court', 'camera', true, true);
  assert (select count(*) from public.checkin_photos where checkin_id = pg_temp.checkin(1)) = 1, 'retry left two rows';
  update public.checkin_photos set state = 'ready' where id = r.photo_id;
  assert not (select court_camera or court_library or gallery from public.photo_options(array[pg_temp.checkin(1)])), 'slot not taken';
  perform pg_temp.fails(format('select public.start_photo(%L, ''court'', ''camera'')', pg_temp.checkin(1)), 'already_has_photo');
  perform public.delete_photo(r.photo_id);
  assert (select court_camera from public.photo_options(array[pg_temp.checkin(1)])), 'a deleted photo blocks the slot';
  perform public.start_photo(pg_temp.checkin(1), 'court', 'camera', true, true);
  assert (select count(*) from public.storage_sweep where name like '%' || r.photo_id || '%') >= 2, 'replaced files not queued';
end $$;

-- Screening ----------------------------------------------------------------------------------
insert into public.checkin_photos (id, user_id, checkin_id, kind, source, gallery_opt_in)
select pg_temp.photo(n), 'd9000000-0000-0000-0000-000000000001', pg_temp.checkin(n),
  case when n = 14 then 'me' else 'court' end::public.photo_kind, 'camera', n <> 14
from generate_series(11, 18) n;
update public.checkin_photos p set created_at = k.checked_in_at + interval '5 minutes'
  from public.checkins k where k.id = p.checkin_id and p.id >= pg_temp.photo(11) and p.id <= pg_temp.photo(18);
insert into storage.objects (bucket_id, name) select 'court-photos', full_path from public.checkin_photos
  where id >= pg_temp.photo(11) and id <= pg_temp.photo(18);

create function pg_temp.screen(p_adult text, p_racy text, p_faces int) returns jsonb language sql as $$
  select jsonb_build_object('adult', p_adult, 'spoof', 'VERY_UNLIKELY', 'medical', 'UNLIKELY', 'violence', 'VERY_UNLIKELY',
    'racy', p_racy, 'face_count', p_faces, 'boundingPoly', 'never stored') $$;
create function pg_temp.process(n int, p_screen jsonb) returns text language plpgsql as $$
declare b record; f record;
begin
  select * into b from public.photo_process_begin(pg_temp.photo(n), 'd9000000-0000-0000-0000-000000000001', 200);
  assert b.go, 'photo ' || n || ' did not start';
  select * into f from public.photo_process_finish(pg_temp.photo(n), 'd9000000-0000-0000-0000-000000000001', 1600, 1200, 400000, p_screen);
  return f.state || ' ' || f.gallery_state || ' ' || f.note;
end;
$$;

do $$
declare b record; f record; ana uuid := 'd9000000-0000-0000-0000-000000000001'; fred uuid := 'd9000000-0000-0000-0000-000000000002';
begin
  perform pg_temp.fails(format('select public.photo_process_begin(%L, %L, 200)', pg_temp.photo(11), fred), 'no_photo');
  delete from storage.objects where name like '%' || pg_temp.photo(18) || '%';
  perform pg_temp.fails(format('select public.photo_process_begin(%L, %L, 200)', pg_temp.photo(18), ana), 'file_missing');
  assert (select state from public.checkin_photos where id = pg_temp.photo(18)) = 'uploading', 'missing file moved the photo on';

  -- Once per upload; undo allows another try; the daily cap stops screening, not the photo.
  select * into b from public.photo_process_begin(pg_temp.photo(11), ana, 200);
  assert b.go and b.may_screen and b.full_path = ana || '/' || pg_temp.photo(11) || '-full.jpg', 'begin';
  select * into b from public.photo_process_begin(pg_temp.photo(11), ana, 200);
  assert not b.go and b.state = 'screening', 'screened twice';
  perform public.photo_process_undo(pg_temp.photo(11));
  select * into b from public.photo_process_begin(pg_temp.photo(11), ana, 0);
  assert b.go and not b.may_screen, 'cap ignored';
  perform public.photo_process_undo(pg_temp.photo(11));

  assert pg_temp.process(11, pg_temp.screen('VERY_UNLIKELY', 'UNLIKELY', 0)) = 'ready queued ok', 'clean court photo';
  assert (select screen - 'face_count' ?| array['boundingPoly'] from public.checkin_photos where id = pg_temp.photo(11)) is false, 'extra keys stored';
  assert (select count(*) from public.review_queue where photo_id = pg_temp.photo(11) and kind = 'photo_gallery' and status = 'open') = 1, 'gallery item';
  assert pg_temp.process(12, pg_temp.screen('VERY_UNLIKELY', 'UNLIKELY', 2)) = 'ready none face_found', 'face in a court photo';
  assert not (select gallery_opt_in from public.checkin_photos where id = pg_temp.photo(12)), 'opt-in kept with a face';
  assert pg_temp.process(13, pg_temp.screen('VERY_UNLIKELY', 'POSSIBLE', 0)) = 'held none held_for_review', 'possible racy';
  assert pg_temp.process(14, pg_temp.screen('VERY_UNLIKELY', 'UNLIKELY', 1)) = 'ready none ok', 'me photo with a face';
  assert pg_temp.process(15, null) = 'held none held_for_review', 'not screened';
  assert pg_temp.process(16, pg_temp.screen('UNKNOWN', 'UNLIKELY', 0)) = 'held none held_for_review', 'unknown is not clean';
  assert (select payload ->> 'reason' from public.review_queue where photo_id = pg_temp.photo(15)) = 'not_screened'
    and (select payload ->> 'reason' from public.review_queue where photo_id = pg_temp.photo(16)) = 'flagged', 'held reasons';

  -- Held by the sweeper meanwhile: stays held, but its files are now known to be clean.
  perform public.photo_process_begin(pg_temp.photo(17), ana, 200);
  update public.checkin_photos set state = 'held' where id = pg_temp.photo(17);
  select * into f from public.photo_process_finish(pg_temp.photo(17), ana, 1600, 1200, 1000, pg_temp.screen('UNLIKELY', 'UNLIKELY', 0));
  assert f.state = 'held' and (select width from public.checkin_photos where id = pg_temp.photo(17)) = 1600, 'late finish moved a held photo';

  -- Deleted meanwhile: the files written late are queued again. A bad file frees the slot.
  insert into storage.objects (bucket_id, name) values ('court-photos', ana || '/' || pg_temp.photo(18) || '-full.jpg');
  perform public.photo_process_begin(pg_temp.photo(18), ana, 200);
  perform pg_temp.act(ana::text);
  perform public.delete_photo(pg_temp.photo(18));
  delete from public.storage_sweep;
  select * into f from public.photo_process_finish(pg_temp.photo(18), ana, 1600, 1200, 1000, pg_temp.screen('UNLIKELY', 'UNLIKELY', 0));
  assert f.state = 'removed' and (select count(*) from public.storage_sweep) = 2, 'late files of a deleted photo stay';
  delete from public.checkin_photos where id = pg_temp.photo(18);
  insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state) values (pg_temp.photo(18), ana, pg_temp.checkin(18), 'court', 'camera', 'screening');
  perform public.photo_process_reject(pg_temp.photo(18));
  assert not exists (select 1 from public.checkin_photos where id = pg_temp.photo(18)), 'rejected file kept';
  perform public.photo_process_reject(pg_temp.photo(11));
  assert exists (select 1 from public.checkin_photos where id = pg_temp.photo(11)), 'reject touched a finished photo';
end $$;

-- Moderation ---------------------------------------------------------------------------------
do $$
declare ana uuid := 'd9000000-0000-0000-0000-000000000001'; dee text := 'd9000000-0000-0000-0000-00000000000d'; m record; g uuid;
begin
  perform pg_temp.act(ana::text);
  perform pg_temp.fails('select * from public.mod_photos()', 'moderators only');
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''release'')', pg_temp.photo(13)), 'moderators only');

  perform pg_temp.act(dee);
  select * into m from public.mod_photos() where photo_id = pg_temp.photo(13);
  assert m.held and m.held_reason = 'flagged' and m.processed and m.username = 'ana_p' and m.screen ->> 'racy' = 'POSSIBLE'
    and not m.gallery_waiting and m.removed_before = 0, 'queue row';
  assert (select gallery_waiting and not held from public.mod_photos() where photo_id = pg_temp.photo(11)), 'gallery row';
  assert not exists (select 1 from public.mod_photos() where photo_id = pg_temp.photo(14)), 'a clean photo is in the queue';

  -- Gallery: approve, reject; friends are not affected.
  perform public.mod_photo_decide(pg_temp.photo(11), 'approve_gallery');
  assert (select approved_by::text = dee and width = 1600 from public.court_gallery where photo_id = pg_temp.photo(11))
    and (select gallery_state from public.checkin_photos where id = pg_temp.photo(11)) = 'approved', 'approve';
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''approve_gallery'')', pg_temp.photo(11)), 'not waiting');
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''approve_gallery'')', pg_temp.photo(14)), 'not waiting');
  -- S9: a suspended owner's gallery photo is not eligible.
  select id into g from public.court_gallery where photo_id = pg_temp.photo(11);
  assert public.gallery_entry_eligible((select x from public.court_gallery x where x.id = g)), 'approved photo not eligible';
  update public.profiles set suspended_at = now() where id = ana;
  assert not public.gallery_entry_eligible((select x from public.court_gallery x where x.id = g)), 'suspended owner in the gallery';
  update public.profiles set suspended_at = null where id = ana;

  -- Release: ready again, and an opted-in photo with no face moves on to the gallery queue.
  perform public.mod_photo_decide(pg_temp.photo(13), 'release');
  assert (select state = 'ready' and gallery_state = 'queued' from public.checkin_photos where id = pg_temp.photo(13)), 'release';
  assert (select gallery_waiting and not held from public.mod_photos() where photo_id = pg_temp.photo(13)), 'released photo queue';
  perform public.mod_photo_decide(pg_temp.photo(13), 'reject_gallery');
  assert (select state = 'ready' and gallery_state = 'rejected' from public.checkin_photos where id = pg_temp.photo(13)), 'reject';
  perform public.mod_photo_decide(pg_temp.photo(15), 'release');
  assert (select state = 'ready' and gallery_state = 'none' from public.checkin_photos where id = pg_temp.photo(15)), 'unscreened photo in the gallery queue';

  -- A photo whose files were never processed cannot be shown, only discarded.
  update public.checkin_photos set width = null where id = pg_temp.photo(17);
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''release'')', pg_temp.photo(17)), 'not_processed');
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''discard'')', pg_temp.photo(16)), 'unprocessed');
  insert into public.review_queue (kind, photo_id) values ('photo_held', pg_temp.photo(17));
  perform public.mod_photo_decide(pg_temp.photo(17), 'discard');
  assert not exists (select 1 from public.checkin_photos where id = pg_temp.photo(17))
    and not exists (select 1 from public.photo_evidence where photo_id = pg_temp.photo(17)), 'discard';
end $$;

-- Reports: a friend's hides at once; a new account's gallery report waits for a second one.
do $$
declare ana uuid := 'd9000000-0000-0000-0000-000000000001'; dee text := 'd9000000-0000-0000-0000-00000000000d'; g uuid; n int;
begin
  update public.app_flags set enabled = true where key = 'gallery_enabled';
  select id into g from public.court_gallery where photo_id = pg_temp.photo(11);
  update public.court_gallery set copied_at = now(), release_at = now() - interval '1 minute' where id = g;
  assert public.gallery_entry_visible((select x from public.court_gallery x where x.id = g)), 'fixture not in the gallery';
  perform pg_temp.act('d9000000-0000-0000-0000-00000000000e');
  perform public.report_content('photo', g, 'privacy');
  assert (select state from public.checkin_photos where id = pg_temp.photo(11)) = 'ready', 'a new account blanked a gallery photo';
  perform pg_temp.act(dee);
  assert (select report_reasons = array['privacy'] and not held from public.mod_photos() where photo_id = pg_temp.photo(11)), 'reported photo not in the queue';
  perform pg_temp.act('d9000000-0000-0000-0000-000000000003');
  perform public.report_content('photo', g, 'privacy');
  assert (select state from public.checkin_photos where id = pg_temp.photo(11)) = 'held', 'two reports did not hide it';
  perform pg_temp.act('d9000000-0000-0000-0000-000000000002');
  perform public.report_content('photo', pg_temp.photo(14), 'child_safety');
  assert (select state from public.checkin_photos where id = pg_temp.photo(14)) = 'held', 'a friend''s report did not hide it';

  perform pg_temp.act(dee);
  assert (select photo_id from public.mod_photos() limit 1) = pg_temp.photo(14), 'child safety is not first';
  perform public.mod_photo_decide(pg_temp.photo(11), 'release');
  assert (select state from public.checkin_photos where id = pg_temp.photo(11)) = 'ready'
    and not exists (select 1 from public.content_reports where target_id = pg_temp.photo(11) and status = 'open')
    and public.gallery_entry_visible((select x from public.court_gallery x where x.id = g)), 'release after reports';

  -- Emails: held photos that no report covers, and gallery photos once one of those is due.
  update public.review_queue set alerted_at = null;
  assert public.photo_alert_due(), 'a held photo is not due an email';
  select count(*) into n from public.claim_photo_alerts();
  assert n = 1, 'claimed ' || n;  -- photo 16; 14 is covered by its report
  assert not public.photo_alert_due() and not exists (select 1 from public.claim_photo_alerts()), 'emailed twice';
  perform public.release_photo_alerts(array(select id from public.review_queue where photo_id = pg_temp.photo(16)));
  assert public.photo_alert_due(), 'a failed send is not retried';
  update public.review_queue set alerted_at = now();
  update public.checkin_photos set gallery_state = 'queued' where id = pg_temp.photo(12);
  insert into public.review_queue (kind, photo_id) values ('photo_gallery', pg_temp.photo(12));
  assert not public.photo_alert_due(), 'a gallery photo is emailed at once';
  update public.review_queue set created_at = now() - interval '13 hours' where photo_id = pg_temp.photo(12);
  assert public.photo_alert_due(), 'a gallery photo is never emailed';
end $$;

-- Removal: reports actioned, queue closed, the second one suspends; the hold keeps everything.
do $$
declare ana uuid := 'd9000000-0000-0000-0000-000000000001'; dee text := 'd9000000-0000-0000-0000-00000000000d';
begin
  perform pg_temp.act(dee);
  perform public.mod_photo_decide(pg_temp.photo(14), 'remove', 'shows a child');
  assert (select state = 'removed' and removed_reason = 'moderation' from public.checkin_photos where id = pg_temp.photo(14))
    and (select status from public.content_reports where target_id = pg_temp.photo(14)) = 'actioned'
    and not exists (select 1 from public.mod_photos() where photo_id = pg_temp.photo(14)), 'remove';
  assert (select suspended_at from public.profiles where id = ana) is null, 'suspended after one removal';
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''release'')', pg_temp.photo(14)), 'already removed');
  assert (select removed_before from public.mod_photos() where photo_id = pg_temp.photo(16)) = 1, 'earlier removals not shown';
  perform public.mod_photo_decide(pg_temp.photo(16), 'remove');
  assert (select suspended_at from public.profiles where id = ana) is not null
    and not exists (select 1 from public.follows where followee_id = ana), 'second removal does not suspend';
  perform public.mod_photo_decide(pg_temp.photo(12), 'remove_and_hold', 'cybertip');
  assert public.user_on_hold(ana), 'no legal hold';
  assert (select array_agg(action order by id) from public.moderation_actions where target_user_id = ana)
    = array['photo_approve', 'photo_release', 'photo_reject', 'photo_release', 'photo_discard', 'photo_release', 'remove_content',
            'remove_content', 'suspend', 'remove_content', 'suspend', 'hold_account'], 'decisions not logged';

  -- 90 days on, a removed photo goes for good, unless its owner is on a legal hold.
  update public.moderation_removals set removed_at = now() - interval '91 days' where target_kind = 'photo';
  update public.checkin_photos set removed_at = now() - interval '91 days' where state = 'removed';
  perform public.photo_housekeeping();
  assert exists (select 1 from public.checkin_photos where id = pg_temp.photo(14)), 'a legal hold did not keep a removed photo';
  delete from public.legal_holds where user_id = ana;
  delete from public.storage_sweep;
  perform public.photo_housekeeping();
  assert not exists (select 1 from public.checkin_photos where id = pg_temp.photo(14))
    and not exists (select 1 from public.photo_evidence where photo_id = pg_temp.photo(14))
    and exists (select 1 from public.photo_sweep_due('court-photos') x where x like '%' || pg_temp.photo(14) || '-full.jpg'), 'removed photo kept past 90 days';
end $$;

-- An owner-deleted photo that was held: the moderator's release lets its files go.
do $$
declare ana uuid := 'd9000000-0000-0000-0000-000000000001'; dee text := 'd9000000-0000-0000-0000-00000000000d';
begin
  insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state, width) values (pg_temp.photo(19), ana, pg_temp.checkin(19), 'court', 'camera', 'held', 800);
  insert into public.review_queue (kind, photo_id) values ('photo_held', pg_temp.photo(19));
  perform pg_temp.act(ana::text);
  perform public.delete_photo(pg_temp.photo(19));
  perform pg_temp.act(dee);
  assert (select deleted_by_owner from public.mod_photos() where photo_id = pg_temp.photo(19)), 'deleted held photo not in the queue';
  perform public.mod_photo_decide(pg_temp.photo(19), 'release');
  assert (select state from public.checkin_photos where id = pg_temp.photo(19)) = 'removed'
    and exists (select 1 from public.photo_sweep_due('court-photos') x where x like '%' || pg_temp.photo(19) || '-full.jpg'), 'files of a released deleted photo stay';
end $$;

rollback;
\echo photo_process_test: all assertions passed
