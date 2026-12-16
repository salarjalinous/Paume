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

- Insert only through `rate_court(p_checkin_id, p_meters)`: the check-in must be the caller's, verified, at most 48 hours old, and inside the court's opening hours (not `outside_hours`, Rule 4) (Rule 3).
- One rating per check-in; at most one rating per player per court per 7 days, whatever its status: a held or removed rating still uses the player's week at that court, however many check-ins they have. Serialized per player, so it cannot be raced.
- `court_summary(p_court_id)` function (anon and authenticated): per meter mean and `n` (3 or more), wait and amenity counts, total `ratings`, `last_rated_on` (a New York day, only with 3 ratings), plus the ranking `score`, `score_players` and the caller's `your_rank`. Last 12 months, counted ratings only. A function rather than a view: see `docs/decisions.md`.
- Low rating: scale meters average 2 or less.
- `status`: `counted`, `quarantined` (held for review), `removed` (moderation or a reviewer). Businesses never change it. `hold_reason` (`rater_burst`, `young_accounts`, `low_new_accounts`) says why a rating is held; `reviewed_at` marks a reviewer's decision.

## 4. Anti-gaming

- Rate limit: 10 ratings a day per player.
- Burst quarantine (`hold_rating_bursts`, run after every rating, serialized per court). Over the last 24 hours at one court:

| Trigger | Fires when | Holds |
| --- | --- | --- |
| `rater_burst` | More raters than max(5, 3 x the court's daily average of counted ratings over the 28 days before) | Every rating in the window |
| `young_accounts` | 3 or more ratings from accounts under 48 hours old | Those ratings |
| `low_new_accounts` | More than 5 low ratings from accounts under 14 days old | Those ratings |

  Held ratings are quarantined, never deleted: they leave the court summary, and the nightly score leaves out the holder's comparisons that involve that court. One open `rating_burst` review item per court carries the triggers and counts. A reviewer calls `resolve_rating_hold(court, true)` to count them or `(court, false)` to remove them (SQL editor until there is a review screen). Reviewed ratings are not held again; a new rating while the burst continues is. Normal play is untouched: a quiet court can take 5 raters a day, a busy court proportionally more, and a single new account's rating counts.
- Owner responses (later): a verified venue account can post one public reply per rating, never edit or hide it (Rule 2).

## 5. Display (Rule 2)

"Surface 4.2 from 37 players, last rated 3 days ago." Under 3 ratings: "Not enough ratings yet." No overall star score.

## 6. Tasks

1. Migration plus SQL tests for gating, limits, and the summary (backend-engineer).
2. Rating sheet after the check-in result (mobile-engineer, ux-designer).
3. Court page meters with counts and recency (mobile-engineer).
4. Integrity review (ratings-integrity-reviewer, read-only).
