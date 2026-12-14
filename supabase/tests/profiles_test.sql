-- Profiles: created on sign-up, own row only, username rules.
\set ON_ERROR_STOP on
begin;

insert into auth.users (id) values
  ('40000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002');

do $$
begin
  assert (select count(*) from public.profiles where id in (
    '40000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002')) = 2,
    'profiles not created on sign-up';
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub": "40000000-0000-0000-0000-000000000001"}';

do $$
begin
  assert public.username_available('salar'), 'free name reported taken';
  update public.profiles set username = 'salar' where id = auth.uid();
  assert not public.username_available('SALAR'), 'taken name reported free (case)';
  assert not public.username_available('admin'), 'reserved name reported free';
  assert not public.username_available('a b'), 'invalid name reported free';
  assert (select count(*) from public.profiles) = 1, 'user sees other profiles';

  begin
    update public.profiles set username = 'Salar!' where id = auth.uid();
    raise exception 'invalid username accepted';
  exception when check_violation then null;
  end;
  begin
    update public.profiles set username = 'paume' where id = auth.uid();
    raise exception 'reserved username accepted';
  exception when check_violation then null;
  end;
  begin
    update public.profiles set visibility = 'public' where id = auth.uid();
    raise exception 'client changed visibility';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set age_band = '18_plus' where id = auth.uid();
    raise exception 'client set its own age band';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims = '{"sub": "40000000-0000-0000-0000-000000000002"}';
do $$
begin
  begin
    update public.profiles set username = 'salar' where id = auth.uid();
    raise exception 'duplicate username accepted';
  exception when unique_violation then null;
  end;
  -- Updating someone else's row silently matches nothing under RLS.
  update public.profiles set bio = 'x' where id = '40000000-0000-0000-0000-000000000001';
end $$;

reset role;
do $$
begin
  assert (select bio from public.profiles where id = '40000000-0000-0000-0000-000000000001') is null,
    'user 2 edited user 1';
end $$;

set local role anon;
do $$
begin
  begin
    perform 1 from public.profiles;
    raise exception 'anon read profiles';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
\echo 'profiles_test: all assertions passed'
rollback;
