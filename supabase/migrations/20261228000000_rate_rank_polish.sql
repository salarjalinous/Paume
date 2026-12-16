-- Rate and rank polish (docs/specs/ranking.md, docs/specs/ratings.md), from the 2026-12-16
-- blind tester review (items 14 and 16).
--
--   remove_ranked_court   take a court off your list; your head-to-head picks for it go too
--   move_ranked_court     move a court up or down; each court passed is stored as a pick
--   court_rating_trust    how answers spread per meter, and regulars versus first visits
--   'ratings' reports     report_content(kind 'ratings', target = the court); 2 reporters open
--                         a ratings_reported review item for the court
--
-- Rules enforced here:
--   Rule 3: only the caller's own list changes; a move stores a pick only between two courts
--     the caller has a verified check-in at, both public (save_ranking's rule). Edits share
--     save_ranking's rate limit. Scores stay server side: the nightly fit reads the picks.
--   Rule 2: every figure in court_rating_trust needs 3 answers, the same minimum as the court
--     page's meters (ratings_aggregate); a group (regulars, first visits) needs 3 players.
--   Rule 1: lists, picks and single ratings stay private. The trust figures are aggregates
--     of public courts only, readable signed out like court_summary.
--   Rule 5: ratings can be reported. A report never hides a rating by itself: a reviewer
--     decides (resolve_rating_hold or a moderator), so a flag cannot be used to bury a court.

-- Used only inside function bodies, so it may be added in the same migration (as in
-- 20261215000000_ratings.sql).
alter type public.review_kind add value if not exists 'ratings_reported';

-- Ranked list edits ----------------------------------------------------------------------

-- Shared by the two edits: signed in, not suspended, within save_ranking's limits, and
-- serialized per player so two edits from two phones cannot interleave.
create function public.ranking_edit_guard() returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to rank courts.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.profiles p where p.id = me and p.suspended_at is not null) then
    raise exception 'This account cannot rank courts right now.' using errcode = 'insufficient_privilege';
  end if;
  begin
    perform public.bump_rate('save_ranking', 30, 100);
  exception when program_limit_exceeded then
    raise exception 'Too many changes to your list. Try again later.' using errcode = 'program_limit_exceeded';
  end;
  perform pg_advisory_xact_lock(hashtextextended('court_rankings:' || me::text, 0));
  return me;
end;
$$;
revoke all on function public.ranking_edit_guard() from public, anon, authenticated;

-- The caller's list, best first, renumbered 1..n with no gaps.
create function public.ranking_renumber(p_user uuid) returns uuid[]
language plpgsql volatile security definer set search_path = '' as $$
declare out uuid[];
begin
  with o as (
    select r.court_id, row_number() over (order by r.position, r.updated_at, r.court_id)::int as pos
    from public.court_rankings r where r.user_id = p_user
  )
  update public.court_rankings r set position = o.pos, updated_at = now()
    from o where r.user_id = p_user and r.court_id = o.court_id and r.position <> o.pos;
  select coalesce(array_agg(r.court_id order by r.position), '{}') into out
    from public.court_rankings r where r.user_id = p_user;
  return out;
end;
$$;
revoke all on function public.ranking_renumber(uuid) from public, anon, authenticated;

-- Takes a court off the caller's list and withdraws every pick the caller made about it,
-- so the nightly score no longer counts an opinion the player took back. Returns the list.
-- A court that is not on the list changes nothing (its picks still go: the player asked).
create function public.remove_ranked_court(p_court_id uuid) returns uuid[]
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid;
begin
  if p_court_id is null then raise exception 'That court is not valid.' using errcode = 'invalid_parameter_value'; end if;
  me := public.ranking_edit_guard();
  delete from public.court_rankings where user_id = me and court_id = p_court_id;
  delete from public.ranking_comparisons
    where user_id = me and (winner_court_id = p_court_id or loser_court_id = p_court_id);
  return public.ranking_renumber(me);
end;
$$;

-- Moves a court on the caller's list: p_steps < 0 is up (better), > 0 is down, clamped to
-- the list. Each court it passes becomes a pick: moving up past a court says "I like this
-- one more", moving down says the opposite. The newest pick per pair is the one the nightly
-- fit uses, so a move overrides the answer that placed the court. Returns the list.
create function public.move_ranked_court(p_court_id uuid, p_steps integer) returns uuid[]
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid;
  cur int;
  n int;
  target int;
begin
  if p_court_id is null or p_steps is null or p_steps = 0 or abs(p_steps) > 20 then
    raise exception 'That move is not valid.' using errcode = 'invalid_parameter_value';
  end if;
  me := public.ranking_edit_guard();
  -- Start from a clean 1..n, whatever an older client left.
  perform public.ranking_renumber(me);
  select r.position into cur from public.court_rankings r where r.user_id = me and r.court_id = p_court_id;
  if cur is null then
    raise exception 'That court is not on your list.' using errcode = 'no_data_found';
  end if;
  select count(*) into n from public.court_rankings r where r.user_id = me;
  target := greatest(1, least(n, cur + p_steps));
  if target = cur then return public.ranking_renumber(me); end if;

  -- Picks against each court passed, only where both courts are rankable now (Rule 3).
  insert into public.ranking_comparisons (user_id, winner_court_id, loser_court_id, tie)
    select me,
      case when target < cur then p_court_id else r.court_id end,
      case when target < cur then r.court_id else p_court_id end,
      false
    from public.court_rankings r
    join public.courts c on c.id = r.court_id
    join public.courts self on self.id = p_court_id
    where r.user_id = me and r.court_id <> p_court_id
      and r.position between least(cur, target) and greatest(cur, target)
      and public.court_is_public(c) and public.court_is_public(self)
      and exists (select 1 from public.checkins k where k.user_id = me and k.court_id = r.court_id and k.status = 'verified')
      and exists (select 1 from public.checkins k where k.user_id = me and k.court_id = p_court_id and k.status = 'verified');

  update public.court_rankings r
    set position = case
      when r.court_id = p_court_id then target
      when target < cur then r.position + 1
      else r.position - 1
    end,
    updated_at = now()
    where r.user_id = me
      and (r.court_id = p_court_id or r.position between least(cur, target) and greatest(cur, target));
  return public.ranking_renumber(me);
end;
$$;

revoke all on function public.remove_ranked_court(uuid) from public, anon;
grant execute on function public.remove_ranked_court(uuid) to authenticated;
revoke all on function public.move_ranked_court(uuid, integer) from public, anon;
grant execute on function public.move_ranked_court(uuid, integer) to authenticated;

-- Trust layer -----------------------------------------------------------------------------

-- What sits behind a court's meters, as aggregates only:
--   distribution   per scale meter with 3 answers or more: how many players chose 1 to 5
--   regulars       raters with 3 or more verified visits (New York days) at the court or its
--                  venue by the time they rated: players and per-meter means, each from 3
--   first_visits   raters whose rating came from their first verified visit there, the same
--   regular_visits the visit count that makes a regular (3)
-- Counted ratings in the last 12 months, the surface meter where it is attributed, as in
-- ratings_aggregate. Null for a court that is not public. A group under 3 players is null.
-- Every figure needs 3 different players (not 3 ratings from one player). A rating joins
-- these figures at the friends release time of its day (New York midnight two days later),
-- so the regulars count never moves the moment a regular rates (Rule 1).
create function public.court_rating_trust(p_court_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with court as (
    select c.id, c.venue_id from public.courts c where c.id = p_court_id and public.court_is_public(c)
  ),
  place as (
    select x.id from public.courts x join court
      on x.id = court.id or (court.venue_id is not null and x.venue_id = court.venue_id)
  ),
  rated as (
    select r.id, r.user_id, r.court_id, r.surface_court_id, r.meters,
      (select count(distinct k.played_on) from public.checkins k join place on place.id = k.court_id
        where k.user_id = r.user_id and k.status = 'verified' and k.checked_in_at <= r.created_at) as visits
    from public.court_ratings r
    where r.status = 'counted' and r.created_at > now() - interval '12 months'
      and (r.created_at at time zone 'America/New_York')::date <= (now() at time zone 'America/New_York')::date - 2
      and (r.court_id = p_court_id or r.surface_court_id = p_court_id)
      and exists (select 1 from court)
  ),
  vals as (
    select r.user_id, r.visits, k.k, (r.meters ->> k.k)::numeric as v
    from rated r
    cross join unnest(array['nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value']) k(k)
    where r.court_id = p_court_id and r.meters ? k.k
    union all
    select r.user_id, r.visits, 'surface', (r.meters ->> 'surface')::numeric
    from rated r
    where r.meters ? 'surface'
      and ((r.court_id = p_court_id and r.surface_court_id is null) or r.surface_court_id = p_court_id)
  ),
  ord as (
    select k, ord from unnest(array['surface', 'nets_lines', 'cleanliness', 'lighting', 'wind', 'shade', 'air', 'temperature', 'booking', 'value'])
      with ordinality o(k, ord)
  ),
  dist as (
    select v.k, o.ord, count(*) as n,
      jsonb_build_array(
        count(*) filter (where v.v = 1), count(*) filter (where v.v = 2), count(*) filter (where v.v = 3),
        count(*) filter (where v.v = 4), count(*) filter (where v.v = 5)
      ) as counts
    from vals v join ord o on o.k = v.k
    group by v.k, o.ord
    having count(distinct v.user_id) >= 3
  ),
  grouped as (
    select case when v.visits >= 3 then 'regulars' when v.visits <= 1 then 'first_visits' end as g, v.*
    from vals v
  ),
  group_meter as (
    select g.g, g.k, o.ord, round(avg(g.v), 1) as mean, count(*) as n
    from grouped g join ord o on o.k = g.k
    where g.g is not null
    group by g.g, g.k, o.ord
    having count(distinct g.user_id) >= 3
  ),
  group_players as (
    select g, count(distinct r.user_id) as players
    from (
      select case when visits >= 3 then 'regulars' when visits <= 1 then 'first_visits' end as g, user_id from rated
    ) r
    where g is not null
    group by g
    having count(distinct r.user_id) >= 3
  )
  select jsonb_build_object(
    'distribution', coalesce(
      (select jsonb_agg(jsonb_build_object('id', k, 'n', n, 'counts', counts) order by ord) from dist), '[]'::jsonb
    ),
    'regulars', (
      select jsonb_build_object('players', gp.players, 'meters', coalesce(
        (select jsonb_agg(jsonb_build_object('id', m.k, 'mean', m.mean, 'n', m.n) order by m.ord)
          from group_meter m where m.g = 'regulars'), '[]'::jsonb))
      from group_players gp where gp.g = 'regulars'
    ),
    'first_visits', (
      select jsonb_build_object('players', gp.players, 'meters', coalesce(
        (select jsonb_agg(jsonb_build_object('id', m.k, 'mean', m.mean, 'n', m.n) order by m.ord)
          from group_meter m where m.g = 'first_visits'), '[]'::jsonb))
      from group_players gp where gp.g = 'first_visits'
    ),
    'regular_visits', 3
  )
  where exists (select 1 from court)
$$;
revoke all on function public.court_rating_trust(uuid) from public;
grant execute on function public.court_rating_trust(uuid) to anon, authenticated;

-- Reporting ratings ----------------------------------------------------------------------
--
-- Single ratings are never shown to other players, so a report names the court's ratings:
-- report_content('ratings', <court id>, reason). report_content's generic branch stores it
-- with no target user; only the allowed kinds change here. Once 2 different players have an
-- open report on a court's ratings in 30 days, one ratings_reported review item opens for
-- the court (the ratings integrity reviewer's queue, beside rating_burst). Nothing is hidden
-- automatically.

alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('user', 'checkin', 'photo', 'brief', 'ratings'));

create function public.queue_reported_ratings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reporters int;
begin
  if not exists (select 1 from public.courts c where c.id = new.target_id and public.court_is_public(c)) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ratings_reported:' || new.target_id::text, 0));
  select count(distinct r.reporter_id) into reporters
    from public.content_reports r
    where r.target_kind = 'ratings' and r.target_id = new.target_id and r.status = 'open'
      and r.created_at > now() - interval '30 days';
  if reporters >= 2 and not exists (
    select 1 from public.review_queue q
    where q.kind::text = 'ratings_reported' and q.court_id = new.target_id and q.status = 'open'
  ) then
    insert into public.review_queue (kind, court_id, payload)
      values ('ratings_reported', new.target_id, jsonb_build_object('reporters', reporters, 'reason', new.reason));
  end if;
  return new;
end;
$$;
revoke all on function public.queue_reported_ratings() from public, anon, authenticated;

create trigger content_reports_queue_ratings
  after insert on public.content_reports
  for each row when (new.target_kind = 'ratings')
  execute function public.queue_reported_ratings();
