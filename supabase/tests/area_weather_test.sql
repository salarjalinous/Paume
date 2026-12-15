-- area_weather: everyone reads the borough forecasts, only the service role writes them,
-- and the grid cache stays service only. Run after migrations, as a superuser.
\set ON_ERROR_STOP on
begin;
set local client_min_messages = warning;

do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.area_weather'::regclass), 'RLS off on area_weather';
  assert (select relrowsecurity from pg_class where oid = 'public.area_weather_grid'::regclass),
    'RLS off on area_weather_grid';
  assert not has_function_privilege('anon', 'public.request_area_weather_refresh()', 'execute')
    and not has_function_privilege('authenticated', 'public.request_area_weather_refresh()', 'execute'),
    'clients can trigger a weather refresh';
  assert not has_function_privilege('anon', 'public.area_weather_secret_ok(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.area_weather_secret_ok(text)', 'execute'),
    'clients can test the cron secret';
  -- CI has no Vault and no pg_net: the cron entry point does nothing instead of failing,
  -- and the function's secret check says "not set up".
  assert public.request_area_weather_refresh() is null, 'refresh should be a no-op without pg_net and Vault';
  assert public.area_weather_secret_ok(repeat('ab', 32)) is null, 'secret check passed without Vault';
end $$;

-- With stand-ins for Vault and pg_net: nothing is sent until both secrets exist, then one
-- POST goes to this project's area-weather function with the cron secret header.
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

do $$
declare c net.calls;
begin
  assert public.request_area_weather_refresh() is null, 'refresh sent without secrets';
  insert into vault.decrypted_secrets values ('project_url', 'https://abc.supabase.co/');
  assert public.request_area_weather_refresh() is null, 'refresh sent without the cron secret';
  insert into vault.decrypted_secrets values ('area_weather_cron_secret', 's3cret-for-tests');
  assert public.request_area_weather_refresh() = 42, 'refresh did not return the pg_net request id';
  assert (select count(*) from net.calls) = 1, 'expected exactly one request';
  select * into c from net.calls;
  assert c.url = 'https://abc.supabase.co/functions/v1/area-weather', format('wrong url: %s', c.url);
  assert c.headers ->> 'x-cron-secret' = 's3cret-for-tests', 'cron secret header missing';
  assert not (c.headers ? 'authorization') and not (c.headers ? 'apikey'), 'an API key was sent';
  assert c.timeout_milliseconds >= 60000, 'pg_net timeout too short for slow NWS answers';

  -- The function's check: null until a long enough Vault secret exists, then an exact match.
  assert public.area_weather_secret_ok('s3cret-for-tests') is null, 'a short Vault secret was accepted';
  update vault.decrypted_secrets set decrypted_secret = repeat('ab', 32) where name = 'area_weather_cron_secret';
  assert public.area_weather_secret_ok(repeat('ab', 32)), 'the right secret was refused';
  assert not public.area_weather_secret_ok(repeat('ab', 31) || 'ac'), 'a wrong secret was accepted';
  assert not public.area_weather_secret_ok(''), 'an empty secret was accepted';
  assert not public.area_weather_secret_ok(null), 'a null secret was accepted';
end $$;
drop schema net cascade;
drop schema vault cascade;

-- ensure_area_weather_vault (20261221100000): clients cannot call it; without Vault it does
-- nothing; with a stand-in shaped like hosted Supabase (create_secret has a fourth argument)
-- it creates both secrets once and never replaces them.
do $$
begin
  assert not has_function_privilege('anon', 'public.ensure_area_weather_vault()', 'execute')
    and not has_function_privilege('authenticated', 'public.ensure_area_weather_vault()', 'execute'),
    'clients can create Vault secrets';
  assert public.ensure_area_weather_vault() = 0, 'created secrets without Vault';
end $$;
create schema vault;
create table vault.secrets (name text unique, secret text, description text);
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '',
                                    new_key_id uuid default null)
returns uuid language sql as $f$
  insert into vault.secrets values (new_name, new_secret, new_description);
  select gen_random_uuid();
$f$;
do $$
declare v_secret text;
begin
  insert into vault.secrets values ('project_url', 'https://kept.example', 'set by hand');
  assert public.ensure_area_weather_vault() = 1, 'expected only the cron secret to be created';
  select secret into v_secret from vault.secrets where name = 'area_weather_cron_secret';
  assert v_secret ~ '^[0-9a-f]{64}$', format('cron secret is not 64 hex characters: %s', length(v_secret));
  assert (select secret from vault.secrets where name = 'project_url') = 'https://kept.example',
    'an existing project_url was replaced';
  assert public.ensure_area_weather_vault() = 0, 'a second run created secrets';
  assert (select secret from vault.secrets where name = 'area_weather_cron_secret') = v_secret,
    'a second run replaced the cron secret';
  delete from vault.secrets;
  assert public.ensure_area_weather_vault() = 2, 'expected both secrets on an empty Vault';
  assert (select secret from vault.secrets where name = 'project_url') = 'https://zlysnuawurjepyfkcpwc.supabase.co',
    'wrong project_url';
end $$;
drop schema vault cascade;

-- The service role (the area-weather Edge Function) upserts rows, idempotently.
set local role service_role;
insert into public.area_weather (area, label, latitude, longitude, fetched_at, valid_from, valid_until,
                                 temp_f, wind_mph, gust_mph, wind_direction, precip_pct, short_forecast,
                                 is_daytime, next_hours)
values
  ('manhattan', 'Manhattan', 40.7813, -73.9665, '2026-12-15 15:07+00', '2026-12-15 15:00+00', '2026-12-15 16:00+00',
   41, 15, 25, 'NW', 10, 'Mostly Sunny', true,
   '[{"start": "2026-12-15T16:00:00Z", "temp_f": 40, "wind_mph": 14}]'),
  ('staten island', 'Staten Island', 40.5888, -74.1376, '2026-12-15 15:07+00', '2026-12-15 15:00+00',
   '2026-12-15 16:00+00', 39, 10, null, 'W', null, 'Sunny', true, '[]')
on conflict (area) do update set fetched_at = excluded.fetched_at, temp_f = excluded.temp_f;

-- Same run again with a newer fetch: one row per borough, values replaced.
insert into public.area_weather (area, label, latitude, longitude, fetched_at, temp_f)
values ('manhattan', 'Manhattan', 40.7813, -73.9665, '2026-12-15 16:07+00', 43)
on conflict (area) do update set fetched_at = excluded.fetched_at, temp_f = excluded.temp_f;

insert into public.area_weather_grid (area, grid_id, grid_x, grid_y, forecast_hourly_url, forecast_grid_url)
values ('manhattan', 'OKX', 33, 37, 'https://api.weather.gov/gridpoints/OKX/33,37/forecast/hourly',
        'https://api.weather.gov/gridpoints/OKX/33,37')
on conflict (area) do update set checked_at = now();
reset role;

do $$
declare r public.area_weather;
begin
  assert (select count(*) from public.area_weather) = 2, 'upsert should keep one row per borough';
  select * into r from public.area_weather where area = 'manhattan';
  assert r.temp_f = 43 and r.fetched_at = '2026-12-15 16:07+00', format('upsert did not replace: %s', r);
  assert r.source = 'nws', 'source defaults to nws';

  -- A late, older run never overwrites a newer forecast.
  update public.area_weather set temp_f = 20, fetched_at = '2026-12-15 14:07+00' where area = 'manhattan';
  select * into r from public.area_weather where area = 'manhattan';
  assert r.temp_f = 43, 'an older fetch overwrote a newer one';
end $$;

-- Bad values are refused, so one broken parse cannot write nonsense.
do $$
begin
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at)
      values ('newark', 'Newark', 40.73, -74.17, now());
    raise exception 'unknown area accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at)
      values ('queens', 'Brooklyn', 40.74, -73.84, now());
    raise exception 'label that is not the area accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at, precip_pct)
      values ('queens', 'Queens', 40.74, -73.84, now(), 101);
    raise exception 'precip over 100 accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at, next_hours)
      values ('queens', 'Queens', 40.74, -73.84, now(), '{"start": 1}');
    raise exception 'next_hours that is not an array accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at, next_hours)
      values ('queens', 'Queens', 40.74, -73.84, now(), '[1,2,3,4,5,6,7]');
    raise exception 'more than 6 next hours accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at)
      values ('queens', 'Queens', 34.05, -118.24, now());
    raise exception 'a point outside NYC accepted';
  exception when check_violation then null; end;
  begin
    insert into public.area_weather_grid (area, grid_id, grid_x, grid_y, forecast_hourly_url)
      values ('queens', 'OKX', 40, 36, 'https://example.com/forecast/hourly');
    raise exception 'grid URL on another host accepted';
  exception when check_violation then null; end;
end $$;

-- Signed-out and signed-in clients read every borough row, and write nothing.
set local role anon;
do $$
declare n integer;
begin
  select count(*) into n from public.area_weather;
  assert n = 2, format('anon sees %s weather rows', n);
  assert (select temp_f from public.area_weather where area = 'manhattan') = 43, 'anon cannot read values';
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at)
      values ('queens', 'Queens', 40.74, -73.84, now());
    raise exception 'anon inserted weather';
  exception when insufficient_privilege then null; end;
  begin
    update public.area_weather set temp_f = 99;
    raise exception 'anon updated weather';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.area_weather;
    raise exception 'anon deleted weather';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.area_weather_grid;
    raise exception 'anon read the grid cache';
  exception when insufficient_privilege then null; end;
  begin
    perform public.request_area_weather_refresh();
    raise exception 'anon triggered a refresh';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub": "aa000000-0000-0000-0000-000000000001"}';
do $$
declare n integer;
begin
  select count(*) into n from public.area_weather;
  assert n = 2, format('authenticated sees %s weather rows', n);
  begin
    insert into public.area_weather (area, label, latitude, longitude, fetched_at)
      values ('queens', 'Queens', 40.74, -73.84, now())
      on conflict (area) do update set temp_f = 1;
    raise exception 'authenticated upserted weather';
  exception when insufficient_privilege then null; end;
  begin
    update public.area_weather set short_forecast = 'Sunny' where area = 'manhattan';
    raise exception 'authenticated updated weather';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.area_weather where area = 'manhattan';
    raise exception 'authenticated deleted weather';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.area_weather_grid (area, grid_id, grid_x, grid_y, forecast_hourly_url)
      values ('queens', 'OKX', 40, 36, 'https://api.weather.gov/gridpoints/OKX/40,36/forecast/hourly');
    raise exception 'authenticated wrote the grid cache';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo 'area_weather_test: all assertions passed'
rollback;
