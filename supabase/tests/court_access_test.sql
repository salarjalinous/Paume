-- court_access: who can play and what it costs. Clients read prices only for courts they
-- can read (Rule 1, Rule 4), never write them, and every price keeps its source.
-- Run after migrations, as a superuser. Fails (raises) on the first broken rule.
\set ON_ERROR_STOP on
begin;

insert into public.courts (id, name, location, court_count, surfaces, access, status, review_status, source_name, source_id, source_license, opted_out,
                           operator, website_url, access_note, access_checked_on) values
  ('c1000000-0000-0000-0000-000000000001', 'Parks courts', 'SRID=4326;POINT(-73.9621 40.7896)', 6, '{hard}', 'permit', 'open', 'approved', 't', 'parks', 'test', false,
    'NYC Parks', 'https://www.nycgovparks.org/parks/test', 'Season permit needed April to November.', '2026-12-15'),
  ('c1000000-0000-0000-0000-000000000002', 'Backyard court', 'SRID=4326;POINT(-73.9625 40.7900)', 1, '{hard}', 'private', 'open', 'approved', 't', 'yard', 'test', false,
    null, null, null, null),
  ('c1000000-0000-0000-0000-000000000003', 'Opted-out club', 'SRID=4326;POINT(-73.9630 40.7890)', 4, '{hard}', 'members', 'open', 'approved', 't', 'oo', 'test', true,
    null, null, null, null),
  ('c1000000-0000-0000-0000-000000000004', 'Removed courts', 'SRID=4326;POINT(-73.9600 40.7880)', 2, '{hard}', 'pay_and_play', 'removed', 'approved', 't', 'gone', 'test', false,
    null, null, null, null),
  ('c1000000-0000-0000-0000-000000000005', 'Rejected import', 'SRID=4326;POINT(-73.9610 40.7885)', 2, '{hard}', 'pay_and_play', 'open', 'rejected', 't', 'rej', 'test', false,
    null, null, null, null);

insert into public.court_prices (court_id, position, kind, label, amount_cents, max_cents, unit, note, url, source_url, checked_on)
select id, 0, 'permit'::public.court_price_kind, 'Season permit, adults 18 to 61', 10000, null::integer, 'season'::public.court_price_unit, null::text,
       'https://www.nycgovparks.org/permits/tennis-permits/apply', 'https://www.nycgovparks.org/rules/section-2-09', '2026-12-15'::date
from public.courts where id::text like 'c1000000-%';
insert into public.court_prices (court_id, position, kind, label, amount_cents, max_cents, unit, source_url, checked_on) values
  ('c1000000-0000-0000-0000-000000000001', 1, 'court_time', 'Reservation, per court', 1500, null, 'hour',
    'https://www.nycgovparks.org/rules/section-2-09', '2026-12-15');

-- Shape: RLS on, no client writes, every source kept.
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.court_prices'::regclass), 'court_prices RLS is off';
  assert not has_table_privilege('anon', 'public.court_prices', 'insert, update, delete, truncate')
    and not has_table_privilege('authenticated', 'public.court_prices', 'insert, update, delete, truncate')
    and not has_any_column_privilege('anon', 'public.court_prices', 'insert, update')
    and not has_any_column_privilege('authenticated', 'public.court_prices', 'insert, update'),
    'a client role can write court prices';
  assert not has_column_privilege('anon', 'public.court_prices', 'id', 'select'), 'anon reads internal price ids';
  assert has_column_privilege('anon', 'public.courts', 'website_url', 'select')
    and has_column_privilege('anon', 'public.courts', 'access_note', 'select')
    and has_column_privilege('anon', 'public.courts', 'access_checked_on', 'select'),
    'anon cannot read the new access columns';
  assert not has_any_column_privilege('authenticated', 'public.courts', 'update'), 'clients can update courts';
end $$;

-- Constraints: https only, real ranges, short notes, a source on every price.
do $$
begin
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, source_url, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 9, 'other', 'x', 100, 'hour', 'http://example.com/rates', '2026-12-15');
    raise exception 'plain http source accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, max_cents, unit, source_url, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 9, 'other', 'x', 100, 100, 'hour', 'https://example.com/rates', '2026-12-15');
    raise exception 'range whose top is not above its bottom accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, note, source_url, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 9, 'other', 'x', 100, 'hour', repeat('n', 201), 'https://example.com/rates', '2026-12-15');
    raise exception 'note over 200 characters accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 9, 'other', 'x', 100, 'hour', '2026-12-15');
    raise exception 'price without a source accepted';
  exception when not_null_violation then null;
  end;
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, source_url, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 1, 'other', 'x', 100, 'hour', 'https://example.com/rates', '2026-12-15');
    raise exception 'two prices at one position accepted';
  exception when unique_violation then null;
  end;
  begin
    update public.courts set website_url = 'http://example.com' where id = 'c1000000-0000-0000-0000-000000000001';
    raise exception 'plain http website accepted';
  exception when check_violation then null;
  end;
  begin
    update public.courts set access_note = repeat('a', 281) where id = 'c1000000-0000-0000-0000-000000000001';
    raise exception 'access note over 280 characters accepted';
  exception when check_violation then null;
  end;
end $$;

-- What clients read.
set local role anon;
do $$
declare got text[]; r record;
begin
  select array_agg(c.name order by c.name) into got
    from public.court_prices p join public.courts c on c.id = p.court_id;
  assert got = array['Parks courts', 'Parks courts'], format('anon read prices of: %s', got);

  -- Hidden courts' prices never come back, even asked for directly.
  assert not exists (select 1 from public.court_prices where court_id in (
    'c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003',
    'c1000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-000000000005')),
    'prices of a private, opted-out, removed or rejected court returned';

  select operator, website_url, access_note, access_checked_on into r
    from public.courts where id = 'c1000000-0000-0000-0000-000000000001';
  assert r.operator = 'NYC Parks' and r.website_url like 'https://%' and r.access_checked_on = '2026-12-15',
    format('access columns wrong: %s', r);

  select label, amount_cents, unit::text as unit, url, source_url into r
    from public.court_prices where court_id = 'c1000000-0000-0000-0000-000000000001' order by position limit 1;
  assert r.amount_cents = 10000 and r.unit = 'season' and r.source_url like 'https://www.nycgovparks.org/%',
    format('first price wrong: %s', r);
end $$;

do $$
begin
  begin
    insert into public.court_prices (court_id, position, kind, label, amount_cents, unit, source_url, checked_on)
      values ('c1000000-0000-0000-0000-000000000001', 7, 'other', 'Free', 0, 'hour', 'https://example.com', '2026-12-15');
    raise exception 'anon inserted a price';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role authenticated;
do $$
begin
  assert (select count(*) from public.court_prices) = 2, 'authenticated sees hidden courts'' prices';
  begin
    update public.court_prices set amount_cents = 0;
    raise exception 'authenticated updated a price';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Deleting a court takes its prices with it.
reset role;
do $$
begin
  delete from public.courts where id = 'c1000000-0000-0000-0000-000000000001';
  assert not exists (select 1 from public.court_prices where court_id = 'c1000000-0000-0000-0000-000000000001'),
    'prices outlived their court';
end $$;

\echo 'court_access_test: all assertions passed'
rollback;
