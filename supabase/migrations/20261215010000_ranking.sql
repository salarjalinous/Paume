-- Paume ranking (docs/specs/ranking.md). Data model approved by the founder 2026-12-15.
--
-- Each player keeps a personal ranked list of courts they have played, built by binary
-- insertion ("which court did you like more?"). Every answer is stored as a pairwise
-- comparison; a nightly Bradley-Terry fit over everyone's comparisons gives each court
-- a 0 to 10 score, shown only with at least 10 players and always beside that count.
--
-- Rules enforced here:
--   Rule 3: only courts with the player's own verified check-in can be ranked or compared
--     (save_ranking drops anything else); saves are rate limited; the aggregate uses only
--     each player's latest answer per pair, so repeating an answer adds no weight.
--   Rule 1: lists and comparisons are private to their owner. Clients read aggregate
--     scores of public courts only.
--   Rule 2: scores are computed server side, never written by clients.

create table public.court_rankings (
  user_id uuid not null references auth.users (id) on delete cascade,
  court_id uuid not null references public.courts (id) on delete cascade,
  -- 1 is the player's favorite. Contiguous per player; rewritten whole on each save.
  position integer not null check (position >= 1),
  updated_at timestamptz not null default now(),
  primary key (user_id, court_id)
);

create table public.ranking_comparisons (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  winner_court_id uuid not null references public.courts (id) on delete cascade,
  loser_court_id uuid not null references public.courts (id) on delete cascade,
  -- "Too close to call": counts as half a win each.
  tie boolean not null default false,
  created_at timestamptz not null default now(),
  check (winner_court_id <> loser_court_id)
);
create index ranking_comparisons_created_idx on public.ranking_comparisons (created_at);
create index ranking_comparisons_user_idx on public.ranking_comparisons (user_id, created_at desc);
-- Foreign keys cascade on court deletes; index the loser side too.
create index ranking_comparisons_loser_idx on public.ranking_comparisons (loser_court_id);
create index ranking_comparisons_winner_idx on public.ranking_comparisons (winner_court_id);
create index court_rankings_court_idx on public.court_rankings (court_id);

-- Nightly aggregate. Readable by everyone, but only rows with 10 players or more.
create table public.court_scores (
  court_id uuid primary key references public.courts (id) on delete cascade,
  score numeric(3, 1) not null check (score between 0 and 10),
  players integer not null check (players >= 0),
  comparisons integer not null check (comparisons >= 0),
  computed_at timestamptz not null default now()
);

alter table public.court_rankings enable row level security;
alter table public.ranking_comparisons enable row level security;
alter table public.court_scores enable row level security;
revoke all on public.court_rankings, public.ranking_comparisons, public.court_scores from anon, authenticated;

create policy court_rankings_own_read on public.court_rankings
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.court_rankings to authenticated;

-- The courts subquery runs under the caller's courts policy, so private and removed
-- courts never show a score.
create policy court_scores_public_read on public.court_scores
  for select to anon, authenticated
  using (players >= 10 and exists (select 1 from public.courts c where c.id = court_id));
grant select (court_id, score, players, computed_at) on public.court_scores to anon, authenticated;

-- Writing ------------------------------------------------------------------------------

-- Replaces the caller's list (best first) and records the answers that placed a court.
-- p_comparisons: [{"winner": uuid, "loser": uuid, "tie": bool}], at most 20 per save.
-- Courts without the caller's verified check-in, or not public, are dropped, and so are
-- comparisons that name them. Returns the number of courts saved.
create function public.save_ranking(p_list uuid[], p_comparisons jsonb default '[]') returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  saved int;
begin
  if me is null then raise exception 'Sign in to rank courts.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot rank courts right now.' using errcode = 'insufficient_privilege';
  end if;
  if p_list is null or cardinality(p_list) > 500 or array_position(p_list, null) is not null then
    raise exception 'That list is not valid.' using errcode = 'invalid_parameter_value';
  end if;
  if p_comparisons is null or jsonb_typeof(p_comparisons) <> 'array' or jsonb_array_length(p_comparisons) > 20 then
    raise exception 'Those answers are not valid.' using errcode = 'invalid_parameter_value';
  end if;
  begin
    perform public.bump_rate('save_ranking', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'Too many changes to your list. Try again later.' using errcode = 'program_limit_exceeded';
  end;

  if to_regclass('pg_temp._ranking_eligible') is null then
    create temp table pg_temp._ranking_eligible (court_id uuid primary key, pos int) on commit drop;
  else
    truncate pg_temp._ranking_eligible;
  end if;
  insert into pg_temp._ranking_eligible (court_id, pos)
    select l.court_id, row_number() over (order by l.first_ord)
    from (
      select x.court_id, min(x.ord) as first_ord
      from unnest(p_list) with ordinality x(court_id, ord)
      group by x.court_id
    ) l
    join public.courts c on c.id = l.court_id
    where public.court_is_public(c)
      and exists (
        select 1 from public.checkins ci
        where ci.user_id = me and ci.court_id = l.court_id and ci.status = 'verified'
      );

  delete from public.court_rankings where user_id = me;
  insert into public.court_rankings (user_id, court_id, position)
    select me, e.court_id, e.pos from pg_temp._ranking_eligible e;
  get diagnostics saved = row_count;

  insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, tie)
    select me, w.court_id, l.court_id, coalesce((x ->> 'tie')::boolean, false)
    from jsonb_array_elements(p_comparisons) x
    join pg_temp._ranking_eligible w on w.court_id::text = x ->> 'winner'
    join pg_temp._ranking_eligible l on l.court_id::text = x ->> 'loser'
    where jsonb_typeof(x) = 'object' and w.court_id <> l.court_id
      and coalesce(jsonb_typeof(x -> 'tie'), 'boolean') = 'boolean';
  return saved;
end;
$$;

-- Nightly score ----------------------------------------------------------------------

-- Bradley-Terry by minorization-maximization (Hunter 2004) over the last 12 months:
-- each player's latest answer per pair of public courts, ties as half a win each, and
-- one virtual win and loss against an average court so that thin records stay near 5.
-- Score = 10 * p / (1 + p) with strengths normalized to a geometric mean of 1.
create function public.compute_court_scores(p_iterations integer default 100) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  n int;
  i int;
begin
  if to_regclass('pg_temp._bt_games') is not null then
    drop table pg_temp._bt_games, pg_temp._bt_pairs, pg_temp._bt_strength;
  end if;
  create temp table pg_temp._bt_games on commit drop as
    select distinct on (rc.user_id, least(rc.winner_court_id, rc.loser_court_id), greatest(rc.winner_court_id, rc.loser_court_id))
      rc.user_id, rc.winner_court_id as winner, rc.loser_court_id as loser, rc.tie
    from public.ranking_comparisons rc
    join public.courts cw on cw.id = rc.winner_court_id
    join public.courts cl on cl.id = rc.loser_court_id
    where rc.created_at > now() - interval '12 months'
      and public.court_is_public(cw) and public.court_is_public(cl)
    order by rc.user_id, least(rc.winner_court_id, rc.loser_court_id), greatest(rc.winner_court_id, rc.loser_court_id),
      rc.created_at desc, rc.id desc;

  create temp table pg_temp._bt_pairs on commit drop as
    select least(winner, loser) as a, greatest(winner, loser) as b, count(*)::float8 as games
    from pg_temp._bt_games group by 1, 2;

  create temp table pg_temp._bt_strength on commit drop as
    select s.court_id,
      sum(s.win) + 1.0 as wins,
      count(distinct s.user_id) as players,
      count(*) as comparisons,
      1.0::float8 as p
    from (
      select user_id, winner as court_id, case when tie then 0.5 else 1.0 end as win from pg_temp._bt_games
      union all
      select user_id, loser, case when tie then 0.5 else 0.0 end from pg_temp._bt_games
    ) s
    group by s.court_id;
  alter table pg_temp._bt_strength add primary key (court_id);

  for i in 1..p_iterations loop
    update pg_temp._bt_strength t
      set p = t.wins / (d.denom + 2.0 / (t.p + 1.0))
      from (
        select x.court_id, sum(x.games / (x.p_self + x.p_other)) as denom
        from (
          select pr.a as court_id, pr.games, sa.p as p_self, sb.p as p_other
            from pg_temp._bt_pairs pr join pg_temp._bt_strength sa on sa.court_id = pr.a join pg_temp._bt_strength sb on sb.court_id = pr.b
          union all
          select pr.b, pr.games, sb.p, sa.p
            from pg_temp._bt_pairs pr join pg_temp._bt_strength sa on sa.court_id = pr.a join pg_temp._bt_strength sb on sb.court_id = pr.b
        ) x
        group by x.court_id
      ) d
      where d.court_id = t.court_id;
    update pg_temp._bt_strength set p = p / (select exp(avg(ln(p))) from pg_temp._bt_strength);
  end loop;

  delete from public.court_scores s where not exists (select 1 from pg_temp._bt_strength b where b.court_id = s.court_id);
  insert into public.court_scores (court_id, score, players, comparisons, computed_at)
    select court_id, round((10 * p / (1 + p))::numeric, 1), players, comparisons, now() from pg_temp._bt_strength
    on conflict (court_id) do update
      set score = excluded.score, players = excluded.players, comparisons = excluded.comparisons,
          computed_at = excluded.computed_at;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Court summary, now with the score and the caller's own rank -------------------------

create or replace function public.court_summary(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  rows as (
    select r.meters, r.created_at from public.court_ratings r join court on court.id = r.court_id
    where r.status = 'counted' and r.created_at > now() - interval '12 months'
  ),
  meter as (
    select k.k, k.ord, round(avg((r.meters ->> k.k)::numeric), 1) as mean, count(*) as n
    from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'booking', 'value'])
      with ordinality k(k, ord)
    join rows r on r.meters ? k.k
    group by k.k, k.ord
    having count(*) >= 3
  ),
  wait as (
    select r.meters ->> 'wait' as w, count(*) as n from rows r where r.meters ? 'wait' group by 1
  ),
  amenity as (
    select a.key, count(*) filter (where a.value = 'true'::jsonb) as yes, count(*) as n
    from rows r cross join lateral jsonb_each(r.meters -> 'amenities') a
    where r.meters ? 'amenities'
    group by a.key
    having count(*) >= 3
  ),
  score as (
    select s.score, s.players from public.court_scores s join court on court.id = s.court_id
  )
  select jsonb_build_object(
    'ratings', (select count(*) from rows),
    'last_rated_on', (
      select (max(created_at) at time zone 'America/New_York')::date from rows having count(*) >= 3
    ),
    'meters', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'mean', mean, 'n', n) order by ord) from meter), '[]'::jsonb
    ),
    'wait', (
      select jsonb_object_agg(w, n) || jsonb_build_object('n', sum(n)) from wait having sum(n) >= 3
    ),
    'amenities', coalesce(
      (select jsonb_object_agg(key, jsonb_build_object('yes', yes, 'n', n)) from amenity), '{}'::jsonb
    ),
    'score', (select score from score where players >= 10),
    'score_players', coalesce((select players from score), 0),
    'your_rank', (
      select cr.position from public.court_rankings cr join court on court.id = cr.court_id
      where cr.user_id = auth.uid()
    )
  )
  where exists (select 1 from court)
$$;

revoke all on function public.save_ranking(uuid[], jsonb) from public, anon;
grant execute on function public.save_ranking(uuid[], jsonb) to authenticated;
revoke all on function public.compute_court_scores(integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.compute_court_scores(integer) to service_role;
  end if;
end $$;
revoke all on function public.court_summary(uuid) from public;
grant execute on function public.court_summary(uuid) to anon, authenticated;

-- Nightly at 3:23 New York winter time where pg_cron exists (hosted Supabase). CI has none.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('compute-court-scores', '23 8 * * *', 'select public.compute_court_scores()');
  end if;
end $$;
