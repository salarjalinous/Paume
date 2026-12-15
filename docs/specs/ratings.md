# Ratings

Status: data model approved by the founder 2026-12-15; built in `supabase/migrations/20261215000000_ratings.sql`. Owner: courts-lead (design), backend-engineer (build). Target: Dec 31.

## 1. Goal and user story

After a verified check-in, a player rates the court in under ten seconds. Court pages show each meter as an opinion with a count and recency.

"I finish at Riverside, tap the check-in result's Rate this court, slide surface to 4, nets to 2, busyness to 'waited 20 minutes', and I'm done."

## 2. Meters

| Meter | Scale | Shown when |
| --- | --- | --- |
| Busyness and wait | Walked on, under 15 min, 15 to 45, over 45 | Always |
| Surface condition and feel | 1 to 5 | Always |
| Cleanliness | 1 to 5 | Always |
| Lighting | 1 to 5 | Night sessions only (checked in after local sunset) and `lit` courts |
| Nets and lines | 1 to 5 | Always |
| Wind and shade | Calm to very windy; shade none to plenty | Outdoor only |
| Amenities | Water, restrooms, benches, parking (yes, no) | Always |
| Access and booking ease | 1 to 5 | Permit, pay and play, members |
| Value | 1 to 5 | Paid courts only |

Every meter is skippable.

## 3. Data model

`court_ratings (id, user_id, court_id, checkin_id unique, meters jsonb, created_at, status)` with:

- Insert only through `rate_court(p_checkin_id, p_meters)`: the check-in must be the caller's, verified, at most 48 hours old (Rule 3).
- One rating per check-in; at most one counted rating per player per court per 7 days.
- `court_summary(p_court_id)` function (anon and authenticated): per meter mean and `n` (3 or more), wait and amenity counts, total `ratings`, `last_rated_on` (a New York day, only with 3 ratings), plus the ranking `score`, `score_players` and the caller's `your_rank`. Last 12 months, counted ratings only. A function rather than a view: see `docs/decisions.md`.
- Low rating: scale meters average 2 or less.
- `status`: `counted`, `quarantined` (bombing suspect), `removed` (moderation). Businesses never change it.

## 4. Anti-gaming

- Rate limit: 10 ratings a day per player.
- Burst detection: more than 5 low ratings at one court in 24 hours from accounts under 14 days old quarantines them for review.
- Owner responses (later): a verified venue account can post one public reply per rating, never edit or hide it (Rule 2).

## 5. Display (Rule 2)

"Surface 4.2 from 37 players, last rated 3 days ago." Under 3 ratings: "Not enough ratings yet." No overall star score.

## 6. Tasks

1. Migration plus SQL tests for gating, limits, and the summary (backend-engineer).
2. Rating sheet after the check-in result (mobile-engineer, ux-designer).
3. Court page meters with counts and recency (mobile-engineer).
4. Integrity review (ratings-integrity-reviewer, read-only).
