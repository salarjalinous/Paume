-- In-app account deletion (docs/privacy/data-map.md, Deletion): delete-account removes the
-- auth user and every personal row goes with it by cascade. These checks are structural, so
-- a table added later (saved courts, invites, hits, push tokens and whatever comes next)
-- cannot quietly keep a deleted player's rows or block the deletion.
begin;

-- 1. No foreign key to an account or a profile blocks deletion: each one cascades or sets null.
--    The one exception is legal_holds.user_id (restrict, by design): a held account must not be
--    deleted from anywhere until the hold ends (docs/specs/social-safety.md, Holds).
do $$
declare bad text;
begin
  select string_agg(format('%s (%s)', c.conrelid::regclass, c.conname), ', ' order by 1) into bad
  from pg_constraint c
  where c.contype = 'f'
    and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
    and c.confdeltype not in ('c', 'n')
    and c.conname <> 'legal_holds_user_id_fkey';
  assert bad is null, 'foreign keys that would block account deletion: ' || bad;
  assert (select confdeltype from pg_constraint where conname = 'legal_holds_user_id_fkey') = 'r',
    'legal holds no longer stop deletion';
  -- Reports outlive their reporter (counsel review 2026-12-16).
  assert (select confdeltype from pg_constraint where conname = 'content_reports_reporter_id_fkey') = 'n',
    'reports cascade on the reporter''s deletion';
end $$;

-- 2. Every public table with a per-player column ties it to the account, so deletion reaches it.
--    Listed exceptions keep a former id on purpose (data map): photo_evidence keeps the former
--    owner id with no link to the account for moderation holds.
do $$
declare missing text;
begin
  select string_agg(format('%s.%s', col.table_name, col.column_name), ', ' order by 1) into missing
  from information_schema.columns col
  join information_schema.tables t
    on t.table_schema = col.table_schema and t.table_name = col.table_name and t.table_type = 'BASE TABLE'
  where col.table_schema = 'public'
    and col.data_type = 'uuid'
    and col.column_name in ('user_id', 'host_id', 'reporter_id', 'follower_id', 'followee_id', 'blocker_id', 'blocked_id')
    and col.table_name not in ('photo_evidence')
    and not exists (
      select 1
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f'
        and c.conrelid = format('public.%I', col.table_name)::regclass
        and a.attname = col.column_name
        and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
    );
  assert missing is null, 'per-player columns not tied to the account: ' || missing;
end $$;

-- 3. The tables Batches 2 and 3 added are covered by name (behavior is tested in their own files).
do $$
declare t text;
begin
  foreach t in array array['saved_courts', 'friend_invites', 'hits', 'hit_players', 'push_tokens',
                           'notification_prefs', 'notification_outbox', 'hit_logs', 'hit_log_partners',
                           'permit_wallet', 'account_deletions'] loop
    assert exists (
      select 1 from pg_constraint c
      where c.contype = 'f' and c.conrelid = format('public.%I', t)::regclass
        and c.confrelid = 'auth.users'::regclass and c.confdeltype = 'c'
    ), t || ' does not cascade from auth.users';
  end loop;
end $$;

\echo 'account_deletion_test: all assertions passed'
rollback;
