-- Hit log: private notes on a player's own check-in (docs/specs/hit-log.md; blind tester
-- review 2026-12-16, "Hit log on each check-in: partner, singles or doubles, score, notes; a
-- year in review"; founder decision 2026-12-16, "lean on adding").
--
-- One optional row per check-in: who you played with (Paume friends by mutual follow, or a
-- first name typed in), singles or doubles, the score as text, and a note. A check-in never
-- needs one.
--
-- Rules enforced here:
--   Privacy and Rule 1: the owner reads it and nobody else does, tagged friends included. A
--     tagged friend is never told, never sees the tag, and no reader exposes it: no friends
--     delay, no "both checked in that day" exception. That is the safer of the two options
--     in the brief (docs/decisions.md, "Hit log partners stay private"): a tag is a claim
--     about where another person was on a day, a cross-user reader would need moderation and
--     reports (Rule 5), and a release rule keyed on the friend's own check-in can be probed by
--     differencing. Nothing here reaches friends_activity, friends_feed, court_friends,
--     played_with, analytics or any court-level read. No coordinates, no times.
--   Partners: a tagged friend must be a mutual accepted follow with no block either way, and
--     tagging needs the social gate (require_social). Free-text names are first names only
--     (letters, spaces, apostrophes, hyphens and periods, 1 to 30 characters) and stay private.
--     At most 3 partners in all, and one for singles. A block hides the friend from the owner's
--     log; the friend deleting their account deletes the tag (cascade).
--   Rule 3: a hit log earns nothing. No points, no ranking or rating rights; points,
--     ratings and rankings never read these tables. Stadium's "Played with" and doubles
--     counts are computed on the phone from the owner's own rows.
--   Only the owner's verified or pending check-ins take a log (never a rejected one). The
--     log is deleted with the check-in and with the account (cascade). 60 saves an hour,
--     300 a day (bump_rate).

-- Tables -------------------------------------------------------------------------------

-- First names typed for partners who are not on Paume (or not friends).
create function public.hit_log_names_valid(p_names text[]) returns boolean
language sql immutable set search_path = '' as $$
  select p_names is not null
    and cardinality(p_names) <= 3
    and coalesce(array_position(p_names, null), 0) = 0
    and not exists (
      select 1 from unnest(p_names) n
      where char_length(n) not between 1 and 30 or n !~ '^[[:alpha:]][[:alpha:] .''-]*$' or n <> btrim(n)
    )
$$;
revoke all on function public.hit_log_names_valid(text[]) from public, anon, authenticated;

create table public.hit_logs (
  checkin_id uuid primary key references public.checkins (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  format text check (format in ('singles', 'doubles')),
  -- "6-4, 3-6, 10-8" or "won a tiebreak": free text, no structure imposed.
  score text check (score is null or char_length(score) between 1 and 40),
  notes text check (notes is null or char_length(notes) between 1 and 500),
  partner_names text[] not null default '{}' check (public.hit_log_names_valid(partner_names)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Own logs (my_hit_logs, RLS) and the account cascade.
create index hit_logs_user_idx on public.hit_logs (user_id);

create table public.hit_log_partners (
  checkin_id uuid not null references public.hit_logs (checkin_id) on delete cascade,
  -- The log's owner, repeated so the account cascade and the own-row policy need no join.
  user_id uuid not null references auth.users (id) on delete cascade,
  partner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (checkin_id, partner_id),
  check (partner_id <> user_id)
);
create index hit_log_partners_user_idx on public.hit_log_partners (user_id);
-- Foreign key: the partner's account deletion.
create index hit_log_partners_partner_idx on public.hit_log_partners (partner_id);

-- Row-level security: the owner reads and deletes their own logs; every other write goes
-- through save_hit_log. Partner rows are read only through my_hit_logs, which turns ids into
-- usernames, so clients never hold another player's account id.
alter table public.hit_logs enable row level security;
alter table public.hit_log_partners enable row level security;
revoke all on public.hit_logs, public.hit_log_partners from anon, authenticated;

create policy hit_logs_select_own on public.hit_logs
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy hit_logs_delete_own on public.hit_logs
  for delete to authenticated
  using (user_id = (select auth.uid()));
grant select (checkin_id, format, score, notes, partner_names, created_at, updated_at) on public.hit_logs to authenticated;
grant delete on public.hit_logs to authenticated;
-- The cascade from a client delete of hit_logs removes partner rows as the table owner; no
-- client privilege on hit_log_partners is needed for that.

-- Writing ------------------------------------------------------------------------------

-- Saves (inserts or replaces) the caller's log on one of their own check-ins. Partners are
-- usernames of mutual friends; names are first names for anyone else. Passing nothing at
-- all (no format, score, notes or partners) deletes the log. Returns the check-in id.
create function public.save_hit_log(
  p_checkin_id uuid,
  p_format text default null,
  p_score text default null,
  p_notes text default null,
  p_partners text[] default '{}',
  p_names text[] default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k public.checkins;
  v_score text := nullif(btrim(coalesce(p_score, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_partners text[];
  v_names text[];
  v_ids uuid[];
  v_found int;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('hit_log', 60, 300);

  select * into k from public.checkins x where x.id = p_checkin_id and x.user_id = me;
  if k.id is null then
    raise exception 'no such check-in' using errcode = 'no_data_found';
  end if;
  if k.status not in ('verified', 'pending') then
    raise exception 'only a verified or pending check-in takes a hit log' using errcode = 'check_violation';
  end if;
  if p_format is not null and p_format not in ('singles', 'doubles') then
    raise exception 'format is singles or doubles' using errcode = 'check_violation';
  end if;

  select coalesce(array_agg(distinct lower(btrim(u))), '{}') into v_partners
    from unnest(coalesce(p_partners, '{}')) u where nullif(btrim(u), '') is not null;
  select coalesce(array_agg(btrim(n) order by o), '{}') into v_names
    from unnest(coalesce(p_names, '{}')) with ordinality as t(n, o) where nullif(btrim(n), '') is not null;

  if cardinality(v_partners) + cardinality(v_names) > 3 then
    raise exception 'at most 3 partners' using errcode = 'check_violation';
  end if;
  if p_format = 'singles' and cardinality(v_partners) + cardinality(v_names) > 1 then
    raise exception 'singles has one partner' using errcode = 'check_violation';
  end if;
  if not public.hit_log_names_valid(v_names) then
    raise exception 'partner names are first names of 1 to 30 letters' using errcode = 'check_violation';
  end if;

  -- Friends: mutual accepted follows, no block either way. One message for every failure, so
  -- the reply never tells a stranger's username from a non-friend's.
  if cardinality(v_partners) > 0 then
    perform public.require_social();
    select coalesce(array_agg(p.id), '{}'), count(*) into v_ids, v_found
      from public.profiles p
      where p.username = any (v_partners) and p.id <> me
        and exists (select 1 from public.follows f
                    where f.follower_id = me and f.followee_id = p.id and f.status = 'accepted')
        and exists (select 1 from public.follows f
                    where f.follower_id = p.id and f.followee_id = me and f.status = 'accepted')
        and not public.is_blocked_between(me, p.id);
    if v_found <> cardinality(v_partners) then
      raise exception 'partners must be friends who follow you back' using errcode = 'check_violation';
    end if;
  else
    v_ids := '{}';
  end if;

  if p_format is null and v_score is null and v_notes is null
     and cardinality(v_ids) = 0 and cardinality(v_names) = 0 then
    delete from public.hit_logs where checkin_id = k.id;
    return k.id;
  end if;

  insert into public.hit_logs (checkin_id, user_id, format, score, notes, partner_names)
    values (k.id, me, p_format, v_score, v_notes, v_names)
    on conflict (checkin_id) do update
      set format = excluded.format, score = excluded.score, notes = excluded.notes,
          partner_names = excluded.partner_names, updated_at = now();
  delete from public.hit_log_partners where checkin_id = k.id and not (partner_id = any (v_ids));
  insert into public.hit_log_partners (checkin_id, user_id, partner_id)
    select k.id, me, unnest(v_ids)
    on conflict do nothing;
  return k.id;
end;
$$;
revoke all on function public.save_hit_log(uuid, text, text, text, text[], text[]) from public, anon;
grant execute on function public.save_hit_log(uuid, text, text, text, text[], text[]) to authenticated;

-- Reading ------------------------------------------------------------------------------

-- The caller's own logs, newest check-in first, with tagged friends as their current
-- usernames. A friend blocked either way since is left out of the list (the log keeps the
-- rest). Nobody else's logs, ever.
create function public.my_hit_logs()
returns table (
  checkin_id uuid,
  format text,
  score text,
  notes text,
  partner_names text[],
  partners text[],
  updated_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select h.checkin_id, h.format, h.score, h.notes, h.partner_names,
    coalesce((
      select array_agg(p.username order by p.username)
      from public.hit_log_partners hp
      join public.profiles p on p.id = hp.partner_id
      where hp.checkin_id = h.checkin_id and p.username is not null
        and not public.is_blocked_between(h.user_id, hp.partner_id)
    ), '{}'),
    h.updated_at
  from public.hit_logs h
  join public.checkins k on k.id = h.checkin_id
  where auth.uid() is not null and h.user_id = auth.uid()
  order by k.checked_in_at desc
  limit 1000
$$;
revoke all on function public.my_hit_logs() from public, anon;
grant execute on function public.my_hit_logs() to authenticated;
