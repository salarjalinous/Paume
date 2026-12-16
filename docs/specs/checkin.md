# Check-in

Status: v1, 2026-12-14, built in the fork PR. Owner: verification-engineer with mobile-engineer. Milestone: end-to-end check-in on TestFlight by **Dec 27**.

## 1. Goal and user story

Goal: a player on court taps once and, within 3 seconds, gets a server-scored check-in. No photo. A verified check-in is stamped "[username] lusi hic, [date], [court]".

User story: "After my match at McCarren I open Paume, tap I played here, and see 'salar lusi hic, 14 Jan 2027, McCarren Park tennis courts' with +35 points for a new court."

## 2. Flow

1. **Open check-in** (Check in tab, or a court page, which passes its id as a hint). Signed out goes to sign-in; no username goes to choose-username. With a hint, the screen compares the live fix to the hinted court before the tap: when no row of its venue is within 500 m plus up to 100 m of fix uncertainty (the most `checkin_candidates` could match), it says "You're not at Central Park Tennis Center (3.2 km away). A check-in records the court you are on." in place of "At X?". Twin rows count as one place.
2. **Location primer**, then the OS prompt. Approximate location is refused with a Settings link: the geofence means nothing at 1 km.
3. **Session.** `checkin-session` returns a one-time nonce valid 5 minutes. On iOS the app registers its App Attest key in the background.
4. **Tap.** The app needs a fix under 30 s old (`freshFix`), builds the signals, signs them with App Attest where available, and posts to `verify-checkin`.
5. **Result.** Verified: stamp in clay ink, points line ("+35 points, a new court for you"; "On your record. This court earns no points right now."; past the daily limit "On your record. No points this time; your stamp and streak still count."). Pending: stamp in pencil, "We couldn't confirm this one right away, so we'll check it. You can rate the court once it is confirmed." Under the points line, "How points work" opens `app/points.tsx`, the plain rules from `lib/checkin/points.ts` (also linked from Stadium; a test checks its numbers against the migrations). When the server recorded another court than the one tapped (`hint_used: false`), the result says "Recorded at X, not Y." At a venue with two surface families or more, "Which surface did you play?" sits under the stamp (section 5). Rejected: reason and one tip. No network: "Try again when you have signal" (an offline queue is a follow-up task, below).

## 3. Scoring (server only, `supabase/functions/_shared/score.ts`)

Candidates: visible public courts whose geofence (`courts.geofence_m`, default 100 m) plus `least(2 x accuracy, 100 m)` holds the fix (`checkin_candidates`, with each row's `scores_points` and `venue_id`). `pickCourt` chooses the place first: the venue of the player's tapped court when it is a candidate, else the venue of the nearest candidate (a row without a venue is its own). Within that venue it prefers the row open and in season today, then the nearest; the tapped row wins a tie. So at a Parks site with its winter bubble the check-in lands on the bubble in January and on the outdoor courts in July (docs/specs/courts-catalog.md section 5). An open court at another venue never wins over the one the player is at. No silent swap: before the tap the check-in screen says which row it will record when the tapped one is closed and a sibling is open, and verify-checkin returns `hint_court_id`, `hint_court_name` and `hint_used` so the result reads "Recorded at X, not Y".

| Signal | Weight | Scored as |
| --- | --- | --- |
| Geofence | 0.50 | 1 inside the radius, falling to 0 at radius + 2 x accuracy |
| Device | 0.20 | App Attest valid 1.0, unavailable 0.5 |
| Session | 0.15 | Live session 0.6 plus a fix under 30 s old 0.4 |
| Behavior | 0.15 | 1.0, minus 0.5 for an account under 24 h, minus 0.5 for 4+ check-ins in 10 minutes |

Thresholds: **0.80 verified, 0.50 pending, below rejected.**

Hard fails (rejected): `mock_location`, `session_missing`, `session_used`, `session_expired`, `checkin_out_of_session`, `attest_invalid`, `rate_limited` (12 an hour, rechecked in the database under a lock), `impossible_travel` (over 300 km/h since the last check-in), `not_at_court` (no candidate).

Caps (pending at best): `offline_queue` (no session), `unattested` (no valid App Attest, unless the account is in `TRUSTED_TESTER_IDS`), `low_accuracy` (over 100 m), `stale_fix` (fix over 120 s old or over 10 s in the future), `fast_travel` (see below).

**Travel check (`fast_travel`).** A check-in that implies more than 80 km/h from another of the player's verified or pending check-ins, between fixes more than 1 km apart, goes to pending for a person to review; it is not rejected (over 300 km/h still is). `score.ts` checks it against the last check-in; `record_checkin` has the last word and compares the fix with every verified or pending check-in within 6 hours either side, so a queued check-in stamped earlier is caught too (checking every neighbor is at least as strict as checking the consecutive ones). Under 1 km, fix noise and neighboring courts dominate, and the 2-courts-a-day cap bounds the gain. The check runs inside `record_checkin` on `checkin_location`, so it sees only fixes still within the 30 day retention; it returns a speed, never a place, and the review item carries `travel_kmh` and the reasons, no coordinates.

## 4. API contract

`POST /functions/v1/checkin-session` (auth) returns `{ session_id, nonce, expires_at }`; 429 `rate_limited` after 30 in 10 minutes.

`POST /functions/v1/verify-checkin` (auth), JSON body at most 16 KB:

```json
{
  "signals": "{\"session_id\":\"uuid|null\",\"court_id\":\"uuid|null\",\"checked_in_at\":\"ISO\",\"fix\":{\"lat\":40.72,\"lng\":-73.95,\"accuracy_m\":8,\"at\":\"ISO\",\"mocked\":false}}",
  "app_attest": "{\"key_id\":\"...\",\"assertion\":\"...\"}"
}
```

`signals` is a string so the App Attest assertion can cover its exact bytes: clientData is `nonce + sha256_hex(signals)`. `app_attest` is optional; malformed counts as invalid.

Response:

```json
{ "checkin_id": "uuid", "status": "verified", "score": 0.95, "reasons": ["inside_geofence"],
  "court": { "id": "uuid", "name": "McCarren Park tennis courts" }, "played_on": "2027-01-14",
  "points": 35, "new_court": true, "scores_points": true, "points_reason": null, "repeat": false }
```

`status` and `reasons` are the database's final word: `record_checkin` may lower verified to pending (`fast_travel`) and adds a points reason code. `points_reason` says why a verified check-in earned 0 points (section 5); null when it scored, for repeats, and for pending or rejected check-ins.

### 4.3 App Review mode (founder approval 2026-12-16 18:03Z)

App Review tests from outside New York, so a normal check-in can never verify for a reviewer. For accounts named in the `REVIEW_ACCOUNT_IDS` function secret (comma-separated auth user ids of the review accounts given in the App Store review notes, at most 5; a longer list or a value that is not a user id turns it off), `verify-checkin` uses `scoreReviewCheckin` instead of the normal scoring:

- The check-in lands on the court the reviewer tapped (or, with none tapped, the nearest candidate), whatever the distance, when `review_checkin_court` says it is listed in public, approved, open, in season, and public, permit or pay-and-play (never a members club, school or private court). Hours are not checked (review runs in other time zones). Otherwise it is rejected with `review_court_unavailable`.
- It still needs a location fix and a live session: a simulated fix, a used or expired session, a failing App Attest assertion and the hourly cap still reject. App Attest is skipped the way `TRUSTED_TESTER_IDS` skips it. The travel speed check is skipped.
- It is recorded as `verified` with the single reason `review_mode`, score 0, and `review_mode: true` in signals. The precise fix is kept and purged like any other (30 days).
- It is the reviewer's own record only: the stamp, Stadium and the check-ins list. The database leaves it out through `checkin_counts(status, reasons)`: no points (`points_reason` `review_mode`), no rating, rating form or rate nudge, no ranking (so no top courts), no tips, condition, price or busyness reports, no gallery or friends photos, no friends activity, feed or court-page friends, no streak (server reminder and the app's streak count), and no typical busyness or court play count. `supabase/tests/review_mode_test.sql` lists every function that still compares a status to `'verified'` directly, so a new one has to choose.
- Every use is logged by `verify-checkin` with the account id, and counted per day in `ops_counts` (`review_mode_checkin`).
- Never for players: the secret holds only the review accounts, and the founder removes them after approval if they are not needed for later reviews.

## 5. Data and rules

- `checkins`: one live (verified or pending) check-in per player, court, and New York day; a repeat returns the first.
- `checkin_location`: the precise fix, purged after 30 days by `purge_checkin_locations` (pg_cron where available). Only court, day and time remain (`checkins.checked_in_at` keeps the time).
- `points_ledger`: `played` 10 points for the first scoring check-in at a venue in 12 hours, at most 2 venues scoring a day; `new_court` +25 the first time at the venue. A venue counts once (`20261225000000_ratings_v2.sql`): a NYC Parks site and the bubble over it are one place, so the bonus is once per venue, the cooldown covers every row of the venue, and the cap counts distinct venues. A court without a venue is its own venue. Rule 4 is still per row: a closed row earns nothing even when its sibling is open. Zero unless `court_scores_points` (approved, open, in season, access public, permit, pay and play, or members; never private, removed, rejected, or opted out). Rule 4.
- A verified check-in with no points keeps status verified and gets one reason code, returned as `points_reason` and appended to `checkins.reasons`, checked in this order (`award_checkin_points`):

| Code | When | App says |
| --- | --- | --- |
| `court_not_scoring` | `court_scores_points` is false | "No points at this court right now." |
| `outside_hours` | Checked in outside the court's opening hours (below) | "No points outside the venue's opening hours." |
| `points_cooldown` | A scoring check-in at the same venue (any of its rows) within 12 hours either side, which covers the midnight double (23:50 and 00:10 at one court) and queued check-ins that arrive out of order | "A court earns points once every 12 hours." |
| `daily_court_cap` | Two venues already scored that New York day | "Points come from 2 courts a day." |
| `review_mode` | An App Review account's check-in (section 4.3) | "App Review accounts earn no points." |

  A cooldown check-in does not use one of the day's two scoring courts. A reviewer confirming a pending check-in (`confirm_checkin`) runs the same rules.
- Opening hours: `courts.hours` (jsonb, nullable), New York local time:

```json
{ "mon": [["07:00", "23:00"]], "sat": [["08:00", "12:00"], ["13:00", "24:00"]], "sun": [["00:00", "01:00"], ["08:00", "22:00"]] }
```

  Keys `mon` to `sun`; a missing day or `[]` is closed that day; up to 4 intervals a day, `HH:MM` from `00:00` to `24:00`, open before close. A venue open past midnight lists the rest on the next day. `null` means hours unknown: no hours check. `{}` is refused (`court_hours_valid` check constraint). `court_open_at(hours, at)` counts the 30 minutes after each close as open, because players check in as they walk off. A check-in outside the hours is verified and on the record, earns no points, cannot be rated, and goes to `review_queue` as `court_status` with `outside_hours: true`, so wrong hours get fixed. Clients may read `hours` (public venue facts). The seed fills it per venue from the venue's own page, null when unclear (`courts-catalog.md` section 3a).
- Verified check-ins at closed or out-of-season courts count for the record and go to `review_queue` as `court_status`, so the catalog learns when a court reopens.
- Clients read their own check-ins without signals, and may only toggle `hide_from_activity`. Deleted check-ins are not readable by their owner.
- `played_surface` (nullable): the surface played. A trigger sets it from the court when its place (venue rows, or the row alone) has one surface family (hard; clay with green clay; grass with artificial grass; carpet). At a place with two families or more it stays null until the player answers on the result screen (`checkin_surface_form`, `set_checkin_surface`: own check-in, a surface the place has, 30 days) or the rate screen's surface question (copied by a trigger on `court_ratings`). Stadium surface counts, NYC goals and the history glyph and subtitle count only the played surface: a mixed venue without an answer counts no surface, never both.
- Delete (`delete_checkin`, owner only, verified or pending, at most 3 in 7 days): status becomes `deleted` with `deleted_at` and `deleted_status`; the row is kept for abuse checks. One negative `checkin_deleted` ledger row takes its points off; when it carried the `new_court` bonus and another scoring check-in at the venue remains, the bonus moves to the earliest of those. Its rating is `withdrawn` (still counts toward the 7 day rule at that court). When no other verified check-in at the court remains, the court leaves the player's ranked list and its comparisons go. Live busyness reports from it become `held`; open review items are dismissed with `owner_deleted_at` in their payload, and a "Rate X?" nudge not yet sent is dropped. It leaves the record, Stadium, streaks, goals and friends' activity at once. Its `played` ledger row stays, so the 12 hour cooldown and the daily cap still count it (a delete never frees a cooldown), and the travel check and hourly cap still see it. Check-ins it blocked are not re-scored.

## 6. Edge cases

| Case | Behavior |
| --- | --- |
| Two courts within reach (adjacent sites) | Hint's venue if in range, else the nearest venue; within it the row open today, then the nearest; reason `several_courts_nearby` |
| Twin rows of one venue (Parks site and bubble) | The row open today wins; the screen and the result name it |
| Huge site (Flushing Meadows) | Per-court `geofence_m` raised by data review |
| Indoor GPS drift | Low accuracy caps at pending; pending goes to review |
| Clock skew | `checked_in_at` more than 120 s in the future is refused; fix time checked against it |
| Court closed or out of season | Recorded, no points, review queue |
| Checked in after closing time | Recorded, no points (`outside_hours`), cannot rate, review queue |
| 23:50 and 00:10 at one court | Two stamps, the second earns nothing (`points_cooldown`) |
| Check-in 12 km from one made 5 minutes earlier | Pending (`fast_travel`), a person reviews it |
| Account deleted | Check-ins, points, locations cascade |
| Wrong court recorded | "Delete check-in" in the check-ins list, with one plain confirm; points come off, the rating is withdrawn |
| Delete, then check in again at the same court within 12 hours | Allowed, verified, no points (`points_cooldown`) |
| App Review account checks in from California | Verified at the tapped open court with `review_mode`, nothing public, no points (section 4.3) |
| App Review account taps a closed outdoor Parks court in winter | Rejected `review_court_unavailable`: "Pick an open court, such as an indoor or bubble court in winter." |
| Prospect Park Tennis Center (green clay and hard) | "Which surface did you play?" on the result; Stadium counts the answer only |

## 7. Follow-ups (agent-sized)

1. Offline queue: store signals on device for up to 24 h, send on reconnect (pending at best). mobile-engineer.
2. Field test at 5 NYC sites (2 indoor) before Jan 3; tune thresholds. verification-engineer.
3. Moderator view of the review queue for pending check-ins. backend-engineer.
