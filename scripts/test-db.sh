#!/usr/bin/env bash
# Creates a fresh database (from template0, so no preinstalled extensions, like a new
# Supabase project), applies every migration, and runs the SQL tests.
# Usage: DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres scripts/test-db.sh
# DATABASE_URL is only used to create and drop the throwaway database `paume_ci`.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?set DATABASE_URL}"
TEST_DB=paume_ci
TEST_URL=$(printf '%s' "$DATABASE_URL" | sed -E "s#/[^/?]*(\?|$)#/${TEST_DB}\1#")

# The postgis/postgis image preinstalls PostGIS in the public schema of its default
# databases; Supabase puts it in `extensions`. template0 avoids that mismatch.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X \
  -c "drop database if exists ${TEST_DB}" \
  -c "create database ${TEST_DB} template template0"

PSQL=(psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -X)

# Supabase provides these roles; plain Postgres needs them created.
"${PSQL[@]}" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- Hosted Supabase grants every new table, function and sequence in public to the client
-- roles by default. Do the same here, so a migration that forgets a revoke fails the tests
-- instead of passing CI and shipping exposed.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- Minimal stand-in for Supabase Auth: auth.users and auth.uid() reading the
-- JWT subject the way Supabase does (request.jwt.claims).
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid language sql stable as $f$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$f$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Minimal stand-in for Supabase Storage: the two tables migrations and policies touch,
-- with the columns they use, RLS on, and the client grants hosted Supabase gives. The
-- Storage API authorizes an upload as an insert and a signed URL as a select on
-- storage.objects under the caller's role, which tests reproduce directly.
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null unique,
  owner uuid,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
SQL

for f in supabase/migrations/*.sql; do
  echo "applying $f"
  "${PSQL[@]}" -f "$f"
done
"${PSQL[@]}" -c 'grant usage on schema extensions to anon, authenticated;'

for f in supabase/tests/*.sql; do
  echo "running $f"
  "${PSQL[@]}" -f "$f"
done
