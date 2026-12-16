# Who can play: access rules, prices and booking links

Founder asked 2026-12-15; data model approved the same day ("Yes, add venue prices").

## Goal

Before going, a player knows whether a court is free and public, needs an NYC Parks permit, sells court time to anyone, or is for members, who runs it, what it costs, and where to book. The number of courts and the surface are set large, since players choose by them.

## User story

As a player looking at a court, I see "7 courts, Hard, Outdoor" in large type, then a "Who can play" section: the rule ("NYC Parks permit needed in season"), who runs it, a short note on booking, the published prices with where they came from and when, and links to book, buy a permit or open the venue's site.

## Data model

| Object | Columns | Notes |
| --- | --- | --- |
| `courts` (new columns) | `website_url`, `access_note` (at most 280 characters), `access_checked_on` | https only; readable by anon and authenticated |
| `court_prices` | `court_id`, `position`, `kind`, `label`, `amount_cents`, `max_cents`, `unit`, `note`, `url`, `source_url`, `checked_on` | `kind`: permit, court_time, contract, membership, initiation, guest_fee, other. `unit`: hour, visit, month, season, year, one_time. `max_cents` is the top of a range. `url` is where to buy or book. RLS mirrors `courts_public_read`; no client writes |

Migration: `supabase/migrations/20261221000000_court_access.sql`. Tests: `supabase/tests/court_access_test.sql`.

## Sources

1. NYC Parks outdoor sites: the section 2-09 fee schedule (season permit $100 adults, $20 seniors, $10 under 18, $90 with IDNYC; single play $15), operator "NYC Parks". The online reservation fee ($15 per court per hour, up to 7 days ahead, never the same day, one a day) is listed only at the parks NYC Parks names on nycgovparks.org/tennisreservation (Alley Pond, Central, Cunningham, East River, McCarren, Mill Pond, Queensboro Oval, Randall's Island, Riverside at 96th and 119th; checked 2026-12-16), and the access note says whether the park takes reservations. Set in `seed/src/prices.ts` (`NYC_PARKS_RESERVATION_PARKS`, `nycParksPrices`, `nycParksAccessNote`) and applied per site by `seed/src/nycparks/map.ts`.
2. Curated indoor and club venues: `seed/data/nyc-indoor.json`, each venue with `website_url`, `access_note` and `prices`, researched on 2026-12-15 by the court-data-researcher agents from first-party pages only. Venues that publish no prices keep an empty list and the page says "No published prices yet. Ask the venue."
3. OSM sites: no access details; the page shows only the access rule from `access`.

Never Google, Yelp, Bounce, ClassPass or news for prices or rules.

## App

- `lib/courts/facts.ts` and `components/court/court-facts.tsx`: the large count and surface row on the court page, a bold count and surface line on the map card.
- `lib/courts/access.ts`: `loadCourtAccess` (one request, prices embedded), formatting ("$79 to $263 an hour"), headline per access type, links (book, buy a permit, reserve, website; https only, one per address), the source line. At a members club the venue link reads "Membership"; a members club that sells non-members court time (a court-time price not labelled for members) reads "Members first. Non-members can book some court time" and keeps "Book a court".
- `lib/courts/entrances.ts` and `app/assets/data/parks-entrances.json`: getting in at the big multi-entrance parks (below).
- `components/court/who-can-play.tsx`: the section, after the players' score.

## Getting in

Park addresses in the catalog are park bounds ("5 Av To Central Park W, 59 St To 110 St"). For Central Park, Riverside (96th and 119th Street sites), McCarren, the Parade Ground and Prospect Park Tennis Center, Randall's Island and the National Tennis Center, `parks-entrances.json` holds where the courts are and how to walk in, from NYC Parks, the Central Park Conservancy, randallsisland.org and USTA pages (source and date per entry, never Google). The court page shows both under the name, and Directions opens Apple Maps to the entrance corner when the entry gives one, otherwise to the court's pin. Entries match by court name and, for Riverside, latitude.

## Refresh

Re-run the seed workflow with load checked after editing the venue file or the Parks fee schedule; each load replaces the seeded courts' prices. Re-check prices before each indoor season (September) and when Parks publishes new fees (February).

## Acceptance

1. Every price on screen shows its unit and the line "Prices from <site>, checked <date>. Confirm with the venue before you go."
2. Prices of private, removed, rejected or opted-out courts are never returned to a client (DB test).
3. Clients cannot write prices or the new columns (DB test).
4. Every Parks site carries the four permit fees, and only the reservation parks carry the reservation fee; every curated price has an https first-party source and a past check date (seed tests).
5. Court count and surface show at 52 and 28 point on the court page and bold on the map card.

## What players paid (added 2026-12-16)

At pay and play venues, "Who can play" also shows crowd price reports under the published prices: "Players report paying $95 an hour at peak times (median of 5, latest Dec 14)", then "What players say they paid, not the venue's price." They never replace or edit `court_prices`. A big gap between the players' median and the published hourly price, or no published hourly price at all, files a `price_gap` review item for the court-data researcher. Details in `docs/specs/court-reports.md`.
