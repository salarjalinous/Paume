# Courts catalog

Status: v1.2, 2026-12-16 (venues). Owner: court-data-researcher with backend-engineer.

## 1. Model

One row per **court site** (a park's bank of courts, a club, an indoor center), not per court surface. `supabase/migrations/20261214000000_courts_catalog.sql`.

| Field | Notes |
| --- | --- |
| `location`, `geofence_m` | Site point (PostGIS geography), check-in radius (default 100 m) |
| `court_count`, `surfaces[]` | `hard, clay, green_clay, grass, artificial_grass, carpet, other, unknown` |
| `indoor`, `lit` | Null when unknown |
| `access` | `public, permit, pay_and_play, members, school, private, unknown` |
| `status`, `review_status` | `open, closed, removed, unknown`; `needs_review, approved, rejected` |
| `season_open_md`, `season_close_md` | Month-day numbers (407 = Apr 7); both or neither; may wrap the year |
| `borough`, `address`, `operator`, `booking_url`, `google_place_id` | Place id is the only Google data stored |
| `source_name`, `source_id`, `source_url`, `source_license`, `source_record` | `source_record` hidden from clients |
| `opted_out` | Venue asked to be removed; hidden everywhere |
| `venue_id` | The venue this row is part of (section 5); null for a row that is its own place |

Clients read courts that are not private, removed, rejected, or opted out (RLS), through `nearby_courts(lat, lng, radius_m)` (max 10 km, 300 rows) for the map and `courts_by_id(ids)` (max 200 ids, same columns without distance) for court pages and lists, and `search_courts(p_query, lat, lng)` (at most 20 rows, by name, borough or address, nearest to the optional coarsened map center first) for the map's search box. All three are SECURITY INVOKER, so RLS applies. The map calls `nearby_courts` again for each new area the player pans to (decision log, 2026-12-15).

## 2. Sources

| Source | License | Use |
| --- | --- | --- |
| NYC Parks Athletic Facilities (`qnem-b8re`, one row per court) joined to Parks Properties (`enfh-gkve`, park names) | NYC Open Data terms | Authoritative for Parks courts: active tennis courts grouped into sites (same park, within 120 m), approved, permit, outdoor season 407 to 1118 |
| OpenStreetMap via Overpass | ODbL 1.0 | Fills gaps; always `needs_review`; most restrictive access wins |
| Hand entry from operator sites and NYC Parks pages (`seed/data/nyc-indoor.json`, `source_name = 'paume_curated'`) | `facts` (hand-entered facts only) or `ODbL-1.0` (coordinates from OSM or Nominatim) | Indoor, bubble, and pay-and-play venues; see section 3 |

Combining: Parks first, curated venues beside them, OSM fills gaps. OSM private sites are dropped (never loaded). OSM sites within 150 m of a Parks site or 60 m of a curated venue are kept as `rejected` duplicates, hidden from players. OSM rows stay separate rows with their license (no field-level merging), so ODbL obligations stay contained and attributable.

Hidden OSM sites (founder decision D2, confirmed 2026-12-15): unnamed sites, school courts (`access = school` or a school-like name such as "P.S. 166"), private-looking sites (condo, co-op, apartments, residences, NYCHA "Houses", towers, hotel, resort, HOA or private in the name, operator or owner; rooftop location) and duplicates load with `review_status = 'rejected'`. RLS (`courts_public_read`), `nearby_courts` and the app's `isVisibleCourt` already hide rejected rows, so no schema change was needed. Named sites with unknown access still show with a note and earn no points.

NYC Parks season: permits run "from the first Saturday in April to the Sunday before Thanksgiving"; stored conservatively as Apr 7 to Nov 18 until a yearly update job exists.

## 3. Winter: indoor venues and Parks bubbles

Outdoor Parks courts are out of season on Jan 10. The catalog adds NYC's indoor and seasonal-bubble venues from a hand-curated file, `seed/data/nyc-indoor.json` (25 venues at v1.1, 20 confirmed).

| Field | Rule |
| --- | --- |
| `id` | Stable slug, stored as `source_id` |
| Facts | Name, address, borough, surfaces, court count, access, season, booking page, each from `source_url` (the venue's own site or an NYC Parks page), checked on `confirmed_on` |
| `confirmed` | True when name, address, indoor play and access are confirmed on that page: loads `approved` and `open`. False loads `needs_review` (shown with a note, no points) |
| `access` | `pay_and_play`, `permit`, `members` or `public`; `unknown` only when unconfirmed; never `private` or `school`. When booking needs an account or membership, `members` |
| Season | Bubbles: open and close month-day, stored as the narrowest window the source supports (for example "day after Columbus Day to April 27" is 1015 to 427; "October to April" is 1101 to 331). Year-round indoor: null |
| Coordinates | Only from OSM or OSM Nominatim, never Google. Null until geocoded; `coordinate_source` says which. `source_license` is `ODbL-1.0` with coordinates, `facts` without |

NYC Parks bubbles (founder decision D1, confirmed 2026-12-15) are their own rows: indoor, seasonal, at the bubble, separate from the park's outdoor row. In January the outdoor row is out of season and the bubble scores points; in July the reverse (`supabase/tests/winter_catalog_test.sql`).

Pins: the seed workflow geocodes missing coordinates with Nominatim (one request a second, User-Agent `paume-seed/1.0`, address only) and uploads the filled file as `nyc-indoor.json` in the artifact. Those rows load `needs_review` until a person checks each pin on the review CSV's `pin` link and commits the file; the next seed then approves them. Venues Nominatim cannot place are skipped with a warning.

Re-seeding: source fields always refresh; a row still `needs_review` also takes the seed's review decision and pin; a person's `approved` or `rejected`, and access, status and season, are never overwritten.

Members clubs appear on the map as `members` and never in friends activity (founder decision still open from v1).

## 4. Review

`seed/out/courts-review.csv` lists every `needs_review` row and every `rejected` (hidden) row, with a map link to check the pin. Unreviewed courts show on the map with a note and earn no points. Verified check-ins at closed or out-of-season courts land in `review_queue` (`court_status`).

## 5. Venues

Founder decision 2026-12-16: a NYC Parks outdoor court site and its winter bubble (and other same-place rows, such as a club's indoor and outdoor rows) are **one venue for players**, while each stays its own court row for season, surface, access and points. `supabase/migrations/20261224100000_venues.sql`.

| Part | Rule |
| --- | --- |
| `venues` | id, name, borough, centroid, created_at. Clients read a venue only while at least one visible court belongs to it (RLS). No client writes |
| `courts.venue_id` | Nullable, indexed. Only public rows are linked; a row that stops being public is unlinked |
| `link_venues()` | Service role. Links public rows within 250 m that are within 60 m of each other, share a distinctive name word ("McCarren" in McCarren Park and McCarren Tennis Center), or where a curated venue's `parks_site` names the row. Groups join transitively. A new venue takes the curated row's name, else the Parks row's, else the shortest. Only empty links are filled: a person's link, a venue's name and separate venues are never changed. Venues left with no rows are deleted |
| Seed | `seed/src/load.ts` calls `link_venues` after every load. Curated venues on Parks land carry `parks_site` (the Parks site name) in `nyc-indoor.json`, stored in `source_record` |
| `court_venues(ids)` | Invoker, at most 200 ids: every visible row of the venues those courts belong to, with seasons. Courts without a venue return nothing |
| `venue_summary(id)` | `court_summary` over every visible row of the venue: counts and recency with the same thresholds (Rule 2); the score of the row with the most ranking players, from 10 players |
| Check-in | `checkin_candidates` returns `venue_id`. `pickCourt` takes the venue of the tapped court (when in range) or of the nearest candidate, then its row open and in season today, then the nearest. An open court at another venue never wins. See docs/specs/checkin.md section 3 |
| App | Home, the map list and search show one entry per venue, by its open row, with "Outdoor closed until Apr 7, bubble open now". The court page names the venue and lists its rows as a section. Stadium counts a venue once |

On the 2026-12-16 local load (141 rows) this gives 10 venues and 20 linked rows: Alley Pond, Cary Leeds (Crotona Park), Cunningham, MatchPoint Bensonhurst, McCarren, Prospect Park Tennis Center (Parade Ground), SPORTIME Randall's Island, Stadium Tennis Center (Mill Pond Park), Sutton East (Queensboro Oval), and St. Mary's Park north and south courts.
