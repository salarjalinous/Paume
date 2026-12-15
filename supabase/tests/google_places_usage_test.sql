-- google_places_usage: the daily cap on Google calls holds, and clients cannot touch it.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

do $$
declare p pg_proc;
begin
  select * into p from pg_proc where oid = 'public.google_places_take(integer, integer, integer)'::regprocedure;
  assert p.prosecdef, 'google_places_take must be security definer (clients have no table access)';
  assert exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""'), 'search_path not pinned';
  assert not has_function_privilege('anon', p.oid, 'execute'), 'anon can take Google budget';
  assert not has_function_privilege('authenticated', p.oid, 'execute'), 'authenticated can take Google budget';
  assert not has_table_privilege('anon', 'public.google_places_usage', 'select, insert, update, delete'),
    'anon can touch google_places_usage';
  assert not has_table_privilege('authenticated', 'public.google_places_usage', 'select, insert, update, delete'),
    'authenticated can touch google_places_usage';
end $$;

do $$
declare got integer; r public.google_places_usage;
begin
  -- Limits 2 Details, 4 Photos: 3 photos, then 1 (only 1 left), then refused.
  got := public.google_places_take(3, 2, 4);
  assert got = 3, format('first take: %s', got);
  got := public.google_places_take(3, 2, 4);
  assert got = 1, format('second take: %s', got);
  got := public.google_places_take(3, 2, 4);
  assert got = -1, format('third take should be refused: %s', got);
  select * into r from public.google_places_usage where day = (now() at time zone 'America/New_York')::date;
  assert r.details = 2 and r.photos = 4, format('counts wrong: %s', r);

  -- Nonsense inputs never go negative or past the limit.
  delete from public.google_places_usage;
  got := public.google_places_take(-5, 1, 10);
  assert got = 0, format('negative photos: %s', got);
  assert public.google_places_take(1, null, 10) = -1, 'null limit allowed a call';
end $$;

\echo 'google_places_usage_test: all assertions passed'
rollback;
