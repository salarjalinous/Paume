-- Daily cap on Google Places calls for court pages (docs/specs/google-places.md).
--
-- The court-google Edge Function takes from this budget before each Place Details call
-- (one Details plus its photos). Counts only, per New York day: no court, no user, no
-- Google content. Service role only. With the default limits (60 Details and 180 Photos
-- a day) the worst month costs about $47 after Google's free calls, under the founder's
-- $50 cap, even if Google Cloud quotas are left at their defaults.

create table public.google_places_usage (
  day date primary key,
  details integer not null default 0 check (details >= 0),
  photos integer not null default 0 check (photos >= 0)
);

alter table public.google_places_usage enable row level security;
revoke all on public.google_places_usage from public, anon, authenticated;

-- Reserves one Details call and up to p_photos photo calls for today, if both fit under
-- the limits. Returns how many photos may be fetched (0 or more), or -1 when even the
-- Details call does not fit. Atomic under concurrent callers (one row per day, locked).
create function public.google_places_take(p_photos integer, p_max_details integer, p_max_photos integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/New_York')::date;
  u public.google_places_usage;
  allowed integer;
begin
  insert into public.google_places_usage (day) values (today) on conflict (day) do nothing;
  select * into u from public.google_places_usage where day = today for update;
  if u.details >= greatest(coalesce(p_max_details, 0), 0) then
    return -1;
  end if;
  allowed := least(greatest(coalesce(p_photos, 0), 0), greatest(coalesce(p_max_photos, 0) - u.photos, 0));
  update public.google_places_usage
     set details = details + 1, photos = photos + allowed
   where day = today;
  return allowed;
end;
$$;

revoke all on function public.google_places_take(integer, integer, integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.google_places_take(integer, integer, integer) to service_role;
    grant select on public.google_places_usage to service_role;
  end if;
end $$;
