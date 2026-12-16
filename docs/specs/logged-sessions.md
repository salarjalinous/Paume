# Logged sessions: courts played without a check-in

Founder decision 2026-12-16: "Lean on adding." Blind testers opened an empty app and wanted to build their record from day one, including courts they played before installing. The mission is a personal record of everywhere a player has played.

## Goal

A player can add a court they played before Paume, or without checking in, to their Stadium record. It is their own word, with no geofence, so it is clearly marked as logged and earns nothing.

## User stories

1. In Stadium I tap **Add a court you've played**, search for the court, pick when ("A while ago" by default, or a month and year), add an optional note, and save.
2. On a court page I tap **I've played here before** and get the same form with the court filled in. Once logged, the page says "In your Stadium: logged, not checked in."
3. Stadium lists my logged courts under **Logged courts**, each with a plain outline stamp (not the ink "lusi hic" stamp) and the caption "Logged, not checked in · March 2024". I can remove one.
4. The courts figure counts both, and the line under it says "Courts played: 12 checked in, 5 logged".
5. When I later check in at a logged court, or any row of its venue, the court counts once, as checked in: it leaves "Logged courts" and shows under "Your courts".
6. Signed out, the court page button opens sign-in.

## What a logged session never does (Rule 3)

Kept apart from `checkins` on purpose, so nothing that rewards or aggregates check-ins can read it by mistake:

| Feature | Reads logged sessions? |
| --- | --- |
| Points (`award_checkin_points`, `points_ledger`) | No |
| Ratings (`rate_court`, `rating_form`, `my_court_rating`) | No: a rating needs a verified check-in id |
| Rankings (`save_ranking`) | No: drops courts without a verified check-in |
| Busyness, live or typical | No |
| Weekly streak, check-in count | No |
| NYC goals (`computeGoals`), surfaces played tiles, boroughs figure | No: check-ins only |
| Friends (`friends_activity`, `friends_feed`, `court_friends`) | No |
| Saved courts "Want to play" | No: only a verified check-in clears it |

Only the courts figure (with its split line) and the Logged courts section use them.

## Data model

| Object | Columns | Rules |
| --- | --- | --- |
| `logged_sessions` | `id`, `user_id` (default `auth.uid()`), `court_id`, `venue_id` (filled by the server from the court), `played_on` (first day of the month, or null for "a while ago"), `note` (1 to 140 characters or null), `created_at` | Own rows only: select, delete, insert of `court_id`, `played_on`, `note`, and update of `played_on`, `note` (RLS plus column grants). `played_on` not before 1990, always the first of a month, and not in the future in New York (`logged_sessions_check`). One row per court and month, one "a while ago" per court (`unique nulls not distinct`). Insert only for a court clients can see (`court_is_public`) with access `public`, `permit`, `pay_and_play` or `members`; members clubs are allowed because the row is private to the player, schools and unknown access are not. 30 new rows a day per player (`bump_rate('logged_session')`, counted in `rate_events`, so deleting does not give one back) and at most 1000 rows. `user_id` cascades from `auth.users` (account deletion); `court_id` cascades from `courts`; `venue_id` is set null if the venue goes |
| `logged_sessions_check` | Trigger, before insert or update | Refuses a future month and courts that cannot be logged, fills `venue_id`, applies the rate limit and cap to client inserts. Security definer only to call `bump_rate`; closed to clients |

Migration: `supabase/migrations/20261227000000_logged_sessions.sql`. Tests: `supabase/tests/logged_sessions_test.sql` (grants, own-row RLS, future month, 1990, month only, note length, duplicates, court access, rate limit, no ranking or points, invisible to friends functions, deletion cascade) and `grants_test.sql`.

`venue_id` is the venue when the row was logged, for server-side use later. The app reads the court's current venue through the `courts` join, like check-ins, because `link_venues` can relink venues.

## Privacy

- Private, never shown to anyone else, friends included. No security definer function a client can call reads the table.
- No location is asked for or sent. A month, not a day, because that is all most people remember, and it says less.
- Analytics: `session_logged` carries only `dated` (whether a month was given). Never the court, venue or month (`docs/analytics.md`).
- Deleted with the account. The note is private text and is not moderated; only its author sees it.

Data map: `docs/privacy/data-map.md` (Ratings and ranking). Public policy: `site/privacy/index.html#logged`.

## App

| Part | Where |
| --- | --- |
| Pure rules (loggable access, month values in New York, one place per venue, check-in supersedes) | `app/src/lib/logged/logged.ts` |
| Reads and writes | `app/src/lib/logged/api.ts` |
| Hook | `app/src/hooks/use-logged-sessions.ts`: `status`, `sessions`, `isLogged`, `add`, `remove`; topic `logged` on the refresh bus |
| Add flow | `app/src/app/log.tsx` (modal, `logSessionHref(courtId?)`): the court picker (`components/hits/court-picker.tsx`, filtered to loggable courts) when no court is given, then `components/logged/log-session-form.tsx` |
| Stadium | `components/logged/logged-section.tsx` (rows with `logged-stamp.tsx`, up to 20, Remove with a confirm, "Add a court you've played"); the courts figure and "Courts played: N checked in, M logged" in `(tabs)/profile.tsx`; the add entry in the links row and in the first check-in empty state |
| Court page | "I've played here before" under Save and Plan a hit, only at loggable courts |

## Later

- A full list screen when a player logs more than 20 places.
- Turning a logged court into a check-in is not possible by design: a check-in needs the geofence.
