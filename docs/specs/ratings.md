# Ratings

Status: data model approved by the founder 2026-12-15; built in `supabase/migrations/20261215000000_ratings.sql`. Ratings v2 (questions by venue type and access, surface attribution, your rating) approved 2026-12-16, built in `20261225000000_ratings_v2.sql`. Owner: courts-lead (design), backend-engineer (build). Target: Dec 31.

## 1. Goal and user story

After a verified check-in, a player rates the court in under ten seconds. Court pages show each meter as an opinion with a count and recency.

"I finish at Riverside, tap the check-in result's Rate this court, slide surface to 4, nets to 2, busyness to 'waited 20 minutes', and I'm done."

## 2. Meters

| Meter | Key | Scale | Asked when |
| --- | --- | --- | --- |
| Did you pay for court time? | `paid` | Yes, no | Members clubs only, first |
| Which surface did you play? | `surface_played` | The venue's surfaces | The venue's public rows have 2 known surfaces or more |
| Wait for a court | `wait` | Walked on, under 15 min, 15 to 45, over 45 | First-come courts: free, school, unknown access, permit |
| How far ahead did you book? | `lead_time` | Walked on, same day, 1 to 2 days, 3 to 7 days, more than a week | Paid courts |
| Surface | `surface` | 1 to 5 | Always |
| Nets and lines | `nets_lines` | 1 to 5 | Always |
| Cleanliness | `cleanliness` | 1 to 5 | Always |
| Lighting | `lighting` | 1 to 5 | Lit courts, night sessions only (checked in after local sunset) |
| Wind | `wind` | Very windy to calm | Outdoor only |
| Shade | `shade` | None to plenty | Outdoor only |
| Air | `air` | Stuffy to fresh | Bubbles only |
| Temperature | `temperature` | Too cold or hot to comfortable | Bubbles only |
| Booking ease | `booking` | 1 to 5 | Paid courts |
| Value | `value` | 1 to 5 | Paid courts |
| Amenities | `amenities` | Water, restrooms, benches, parking (yes, no) | Always |

Every question is skippable. "Paid" or "which surface" alone is nothing to save.

### Matrix by venue type and access (tennis-pro judgment, 2026-12-16)

Kind is the court row's: outdoor (`indoor` is not true), indoor (indoor, year round), bubble (indoor with a season, `court_kind`). Paid courts are permit (NYC Parks permits cost money, and 10 sites take reservations), pay and play, and members clubs when the player says they paid.

| | Free (public, school, unknown) | Permit | Pay and play | Members, guest | Members, paid |
| --- | --- | --- | --- | --- | --- |
| Wait | Yes | Yes | No (you book a slot; lead time covers walk-ins) | No | No |
| Lead time, booking ease, value | No | Yes | Yes | No | Yes |
| Paid question | No | No | No | Yes | Yes |
| Surface, nets and lines, cleanliness, amenities | Yes | Yes | Yes | Yes | Yes |

| | Outdoor | Indoor | Bubble |
| --- | --- | --- | --- |
| Wind, shade | Yes | No | No |
| Air, temperature | No | No | Yes (bubbles run stuffy and swing between cold and hot) |
| Lighting | Lit courts, after sunset | Lit courts, after sunset | Lit courts, after sunset |

Why: wait is what decides a first-come court; at booked courts the useful question is how far ahead you had to book. A guest at a members club paid nothing, so value and booking would be noise. Nets and lines stay everywhere: worn lines on clay and sagging nets indoors are worth knowing too.

The server rule is `rating_meters_allowed(court, paid)`; `rate_court` drops anything it does not allow. The app mirrors it in `allowedMeters` (`app/src/lib/ratings/meters.ts`) and shows only those; `supabase/tests/ratings_v2_test.sql` and `app/src/lib/__tests__/meters.test.ts` run the same cases. The rate screen gets the court's kind, access, lights and surface choices from `rating_form(checkin)`, so a bubble is never mistaken for an indoor hall.

### Surface attribution

At a venue with more than one surface (a hard outdoor Parks site and a clay bubble over part of it, or one row listing hard and clay), the sheet asks "Which surface did you play?" first. The surface meter then counts for the row with that surface: the checked-in row when it has it, else the venue's public row that does (open today first, then nearest), stored in `court_ratings.surface_court_id`. Every other meter stays on the checked-in row. A surface the venue does not have is refused.

## 3. Data model

`court_ratings (id, user_id, court_id, checkin_id unique, meters jsonb, surface_court_id, created_at, status, hold_reason, reviewed_at)` with:

- Insert only through `rate_court(p_checkin_id, p_meters)`: the check-in must be the caller's, verified, at most 48 hours old, and inside the court's opening hours (not `outside_hours`, Rule 4) (Rule 3). Meters the court does not ask are dropped (section 2).
- One rating per check-in; at most one rating per player per court per 7 days, whatever its status: a held or removed rating still uses the player's week at that court, however many check-ins they have. Serialized per player, so it cannot be raced.
- `surface_court_id`: the row the surface meter is about (section 2), null for the rating's own court. Players read their own; no one else's.
- `court_summary(p_court_id)` function (anon and authenticated): per meter mean and `n` (3 or more), `surfaces` (surface mean per surface played, 3 or more), wait and `lead_time` counts (3 or more answers), amenity counts, total `ratings`, `last_rated_on` (a New York day, only with 3 ratings), plus the ranking `score`, `score_players`, `score_new` (10 to 24 players) and the caller's `your_rank`. Last 12 months, counted ratings only. The surface meter counts on the row it is attributed to. A function rather than a view: see `docs/decisions.md`.
- `venue_summary(p_venue_id)`: the same over every visible row of a venue, with the score of its most-ranked row and the same `score_new` flag.
- Both read one internal aggregate, `ratings_aggregate(court_ids)`, which clients cannot call.
- Every count is players, not ratings (`20261229100000_ratings_count_players.sql`, counsel review 2026-12-16): each player counts once per question with their latest counted answer in the 12 months, so "from 18 players" is 18 different players and 3 answers means 3 players. `ratings` stays the count of all counted ratings; `court_rating_trust` counts the same way.
- `my_court_rating(p_court_id)` (authenticated, own rows only), over the court and its venue's rows: `rating` (the caller's latest meters, day and court), `rate` (a check-in they can still rate: rate_court's gates), `rank_court_id` (a court there with their verified check-in, this one first). Null signed out.
- `rating_form(p_checkin_id)` (authenticated, own check-in only): `kind`, `access`, `lit`, and `surfaces` when there are 2 or more.
- Low rating: scale meters (now including air and temperature) average 2 or less.
- `status`: `counted`, `quarantined` (held for review), `removed` (moderation or a reviewer), `withdrawn` (its check-in was deleted by the player, `delete_checkin`; out of every summary and of "Your rating", still counted for the 7 day rule). Businesses never change it. `hold_reason` (`rater_burst`, `young_accounts`, `low_new_accounts`) says why a rating is held; `reviewed_at` marks a reviewer's decision.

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

- Paid courts, from 3 answers: "Typical lead time: 1 to 2 days ahead, say 3 of 4 players" (the most common answer, with its count).
- Multi-surface courts, from 3 answers per surface: "Red clay surface 3.8 from 4 players" beside "Hard surface".
- Your rating (court page, signed in): the player's own last answers in words ("Surface 4 of 5", "Booked 1 to 2 days"), with "Only you see this. You rated it 2 days ago." Never shown to anyone else.
- Rate your session: shown while a check-in at the court or its venue is open for rating (48 hours, not yet rated, not rated there in 7 days). Opens the rating sheet for that check-in.
- Rank it against your courts: shown once the player has a verified check-in there. Opens the pairwise flow (`/rank/[courtId]`).
- Meters read "4.2 of 5 from 18 players". The court page leads with them; the overall preference score follows (ranking.md section 3).
- Prefill: the rate sheet starts from the player's own last rating of the same court row, only what describes the court (surface, nets and lines, cleanliness, lighting, shade, booking, value, amenities). Wait, lead time, paid, surface played, wind, air and temperature start blank. "Filled in from your rating 5 days ago."
- How players answered (`court_rating_trust`, `20261228000000_rate_rank_polish.sql`): per scale meter the spread of answers 1 to 5 as five plain bars (3 answers or more), and regulars (3 or more verified visit days at the court or its venue when they rated) beside first visits, each group from 3 players, each mean and spread from 3 different players. A rating joins these figures at the friends release time of its day (New York midnight two days later), so the regulars count never moves the moment someone rates. Folded away under the meters until tapped.
- Report these ratings: `report_content('ratings', court, reason)` with reasons inaccurate, spam, other. Two different reporters in 30 days open one `ratings_reported` review item for the court; nothing is hidden until a reviewer decides.

## 6. Tasks

1. Migration plus SQL tests for gating, limits, and the summary (backend-engineer).
2. Rating sheet after the check-in result (mobile-engineer, ux-designer).
3. Court page meters with counts and recency (mobile-engineer).
4. Integrity review (ratings-integrity-reviewer, read-only).
