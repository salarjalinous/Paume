# Courts catalog

Status: v1, 2026-12-14. Owner: court-data-researcher with backend-engineer.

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

Clients read courts that are not private, removed, rejected, or opted out (RLS), through `nearby_courts(lat, lng, radius_m)` (max 10 km, 300 rows) for the map and `courts_by_id(ids)` (max 200 ids, same columns without distance) for court pages and lists. Both are SECURITY INVOKER, so RLS applies.

## 2. Sources

| Source | License | Use |
| --- | --- | --- |
| NYC Parks Athletic Facilities (`qnem-b8re`, one row per court) joined to Parks Properties (`enfh-gkve`, park names) | NYC Open Data terms | Authoritative for Parks courts: active tennis courts grouped into sites (same park, within 120 m), approved, permit, outdoor season 407 to 1118 |
| OpenStreetMap via Overpass | ODbL 1.0 | Fills gaps; always `needs_review`; most restrictive access wins |
| Hand entry from operator sites | Facts only, source URL kept | Indoor, bubble, and pay-and-play venues |

Combining: Parks first; OSM sites within 150 m of a Parks site are dropped; OSM private sites are dropped. OSM rows stay separate rows with their license (no field-level merging), so ODbL obligations stay contained and attributable.

NYC Parks season: permits run "from the first Saturday in April to the Sunday before Thanksgiving"; stored conservatively as Apr 7 to Nov 18 until a yearly update job exists.

## 3. Launch problem: January

Outdoor Parks courts are closed on Jan 10. The launch catalog must include NYC's indoor and year-round courts (bubbles, indoor clubs with pay-and-play hours, the USTA Billie Jean King center). Task: court-data-researcher assembles a hand list of 30 to 60 with source URLs; backend-engineer adds a `seed/data/manual-courts.json` loader with tests. Founder decision: whether members-only clubs appear on the map at all (proposed: yes, as `members`, never in friends activity).

## 4. Review

`seed/out/courts-review.csv` lists every `needs_review` row. Unreviewed courts show on the map with a note and earn no points. Verified check-ins at closed or out-of-season courts land in `review_queue` (`court_status`).
