-- Friend invite links (docs/specs/social-safety.md, "Invite links"; docs/decisions.md
-- 2026-12-16). Founder OK 2026-12-16: "lean on adding".
--
-- Each player has one revocable invite code, shared as https://playpaume.com/u/<code>
-- or a QR code. Opening it signed in asks to follow the inviter, marked "invite_link",
-- so the inviter sees where the request came from. The person who opened the link has
-- agreed, on the invite screen, that the inviter may follow back without another request.
-- Every Social rule still holds: both people pass the 18+ and terms gate, blocks hide
-- the code, the inviter still approves the request, and activity stays friends only,
-- delayed, court and day.
--
-- The code says nothing about the player: random, lowercase, no look-alike characters.
-- Rotating it kills the old link at once. Clients read only their own row; codes are
-- made only by the functions below.

create table public.friend_invites (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique check (code ~ '^[23456789abcdefghjkmnpqrstuvwxyz]{12}$'),
  created_at timestamptz not null default now()
);

alter table public.friend_invites enable row level security;
revoke all on public.friend_invites from anon, authenticated;
create policy friend_invites_own_read on public.friend_invites
  for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.friend_invites to authenticated;

-- Where a follow request came from. Null is a request by exact username (find_user).
alter table public.follows add column via text check (via in ('invite_link'));

-- 12 characters from a 31-character alphabet (about 59 bits), from pgcrypto's CSPRNG.
create function public.new_invite_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyz';
  b bytea := extensions.gen_random_bytes(12);
  res text := '';
begin
  for i in 0..11 loop
    res := res || substr(alphabet, 1 + get_byte(b, i) % 31, 1);
  end loop;
  return res;
end;
$$;
revoke all on function public.new_invite_code() from public, anon, authenticated;

-- Writes a fresh code for p_user, replacing any old one. Retries the rare collision.
create function public.set_invite_code(p_user uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare c text;
begin
  for attempt in 1..5 loop
    c := public.new_invite_code();
    begin
      insert into public.friend_invites (user_id, code) values (p_user, c)
        on conflict (user_id) do update set code = excluded.code, created_at = now();
      return c;
    exception when unique_violation then
      null;
    end;
  end loop;
  raise exception 'could not make an invite code' using errcode = 'unique_violation';
end;
$$;
revoke all on function public.set_invite_code(uuid) from public, anon, authenticated;

-- The caller's invite code, made on first use. Social must be ready, because a link from
-- someone who cannot use Social would open to nothing.
create function public.my_invite_code() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); c text;
begin
  select i.code into c from public.friend_invites i where i.user_id = me;
  if c is null then c := public.set_invite_code(me); end if;
  return c;
end;
$$;

-- A new code. The old link stops working at once. No Social gate, so anyone can cut off
-- a link that went too far.
create function public.rotate_invite_code() returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'sign in first' using errcode = 'insufficient_privilege'; end if;
  perform public.bump_rate('invite_rotate', 10, 30);
  return public.set_invite_code(me);
end;
$$;

-- The inviter behind a code, or nothing for an unknown, rotated, blocked or ineligible
-- one, so a guessed code learns nothing. relation: none, pending, accepted, or self.
create function public.invite_owner(p_code text) returns uuid
language sql stable security definer set search_path = '' as $$
  select i.user_id from public.friend_invites i where i.code = lower(btrim(p_code))
$$;
revoke all on function public.invite_owner(text) from public, anon, authenticated;

create function public.invite_preview(p_code text)
returns table (username text, relation text)
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid;
begin
  perform public.bump_rate('invite_link', 30, 100);
  them := public.invite_owner(p_code);
  if them is null then return; end if;
  if them = me then
    return query select p.username, 'self'::text from public.profiles p where p.id = me;
    return;
  end if;
  if not public.social_eligible(them) or public.is_blocked_between(me, them) then return; end if;
  return query
    select p.username,
      coalesce((select case f.status when 'declined' then 'pending' else f.status end
                from public.follows f where f.follower_id = me and f.followee_id = them), 'none')
    from public.profiles p where p.id = them;
end;
$$;

-- Opens an invite: asks to follow the inviter, marked invite_link. Returns nothing for a
-- code that does not work (unknown, rotated, your own, blocked, ineligible). Like request_follow, a
-- decline stays sticky for 30 days and shows as pending. An existing follow keeps its
-- status and gains the mark, so the inviter can follow back in one tap.
create function public.redeem_invite(p_code text)
returns table (username text, relation text)
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid; cur public.follows; st text;
begin
  perform public.bump_rate('invite_link', 30, 100);
  them := public.invite_owner(p_code);
  -- Nothing back, rather than an error, so the attempt still counts toward the cap (an
  -- error would roll back the rate event with everything else).
  if them is null or them = me or not public.social_eligible(them) or public.is_blocked_between(me, them) then
    return;
  end if;
  select * into cur from public.follows f where f.follower_id = me and f.followee_id = them;
  if cur.follower_id is null then
    insert into public.follows (follower_id, followee_id, via) values (me, them, 'invite_link');
    st := 'pending';
  elsif cur.status = 'declined' then
    if cur.declined_at <= now() - interval '30 days' then
      update public.follows f set status = 'pending', declined_at = null, created_at = now(), via = 'invite_link'
        where f.follower_id = me and f.followee_id = them;
    end if;
    st := 'pending';
  else
    update public.follows f set via = 'invite_link' where f.follower_id = me and f.followee_id = them;
    st := cur.status;
  end if;
  return query select p.username, st from public.profiles p where p.id = them;
end;
$$;

-- request_follow, as in 20261214030000_social.sql, plus one case: when the person asked
-- opened the caller's invite link (their request to the caller is pending or accepted and
-- marked invite_link), they already agreed to be followed back, so the follow is accepted.
create or replace function public.request_follow(p_username text) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.require_social(); them uuid; cur public.follows;
begin
  perform public.bump_rate('request_follow', null, 50);
  select p.id into them from public.profiles p where p.username = lower(btrim(p_username));
  if them is null or them = me or not public.social_eligible(them) or public.is_blocked_between(me, them) then
    raise exception 'no such user' using errcode = 'no_data_found';
  end if;
  if exists (
    select 1 from public.follows f
    where f.follower_id = them and f.followee_id = me and f.via = 'invite_link' and f.status in ('pending', 'accepted')
  ) then
    insert into public.follows (follower_id, followee_id, status, accepted_at) values (me, them, 'accepted', now())
      on conflict (follower_id, followee_id)
      do update set status = 'accepted', accepted_at = now(), declined_at = null;
    return 'accepted';
  end if;
  select * into cur from public.follows where follower_id = me and followee_id = them;
  if cur.status = 'declined' then
    if cur.declined_at > now() - interval '30 days' then return 'pending'; end if;
    update public.follows set status = 'pending', declined_at = null, created_at = now()
      where follower_id = me and followee_id = them;
    return 'pending';
  end if;
  insert into public.follows (follower_id, followee_id) values (me, them) on conflict do nothing;
  return (select status from public.follows where follower_id = me and followee_id = them);
end;
$$;

-- my_connections gains `via`, so the requests list can say a request came from your link.
drop function public.my_connections();
create function public.my_connections()
returns table (username text, kind text, since timestamptz, via text)
language sql stable security definer set search_path = '' as $$
  select p.username, 'request', f.created_at, f.via from public.follows f join public.profiles p on p.id = f.follower_id
    where f.followee_id = auth.uid() and f.status = 'pending'
  union all
  select p.username, 'follower', f.accepted_at, f.via from public.follows f join public.profiles p on p.id = f.follower_id
    where f.followee_id = auth.uid() and f.status = 'accepted'
  union all
  select p.username, case f.status when 'accepted' then 'following' else 'requested' end, f.created_at, f.via
    from public.follows f join public.profiles p on p.id = f.followee_id
    where f.follower_id = auth.uid()
  union all
  select p.username, 'blocked', b.created_at, null::text from public.blocks b join public.profiles p on p.id = b.blocked_id
    where b.blocker_id = auth.uid()
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'my_connections()', 'my_invite_code()', 'rotate_invite_code()', 'invite_preview(text)', 'redeem_invite(text)',
    'request_follow(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
