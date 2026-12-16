-- Saved courts: a player's own "Want to play" and "Favorites" lists (docs/specs/saved-courts.md;
-- founder decision 2026-12-16, "lean on adding").
--
-- A list of the courts a player cares about can reveal their home courts, so it is private:
--   Rule 1 and privacy: own rows only (RLS), never shown to anyone else, friends included, and
--     never read by any security definer function a client can call. No coordinates, no times
--     but created_at. Deleted with the account (auth.users on delete cascade).
--   Visibility: a row can only be added for a court the player can see (not private, removed,
--     rejected, or opted out).
--   Played: a verified check-in at a court, or at another row of its venue, takes the court off
--     "Want to play" (saved_courts_mark_played). Favorites stay.

create type public.saved_court_kind as enum ('favorite', 'want_to_play');

create table public.saved_courts (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Always a court row, never a venue: court ids are stable while venues can be relinked by
  -- link_venues. The app treats a saved row as saving its whole venue.
  court_id uuid not null references public.courts (id) on delete cascade,
  kind public.saved_court_kind not null,
  note text check (note is null or char_length(note) between 1 and 140),
  created_at timestamptz not null default now(),
  primary key (user_id, court_id, kind)
);
-- The courts FK's on delete cascade; user lookups use the primary key.
create index saved_courts_court_idx on public.saved_courts (court_id);

alter table public.saved_courts enable row level security;
revoke all on public.saved_courts from anon, authenticated;
grant select, delete on public.saved_courts to authenticated;
grant insert (user_id, court_id, kind, note) on public.saved_courts to authenticated;
grant update (note) on public.saved_courts to authenticated;

create policy saved_courts_select_own on public.saved_courts
  for select to authenticated
  using (user_id = (select auth.uid()));

-- The court must be one the player can see. The subquery runs under the caller's role, so the
-- courts RLS policy applies; the visibility filter is repeated as defense in depth.
create policy saved_courts_insert_own on public.saved_courts
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.courts c
      where c.id = court_id
        and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
    )
  );

create policy saved_courts_update_own on public.saved_courts
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy saved_courts_delete_own on public.saved_courts
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- At most 500 rows per player (both lists together), so the table cannot be used as storage.
create function public.saved_courts_cap() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.saved_courts s where s.user_id = new.user_id) >= 500 then
    raise exception 'saved courts limit reached' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger saved_courts_cap before insert on public.saved_courts
  for each row execute function public.saved_courts_cap();

-- A verified check-in moves the court (and the other rows of its venue) off "Want to play".
-- Runs inside record_checkin and confirm_checkin, so the list is right by the time the app
-- reloads after a check-in. SECURITY DEFINER because those run as the service role or a
-- reviewer; it touches only the checked-in player's own rows.
create function public.saved_courts_mark_played() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'verified' and new.court_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'verified') then
    delete from public.saved_courts s
    where s.user_id = new.user_id
      and s.kind = 'want_to_play'
      and (
        s.court_id = new.court_id
        or s.court_id in (
          select sib.id from public.courts sib
          join public.courts c on c.venue_id = sib.venue_id
          where c.id = new.court_id
        )
      );
  end if;
  return null;
end;
$$;

revoke all on function public.saved_courts_cap() from public, anon, authenticated;
revoke all on function public.saved_courts_mark_played() from public, anon, authenticated;

create trigger saved_courts_mark_played after insert or update of status on public.checkins
  for each row execute function public.saved_courts_mark_played();
