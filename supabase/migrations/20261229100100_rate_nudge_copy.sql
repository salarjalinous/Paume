-- The rate nudge no longer names the court on the lock screen (counsel review 2026-12-16,
-- docs/specs/notifications.md). A lock screen is seen by anyone near the phone; "Rate
-- McCarren?" the morning after says where the player was. The title is now "Rate
-- yesterday's court?"; the court shows only inside the app, on the rate screen the URL opens.
-- Same signature, grants and schedule as 20261228400000_alerts_permits.sql; only the copy.

create or replace function public.enqueue_rate_nudges(p_now timestamptz default now()) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  lt timestamp := p_now at time zone 'America/New_York';
  r record;
  n int := 0;
begin
  if extract(hour from lt) not between 9 and 11 then return 0; end if;
  for r in
    select distinct on (ck.user_id) ck.id, ck.user_id, ck.court_id, ck.checked_in_at
    from public.checkins ck join public.courts c on c.id = ck.court_id
    where ck.status = 'verified'
      and (ck.checked_in_at at time zone 'America/New_York')::date = lt::date - 1
      and ck.checked_in_at > p_now - interval '47 hours'
      and ck.checked_in_at <= p_now
      and public.court_is_public(c)
      and not ('outside_hours' = any (ck.reasons)) and public.court_open_at(c.hours, ck.checked_in_at)
      and not exists (select 1 from public.court_ratings x where x.checkin_id = ck.id)
      and not exists (
        select 1 from public.court_ratings x
        where x.user_id = ck.user_id and x.court_id = ck.court_id and x.created_at > p_now - interval '7 days'
      )
      and not exists (select 1 from public.profiles p where p.id = ck.user_id and p.suspended_at is not null)
    order by ck.user_id, ck.checked_in_at desc, ck.id
  loop
    if public.notify_enqueue_planned(
      r.user_id, 'rate_nudge', 'Rate yesterday''s court?',
      'Ratings stay open for 48 hours after you play.',
      '/rate/' || r.id, format('rate_nudge:%s', r.id), r.checked_in_at + interval '48 hours', p_now) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.enqueue_rate_nudges(timestamptz) from public, anon, authenticated;

-- Nudges already queued with a court name go out with the new copy.
update public.notification_outbox
set title = 'Rate yesterday''s court?', body = 'Ratings stay open for 48 hours after you play.'
where kind = 'rate_nudge' and status = 'pending';
