-- Playing weather for the Home page: the current hourly National Weather Service (NWS)
-- forecast for each NYC borough.
--
-- Privacy: the server fetches the forecast for five fixed points (one central public park
-- per borough, constants in supabase/functions/area-weather/handler.ts). No user location,
-- id or IP address ever goes to NWS. The app picks a borough on the device (a court's
-- borough, or the nearest of the five points) and reads the row through RLS.
--
-- Keys: area is lower(courts.borough), so 'bronx', 'brooklyn', 'manhattan', 'queens' and
-- 'staten island'. label is the exact courts.borough value ('Staten Island').
--
-- Writes: only the area-weather Edge Function (service role), hourly through pg_cron and
-- pg_net (request_area_weather_refresh below). A borough whose fetch fails keeps its last
-- row; the app judges freshness from fetched_at and valid_until.
--
-- NWS data is a US government work: public domain, free, no key.

create table public.area_weather (
  area text primary key
    check (area in ('bronx', 'brooklyn', 'manhattan', 'queens', 'staten island')),
  label text not null check (lower(label) = area),
  -- The fixed forecast point for this borough (a park, never a user's location).
  latitude double precision not null check (latitude between 40.4 and 41.0),
  longitude double precision not null check (longitude between -74.3 and -73.6),
  fetched_at timestamptz not null,
  -- The forecast hour these values describe ([valid_from, valid_until)).
  valid_from timestamptz,
  valid_until timestamptz,
  -- When NWS last updated the forecast (properties.updateTime).
  forecast_updated_at timestamptz,
  temp_f smallint check (temp_f between -80 and 150),
  -- Sustained wind. A range such as '10 to 15 mph' is stored as its upper bound.
  wind_mph smallint check (wind_mph between 0 and 250),
  -- Gusts, only when stronger than the sustained wind; otherwise null.
  gust_mph smallint check (gust_mph between 0 and 250),
  wind_direction text check (char_length(wind_direction) <= 3),
  precip_pct smallint check (precip_pct between 0 and 100),
  short_forecast text check (char_length(short_forecast) <= 120),
  is_daytime boolean,
  -- Up to 6 following hours: [{start, end, temp_f, wind_mph, gust_mph, precip_pct,
  -- short_forecast, is_daytime}], so the app can roll forward past valid_until.
  next_hours jsonb not null default '[]'::jsonb
    check (case when jsonb_typeof(next_hours) = 'array' then jsonb_array_length(next_hours) <= 6 else false end),
  source text not null default 'nws' check (source = 'nws'),
  check (valid_until is null or valid_from is null or valid_until > valid_from)
);

comment on table public.area_weather is
  'Hourly NWS forecast per NYC borough for the Home page. Public data, no user data. Written by the area-weather Edge Function.';

-- An older run that finishes late never overwrites a newer forecast.
create function public.area_weather_keep_newest() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.fetched_at < old.fetched_at then
    return null;
  end if;
  return new;
end;
$$;

create trigger area_weather_keep_newest before update on public.area_weather
  for each row execute function public.area_weather_keep_newest();

revoke all on function public.area_weather_keep_newest() from public, anon, authenticated;

alter table public.area_weather enable row level security;

-- Public weather for fixed areas: anyone may read every row, nobody but the service role writes.
create policy area_weather_public_read on public.area_weather
  for select to anon, authenticated
  using (true);

revoke all on public.area_weather from public, anon, authenticated;
grant select on public.area_weather to anon, authenticated;

-- The NWS grid for each borough's point, from GET /points (NWS asks clients to cache it
-- and check back now and then; the function refreshes it weekly or when the forecast URL
-- stops answering). Service only.
create table public.area_weather_grid (
  area text primary key
    check (area in ('bronx', 'brooklyn', 'manhattan', 'queens', 'staten island')),
  grid_id text not null check (grid_id ~ '^[A-Z]{3}$'),
  grid_x integer not null check (grid_x between 0 and 1000),
  grid_y integer not null check (grid_y between 0 and 1000),
  forecast_hourly_url text not null check (forecast_hourly_url like 'https://api.weather.gov/%'),
  forecast_grid_url text check (forecast_grid_url like 'https://api.weather.gov/%'),
  checked_at timestamptz not null default now()
);

alter table public.area_weather_grid enable row level security;
revoke all on public.area_weather_grid from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on public.area_weather to service_role;
    grant select, insert, update on public.area_weather_grid to service_role;
  end if;
end $$;

-- Hourly trigger for the area-weather Edge Function, called by pg_cron. Reads two Vault
-- secrets that this migration creates on hosted Supabase (below), so nobody has to make,
-- copy or paste a value:
--   project_url               https://<project-ref>.supabase.co (public, not a secret)
--   area_weather_cron_secret  64 random hex characters made inside the database
-- The function checks the header against the same Vault value through
-- area_weather_secret_ok (service role only). The cron secret only lets a caller ask for a
-- weather refresh; it is not an API key.
-- Returns the pg_net request id, or null when pg_net, Vault or a secret is missing (CI,
-- or before setup), so the job never errors. Not callable by clients.
create function public.request_area_weather_refresh() returns bigint
language plpgsql set search_path = '' as $$
declare
  v_url text;
  v_secret text;
  v_id bigint;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_url using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'area_weather_cron_secret';
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    raise notice 'area weather: add the project_url and area_weather_cron_secret Vault secrets';
    return null;
  end if;
  -- pg_net's default timeout is 5 s; the function may take longer when NWS is slow.
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 120000)'
    into v_id
    using rtrim(v_url, '/') || '/functions/v1/area-weather',
      jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret);
  return v_id;
end;
$$;

revoke all on function public.request_area_weather_refresh() from public, anon, authenticated;

-- For the area-weather function (service role): is this the cron secret? Null when Vault or
-- the secret is missing (CI, or a project without Vault), so the function answers 503.
create function public.area_weather_secret_ok(p_secret text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret using 'area_weather_cron_secret';
  if v_secret is null or char_length(v_secret) < 32 then
    return null;
  end if;
  return coalesce(p_secret = v_secret, false);
end;
$$;
revoke all on function public.area_weather_secret_ok(text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.area_weather_secret_ok(text) to service_role;
  end if;
end $$;

-- Create both Vault secrets where Vault exists (hosted Supabase) and they are missing. The
-- cron secret is two random UUIDs (244 random bits) as 64 hex characters, made here so it is
-- never typed, copied or committed. project_url is this project's public API address (also
-- in the app's EXPO_PUBLIC_SUPABASE_URL). Re-running never replaces an existing secret.
do $$
begin
  if to_regprocedure('vault.create_secret(text, text, text)') is null then
    return;
  end if;
  if not exists (select 1 from vault.secrets where name = 'area_weather_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'area_weather_cron_secret',
      'Lets pg_cron ask the area-weather Edge Function for a refresh');
  end if;
  if not exists (select 1 from vault.secrets where name = 'project_url') then
    perform vault.create_secret('https://zlysnuawurjepyfkcpwc.supabase.co', 'project_url',
      'Public Supabase API address, used by pg_cron jobs that call Edge Functions');
  end if;
end $$;

-- Hourly at minute 7 where pg_cron and pg_net exist (hosted Supabase). CI has neither.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net with schema extensions;
    perform cron.schedule('area-weather', '7 * * * *', 'select public.request_area_weather_refresh()');
  end if;
end $$;
