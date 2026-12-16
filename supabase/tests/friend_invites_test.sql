-- Friend invite links: one revocable code per player, own-row RLS, requests marked
-- invite_link, the inviter follows back in one tap, rotation kills the old link, and
-- every Social rule (18+ and terms, blocks, sticky declines, delayed activity) still holds.
\set ON_ERROR_STOP on
begin;

-- ann, ben, cat, dee are adults with current terms; max is a minor.
insert into auth.users (id) values
  ('f0000000-0000-0000-0000-00000000000a'),
  ('f0000000-0000-0000-0000-00000000000b'),
  ('f0000000-0000-0000-0000-00000000000c'),
  ('f0000000-0000-0000-0000-00000000000d'),
  ('f0000000-0000-0000-0000-00000000000e');
update public.profiles set username = 'ann', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'f0000000-0000-0000-0000-00000000000a';
update public.profiles set username = 'ben', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'f0000000-0000-0000-0000-00000000000b';
update public.profiles set username = 'cat', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'f0000000-0000-0000-0000-00000000000c';
update public.profiles set username = 'dee', age_band = '18_plus', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'f0000000-0000-0000-0000-00000000000d';
update public.profiles set username = 'max', age_band = '13_17', terms_accepted_at = now(), terms_version = '2026-12-14' where id = 'f0000000-0000-0000-0000-00000000000e';

insert into public.courts (id, name, location, access, status, review_status, source_name, source_id, source_license, borough) values
  ('f1000000-0000-0000-0000-000000000001', 'Invite Park', 'SRID=4326;POINT(-73.9510 40.7210)', 'public', 'open', 'approved', 't', 'inv', 'test', 'Brooklyn');
-- Ben played today: no follow, invite or not, shows it before the delay.
insert into public.checkins (id, user_id, court_id, checked_in_at, played_on, status, score, hide_from_activity) values
  ('f2000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000001', now() - interval '1 hour', (now() at time zone 'America/New_York')::date, 'verified', 0.9, false),
  ('f2000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000001', now() - interval '4 days', (now() at time zone 'America/New_York')::date - 4, 'verified', 0.9, false);

create temp table codes (who text primary key, code text);
grant all on codes to authenticated;

-- Signed out: no invite function at all.
set local role anon;
do $$ begin
  begin perform public.invite_preview('abc'); raise exception 'anon previewed an invite'; exception when insufficient_privilege then null; end;
  begin perform public.redeem_invite('abc'); raise exception 'anon redeemed an invite'; exception when insufficient_privilege then null; end;
  begin perform public.my_invite_code(); raise exception 'anon made a code'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.friend_invites; raise exception 'anon read invites'; exception when insufficient_privilege then null; end;
end $$;

set local role authenticated;

-- Ann gets a code: 12 characters, no look-alikes, the same on every call.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$
declare c text := public.my_invite_code();
begin
  assert c ~ '^[23456789abcdefghjkmnpqrstuvwxyz]{12}$', format('bad code %s', c);
  assert public.my_invite_code() = c, 'code changed between calls';
  insert into codes values ('ann', c);
end $$;

-- Ben gets his own. Each player reads only their own row and cannot write any.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000b"}';
do $$ begin
  insert into codes values ('ben', public.my_invite_code());
  assert (select count(*) from public.friend_invites) = 1, 'ben reads more than his own invite row';
  assert (select user_id from public.friend_invites) = 'f0000000-0000-0000-0000-00000000000b', 'ben reads another invite';
  begin insert into public.friend_invites (user_id, code) values ('f0000000-0000-0000-0000-00000000000b', 'aaaaaaaaaaaa');
    raise exception 'client inserted an invite'; exception when insufficient_privilege then null; end;
  begin update public.friend_invites set code = 'aaaaaaaaaaaa';
    raise exception 'client chose its own code'; exception when insufficient_privilege then null; end;
  begin delete from public.friend_invites;
    raise exception 'client deleted an invite row directly'; exception when insufficient_privilege then null; end;
end $$;

-- Ben opens Ann's link: he sees her name, then asks to follow, marked invite_link.
do $$
declare ann_code text := (select code from codes where who = 'ann');
begin
  assert (select username from public.invite_preview(upper(ann_code))) = 'ann', 'preview is case sensitive or missing';
  assert (select relation from public.invite_preview(ann_code)) = 'none', 'preview relation';
  assert (select count(*) from public.invite_preview('zzzzzzzzzzzz')) = 0, 'unknown code previewed';
  assert (select relation from public.redeem_invite(ann_code)) = 'pending', 'redeem not pending';
  assert (select relation from public.invite_preview(ann_code)) = 'pending', 'preview after redeem';
  -- Opening it twice changes nothing.
  assert (select relation from public.redeem_invite(ann_code)) = 'pending', 'second redeem';
  assert (select count(*) from public.friends_activity()) = 0, 'activity before approval';
  assert (select count(*) from public.redeem_invite('zzzzzzzzzzzz')) = 0, 'unknown code redeemed';
end $$;

-- Ann sees the request with where it came from, approves, and follows back in one tap.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select via from public.my_connections() where kind = 'request' and username = 'ben') = 'invite_link',
    'request not marked invite_link';
  perform public.respond_follow('ben', true);
  assert public.request_follow('ben') = 'accepted', 'follow back was not accepted';
  assert (select count(*) from public.my_connections() where username = 'ben' and kind in ('follower', 'following')) = 2,
    'ann and ben are not friends both ways';
  -- Still delayed, court and day: today's check-in is held; the old one shows.
  assert (select array_agg(checkin_id) from public.friends_activity()) = array['f2000000-0000-0000-0000-000000000002'::uuid],
    'invite follow skipped the delay';
end $$;

-- A plain request by username gives no such consent: Ann following Cat back stays pending.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$ begin perform public.request_follow('ann'); end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$ begin
  assert (select via from public.my_connections() where kind = 'request' and username = 'cat') is null, 'plain request marked';
  assert public.request_follow('cat') = 'pending', 'follow back without an invite was auto-accepted';
  -- Ann declines Cat; the decline stays sticky even if Cat opens Ann's link.
  perform public.respond_follow('cat', false);
  -- Her own link: the app says so, and it cannot be redeemed.
  assert (select relation from public.invite_preview((select code from codes where who = 'ann'))) = 'self', 'own link';
  assert (select count(*) from public.redeem_invite((select code from codes where who = 'ann'))) = 0, 'redeemed own invite';
end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert (select relation from public.redeem_invite((select code from codes where who = 'ann'))) = 'pending',
    'declined requester should see pending';
end $$;
reset role;
do $$ begin
  assert (select status from public.follows where follower_id = 'f0000000-0000-0000-0000-00000000000c'
          and followee_id = 'f0000000-0000-0000-0000-00000000000a') = 'declined', 'invite undid a sticky decline';
end $$;
set local role authenticated;

-- Blocks hide the code both ways; a minor cannot open it.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000d"}';
do $$ begin perform public.block_user('ann'); end $$;
do $$ begin
  assert (select count(*) from public.invite_preview((select code from codes where who = 'ann'))) = 0, 'blocked preview';
  assert (select count(*) from public.redeem_invite((select code from codes where who = 'ann'))) = 0, 'blocked redeem';
end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000e"}';
do $$ begin
  begin perform public.redeem_invite((select code from codes where who = 'ann')); raise exception 'minor redeemed';
    exception when insufficient_privilege then null; end;
  begin perform public.my_invite_code(); raise exception 'minor made a code';
    exception when insufficient_privilege then null; end;
end $$;

-- Ann rotates: the old link is dead at once, the new one works.
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000a"}';
do $$
declare old text := (select code from codes where who = 'ann'); fresh text;
begin
  fresh := public.rotate_invite_code();
  assert fresh <> old, 'rotation kept the code';
  assert public.my_invite_code() = fresh, 'my_invite_code after rotation';
  update codes set code = fresh where who = 'ann';
  insert into codes values ('ann_old', old);
end $$;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000c"}';
do $$ begin
  assert (select count(*) from public.invite_preview((select code from codes where who = 'ann_old'))) = 0, 'old code previews';
  assert (select count(*) from public.redeem_invite((select code from codes where who = 'ann_old'))) = 0, 'old code redeemed';
  assert (select username from public.invite_preview((select code from codes where who = 'ann'))) = 'ann', 'new code';
end $$;

-- Rate limits: invite lookups (unknown codes too) and rotations are capped.
reset role;
delete from public.rate_events where user_id = 'f0000000-0000-0000-0000-00000000000d';
set local role authenticated;
set local request.jwt.claims = '{"sub": "f0000000-0000-0000-0000-00000000000d"}';
do $$ begin
  for i in 1..15 loop perform public.invite_preview('zzzzzzzzzzzz'); perform public.redeem_invite('zzzzzzzzzzzz'); end loop;
  begin perform public.redeem_invite('zzzzzzzzzzzz'); raise exception 'invite lookups not capped';
    exception when program_limit_exceeded then null; end;
  for i in 1..10 loop perform public.rotate_invite_code(); end loop;
  begin perform public.rotate_invite_code(); raise exception 'rotation not capped';
    exception when program_limit_exceeded then null; end;
end $$;

-- Deleting an account deletes its code.
reset role;
delete from auth.users where id = 'f0000000-0000-0000-0000-00000000000a';
do $$ begin
  assert not exists (select 1 from public.friend_invites where user_id = 'f0000000-0000-0000-0000-00000000000a'),
    'invite outlived the account';
end $$;
\echo 'friend_invites_test: all assertions passed'
rollback;
