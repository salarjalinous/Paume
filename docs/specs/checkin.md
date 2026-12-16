# Check-in

Status: v1, 2026-12-14, built in the fork PR. Owner: verification-engineer with mobile-engineer. Milestone: end-to-end check-in on TestFlight by **Dec 27**.

## 1. Goal and user story

Goal: a player on court taps once and, within 3 seconds, gets a server-scored check-in. No photo. A verified check-in is stamped "[username] lusi hic, [date], [court]".

User story: "After my match at McCarren I open Paume, tap I played here, and see 'salar lusi hic, 14 Jan 2027, McCarren Park tennis courts' with +35 points for a new court."

## 2. Flow

1. **Open check-in** (Check in tab, or a court page, which passes its id as a hint). Signed out goes to sign-in; no username goes to choose-username.
2. **Location primer**, then the OS prompt. Approximate location is refused with a Settings link: the geofence means nothing at 1 km.
3. **Session.** `checkin-session` returns a one-time nonce valid 5 minutes. On iOS the app registers its App Attest key in the background.
4. **Tap.** The app needs a fix under 30 s old (`freshFix`), builds the signals, signs them with App Attest where available, and posts to `verify-checkin`.
5. **Result.** Verified: stamp in clay ink, points line ("+35 points, a new court for you"; "On your record. This court earns no points right now."; past the daily limit "On your record. No points this time; your stamp and streak still count."). Pending: stamp in pencil, "We couldn't confirm this one right away, so we'll check it. You can rate the court once it is confirmed." Under the points line, "How points work" opens `app/points.tsx`, the plain rules from `lib/checkin/points.ts` (also linked from Stadium; a test checks its numbers against the migrations). Rejected: reason and one tip. No network: "Try again when you have signal" (an offline queue is a follow-up task, below).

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

Caps (pending at best): `offline_queue` (no session), `unattested` (no valid App Attest, unless the account is in `TRUSTED_TESTER_IDS`), `low_accuracy` (over 100 m), `stale_fix` (fix over 120 s old or over 10 s in the future).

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
  "points": 35, "new_court": true, "scores_points": true, "repeat": false }
```

## 5. Data and rules

- `checkins`: one live (verified or pending) check-in per player, court, and New York day; a repeat returns the first.
- `checkin_location`: the precise fix, purged after 30 days by `purge_checkin_locations` (pg_cron where available). Only court and day remain.
- `points_ledger`: `played` 10 points for the first scoring check-in at a court each day, at most 2 courts scoring a day; `new_court` +25 the first time. Zero unless `court_scores_points` (approved, open, in season, access public, permit, pay and play, or members; never private, removed, rejected, or opted out). Rule 4.
- Verified check-ins at closed or out-of-season courts count for the record and go to `review_queue` as `court_status`, so the catalog learns when a court reopens.
- Clients read their own check-ins without signals, and may only toggle `hide_from_activity`.

## 6. Edge cases

| Case | Behavior |
| --- | --- |
| Two courts within reach (adjacent sites) | Hint's venue if in range, else the nearest venue; within it the row open today, then the nearest; reason `several_courts_nearby` |
| Twin rows of one venue (Parks site and bubble) | The row open today wins; the screen and the result name it |
| Huge site (Flushing Meadows) | Per-court `geofence_m` raised by data review |
| Indoor GPS drift | Low accuracy caps at pending; pending goes to review |
| Clock skew | `checked_in_at` more than 120 s in the future is refused; fix time checked against it |
| Court closed or out of season | Recorded, no points, review queue |
| Account deleted | Check-ins, points, locations cascade |

## 7. Follow-ups (agent-sized)

1. Offline queue: store signals on device for up to 24 h, send on reconnect (pending at best). mobile-engineer.
2. Field test at 5 NYC sites (2 indoor) before Jan 3; tune thresholds. verification-engineer.
3. Moderator view of the review queue for pending check-ins. backend-engineer.
