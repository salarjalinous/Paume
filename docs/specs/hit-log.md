# Hit log, partner and doubles counts, year in review, NYC Court Passport

Status: v1, 2026-12-16. Owner: mobile-engineer. Source: blind tester review 2026-12-16 ("Hit log on each check-in: partner, singles or doubles, score, notes; a year in review"; "Partner and doubles stamps"; "NYC Court Passport"). Founder decision 2026-12-16: "lean on adding". Decision record: `docs/decisions.md`, "Hit log partners stay private".

Four personal-record features. All of them are private to the player, earn no points, and add nothing to analytics.

## 1. Hit log

Optional notes on one of the player's own check-ins (verified or pending, never rejected). A check-in never needs one.

| Field | Rule |
| --- | --- |
| Singles or doubles | Optional. Singles allows one partner |
| Played with | Up to 3 partners in all: Paume friends who follow you back (mutual accepted follows, no block either way), or a first name typed in (letters, spaces, apostrophes, hyphens, periods; 1 to 30 characters) |
| Score | Free text, up to 40 characters ("6-4, 3-6, 10-8") |
| Notes | Up to 500 characters |

Tables (`supabase/migrations/20261228300000_hit_log.sql`): `hit_logs` (one row per check-in, cascades from the check-in and the owner's account) and `hit_log_partners` (check-in, owner, partner account; cascades from both accounts). Clients read and delete their own `hit_logs` rows (RLS); `hit_log_partners` has no client privilege. Writes go through `save_hit_log(checkin, format, score, notes, partners[] usernames, names[])`, which checks ownership, status, limits and friendship, replaces the whole log, and deletes it when everything is empty. It needs the social gate only when friends are tagged, refuses every unknown, one-way, blocked or self username with the same message, and is rate limited (60 an hour, 300 a day). `my_hit_logs()` returns the caller's own logs with partners as current usernames, leaving out anyone blocked either way since.

Who sees it: the owner only. A tagged friend is never told and never sees the tag, even when they also checked in there that day. Nothing reads these tables for `friends_activity`, `friends_feed`, `court_friends`, `played_with`, court pages or analytics.

App: `app/hit-log/[checkinId].tsx` (modal, `components/hitlog/hit-log-form.tsx`), opened from the check-in result ("Add to your hit log") and each row of the check-ins list ("Add hit log" or "Edit hit log", with a one-line summary under the row). Refresh topic `hitlog`. Logic: `lib/hitlog/`.

## 2. Played with and doubles

Stadium shows one caption under the streak line, "Played with 4 friends, 6 doubles", when either is above zero. Played with is the number of distinct friends tagged on verified check-ins; typed names never count (two Sams cannot be told apart). Doubles is the number of verified check-ins logged as doubles. Computed on the phone (`partnerStats`). No points, no goal, no badge.

## 3. Year in review

`app/year.tsx` ("Your 2026" on Stadium, `?year=` for another year with check-ins). One calendar year of verified check-ins in New York dates (`lib/year/review.ts`): check-ins, days on court, courts (a venue once), new courts (first ever played that year), surfaces, boroughs, longest run of consecutive Monday-to-Sunday weeks inside the year, most played court (by days), friends played with and doubles from the hit log.

Share: `components/year/year-card.tsx`, captured with `react-native-view-shot` and sent through `expo-sharing` (the stamp share path, `shareStampImage`). The card carries the year, the username and the counts. It names the most played court only when the player taps "Put this court on the card", and only when that place is public, permit or pay and play (`canShareMostPlayed`); members clubs and schools never go on it. Never a time, a date, a coordinate or a partner's name. No analytics event.

## 4. NYC Court Passport

`app/passport.tsx` (Stadium's "Court Passport" section): a page per borough, one stamp per place played, from its first day that counts, in the stamp's clay ink. A place is a venue (a Parks site and its bubble are one) or a court with no venue.

A visit earns a stamp (`countsForPassport`) when the check-in is verified, the court is public, permit or pay and play, in one of the five boroughs, in season on that day (`season_open_md`, `season_close_md`), and the server did not mark it `court_not_scoring` (closed, out of season, not approved) or `outside_hours`. Members clubs, schools, closed and out-of-season visits never count. Points limits (`points_cooldown`, `daily_court_cap`) are not about the court, so those visits still count.

Page size: `passport_places()` (`supabase/migrations/20261228300100_court_passport.sql`), security invoker, callable signed out, returns how many approved, visible public, permit and pay and play places each borough has. Public catalog facts only. Each page reads "3 of 41 places".

The NYC goals in Stadium stay as they are; the passport is the same idea at full size and shares their helpers (`venueKey`, `normalizeBorough`).

## Tests

- `supabase/tests/hit_log_test.sql`: grants, own rows, mutual-friend tagging (one-way, blocked, stranger, unknown and self refused), limits, rejected and others' check-ins refused, the tagged friend sees nothing, block hides, empty save deletes, cascades, passport counts.
- `app/src/lib/__tests__/hitlog.test.ts`: hit log rules and lines, partner stats, year review, passport rules.
- `app/src/__tests__/hit-log.test.tsx`: the form and its calls, the check-ins list, Stadium, the year card's sharing rules, the passport screen.
