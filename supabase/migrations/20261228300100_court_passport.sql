-- NYC Court Passport (docs/specs/hit-log.md, "Court Passport"; blind tester review
-- 2026-12-16, "NYC Court Passport: a season-long collection"). The passport is the NYC goals
-- idea at full size: one stamp per place played, a page per borough. The player's stamps are
-- worked out on the phone from their own verified check-ins (like NYC goals); the server
-- gives only the size of each page: how many places in each borough can be stamped.
--
-- Rules enforced here:
--   Rule 1 and Rule 4: only public, permit and pay and play places count. Members clubs,
--     schools, unknown access and anything clients cannot see (court_is_public) never do.
--     Approved rows only, as for points. A place is a venue (a Parks site and its bubble
--     are one) or a court with no venue.
--     The app applies the same filter to visits, and also refuses visits on a day the court
--     was closed or out of season (the server's court_not_scoring and outside_hours reasons
--     on the check-in, and the court's season).
--   Facts about the public catalog only: counts per borough, no player data. SECURITY
--     INVOKER, so the courts RLS policy applies to the caller as well.

create function public.passport_places()
returns table (borough text, places integer)
language sql stable set search_path = '' as $$
  select b.name, count(distinct coalesce('venue:' || c.venue_id::text, 'court:' || c.id::text))::int
  from public.courts c
  join (values ('manhattan', 'Manhattan'), ('brooklyn', 'Brooklyn'), ('queens', 'Queens'),
               ('bronx', 'Bronx'), ('staten island', 'Staten Island')) as b(k, name)
    on b.k = regexp_replace(lower(btrim(coalesce(c.borough, ''))), '^the\s+', '')
  -- court_is_public spelled out: clients may read only some courts columns, so the whole row
  -- cannot be passed to it under the caller's role.
  where not c.opted_out and c.access <> 'private' and c.status <> 'removed'
    and c.review_status = 'approved'
    and c.access in ('public', 'permit', 'pay_and_play')
  group by b.name
$$;
revoke all on function public.passport_places() from public;
grant execute on function public.passport_places() to anon, authenticated;
