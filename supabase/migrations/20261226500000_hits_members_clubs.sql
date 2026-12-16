-- Security review follow-ups for Batch 3 (appsec review 2026-12-16).
-- Hits are only for courts anyone can play (public, permit, pay and play), never members
-- clubs or schools (AGENTS.md court rule 1: never expose activity at members clubs). A hit
-- link at such a court is dead, it cannot be planned, and it leaves Stadium. Grants on the
-- replaced functions are unchanged (create or replace keeps them).

create or replace function public.hit_preview_json(h public.hits) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'code', h.code,
    'status', h.status,
    'starts_at', h.starts_at,
    'duration_min', h.duration_min,
    'spots', h.spots,
    'spots_left', case when h.status = 'open' then greatest(h.spots - (
      select count(*) from public.hit_players p where p.hit_id = h.id and p.status = 'in'
    ), 0) else 0 end,
    'level', h.level,
    'court_id', c.id,
    'court_name', c.name,
    'venue_name', v.name,
    'borough', c.borough,
    'host_username', pr.username
  )
  from public.courts c
  left join public.venues v on v.id = h.venue_id
  left join public.profiles pr on pr.id = h.host_id
  where c.id = h.court_id and public.court_is_public(c) and c.access in ('public', 'permit', 'pay_and_play')
    and h.starts_at > now() - interval '24 hours'
$$;

create or replace function public.create_hit(
  p_court_id uuid,
  p_starts_at timestamptz,
  p_duration_min integer default 90,
  p_spots integer default 1,
  p_level text default null,
  p_note text default null
) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := public.require_social();
  c public.courts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_code text;
begin
  select * into c from public.courts where id = p_court_id;
  if c.id is null or not public.court_is_public(c) or c.access not in ('public', 'permit', 'pay_and_play') then
    raise exception 'Pick a court from the map.' using errcode = 'invalid_parameter_value';
  end if;
  if p_starts_at is null or p_starts_at <= now() or p_starts_at > now() + interval '15 days' then
    raise exception 'Pick a time in the next two weeks.' using errcode = 'invalid_parameter_value';
  end if;
  if extract(second from p_starts_at) <> 0 or extract(minute from p_starts_at) not in (0, 30) then
    raise exception 'Start on the hour or the half hour.' using errcode = 'invalid_parameter_value';
  end if;
  if p_duration_min is null or p_duration_min not between 30 and 240 or p_duration_min % 30 <> 0 then
    raise exception 'Play for 30 minutes to 4 hours.' using errcode = 'invalid_parameter_value';
  end if;
  if p_spots is null or p_spots not between 1 and 3 then
    raise exception 'Invite 1 to 3 players.' using errcode = 'invalid_parameter_value';
  end if;
  if p_level is not null and p_level not in ('newer', '3.0', '3.5', '4.0', '4.5', '5.0+') then
    raise exception 'That level is not one of the choices.' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_note) > 140 then
    raise exception 'Keep the note to 140 characters.' using errcode = 'invalid_parameter_value';
  end if;
  if not public.text_is_allowed(v_note) then
    raise exception 'That note is not allowed.' using errcode = 'check_violation';
  end if;

  begin
    perform public.bump_rate('create_hit', null, 10);
  exception when program_limit_exceeded then
    raise exception 'That is the most hits for today. Try again tomorrow.' using errcode = 'program_limit_exceeded';
  end;

  loop
    v_code := public.hit_new_code();
    exit when not exists (select 1 from public.hits h where h.code = v_code);
  end loop;
  insert into public.hits (host_id, court_id, venue_id, starts_at, duration_min, spots, level, note, code)
    values (me, c.id, c.venue_id, p_starts_at, p_duration_min, p_spots, p_level, v_note, v_code);
  return v_code;
end;
$$;

create or replace function public.my_hits()
returns table (
  code text, status text, starts_at timestamptz, duration_min integer, court_id uuid, court_name text,
  venue_name text, role text, spots integer, players_in integer
)
language sql stable security definer set search_path = '' as $$
  select h.code, h.status, h.starts_at, h.duration_min::int, c.id, c.name, v.name,
    case when h.host_id = (select auth.uid()) then 'host' else 'in' end,
    h.spots::int,
    (select count(*)::int from public.hit_players p where p.hit_id = h.id and p.status = 'in')
  from public.hits h
  join public.courts c on c.id = h.court_id and public.court_is_public(c)
    and c.access in ('public', 'permit', 'pay_and_play')
  left join public.venues v on v.id = h.venue_id
  where h.starts_at + make_interval(mins => h.duration_min::int) > now()
    and (
      h.host_id = (select auth.uid())
      or exists (
        select 1 from public.hit_players p
        where p.hit_id = h.id and p.user_id = (select auth.uid()) and p.status = 'in'
      )
    )
  order by h.starts_at, h.code
  limit 20
$$;
