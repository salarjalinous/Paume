-- photo-sweeper's database side (20270101000000_photo_sweeper.sql, docs/specs/photos.md):
-- queued files are due unless they are evidence, may become evidence, or belong to an account on
-- a legal hold; abandoned uploads go; stuck screening is held for a person, never shown; the
-- Edge Function is called only when there is work. Deno tests cover the function itself.
\set ON_ERROR_STOP on
begin;

-- ana posts; hana is on a legal hold; mod moderates.
insert into auth.users (id) values
  ('c8000000-0000-0000-0000-000000000001'), ('c8000000-0000-0000-0000-000000000002'), ('c8000000-0000-0000-0000-00000000000d');
insert into public.moderators (user_id) values ('c8000000-0000-0000-0000-00000000000d');
insert into public.legal_holds (user_id, reason, created_by, keep_until)
  values ('c8000000-0000-0000-0000-000000000002', 'test', 'c8000000-0000-0000-0000-00000000000d', now() + interval '1 year');
insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license) values
  ('c8100000-0000-0000-0000-000000000001', 'Park', 'SRID=4326;POINT(-73.95 40.72)', 'permit', 'open', 'approved', 't', 'sw1', 'test');
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score)
select ('c8200000-0000-0000-0000-00000000000' || n)::uuid,
  case when n = 6 then 'c8000000-0000-0000-0000-000000000002' else 'c8000000-0000-0000-0000-000000000001' end::uuid,
  'c8100000-0000-0000-0000-000000000001', now() - make_interval(days => n + 3),
  ((now() - make_interval(days => n + 3)) at time zone 'America/New_York')::date, 'verified', 0.9
from generate_series(1, 7) n;
-- 1 fresh upload, 2 abandoned upload, 3 fresh screening, 4 stuck screening, 5 ready,
-- 6 abandoned upload of the held account, 7 ready.
insert into public.checkin_photos (id, user_id, checkin_id, kind, source, state, share_friends, created_at)
select ('c8300000-0000-0000-0000-00000000000' || v.n)::uuid, k.user_id, k.id, 'court', 'camera', v.state::public.photo_state, false, now() - v.age
from (values (1, 'uploading', interval '50 minutes'), (2, 'uploading', interval '61 minutes'), (3, 'screening', interval '20 minutes'),
             (4, 'screening', interval '26 minutes'), (5, 'ready', interval '4 days'), (6, 'uploading', interval '2 hours'),
             (7, 'ready', interval '4 days')) v(n, state, age)
join public.checkins k on k.id = ('c8200000-0000-0000-0000-00000000000' || v.n)::uuid;
create temp table paths as select right(id::text, 1)::int as n, full_path, thumb_path from public.checkin_photos;

do $$
declare p5 record; p7 record; h record;
begin
  -- Housekeeping. Running it twice changes nothing more.
  perform public.photo_housekeeping();
  perform public.photo_housekeeping();
  assert (select array_agg(right(id::text, 1) || ' ' || state order by id) from public.checkin_photos)
    = array['1 uploading', '3 screening', '4 held', '5 ready', '6 uploading', '7 ready'], 'housekeeping states';
  assert (select count(*) from public.review_queue where photo_id = 'c8300000-0000-0000-0000-000000000004'
            and kind = 'photo_held' and status = 'open' and payload ->> 'reason' = 'screening_stalled') = 1, 'stuck photo not queued once for review';
  -- The abandoned upload's four possible files are due.
  assert (select count(*) from public.photo_sweep_due('court-photos')) = 4
    and (select bool_and(x like 'c8000000-0000-0000-0000-000000000001/c8300000-0000-0000-0000-000000000002-%')
         from public.photo_sweep_due('court-photos') x), 'abandoned upload files not due';
  assert not exists (select 1 from public.photo_sweep_due('court-gallery')), 'buckets mixed up';
  assert (select count(*) from public.photo_sweep_due('court-photos', 1)) = 1, 'limit ignored';
  assert public.photo_sweep_done('court-gallery', array(select public.photo_sweep_due('court-photos'))) = 0, 'done crossed buckets';
  assert public.photo_sweep_done('court-photos', array(select public.photo_sweep_due('court-photos'))) = 4, 'done count';
  assert not exists (select 1 from public.storage_sweep), 'queue not empty';

  -- Kept: a photo that could still become evidence, evidence itself, an account on hold.
  select * into p5 from paths where n = 5;
  select * into p7 from paths where n = 7;
  select * into h from paths where n = 6;
  insert into public.storage_sweep (bucket_id, name) values
    ('court-photos', p5.full_path), ('court-photos', p7.full_path), ('court-photos', h.full_path), ('court-gallery', 'x/y-full.jpg');
  insert into public.content_reports (reporter_id, target_kind, target_id, reason)
    values ('c8000000-0000-0000-0000-00000000000d', 'photo', 'c8300000-0000-0000-0000-000000000005', 'other');
  insert into public.photo_evidence (photo_id, former_user_id, kind, source, state_at_hold, hold_reasons, uploaded_at, full_path, thumb_path)
    values (gen_random_uuid(), 'c8000000-0000-0000-0000-000000000001', 'court', 'camera', 'held', array['held'], now(), p7.full_path, p7.thumb_path);
  assert not exists (select 1 from public.photo_sweep_due('court-photos')), 'a kept file is due for deletion';
  assert (select array_agg(x) from public.photo_sweep_due('court-gallery') x) = array['x/y-full.jpg'], 'gallery file not due';
  -- Each becomes due by itself once its reason ends.
  update public.content_reports set status = 'dismissed' where target_id = 'c8300000-0000-0000-0000-000000000005';
  assert (select array_agg(x) from public.photo_sweep_due('court-photos') x) = array[p5.full_path], 'closed report still keeps the file';
  delete from public.photo_evidence where full_path = p7.full_path;
  assert p7.full_path in (select public.photo_sweep_due('court-photos')), 'purged evidence never deleted';
  update public.legal_holds set keep_until = now() - interval '1 minute';
  assert h.full_path in (select public.photo_sweep_due('court-photos')), 'files stay after a legal hold ends';
  assert public.photo_path_owner('not-a-uuid/x.jpg') is null, 'odd path';
end $$;

-- The cron request: null without Vault and pg_net, then one call only when there is work.
do $$ begin
  assert public.request_photo_sweep() is null, 'sweep requested without pg_net';
end $$;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create schema net;
create table net.calls (url text, body jsonb, headers jsonb, timeout_milliseconds integer);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
                              headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language sql as $f$
  insert into net.calls values (url, body, headers, timeout_milliseconds);
  select 42::bigint;
$f$;
do $$ begin
  assert public.request_photo_sweep() is null, 'sweep requested without secrets';
  insert into vault.decrypted_secrets values ('project_url', 'https://abc.supabase.co'), ('push_cron_secret', repeat('ab', 32));
  assert public.request_photo_sweep() = 42, 'no request while files are due';
  assert (select count(*) = 1 and bool_and(url = 'https://abc.supabase.co/functions/v1/photo-sweeper'
            and headers ->> 'x-cron-secret' = repeat('ab', 32) and not headers ? 'authorization') from net.calls), 'wrong request';
  delete from public.storage_sweep;
  assert public.request_photo_sweep() is null and (select count(*) from net.calls) = 1, 'an idle run called the function';
end $$;

\echo 'photo_sweeper_test: all assertions passed'
rollback;
