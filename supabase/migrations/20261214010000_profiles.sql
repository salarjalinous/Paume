-- Profiles: one row per signed-in user. Ported from Fuit (decided there 2026-12-13/14).
-- The username is the only identity Paume shows: in the "lusi hic" stamp and, to
-- approved friends, in activity. No real names, emails, contacts or home courts here.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique
    check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  analytics_opt_out boolean not null default false,
  visibility text not null default 'private' check (visibility in ('private')),
  bio text check (char_length(bio) <= 160),
  terms_accepted_at timestamptz,
  terms_version text,
  age_band text check (age_band in ('under_13', '13_17', '18_plus')),
  suspended_at timestamptz,
  suspended_reason text check (suspended_reason is null or char_length(suspended_reason) <= 200)
);

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Names nobody may take: staff-looking, governing bodies, and confusing ones.
create table public.reserved_usernames (name text primary key);
insert into public.reserved_usernames (name) values
  ('admin'), ('administrator'), ('paume'), ('jeudepaume'), ('jeu_de_paume'), ('lusi_hic'), ('lusihic'),
  ('support'), ('help'), ('staff'), ('moderator'), ('mod'), ('official'), ('team'), ('root'), ('system'),
  ('null'), ('undefined'), ('stadium'), ('usta'), ('atp'), ('wta'), ('itf'), ('nycparks'), ('nyc_parks'),
  ('usopen'), ('us_open'), ('wimbledon'), ('rolandgarros'), ('referee'), ('umpire');

create function public.reject_reserved_username() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.username is not null and exists (select 1 from public.reserved_usernames r where r.name = new.username) then
    raise exception 'username reserved' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger profiles_reserved before insert or update of username on public.profiles
  for each row execute function public.reject_reserved_username();

-- Every new auth user gets an empty profile; the app asks for a username next.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.reserved_usernames enable row level security;
revoke all on public.profiles, public.reserved_usernames from anon, authenticated;

create policy profiles_own_read on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_own_update on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
grant select on public.profiles to authenticated;
-- Terms, age band and suspension are written only through functions.
grant update (username, analytics_opt_out, bio) on public.profiles to authenticated;

-- Rate limits for lookups and requests (social threat model, ported from Fuit S9).
create table public.rate_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now()
);
create index rate_events_idx on public.rate_events (user_id, kind, created_at desc);
alter table public.rate_events enable row level security;
revoke all on public.rate_events from anon, authenticated;

-- Records one attempt by the caller and raises once either limit is passed.
create function public.bump_rate(p_kind text, p_per_hour integer, p_per_day integer) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); hour_n int; day_n int;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into hour_n, day_n
    from public.rate_events
    where user_id = me and kind = p_kind and created_at > now() - interval '1 day';
  if (p_per_hour is not null and hour_n >= p_per_hour) or (p_per_day is not null and day_n >= p_per_day) then
    raise exception 'too many % attempts', p_kind using errcode = 'program_limit_exceeded';
  end if;
  insert into public.rate_events (user_id, kind) values (me, p_kind);
end;
$$;
revoke all on function public.bump_rate(text, integer, integer) from public, anon, authenticated;

-- Lets the app check a name before saving it, without exposing other profiles.
create function public.username_available(p_username text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.bump_rate('username_check', 30, 200);
  return lower(p_username) ~ '^[a-z0-9_]{3,20}$'
    and not exists (select 1 from public.profiles p where p.username = lower(p_username))
    and not exists (select 1 from public.reserved_usernames r where r.name = lower(p_username));
end;
$$;
revoke all on function public.username_available(text) from public, anon;
grant execute on function public.username_available(text) to authenticated;
