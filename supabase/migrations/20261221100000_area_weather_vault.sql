-- Fix for 20261220120000_area_weather: create the two Vault secrets the hourly weather job
-- needs. That migration looked up vault.create_secret(text, text, text), but hosted Supabase
-- defines it with a fourth argument (new_key_id uuid default null), so the lookup failed,
-- the block was skipped and the job has had nothing to send since it was deployed.
--
-- ensure_area_weather_vault() finds create_secret by name, creates whichever secret is
-- missing and never replaces one that exists, so it is safe to run again:
--   area_weather_cron_secret  two random UUIDs (244 random bits) as 64 hex characters, made
--                             here so the value is never typed, copied or committed
--   project_url               this project's public API address (also EXPO_PUBLIC_SUPABASE_URL)
-- Returns how many secrets it created. Without Vault (CI) it returns 0 and does nothing.
create function public.ensure_area_weather_vault() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_made integer := 0;
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'vault' and p.proname = 'create_secret'
  ) or to_regclass('vault.secrets') is null then
    return 0;
  end if;
  if not exists (select 1 from vault.secrets where name = 'area_weather_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'area_weather_cron_secret',
      'Lets pg_cron ask the area-weather Edge Function for a refresh');
    v_made := v_made + 1;
  end if;
  if not exists (select 1 from vault.secrets where name = 'project_url') then
    perform vault.create_secret('https://zlysnuawurjepyfkcpwc.supabase.co', 'project_url',
      'Public Supabase API address, used by pg_cron jobs that call Edge Functions');
    v_made := v_made + 1;
  end if;
  return v_made;
end;
$$;
revoke all on function public.ensure_area_weather_vault() from public, anon, authenticated;

select public.ensure_area_weather_vault();
