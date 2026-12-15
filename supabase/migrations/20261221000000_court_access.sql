-- Who can play at a court and what it costs (docs/specs/court-access.md).
--
-- courts gains the venue's own website, a short access note for players ("Non-members
-- book 2 days ahead"), and the date those were checked. court_prices holds published
-- prices: NYC Parks permits and reservations, venue court time, memberships, guest fees.
-- Every price keeps the page it came from and the date it was checked, and is shown as
-- "from the venue's site, checked <date>", never as Paume's own claim.
--
-- Public facts about public courts, written only by the seed (service role). Clients read
-- prices of courts they can read, and nothing else: the policy repeats the courts filter,
-- so prices of private, removed, rejected and opted-out courts never come back (Rule 1,
-- Rule 4). Nothing from Google is stored here.

alter table public.courts
  add column website_url text,
  add column access_note text,
  add column access_checked_on date,
  add constraint courts_website_url_https check (website_url is null or website_url ~ '^https://[^[:space:]]+$'),
  add constraint courts_access_note_length check (access_note is null or char_length(access_note) between 1 and 280);

grant select (website_url, access_note, access_checked_on) on public.courts to anon, authenticated;

create type public.court_price_kind as enum (
  'permit',      -- a permit to play (NYC Parks season or single play permit)
  'court_time',  -- renting or reserving a court
  'contract',    -- a weekly court for a whole season
  'membership',  -- dues
  'initiation',  -- one-time joining fee
  'guest_fee',
  'other'
);

create type public.court_price_unit as enum ('hour', 'visit', 'month', 'season', 'year', 'one_time');

create table public.court_prices (
  id uuid primary key default gen_random_uuid(),
  court_id uuid not null references public.courts (id) on delete cascade,
  -- Display order within a court, from the seed.
  position smallint not null check (position between 0 and 49),
  kind public.court_price_kind not null,
  label text not null check (char_length(label) between 1 and 80),
  amount_cents integer not null check (amount_cents between 0 and 100000000),
  -- Top of a range ("$79 to $263 an hour"); null for a single price.
  max_cents integer check (max_cents is null or max_cents > amount_cents),
  unit public.court_price_unit not null,
  note text check (note is null or char_length(note) between 1 and 200),
  -- Where to buy or book this (a permit shop, a booking page), when the venue has one.
  url text check (url is null or url ~ '^https://[^[:space:]]+$'),
  -- The page the price was read from.
  source_url text not null check (source_url ~ '^https://[^[:space:]]+$'),
  checked_on date not null,
  unique (court_id, position)
);

comment on table public.court_prices is
  'Published prices for a court (permits, court time, memberships), each with its source page and the date checked. Written only by the seed.';

alter table public.court_prices enable row level security;

create policy court_prices_public_read on public.court_prices
  for select to anon, authenticated
  using (exists (
    select 1 from public.courts c
    where c.id = court_prices.court_id
      and not c.opted_out and c.access <> 'private' and c.status <> 'removed' and c.review_status <> 'rejected'
  ));

revoke all on public.court_prices from anon, authenticated;
grant select (court_id, position, kind, label, amount_cents, max_cents, unit, note, url, source_url, checked_on)
  on public.court_prices to anon, authenticated;
