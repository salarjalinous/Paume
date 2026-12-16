-- Hit safety (counsel review 2026-12-16, item 4; docs/specs/hits.md section 8).
--
-- 1. block_user also turns to 'out' every upcoming hit answer where either person hosts, so a
--    blocked player is never still in the host's hit (and the host never in theirs). Nobody is
--    notified: notify_enqueue already drops messages between blocked people, and a queued
--    reminder for that hit is deleted.
-- 2. remove_hit_player(code, username): the host takes a player out of their hit. The answer
--    turns to 'out' with removed_at set; the player cannot say "I'm in" again (the hit reads as
--    full to them), gets no reminder (a queued one is deleted, and reminders go only to players
--    who are in), and the host gets no "dropped out" message.
-- 3. purge_hits keeps a hit with an open report on it or a held account in it.

alter table public.hit_players add column removed_at timestamptz;
comment on column public.hit_players.removed_at is 'When the host removed this player (remove_hit_player). They cannot rejoin.';
-- A removed player's hit just reads as full, so clients never see removed_at: the table
-- grant becomes a column grant without it.
revoke select on public.hit_players from authenticated;
grant select (hit_id, user_id, status, created_at, updated_at) on public.hit_players to authenticated;

-- As in the push notifications migration, with no message for a removal.
create or replace function public.notify_hit_player_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare h public.hits;
begin
  if new.removed_at is not null then return null; end if;
  select * into h from public.hits where id = new.hit_id;
  if h.id is null or h.status <> 'open' or h.starts_at <= now() then return null; end if;
  if new.status = 'in' and (tg_op = 'INSERT' or old.status <> 'in') then
    perform public.notify_enqueue(
      h.host_id, 'hit_joined', 'A player is in',
      public.notify_username(new.user_id) || ' is in for ' || public.notify_hit_place(h) || ', '
        || public.notify_when(h.starts_at) || '.',
      '/h/' || h.code, format('hit_joined:%s:%s', h.id, new.user_id), h.starts_at, new.user_id);
  elsif new.status = 'out' and tg_op = 'UPDATE' and old.status = 'in' then
    perform public.notify_enqueue(
      h.host_id, 'hit_left', 'A player dropped out',
      public.notify_username(new.user_id) || ' can''t make ' || public.notify_hit_place(h) || ', '
        || public.notify_when(h.starts_at) || '.',
      '/h/' || h.code, format('hit_left:%s:%s', h.id, new.user_id), h.starts_at, new.user_id);
  end if;
  return null;
end;
$$;
revoke all on function public.notify_hit_player_change() from public, anon, authenticated;

-- As in the social migration, plus upcoming hits either person hosts.
create or replace function public.block_user(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); them uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me then return; end if;
  insert into public.blocks (blocker_id, blocked_id) values (me, them) on conflict do nothing;
  delete from public.follows
    where (follower_id = me and followee_id = them) or (follower_id = them and followee_id = me);
  with hit_out as (
    update public.hit_players p set status = 'out', updated_at = now()
      from public.hits h
      where p.hit_id = h.id and p.status = 'in'
        and ((h.host_id = me and p.user_id = them) or (h.host_id = them and p.user_id = me))
        and h.starts_at + make_interval(mins => h.duration_min::int) > now()
      returning p.hit_id, p.user_id
  )
  delete from public.notification_outbox o using hit_out x
    where o.status = 'pending' and o.dedupe_key = format('hit_reminder:%s:%s', x.hit_id, x.user_id);
end;
$$;

-- The host removes a player from their hit. Answers the same whether the name is unknown or
-- never answered: nothing changes.
create function public.remove_hit_player(p_code text, p_username text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
  them uuid;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if h.id is null or h.host_id <> me then
    raise exception 'Only the host can remove a player.' using errcode = 'insufficient_privilege';
  end if;
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me then return; end if;
  update public.hit_players set status = 'out', removed_at = coalesce(removed_at, now()), updated_at = now()
    where hit_id = h.id and user_id = them;
  delete from public.notification_outbox
    where status = 'pending' and user_id = them and dedupe_key = format('hit_reminder:%s:%s', h.id, them);
end;
$$;
revoke all on function public.remove_hit_player(text, text) from public, anon;
grant execute on function public.remove_hit_player(text, text) to authenticated;

-- As in the hits migration, plus: a removed player reads the hit as full.
create or replace function public.join_hit(p_code text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.require_social();
  h public.hits;
  taken int;
begin
  select * into h from public.hits where id = (public.hit_by_code(p_code)).id for update;
  if h.id is null or public.hit_preview_json(h) is null or public.is_blocked_between(me, h.host_id) then
    raise exception 'This link has expired.' using errcode = 'no_data_found';
  end if;
  if h.host_id = me then
    raise exception 'You are hosting this hit.' using errcode = 'invalid_parameter_value';
  end if;
  if h.status <> 'open' then
    raise exception 'This hit was cancelled.' using errcode = 'invalid_parameter_value';
  end if;
  if now() >= h.starts_at + make_interval(mins => h.duration_min) then
    raise exception 'This hit is over.' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me and p.status = 'in') then
    return 'in';
  end if;
  if exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me and p.removed_at is not null)
     or exists (
       select 1 from public.hit_players p
       where p.hit_id = h.id and p.status = 'in' and public.is_blocked_between(me, p.user_id)
     ) then
    raise exception 'This hit is full.' using errcode = 'invalid_parameter_value';
  end if;
  select count(*) into taken from public.hit_players p where p.hit_id = h.id and p.status = 'in';
  if taken >= h.spots then
    raise exception 'This hit is full.' using errcode = 'invalid_parameter_value';
  end if;

  begin
    perform public.bump_rate('join_hit', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'Too many tries. Wait a little and try again.' using errcode = 'program_limit_exceeded';
  end;

  insert into public.hit_players (hit_id, user_id, status) values (h.id, me, 'in')
    on conflict (hit_id, user_id) do update set status = 'in', updated_at = now();
  return 'in';
end;
$$;

-- As in the hits migration, plus: not joinable for a removed player.
create or replace function public.hit_view(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  h public.hits := public.hit_by_code(p_code);
  base jsonb;
  v_role text;
  v_removed boolean;
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  if h.id is null or public.is_blocked_between(me, h.host_id) then return null; end if;
  base := public.hit_preview_json(h);
  if base is null then return null; end if;
  v_role := case when h.host_id = me then 'host'
    else (select p.status from public.hit_players p where p.hit_id = h.id and p.user_id = me) end;
  v_removed := exists (select 1 from public.hit_players p where p.hit_id = h.id and p.user_id = me and p.removed_at is not null);
  base := base || jsonb_build_object(
    'role', v_role,
    'joinable', h.status = 'open' and h.host_id <> me and not v_removed
      and now() < h.starts_at + make_interval(mins => h.duration_min)
  );
  if v_role in ('host', 'in') then
    base := base || jsonb_build_object(
      'note', h.note,
      'players', coalesce((
        select jsonb_agg(jsonb_build_object('username', x.username, 'host', x.host) order by x.host desc, x.at)
        from (
          select pr.username, true as host, h.created_at as at from public.profiles pr where pr.id = h.host_id
          union all
          select pr.username, false, p.created_at
          from public.hit_players p join public.profiles pr on pr.id = p.user_id
          where p.hit_id = h.id and p.status = 'in' and not public.is_blocked_between(me, p.user_id)
        ) x
        where x.username is not null
      ), '[]'::jsonb)
    );
  end if;
  return base;
end;
$$;

-- As in the hits migration, keeping hits under an open report or with a held account in them.
create or replace function public.purge_hits() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  delete from public.hits h
    where h.starts_at < now() - interval '30 days'
      and not public.user_on_hold(h.host_id)
      and not exists (
        select 1 from public.hit_players p join public.legal_holds l on l.user_id = p.user_id
        where p.hit_id = h.id and l.keep_until > now()
      )
      and not exists (
        select 1 from public.content_reports r where r.target_kind = 'hit' and r.target_id = h.id and r.status = 'open'
      );
  get diagnostics n = row_count;
  return n;
end;
$$;
