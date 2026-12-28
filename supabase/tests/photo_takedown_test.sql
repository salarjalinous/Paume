-- A takedown that reaches links already made (20270102010000_photo_takedown.sql and the review
-- fixes in 20270102000000_photo_process.sql): originals move to court-evidence before they are
-- deleted from court-photos and only moderators read them there; friends copies are never kept;
-- a file changed after screening is never copied; the daily limit counts what was sent; evidence
-- of a deleted account is listed, emailed once and decided. Deno tests cover photo-sweeper.
\set ON_ERROR_STOP on
begin;

-- ana posts, fred is her friend, hal is on a legal hold, dee moderates.
insert into auth.users (id) values
  ('da000000-0000-0000-0000-000000000001'), ('da000000-0000-0000-0000-000000000002'),
  ('da000000-0000-0000-0000-000000000003'), ('da000000-0000-0000-0000-00000000000d');
update public.profiles p set username = 'tk_' || right(p.id::text, 1), age_band = '18_plus', terms_accepted_at = now(),
    terms_version = public.current_terms_version(), created_at = now() - interval '30 days'
  where p.id::text like 'da000000-%';
insert into public.moderators (user_id) values ('da000000-0000-0000-0000-00000000000d');
insert into public.follows (follower_id, followee_id, status, accepted_at) values
  ('da000000-0000-0000-0000-000000000002', 'da000000-0000-0000-0000-000000000001', 'accepted', now());
insert into public.legal_holds (user_id, reason, created_by, keep_until)
  values ('da000000-0000-0000-0000-000000000003', 'test', 'da000000-0000-0000-0000-00000000000d', now() + interval '1 year');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('da100000-0000-0000-0000-000000000001', 'Takedown Park', 'SRID=4326;POINT(-73.95 40.72)', 'permit', 'open', 'approved', 't', 'td1', 'test');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select ('da200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  case when n = 9 then 'da000000-0000-0000-0000-000000000003' else 'da000000-0000-0000-0000-000000000001' end::uuid,
  'da100000-0000-0000-0000-000000000001', now() - make_interval(days => n + 3),
  ((now() - make_interval(days => n + 3)) at time zone 'America/New_York')::date, 'verified', 0.9
from generate_series(1, 9) n;

create function pg_temp.act(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user)::text, true) $$;
create function pg_temp.fails(p_sql text, p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'should have failed: %', p_sql;
exception when others then
  if sqlerrm not like '%' || p_message || '%' then raise exception 'expected %, got % from %', p_message, sqlerrm, p_sql; end if;
end;
$$;
create function pg_temp.photo(n int) returns uuid language sql immutable as $$
  select ('da300000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.row_of(n int) returns public.checkin_photos language sql stable as $$
  select p from public.checkin_photos p where p.id = pg_temp.photo(n) $$;
-- What photo-sweeper's upload leaves: the same size, in court-evidence.
create function pg_temp.keep(p_name text, p_size int default 1000) returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata) values ('court-evidence', p_name, jsonb_build_object('size', p_size)) $$;

insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state, created_at)
select pg_temp.photo(n), k.user_id, k.id, 'court', 'camera', 'screening', k.checked_in_at + interval '5 minutes'
from generate_series(1, 9) n join public.checkins k on k.id = ('da200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
insert into storage.objects (bucket_id, name, metadata)
select 'court-photos', x.name, jsonb_build_object('eTag', '"v1"', 'size', 1000)
from public.checkin_photos p, unnest(array[p.full_path, p.thumb_path]) x(name) where p.id::text like 'da300000-%';
do $$ begin
  for n in 1..9 loop
    perform public.photo_process_finish(pg_temp.photo(n), (pg_temp.row_of(n)).user_id, 800, 600, 1000,
      '{"adult":"UNLIKELY","spoof":"UNLIKELY","medical":"UNLIKELY","violence":"UNLIKELY","racy":"UNLIKELY","face_count":0}');
  end loop;
end $$;

-- The files that were screened are the files that are shown ------------------------------------
do $$
declare w timestamptz := (date_trunc('day', now() at time zone 'America/New_York') - interval '23 hours') at time zone 'America/New_York';
begin
  assert (select bool_and(state = 'ready' and file_tag = '"v1" "v1"') from public.checkin_photos where id::text like 'da300000-%'), 'files not tagged';
  assert exists (select 1 from public.photo_releases_due_at(w) where photo_id = pg_temp.photo(8)), 'fixture not due';
  update storage.objects set metadata = metadata || '{"eTag": "\"v2\""}' where name = (pg_temp.row_of(8)).thumb_path;
  assert not exists (select 1 from public.photo_releases_due_at(w) where photo_id = pg_temp.photo(8)), 'a changed file is due for friends';
  assert not public.mark_photo_released(pg_temp.photo(8)), 'a changed file was released';
  -- Looked for in new photos only: a file can be replaced for hours after the upload, not weeks.
  update public.checkin_photos set created_at = now() - interval '1 day' where id = pg_temp.photo(8);
  perform public.hold_changed_photos();
  perform public.hold_changed_photos();
  assert (select state from public.checkin_photos where id = pg_temp.photo(8)) = 'held'
    and (select count(*) from public.review_queue where photo_id = pg_temp.photo(8) and payload ->> 'reason' = 'file_changed') = 1, 'a changed file was not held';
  assert (select count(*) from public.checkin_photos where state = 'held') = 1, 'an unchanged photo was held';
  perform pg_temp.act('da000000-0000-0000-0000-00000000000d');
  perform pg_temp.fails(format('select public.mod_photo_decide(%L, ''release'')', pg_temp.photo(8)), 'file_changed');
end $$;

-- Friends copies go as soon as the photo is held or unshared, and are never kept -----------------
do $$
declare p public.checkin_photos;
begin
  update public.checkin_photos set released_at = now() where id in (pg_temp.photo(1), pg_temp.photo(2), pg_temp.photo(9));
  delete from public.storage_sweep;
  update public.checkin_photos set state = 'held' where id = pg_temp.photo(1);
  update public.checkin_photos set share_friends = false where id = pg_temp.photo(2);
  update public.checkin_photos set state = 'held' where id = pg_temp.photo(9);
  assert (select bool_and(released_at is null) from public.checkin_photos where id in (pg_temp.photo(1), pg_temp.photo(2), pg_temp.photo(9))), 'still released';
  -- 9 belongs to an account on a legal hold: the copies go all the same, the originals stay.
  assert (select count(*) from public.photo_sweep_due('court-photos')) = 6, 'friends copies not due for deletion';
  p := pg_temp.row_of(9);
  insert into public.storage_sweep (bucket_id, name) values ('court-photos', p.full_path);
  assert not exists (select 1 from public.photo_sweep_due('court-photos') x where x = p.full_path), 'original of a held account due';
  update public.checkin_photos set state = 'ready' where id = pg_temp.photo(1);
  update public.checkin_photos set share_friends = true where id = pg_temp.photo(2);
  delete from public.storage_sweep;
end $$;

-- A removed photo moves, then its old files go ---------------------------------------------------
do $$
declare p public.checkin_photos; dee text := 'da000000-0000-0000-0000-00000000000d';
begin
  assert not exists (select 1 from public.photo_vault_due()), 'a photo nobody removed is due';
  perform pg_temp.act(dee);
  perform public.mod_photo_decide(pg_temp.photo(3), 'remove', 'test');
  p := pg_temp.row_of(3);
  assert (select v.full_path = p.full_path and v.thumb_path = p.thumb_path from public.photo_vault_due() v where v.photo_id = p.id), 'removed photo not due';
  assert not public.photo_file_kept('court-photos', p.friends_full_path) and public.photo_file_kept('court-photos', p.full_path), 'kept files before the move';

  -- Refused until both files are there, whole.
  perform pg_temp.fails(format('select public.mark_photo_vaulted(%L)', p.id), 'evidence_missing');
  perform pg_temp.keep(p.full_path);
  perform pg_temp.keep(p.thumb_path, 12);
  perform pg_temp.fails(format('select public.mark_photo_vaulted(%L)', p.id), 'evidence_missing');
  assert not exists (select 1 from public.photo_sweep_due('court-photos') x where x = p.full_path), 'original due before the move';
  update storage.objects set metadata = '{"size": 1000}' where bucket_id = 'court-evidence';
  assert public.mark_photo_vaulted(p.id) and public.mark_photo_vaulted(p.id), 'move not recorded';
  assert not exists (select 1 from public.photo_vault_due()), 'moved photo still due';
  assert (select count(*) from public.photo_sweep_due('court-photos') x where x in (p.full_path, p.thumb_path)) = 2, 'old files not due after the move';
  -- The evidence itself stays, even if something queues it.
  insert into public.storage_sweep (bucket_id, name) values ('court-evidence', p.full_path);
  assert not exists (select 1 from public.photo_sweep_due('court-evidence')), 'evidence due for deletion';
  assert not public.mark_photo_vaulted(pg_temp.photo(4)), 'moved a photo nobody removed';
end $$;

-- A file put back at an old path goes again; the files of photos that are there stay ---------------
do $$
declare p3 public.checkin_photos := pg_temp.row_of(3); p4 public.checkin_photos := pg_temp.row_of(4);
begin
  delete from public.storage_sweep;
  delete from storage.objects where bucket_id = 'court-photos' and name in (p3.full_path, p3.thumb_path);
  perform public.sweep_stray_files();
  assert not exists (select 1 from public.storage_sweep), 'a photo in use was queued';
  -- 3 was taken down and moved; 4 is deleted by its owner. Both had an upload link.
  insert into storage.objects (bucket_id, name) values ('court-photos', p3.full_path);
  perform pg_temp.act(p4.user_id::text);
  perform public.delete_photo(p4.id);
  delete from public.storage_sweep;
  insert into storage.objects (bucket_id, name) values ('court-photos', p3.user_id || '/' || gen_random_uuid() || '-full.jpg');
  perform public.sweep_stray_files();
  assert (select count(*) from public.photo_sweep_due('court-photos')) = 4, 'files put back stay';
  -- Evidence that has not moved yet is queued but kept.
  update public.checkin_photos set state = 'removed', removed_at = now(), removed_reason = 'owner' where id = pg_temp.photo(8);
  perform public.sweep_stray_files();
  assert not exists (select 1 from public.photo_sweep_due('court-photos') x where x = (pg_temp.row_of(8)).full_path), 'evidence deleted as a stray file';
  update public.checkin_photos set state = 'held', removed_at = null, removed_reason = null where id = pg_temp.photo(8);
  -- A late report on the removed photo opens it where it is now.
  insert into public.content_reports (reporter_id, target_kind, target_id, reason) values (p3.user_id, 'photo', p3.id, 'other');
  perform pg_temp.act('da000000-0000-0000-0000-00000000000d');
  assert (select bucket = 'court-evidence' from public.mod_photos() where photo_id = p3.id)
    and (select bucket = 'court-photos' from public.mod_photos() where photo_id = pg_temp.photo(8)), 'wrong bucket';
  delete from public.content_reports where target_id = p3.id;
  delete from public.storage_sweep;
end $$;

-- Only a moderator reads court-evidence; nobody writes there.
set local role authenticated;
do $$
declare who text;
begin
  foreach who in array array['da000000-0000-0000-0000-000000000001', 'da000000-0000-0000-0000-000000000002'] loop
    perform pg_temp.act(who);
    assert not exists (select 1 from storage.objects where bucket_id = 'court-evidence'), who || ' reads evidence';
    perform pg_temp.fails('insert into storage.objects (bucket_id, name) values (''court-evidence'', ''x'')', 'row-level security');
  end loop;
  perform pg_temp.act('da000000-0000-0000-0000-00000000000d');
  assert (select count(*) from storage.objects where bucket_id = 'court-evidence') = 2, 'a moderator cannot read evidence';
  perform pg_temp.fails('insert into storage.objects (bucket_id, name) values (''court-evidence'', ''x'')', 'row-level security');
end $$;
reset role;

-- The account goes: what moved stays moved, what did not is still to move -------------------------
do $$
declare ana uuid := 'da000000-0000-0000-0000-000000000001'; p3 public.checkin_photos := pg_temp.row_of(3); p8 public.checkin_photos := pg_temp.row_of(8);
begin
  perform pg_temp.act('da000000-0000-0000-0000-000000000002');
  delete from public.storage_sweep;
  assert (select array_agg(x order by x) from public.account_evidence_paths(ana) x) = array[p8.full_path, p8.thumb_path], 'paths delete-account keeps';
  delete from auth.users where id = ana;
  assert (select array_agg(photo_id order by photo_id) from public.photo_evidence where former_user_id = ana) = array[p3.id, p8.id], 'evidence rows';
  assert (select vaulted_at is not null from public.photo_evidence where photo_id = p3.id), 'the move was forgotten';
  assert not exists (select 1 from public.photo_sweep_due('court-evidence')), 'evidence queued by the account deletion';
  assert (select array_agg(v.photo_id) from public.photo_vault_due() v) = array[p8.id], 'unmoved evidence not due';
  perform pg_temp.keep(p8.full_path);
  perform pg_temp.keep(p8.thumb_path);
  assert public.mark_photo_vaulted(p8.id), 'evidence not moved';
end $$;

-- Moderators see it, hear about it once, and decide.
do $$
declare dee text := 'da000000-0000-0000-0000-00000000000d'; e record; p8 uuid := pg_temp.photo(8); n int;
begin
  assert public.photo_alert_due(), 'new evidence is not emailed';
  select count(*) into n from public.claim_photo_alerts() where kind = 'photo_evidence';
  assert n = 1, 'evidence emailed: ' || n;  -- 8 was held; 3 was already removed by a moderator
  assert not exists (select 1 from public.claim_photo_alerts() where kind = 'photo_evidence'), 'emailed twice';
  perform public.release_photo_alerts(array[p8::text]);
  assert (select alerted_at is null from public.photo_evidence where photo_id = p8), 'a failed send is not retried';

  perform pg_temp.fails('select * from public.mod_photo_evidence()', 'moderators only');
  perform pg_temp.act(dee);
  select * into e from public.mod_photo_evidence() where photo_id = p8;
  assert e.bucket = 'court-evidence' and e.court_name = 'Takedown Park' and e.hold_reasons @> array['held'] and e.report_reasons = '{}', 'evidence row';
  insert into public.content_reports (reporter_id, target_kind, target_id, reason) values ('da000000-0000-0000-0000-000000000002', 'photo', p8, 'child_safety');
  assert (select report_reasons = array['child_safety'] from public.mod_photo_evidence() where photo_id = p8), 'report reasons';
  perform public.mod_evidence_decide(p8, 'legal_hold');
  assert (select status from public.content_reports where target_id = p8) = 'actioned', 'the report stays open';
  perform public.mod_evidence_decide(pg_temp.photo(3), 'release');
  assert (select count(*) from public.photo_sweep_due('court-evidence')) = 2, 'released evidence files stay';
end $$;

-- The paid check's daily limit counts what was sent, whatever happened to the photo -------------
do $$
declare b record; hal uuid := 'da000000-0000-0000-0000-000000000003'; id9 uuid := pg_temp.photo(9);
begin
  update public.app_flags set enabled = true where key = 'photos_enabled';
  delete from public.photo_screens;
  for n in 1..3 loop
    update public.checkin_photos set state = 'uploading' where id = id9;
    select * into b from public.photo_process_begin(id9, hal, 2);
    assert b.go and b.may_screen = (n <= 2), 'send ' || n;
  end loop;
  assert (select count(*) from public.photo_screens) = 2, 'refused sends counted';
  update public.photo_screens set at = now() - interval '3 days';
  perform public.photo_housekeeping();
  assert not exists (select 1 from public.photo_screens), 'old rows stay';
end $$;

-- A legal hold keeps the slot: the photo that is there is not replaced --------------------------
do $$ begin
  delete from public.review_queue where photo_id = pg_temp.photo(9);
  update public.checkin_photos set state = 'removed', removed_at = now(), removed_reason = 'owner' where id = pg_temp.photo(9);
  assert not public.photo_slot_free(pg_temp.row_of(9)), 'a held account can overwrite a photo';
  update public.legal_holds set keep_until = now() - interval '1 minute';
  assert public.photo_slot_free(pg_temp.row_of(9)), 'slot not freed';
end $$;

rollback;
\echo photo_takedown_test: all assertions passed
