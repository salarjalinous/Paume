# Courts catalog

Status: v1.3, 2026-12-16 (opening hours). Owner: court-data-researcher with backend-engineer.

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
| `hours` | Weekly opening hours, New York time, jsonb, null when unknown; format and rules in `checkin.md` section 5 |

Clients read courts that are not private, removed, rejected, or opted out (RLS), through `nearby_courts(lat, lng, radius_m)` (max 10 km, 300 rows) for the map, `courts_by_id(ids)` (max 200 ids, same columns without distance) for court pages and lists, `find_courts` for filtered lists, and `search_courts(p_query, lat, lng)` for the map's search box (section 1a). All are SECURITY INVOKER, so RLS applies. The map calls `nearby_courts` again for each new area the player pans to (decision log, 2026-12-15).

### 1a. Search and filters

`supabase/migrations/20261224000000_discovery_search.sql`. Every coordinate a client sends is the map or list center coarsened to 3 decimals (about 110 m), and the functions round it again. Nothing about the search or the searcher is stored.

| Function | Inputs | Returns |
| --- | --- | --- |
| `find_courts(lat, lng, radius_m = 10000, p_surfaces, p_indoor, p_lit, p_access, p_open_today, p_limit = 100)` | Null or empty filter means any. Surfaces match any listed (the app expands clay to `clay, green_clay`, grass to `grass, artificial_grass`). `p_indoor` true includes winter bubbles (indoor rows). `p_open_today`: status `open` and in season on the New York date; it does not read `hours` (section 3a). | Matches within the radius (capped at 10 km), nearest first, at most `p_limit` (max 300). With none, the 3 nearest matches anywhere, `beyond_radius = true`. Columns of `nearby_courts` plus `season_open_md`, `season_close_md`, `beyond_radius` |
| `search_courts(p_query, lat, lng)` | 2 to 60 characters; the optional point only orders results | At most 40 rows, columns of `nearby_courts` plus the season and `place_name`. Order: (1) the query is a whole word or phrase of the court name; (2) courts near a place whose name or alias equals the query, nearest to the place (within its radius, at least 1.2 km, or the 3 nearest when none is; a borough means its courts, OSM rows without a borough take the nearest neighborhood's); (3) the query inside the name, every word in the name, "indoor" or "bubble" for indoor courts; (4) every word somewhere in name, borough and address, pg_trgm typo matches on the name (word similarity 0.6) and, when no place matched exactly, on places (similarity 0.6, length within 3). Then nearest to the point, then name |

The app's filters: Open today, Indoor, Clay, Hard, Grass, Lights, Public (`public` and `permit`: free or an NYC Parks permit, no hourly fee), Pay to play (`pay_and_play`), Clubs (`members`). Surfaces are alternatives, as are the three access filters; the rest narrow.

`neighborhoods` (public reference data, read-only for clients, RLS on): the 262 NYC 2020 Neighborhood Tabulation Areas from NYC Open Data `9nt8-h7nd` (NYC Department of City Planning, public domain, pulled 2026-12-16; `source_license = 'public-domain'`) and the five boroughs. Columns: `name`, `borough`, `kind` (`borough, neighborhood, park, cemetery, airport, special`), `center`, `radius_m` (approximate), `aliases` (match keys in `search_key` form: the name, each hyphen part, the name without its parenthesis, and curated nicknames: les, uws, ues, fidi, wall street, times square, midtown east, brooklyn bridge park, bed stuy, central harlem, spanish harlem, el barrio, flushing meadows, us open, billie jean king, bk, the bronx). To refresh: regenerate the values block from the NTA file and replace the rows in a new migration.

## 2. Sources

| Source | License | Use |
| --- | --- | --- |
| NYC Parks Athletic Facilities (`qnem-b8re`, one row per court) joined to Parks Properties (`enfh-gkve`, park names) | NYC Open Data terms | Authoritative for Parks courts: active tennis courts grouped into sites (same park, within 120 m), approved, permit, outdoor season 407 to 1118 |
| OpenStreetMap via Overpass | ODbL 1.0 | Fills gaps; always `needs_review`; most restrictive access wins |
| NYC 2020 Neighborhood Tabulation Areas (`9nt8-h7nd`, centroids and approximate radii) | Public domain (NYC Department of City Planning) | `neighborhoods`, for place search only (section 1a); never joined into court rows |
| Hand entry from operator sites and NYC Parks pages (`seed/data/nyc-indoor.json`, `source_name = 'paume_curated'`) | `facts` (hand-entered facts only) or `ODbL-1.0` (coordinates from OSM or Nominatim) | Indoor, bubble, and pay-and-play venues; see section 3 |

Combining: Parks first, curated venues beside them, OSM fills gaps. OSM private sites are dropped (never loaded). OSM sites within 150 m of a Parks site or 60 m of a curated venue are kept as `rejected` duplicates, hidden from players. OSM rows stay separate rows with their license (no field-level merging), so ODbL obligations stay contained and attributable.

Hidden OSM sites (founder decision D2, confirmed 2026-12-15): unnamed sites, school courts (`access = school` or a school-like name such as "P.S. 166"), private-looking sites (condo, co-op, apartments, residences, NYCHA "Houses", towers, hotel, resort, HOA or private in the name, operator or owner; rooftop location) and duplicates load with `review_status = 'rejected'`. RLS (`courts_public_read`), `nearby_courts` and the app's `isVisibleCourt` already hide rejected rows, so no schema change was needed. Named sites with unknown access still show with a note and earn no points.

NYC Parks season: permits run "from the first Saturday in April to the Sunday before Thanksgiving"; stored conservatively as Apr 7 to Nov 18 until a yearly update job exists.

## 3. Winter: indoor venues and Parks bubbles

Outdoor Parks courts are out of season on Jan 10. The catalog adds NYC's indoor and seasonal-bubble venues from a hand-curated file, `seed/data/nyc-indoor.json` (25 venues at v1.1, 20 confirmed; opening hours in section 3a).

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

### 3a. Opening hours

`courts.hours` (format and check-in rules in `checkin.md` section 5) decides points: a check-in outside them earns none and cannot rate. A close time that is too early costs real players their points; one that is too late only lets a late check-in score. So the rule is: **hours only from the venue's own page or NYC Parks, copied as posted, with the page and the date read; when the page is not clear, null** (no hours check). In `nyc-indoor.json` each venue carries `hours`, `hours_source_url` and `hours_checked_on` (the last two stored in `source_record`); `venueErrors` and `courtRow` run the same rules as the `court_hours_valid` check constraint (`seed/src/hours.ts`). A re-seed refreshes hours; a null in the curated file clears them, a null on a Parks or OSM row keeps what a person entered. Holiday closures are not modeled (they only make the stored hours wider than the day's). Hours read 2026-12-16:

| Venue | Hours (New York time) | Source |
| --- | --- | --- |
| Cunningham Tennis Center (bubble) | Daily 6 AM to midnight | [cunninghamtennis.com/contact-us](https://cunninghamtennis.com/contact-us/) ("Indoors 6AM to Midnight") |
| Prospect Park Tennis Center (bubble) | Daily 6 AM to 11 PM | [prospectpark.org tennis center](https://www.prospectpark.org/visit-the-park/places-to-go/tennis-center/) |
| Cary Leeds Center (bubble) | Mon to Fri 7 AM to 10 PM; Sat and Sun 6 AM to 10 PM | [nyjtl.org/caryleeds/play/rates](https://www.nyjtl.org/caryleeds/play/rates/) (indoor season court time table) |
| Stadium Tennis Center at Mill Pond Park (bubble) | Daily 8 AM to 10 PM | [stadiumtennisnyc.com](https://www.stadiumtennisnyc.com/) ("Indoor Hours: 8am-10pm (October-April)") |
| USTA Billie Jean King NTC | Daily 7 AM to 11 PM | [ntc.usta.com/book-a-court](https://ntc.usta.com/book-a-court) (hours and the court time table agree) |
| Roosevelt Island Racquet Club | Daily 7 AM to 11:30 PM | [advantagetennisclubs.com](https://advantagetennisclubs.com/roosevelt-island-racquet-club/) |
| Manhattan Plaza Racquet Club | Mon to Fri 6 AM to midnight; Sat and Sun 7 AM to midnight | [advantagetennisclubs.com](https://advantagetennisclubs.com/manhattan-plaza-racquet-club/) |
| New York Tennis Club (bubble) | Daily 7 AM to 11 PM | [advantagetennisclubs.com](https://advantagetennisclubs.com/new-york-tennis-club/) |
| Milstein Family Tennis Center (Columbia) | Daily 7 AM to 11:30 PM | [gocolumbialions.com](https://gocolumbialions.com/sports/2019/12/13/milstein-family-tennis-center-information-site) |
| Queens College Tennis Center | Mon to Fri 9 AM to 10 PM; Sat and Sun 7 AM to 10 PM | [queensknights.com](https://queensknights.com/sports/2018/12/19/TennisCenter.aspx?id=23) (Aug 29 to May 31 schedule, the widest of the year; summer hours are shorter: re-check by June) |
| Court 16 Downtown Brooklyn | Mon to Thu 7 AM to 10 PM; Fri 7 AM to 9:30 PM; Sat and Sun 7 AM to 7 PM | [court16.com](https://www.court16.com/tennis-clubs/downtown-brooklyn) |
| MatchPoint NYC Bensonhurst (unconfirmed row) | Mon to Fri 7 AM to midnight; Sat and Sun 7 AM to 10 PM | [matchpoint.nyc/bensonhurst](https://matchpoint.nyc/bensonhurst/) |
| MatchPoint NYC Shell Road (unconfirmed row) | Mon to Fri 6 AM to 11 PM; Sat and Sun 7 AM to 10 PM | [matchpoint.nyc/shell-rd](https://matchpoint.nyc/shell-rd/) |
| TCR The Club of Riverdale | Mon to Thu 6 AM to 10 PM; Fri 8 AM to 10 PM; Sat 7:30 AM to 10 PM; Sun 7:30 AM to 6 PM | [tcr-nyc.com/hours](https://tcr-nyc.com/hours/) (club hours) |

Left null (11): Alley Pond Tennis Center (the homepage shows only an "Open today" window, 8 AM to 10 PM on the day read, no weekly schedule), McCarren Tennis Center (no hours on the Parks page, no venue site), Sutton East ("open 7 days a week", no times), SPORTIME Randall's Island (times "change monthly"), Vanderbilt, West Side Tennis Club, CityView, Hudson River, Staten Island Tennis Center and Heights Casino (no hours published), Yorkville (closed).

NYC Parks outdoor courts stay null. The posted rule ([nycgovparks.org/facilities/tennis](https://www.nycgovparks.org/facilities/tennis), read 2026-12-16) is "Most courts are open from 8:00 a.m. to dusk", Central Park from 7:00 a.m.; dusk is not a fixed time, the Parks pages give no separate rule for lit courts, and two Parks pages give Randall's Island different opening times (6:30 and 7:00 a.m., both to 11:00 p.m.). OSM `opening_hours` tags are not read.

The app reads `hours` by court id after each court load (`app/src/lib/courts/hours-api.ts`, one request per 100 new ids a session, never a coordinate) and shows today's hours as the open line on Home, the courts list, search and the court page: "Open today 6 AM to midnight", "Closed today". Without hours the line stays the season line.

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
| `venue_summary(id)` | `court_summary` over every visible row of the venue: counts and recency with the same thresholds (Rule 2); the score of the row with the most ranking players, from 10 players, flagged `score_new` for 10 to 24 |
| Points | A venue counts once (`20261225000000_ratings_v2.sql`): one +25 new-court bonus, one 12 hour cooldown and one of the 2 scoring places a day per venue. Whether a row scores at all (Rule 4) stays per row. See docs/specs/checkin.md section 5 |
| Check-in | `checkin_candidates` returns `venue_id`. `pickCourt` takes the venue of the tapped court (when in range) or of the nearest candidate, then its row open and in season today, then the nearest. An open court at another venue never wins. See docs/specs/checkin.md section 3 |
| App | Home, the map list and search show one entry per venue, by its open row, with "Outdoor closed until Apr 7, bubble open now". The map draws one pin per venue, drawn like its row open today, which opens that row's court page (`app/src/lib/courts/geojson.ts`). The court page names the venue and lists its rows as a section. Stadium counts a venue once, and saved courts treat a venue as one place (docs/specs/saved-courts.md) |

On the 2026-12-16 local load (141 rows) this gives 10 venues and 20 linked rows: Alley Pond, Cary Leeds (Crotona Park), Cunningham, MatchPoint Bensonhurst, McCarren, Prospect Park Tennis Center (Parade Ground), SPORTIME Randall's Island, Stadium Tennis Center (Mill Pond Park), Sutton East (Queensboro Oval), and St. Mary's Park north and south courts.
