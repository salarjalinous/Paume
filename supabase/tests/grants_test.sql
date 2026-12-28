-- Grants guard: what the client roles (anon, authenticated) can reach at all.
-- scripts/test-db.sh grants new objects to the client roles by default, like hosted
-- Supabase, so a migration that forgets a revoke fails here.
\set ON_ERROR_STOP on
begin;

do $$
declare got text; t text;
begin
  -- court_rating_trust is an aggregate of public courts only, with the meters' minimum counts.
  -- Security definer functions a signed-out client may call: only aggregate readers of
  -- public courts, the anonymous court gallery (its reader and its storage policy check), and
  -- the preview of a hit invite link (hit_preview, docs/specs/hits.md), and court_reports (players'
  -- tips, conditions and prices, no usernames signed out; docs/specs/court-reports.md).
  -- Trigger functions are left out: Postgres refuses to call them outside a trigger.
  select coalesce(string_agg(p.proname, ',' order by p.proname), '') into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('anon', p.oid, 'execute');
  assert got = 'court_busyness,court_gallery,court_rating_trust,court_reports,court_summary,gallery_object_visible,hit_preview,venue_summary', format('anon can call security definer functions: %s', got);

  -- Security definer functions a signed-in client may call. Each acts only as auth.uid().
  -- Adding one here is a reviewed decision; check-in functions stay service role only.
  select coalesce(string_agg(p.proname, ',' order by p.proname), '') into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('authenticated', p.oid, 'execute');
  -- can_view_photo_object and photo_upload_allowed are the court-photos storage policy checks.
  -- mod_photo_evidence, mod_evidence_decide, mod_photos and mod_photo_decide check for a moderator inside.
  -- my_court_rating and rating_form return only the caller's own rating and check-ins.
  -- court_friends and friends_feed read friends' released activity through checkin_visible_to_friend.
  -- register_push_token saves the caller's own device token (docs/specs/notifications.md).
  -- checkin_surface_form, set_checkin_surface and delete_checkin act only on the caller's own
  -- check-ins; follow_requests_context returns counts about people asking to follow the caller.
  -- move_ranked_court and remove_ranked_court edit only the caller's own ranked list.
  -- post_court_tip, delete_court_tip, report_court_condition and report_court_price write only
  -- the caller's own rows from their own verified check-ins (docs/specs/court-reports.md).
  -- save_hit_log and my_hit_logs write and read only the caller's own hit log (docs/specs/hit-log.md).
  -- remove_hit_player acts only for the hit's host; report_hit files a report as the caller on a
  -- hit they host, answered or hold a live link to (legal_safety_test).
  assert got = 'accept_terms,block_user,can_view_photo_object,cancel_hit,checkin_surface_form,court_busyness,court_friends,'
    'court_gallery,court_rating_trust,court_reports,court_summary,courts_live,create_hit,delete_checkin,'
    'delete_court_tip,delete_photo,end_follow,find_user,follow_requests_context,friends_activity,friends_feed,'
    'friends_photos,gallery_object_visible,hit_preview,hit_view,invite_preview,is_moderator,join_hit,leave_hit,'
    'mod_act,mod_evidence_decide,mod_photo_decide,mod_photo_evidence,mod_photos,mod_reports,move_ranked_court,my_connections,my_court_rating,'
    'my_hit_logs,my_hits,my_invite_code,my_photos,photo_options,photo_upload_allowed,played_with,post_court_tip,rate_court,'
    'rating_form,redeem_invite,register_push_token,remove_hit_player,remove_ranked_court,report_busyness,'
    'report_content,report_court_condition,report_court_price,report_hit,report_user,request_follow,respond_follow,rotate_invite_code,'
    'save_hit_log,save_ranking,set_age_band,set_checkin_surface,set_photo_sharing,start_photo,unblock_user,'
    'username_available,venue_summary',
    format('authenticated can call security definer functions: %s', got);

  -- Every security definer function pins its search_path.
  select coalesce(string_agg(p.proname, ',' order by p.proname), '') into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  assert got = '', format('security definer functions without search_path: %s', got);

  -- Service-only tables: no client privilege of any kind, on the table or any column.
  foreach t in array array['checkin_location', 'checkin_sessions', 'device_attest_keys', 'review_queue',
                           'moderators', 'moderation_removals', 'content_reports', 'moderation_actions',
                           'follows', 'blocks', 'blocked_terms', 'rate_events', 'reserved_usernames',
                           'ranking_comparisons', 'app_flags', 'court_gallery', 'storage_sweep', 'photo_evidence', 'photo_screens',
                           'busyness_reports', 'court_busyness_typical', 'busyness_settings',
                           'google_places_usage', 'area_weather_grid', 'brief_runs',
                           'notification_outbox', 'push_tickets',
                           'court_tips', 'court_conditions', 'court_price_reports', 'court_alert_state',
                           'legal_holds', 'account_deletions', 'ops_counts'] loop
    assert not has_table_privilege('anon', format('public.%I', t), 'select, insert, update, delete, truncate, references, trigger')
      and not has_table_privilege('authenticated', format('public.%I', t), 'select, insert, update, delete, truncate, references, trigger')
      and not has_any_column_privilege('anon', format('public.%I', t), 'select, insert, update, references')
      and not has_any_column_privilege('authenticated', format('public.%I', t), 'select, insert, update, references'),
      format('a client role has privileges on %s', t);
  end loop;

  -- Check-ins: signed-out clients get nothing; signed-in clients never write rows directly.
  assert not has_any_column_privilege('anon', 'public.checkins', 'select, insert, update'), 'anon can touch check-ins';
  assert not has_table_privilege('authenticated', 'public.checkins', 'insert, delete, truncate'),
    'authenticated can insert or delete check-ins';
  assert not has_any_column_privilege('authenticated', 'public.checkins', 'insert'),
    'authenticated can insert check-in columns';
  assert not has_column_privilege('authenticated', 'public.checkins', 'signals', 'select'),
    'authenticated can read check-in signals';
  assert not has_column_privilege('authenticated', 'public.checkins', 'status', 'update'),
    'authenticated can change a check-in status';
  -- Played surface and delete go through set_checkin_surface and delete_checkin only.
  assert not has_column_privilege('authenticated', 'public.checkins', 'played_surface', 'update'),
    'authenticated can write a played surface directly';
  assert not has_column_privilege('authenticated', 'public.checkins', 'deleted_at', 'update')
    and not has_column_privilege('authenticated', 'public.checkins', 'deleted_at', 'select'),
    'authenticated can touch deleted_at';

  -- Courts: read-only for clients, and never the raw source record.
  assert not has_table_privilege('authenticated', 'public.courts', 'insert, update, delete, truncate'),
    'clients can write courts';
  assert not has_column_privilege('anon', 'public.courts', 'source_record', 'select'), 'anon reads source_record';

  -- Ratings: written only through rate_court; signed-out clients read nothing.
  assert not has_any_column_privilege('anon', 'public.court_ratings', 'select, insert, update'), 'anon can touch ratings';
  assert not has_table_privilege('authenticated', 'public.court_ratings', 'insert, update, delete, truncate'),
    'clients can write ratings';
  assert not has_any_column_privilege('authenticated', 'public.court_ratings', 'insert, update'),
    'clients can write rating columns';
  assert not has_column_privilege('authenticated', 'public.court_ratings', 'status', 'select'),
    'clients can read rating status';

  -- Rankings and scores: written only by save_ranking and the nightly job.
  assert not has_any_column_privilege('anon', 'public.court_rankings', 'select, insert, update'), 'anon can touch rankings';
  assert not has_table_privilege('authenticated', 'public.court_rankings', 'insert, update, delete, truncate'),
    'clients can write rankings';
  assert not has_table_privilege('authenticated', 'public.court_scores', 'insert, update, delete, truncate')
    and not has_table_privilege('anon', 'public.court_scores', 'insert, update, delete, truncate'),
    'clients can write court scores';

  -- Photos: read own rows only (never the screening result), written only through functions.
  assert not has_any_column_privilege('anon', 'public.checkin_photos', 'select, insert, update'), 'anon can touch photos';
  assert not has_table_privilege('authenticated', 'public.checkin_photos', 'insert, update, delete, truncate')
    and not has_any_column_privilege('authenticated', 'public.checkin_photos', 'insert, update'),
    'clients can write photos';
  assert not has_column_privilege('authenticated', 'public.checkin_photos', 'screen', 'select'),
    'clients can read photo screening results';
  -- Release times would date a photo; nobody but the service role reads them.
  assert not has_column_privilege('authenticated', 'public.checkin_photos', 'released_at', 'select'),
    'clients can read photo release times';
  assert not has_column_privilege('anon', 'public.court_gallery', 'copied_at', 'select')
    and not has_column_privilege('authenticated', 'public.court_gallery', 'copied_at', 'select'),
    'clients can read gallery copy times';
  -- photo-sweeper, delete-account and the purge run as the service role; the time-travel
  -- variants of the due lists are for tests only.
  foreach t in array array['photo_releases_due(integer)', 'mark_photo_released(uuid)', 'gallery_copies_due(integer)',
                           'mark_gallery_copied(uuid)', 'account_evidence_paths(uuid)', 'purge_photo_evidence()'] loop
    assert has_function_privilege('service_role', format('public.%s', t), 'execute'), format('service role cannot call %s', t);
  end loop;
  foreach t in array array['photo_sweep_due(text, integer)', 'photo_sweep_done(text, text[])',
                           'photo_process_begin(uuid, uuid, integer)', 'photo_process_undo(uuid)', 'photo_process_reject(uuid)',
                           'photo_process_finish(uuid, uuid, integer, integer, integer, jsonb)',
                           'claim_photo_alerts()', 'release_photo_alerts(text[])',
                           'photo_vault_due(integer)', 'mark_photo_vaulted(uuid)'] loop
    assert has_function_privilege('service_role', format('public.%s', t), 'execute'), format('service role cannot call %s', t);
  end loop;
  foreach t in array array['photo_sweep_due(text, integer)', 'photo_sweep_done(text, text[])', 'photo_file_kept(text, text)',
                           'photo_path_owner(text)', 'photo_housekeeping()', 'request_photo_sweep()',
                           'photo_process_begin(uuid, uuid, integer)', 'photo_process_undo(uuid)', 'photo_process_reject(uuid)',
                           'photo_process_finish(uuid, uuid, integer, integer, integer, jsonb)', 'photo_alert_due()',
                           'claim_photo_alerts()', 'release_photo_alerts(text[])', 'photo_slot_free(public.checkin_photos)',
                           'photo_vault_due(integer)', 'mark_photo_vaulted(uuid)', 'photo_file_needed(text)',
                           'photo_file_tag(public.checkin_photos)', 'photo_files_unchanged(public.checkin_photos)',
                           'hold_changed_photos()', 'sweep_stray_files()', 'suspend_for_photos(uuid, text)',
                           'photo_evidence_waiting(public.photo_evidence)',
                           'queue_photo_review(public.checkin_photos, public.review_kind, jsonb)'] loop
    assert not has_function_privilege('anon', format('public.%s', t), 'execute')
      and not has_function_privilege('authenticated', format('public.%s', t), 'execute'),
      format('a client role can call %s', t);
  end loop;
  assert not has_function_privilege('service_role', 'public.photo_releases_due_at(timestamptz, integer)', 'execute')
    and not has_function_privilege('service_role', 'public.gallery_copies_due_at(timestamptz, integer)', 'execute'),
    'service role can ask for copies due at a chosen time';

  -- Busyness: no client role may call a busyness helper or the nightly job; anon gets
  -- court_busyness only (typical, never live), signed-in clients also report and read badges.
  select coalesce(string_agg(p.proname, ',' order by p.proname), '') into got
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'busyness%' or p.proname = 'compute_busyness_typical')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  assert got = '', format('clients can call busyness internals: %s', got);
  assert not has_function_privilege('anon', 'public.report_busyness(uuid, smallint, text, boolean)', 'execute'),
    'anon can report busyness';
  assert not has_function_privilege('anon', 'public.courts_live(uuid[])', 'execute'), 'anon can read live badges';

  -- Playing weather: public rows everyone reads; only the area-weather Edge Function writes,
  -- and only pg_cron (never a client) triggers it.
  assert has_table_privilege('anon', 'public.area_weather', 'select')
    and has_table_privilege('authenticated', 'public.area_weather', 'select'),
    'clients cannot read area weather';
  assert not has_table_privilege('anon', 'public.area_weather', 'insert, update, delete, truncate, references, trigger')
    and not has_table_privilege('authenticated', 'public.area_weather', 'insert, update, delete, truncate, references, trigger')
    and not has_any_column_privilege('anon', 'public.area_weather', 'insert, update')
    and not has_any_column_privilege('authenticated', 'public.area_weather', 'insert, update'),
    'clients can write area weather';
  assert has_table_privilege('service_role', 'public.area_weather', 'select, insert, update')
    and has_table_privilege('service_role', 'public.area_weather_grid', 'select, insert, update'),
    'service role cannot write area weather';
  assert not has_function_privilege('anon', 'public.request_area_weather_refresh()', 'execute')
    and not has_function_privilege('authenticated', 'public.request_area_weather_refresh()', 'execute'),
    'clients can trigger a weather refresh';

  -- Saved courts: private to their owner. Signed-out clients get nothing; signed-in clients
  -- may change only the note (saved_courts_test checks the own-row policies).
  assert not has_any_column_privilege('anon', 'public.saved_courts', 'select, insert, update, references')
    and not has_table_privilege('anon', 'public.saved_courts', 'select, insert, update, delete, truncate'),
    'anon can touch saved courts';
  assert not has_column_privilege('authenticated', 'public.saved_courts', 'court_id', 'update')
    and not has_column_privilege('authenticated', 'public.saved_courts', 'kind', 'update')
    and not has_table_privilege('authenticated', 'public.saved_courts', 'truncate, references, trigger'),
    'clients can rewrite saved courts';

  -- Logged sessions: private to their owner, written only as court, month and note (no
  -- venue, owner or time from the client). logged_sessions_test checks the own-row policies.
  assert not has_any_column_privilege('anon', 'public.logged_sessions', 'select, insert, update, references')
    and not has_table_privilege('anon', 'public.logged_sessions', 'select, insert, update, delete, truncate'),
    'anon can touch logged sessions';
  assert not has_column_privilege('authenticated', 'public.logged_sessions', 'court_id', 'update')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'venue_id', 'insert')
    and not has_column_privilege('authenticated', 'public.logged_sessions', 'user_id', 'update')
    and not has_table_privilege('authenticated', 'public.logged_sessions', 'truncate, references, trigger'),
    'clients can rewrite logged sessions';

  -- Permit wallet: private to its owner, written only as the permit type and its expiry
  -- (never who it belongs to after insert, never the reminder state). alerts_permits_test
  -- checks the own-row policies and that no permit number or photo column exists.
  assert not has_any_column_privilege('anon', 'public.permit_wallet', 'select, insert, update, references')
    and not has_table_privilege('anon', 'public.permit_wallet', 'select, insert, update, delete, truncate'),
    'anon can touch the permit wallet';
  assert not has_column_privilege('authenticated', 'public.permit_wallet', 'user_id', 'update')
    and not has_column_privilege('authenticated', 'public.permit_wallet', 'reminded_for', 'insert')
    and not has_column_privilege('authenticated', 'public.permit_wallet', 'reminded_for', 'update')
    and not has_table_privilege('authenticated', 'public.permit_wallet', 'truncate, references, trigger'),
    'clients can rewrite the permit wallet';

  -- Legal holds and the deletion queue (counsel review 2026-12-16): service role and moderator
  -- functions only. Clients never call the queue, the cron requests or the secret check.
  foreach t in array array['account_deletion_begin(uuid)', 'account_deletions_due(integer)', 'cron_secret_ok(text)',
                           'request_account_deletions()', 'request_report_alert()', 'user_on_hold(uuid)',
                           'end_minor_social(uuid)', 'username_is_reserved(text)', 'claim_report_alerts(integer)'] loop
    assert not has_function_privilege('anon', format('public.%s', t), 'execute')
      and not has_function_privilege('authenticated', format('public.%s', t), 'execute'),
      format('a client role can call %s', t);
  end loop;
  assert has_function_privilege('service_role', 'public.account_deletion_begin(uuid)', 'execute')
    and has_function_privilege('service_role', 'public.account_deletions_due(integer)', 'execute')
    and has_function_privilege('service_role', 'public.cron_secret_ok(text)', 'execute')
    and has_function_privilege('service_role', 'public.claim_report_alerts(integer)', 'execute'),
    'the service role cannot work the deletion queue or alerts';
  -- A brief's pre-hold state is not for clients.
  assert not has_column_privilege('anon', 'public.court_briefs', 'report_hold_from', 'select')
    and not has_column_privilege('authenticated', 'public.court_briefs', 'report_hold_from', 'select'),
    'clients can read why a brief was held';

  -- Points ledger: read own only, never write.
  assert not has_table_privilege('authenticated', 'public.points_ledger', 'insert, update, delete, truncate'),
    'clients can write points';
end $$;

\echo 'grants_test: all assertions passed'
rollback;
