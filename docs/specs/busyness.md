# Busyness

**Status: launch spec, 2026-12-15. The founder approved the data model in section 4 as written on 2026-12-15.** Replaces the 2026-12-14 proposal. Owner: backend-engineer (build), courts-lead (copy and rules), ratings-integrity-reviewer (anti-gaming review). Kept for launch by the founder on 2026-12-15 (`docs/decisions.md`); it is no longer the first cut. The dated plan for all three launch features is in `docs/specs/photos.md` section 14.

## 1. Goal

Know before you go. Two signals on the court page, one on the map:

- **Live:** "Players say about 3 of 6 courts free (2 reports, latest 5 min ago)." From players who checked in there in the last 2 hours. Gone after 45 minutes.
- **Typical:** "Usually busiest Saturdays around 10 am. From 41 check-ins by 17 players in the last 8 weeks." From verified check-ins, shown only where at least 5 different players make up each hour.
- **Wait** (already built): the ratings wait meter in `court_summary`, shown beside them.

## 2. User stories

1. "I tap I played here at McCarren. Under the stamp: How many courts are free? I tap 2 and I'm done."
2. "Before leaving work I open the map, turn on Free now, and see two parks with a fresh '2 free' badge."
3. "On the court page for Central Park I see the typical week: Saturday mornings are the busiest, from 41 check-ins by 17 players."
4. "At a bubble I can only book, the court page shows when it is usually busy and a link to book, with no live count."

## 3. Rules and the perspectives behind them

| # | Rule | Driven by |
| --- | --- | --- |
| 1 | **Presence comes from a verified check-in, not a new location.** A report needs the reporter's own verified check-in at that court within the last 2 hours. The report sends no coordinates. AGENTS.md allows precise location only in the check-in flow; a separate geofenced report would be a new location transmission needing founder approval and a second App Attest path | privacy-engineer, verification-engineer |
| 2 | **Freshness:** a report counts for 45 minutes. When any report is under 15 minutes old, only those are used. The map badge shows only under 30 minutes | verification-engineer |
| 3 | **Live only at walk-on courts:** access `public` or `permit`, approved, open, in season, `court_is_public`. Pay and play venues are booked, so a live count means little; members clubs and schools never | courts-lead, privacy-engineer (Rule 1) |
| 4 | **Members clubs and schools show no busyness at all**, live or typical. A pattern at a club is an aggregate of members' visits (member data under Rule 1) and is of little use to non-members. Revisit only if a club opts in | privacy-engineer, trust-safety-moderator |
| 5 | **Reporter never shown**, to anyone, friends included. Reports never enter `friends_activity`. Report times are shown rounded to 5 minutes | privacy-engineer |
| 6 | **Typical needs k = 5 distinct players per cell** (court, New York weekday, hour), over 8 weeks, verified check-ins only, one per player per cell per day. Cells under k are not stored at all, and show the same "not enough" as an empty cell, so 0 and 4 look alike | privacy-engineer |
| 7 | **Opinions with counts and recency** (Court Rule 2): every live line says "players say", how many reports, and how old; every typical line says from how many check-ins by how many players over what window. Never "Empty now" or "Quiet" as fact | courts-lead, ratings-integrity-reviewer |
| 8 | **Reports earn nothing** (no points, no streak), so there is no reason to farm them | ratings-integrity-reviewer |
| 9 | **Computed on the server.** The app never aggregates reports or check-ins itself | verification-engineer (Rule 3) |

Residual risk, accepted: a live report tells anyone signed in that some Paume player was at a walk-on public court in the last 45 minutes. It never says who, it is voluntary, it is only at public and permit courts, and times are rounded. A k threshold on live reports would remove the feature.

## 4. Data model (founder approved 2026-12-15)

### 4.1 `busyness_reports`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | |
| `user_id` | uuid not null, references `auth.users` on delete cascade | Never returned to any client |
| `court_id` | uuid not null references `courts` | Copied from the check-in |
| `checkin_id` | uuid not null, references `checkins` on delete cascade | The proof of presence |
| `courts_free` | smallint, `0 <= courts_free <= court_count` | When the court's `court_count` is known |
| `level` | text check in (`all_free`, `some_free`, `none_free`) | When `court_count` is null |
| `court_count` | smallint | Snapshot at report time |
| `waiting` | boolean not null default false | "People waiting for a court" |
| `status` | text not null default `counted` check in (`counted`, `held`, `outlier`, `quarantined`) | Only `counted` is shown |
| `reported_at` | timestamptz not null default now() | |

Check: exactly one of `courts_free` and `level`. Index on (`court_id`, `reported_at desc`). RLS on, no client grants at all. Purged after 14 days by the existing daily job (`purge_checkin_locations`), and with the account by cascade.

### 4.2 `court_busyness_typical`

| Column | Type | Notes |
| --- | --- | --- |
| `court_id` | uuid references `courts` on delete cascade | pk with `dow`, `hour` |
| `dow` | smallint 0 to 6 | New York weekday |
| `hour` | smallint 0 to 23 | New York hour of `checked_in_at` |
| `players` | integer not null check (`players >= 5`) | Distinct players |
| `checkins` | integer not null | One per player per cell per day |
| `share` | real | `checkins` divided by the court's busiest cell, for the bar height |
| `computed_at` | timestamptz | |

Filled nightly by `compute_busyness_typical()` (pg_cron, 04:37 UTC) from verified check-ins in the last 8 weeks and no earlier than `busyness_since` (an `app_flags`-style setting, set to the launch date so field-test and beta check-ins do not seed patterns). No client grants. Not personal: it holds only cells of 5 or more players.

### 4.3 Dependency on the check-in time

Typical busyness needs the hour of each check-in for 8 weeks. Today `checkins.checked_in_at` keeps the exact time forever (data map gap 2). When that gap is fixed, truncate to the New York hour after 30 days and to the day after 8 weeks, not straight to the day. This is a change to the check-in data model, so it is listed in section 9.

## 5. API contract

All `security definer`, `set search_path = ''`, rate limited with `bump_rate`.

| Call | Who | Does |
| --- | --- | --- |
| `report_busyness(p_checkin_id uuid, p_courts_free smallint default null, p_level text default null, p_waiting boolean default false)` returns `{ status, live }` | Signed in | Checks: check-in is the caller's and at most 2 hours old; court passes rule 3; value in range for the court; one report per player per court per 30 minutes; `bump_rate('busyness', 6, 20)`. Status: `held` if the check-in is pending or the account is under 24 hours old; `quarantined` if the reporter is quarantined (returned to the client as `counted`); else `counted`. Then runs the outlier pass for that court's window. Returns the court's live line so the app can show it at once |
| `court_busyness(p_court_id uuid)` returns jsonb | anon and authenticated | `{ live_supported, live, typical, typical_checkins, typical_players, typical_weeks, in_season }`. `live` is null for anon, for courts without live support, and when nothing counted is under 45 minutes; otherwise `{ free, total, level, waiting, reports, latest_min }` with `latest_min` rounded down to 0, 5, 10 ... 45. `typical` is null for members clubs, schools and out-of-season courts, else a list of `{ dow, hour, share }` for stored cells |
| `courts_live(p_court_ids uuid[])` | authenticated | Up to 200 ids, for map badges and the Free now filter: `court_id, free, total, level, latest_min`, only where the newest counted report is under 30 minutes. `bump_rate('courts_live', 240, 3000)` |
| `compute_busyness_typical()` | service (pg_cron) | Rebuilds the table in one transaction |

**Live value.** Take counted reports in the last 45 minutes; if any are under 15 minutes old, keep only those. `free` is the median of `courts_free` (ties round toward fewer free); `level` is the most common level, ties toward fewer free; `waiting` is true if at least half say so. `reports` is the number used.

**Outliers.** When a window has 3 or more counted reports, any report more than `max(2, ceil(court_count / 3))` courts from the median (or a level two steps away from the most common) becomes `outlier`. A player with 3 outliers in 14 days has every report `quarantined` for the next 14 days. All server side.

## 6. Display

### Court page

| Situation | Copy |
| --- | --- |
| One fresh report | "1 player says 3 of 6 courts free, 10 min ago." |
| Several | "Players say about 3 of 6 courts free (3 reports, latest 5 min ago)." |
| Full with a wait | "Players say all 6 courts are taken and people are waiting (2 reports, latest just now)." |
| Count unknown | "Players say some courts are free (1 report, 15 min ago)." |
| Live supported, nothing fresh | "No reports in the last 45 minutes." If the player has a check-in here under 2 hours old: a "How many courts are free?" button |
| Signed out at a walk-on court | "Sign in to see what players report right now." |
| Pay and play | No live line. "Booked courts: check the venue for open times." with `booking_url` when present |
| Typical with data | Bars by hour for the chosen weekday (today first), "Usually busiest Saturdays around 10 am. From 41 check-ins by 17 players in the last 8 weeks." Hours without a stored cell are drawn as "not enough check-ins", never as zero |
| Typical without data | "Not enough check-ins yet to say when it's busy." |
| Out of season | "Closed for the season." No live, no typical |
| Members club or school | No busyness section |
| Wait meter (ratings) | "Players who rated it: 15 to 45 min wait most often (12 ratings, last one Tuesday)." as `court_summary` already supports |

"Busiest" picks the stored cell with the highest `share`. All copy goes through copywriter for voice, keeping the counts and recency.

### Check-in result

Under the stamp, only at walk-on courts: "How many courts are free?" A row of numbers 0 to `court_count` (or All free, Some free, None free), a "People waiting" switch, and Skip. One tap sends. After sending: "Thanks. Players near you will see it for 45 minutes." Never shown on rejected check-ins.

### Map

Signed-in players see a small badge on a court pin when `courts_live` returns it: "3 free", "Full", or "Some free". No badge after 30 minutes. The Free now filter (`docs/specs/ui-build.md`) keeps courts with `free >= 1` or level `all_free` or `some_free`. Typical busyness is not shown on the map.

### Analytics

`busyness_reported` with `status` only. No court, no value, no check-in id. Added to the leak test.

## 7. Edge cases

| Case | Behavior |
| --- | --- |
| Check-in pending | Report stored as `held`, never shown live; does not count toward outliers |
| Report more than 2 hours after check-in | Refused (`window_closed`) |
| Court count changes in the catalog | Reports keep their snapshot; the live line uses the current count and drops reports above it |
| Adjacent sites | The report follows the check-in's court, which the verifier already chose |
| Indoor walk-on public court | Live allowed; indoor pay and play gets typical only |
| Bubble season flip | Bubble and outdoor are separate rows (decision 2026-12-15, D1); each has its own busyness |
| Daylight saving | Cells use New York local time |
| Holidays | Not special-cased; the 8-week window smooths them |
| First weeks after launch | `busyness_since` is the launch date; typical stays empty until cells reach 5 players. January outdoor courts are closed, so expect almost no live reports and few typical cells until spring |
| Many reports from one account | 30-minute spacing, 6 an hour, 20 a day, outlier and quarantine |
| Account deleted | Reports cascade; typical cells already computed hold no personal data and are rebuilt nightly |
| Court opts out or becomes private | Not visible; functions return nothing |

## 8. Acceptance criteria

1. `report_busyness` refuses: another player's check-in, a check-in over 2 hours old, members clubs, schools, pay and play, private, closed or out-of-season courts, values out of range, a second report within 30 minutes. SQL tests.
2. No function returns a reporter id, username, or exact report time; `latest_min` is a multiple of 5. SQL test.
3. `court_busyness_typical` never holds a cell under 5 distinct players; a player checking in at the same hour on 5 days makes no cell. SQL test.
4. Live is null for anon; typical is readable by anon. Grants test.
5. Outlier and quarantine behave as written with fixtures of 3, 5 and 8 reports. SQL test.
6. Copy for every row of the display table is in Jest snapshot tests and always includes a count and a recency or window.
7. Analytics leak test covers `busyness_reported`.
8. No location is sent by the report call (client test asserts the request body keys).

## 9. Founder approvals needed (each a yes or no)

1. Add a `busyness_reports` table that stores who reported, at which court and from which check-in, how many courts were free (or all, some, none), whether people were waiting, and when; no app user can read it, and rows are deleted after 14 days or with the account.
2. Add a `court_busyness_typical` table of hourly check-in counts per court that keeps only hours with 5 or more different players over the last 8 weeks, readable by everyone through `court_busyness`.
3. Show live counts only to signed-in players and only at walk-on public and permit courts, and show no busyness at all for members clubs and schools.
4. When we fix data-map gap 2, keep each check-in's New York hour for 8 weeks before cutting it to the day, so typical busyness keeps working.

## 10. Tasks (agent-sized)

| # | Task | Owner | Files | Tests | Depends on | Parallel |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | Migration: both tables, `report_busyness`, outlier pass, `court_busyness`, `courts_live`, purge addition, `busyness_since` | backend-engineer | `supabase/migrations/20261217010000_busyness.sql` | `supabase/tests/busyness_test.sql`, `grants_test.sql` | approvals 1 to 3 | with photos P1 |
| B2 | `compute_busyness_typical` and its pg_cron schedule | backend-engineer | same migration | SQL tests for k, dedupe, window, `busyness_since` | B1 | after B1 |
| B3 | Check-in result report row | mobile-engineer | `app/src/app/checkin.tsx`, `app/src/lib/busyness/` | Jest: row states, no coordinates in the body | B1 (mock first) | yes |
| B4 | Court page live and typical, map badges, Free now filter | mobile-engineer | `app/src/app/court/[id].tsx`, map components | Jest copy snapshots, empty states | B1 | yes |
| B5 | Kill switch `hide-busyness-live` | mobile-engineer | `app/src/lib/flags/` | Jest | none | yes |
| B6 | Integrity review | ratings-integrity-reviewer (read-only) | | Findings | B1 to B4 | after |

Dates for these tasks are in `docs/specs/photos.md` section 14 (B1 and B2 Dec 16 to 17, B3 and B4 Dec 18 to 19, review Dec 21).
