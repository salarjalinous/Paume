# Court reports: tips, nets and clay, what players paid, and NYC 311

Status: v1, 2026-12-16. Founder decision 2026-12-16: "Lean on adding." From the blind tester review of 2026-12-16 (ideas: one-line tips tied to a verified check-in, "nets up?" and clay one-tap reports that expire in 24 hours, crowd price reports, condition reports to NYC Parks 311). Owner: backend-engineer; reviewers: appsec-engineer (functions and RLS), trust-and-safety (tips), court-data-researcher (price gaps).

## Goal

Players who were just at a court tell the next player what the posted data cannot: the net on court 3 sags, the nets are down for winter, the clay is wet, an hour cost $95 on Saturday morning. Everything reads as what players say, with how many and how recently (Rule 2).

## User stories

1. On a court page, "From players here" shows today's conditions ("Nets up, say 2 players, 3 hours ago"; mixed answers read "Nets: 2 say up, 1 says down, latest 3 hours ago") and tips with author and month ("cr_ann, Dec 2026").
2. On the day I check in at a court, the page asks "You played here today. Nets up?" with two flat blocks, and on clay or Har-Tru ("Clay condition") good, wet or rough. One tap answers; tapping another answer the same day replaces mine.
3. For a week after a verified check-in, if I passed the Social gate (18+, terms, username), I can leave one tip of up to 140 characters. The page tells me when others will see it ("Others see it from Friday, Dec 18, so it never says you are here now"). I can delete it. A tip the word filter catches waits for a moderator and I see "A moderator is reviewing it."
4. Anyone signed in can report a tip (and block its author when the name is shown). Signed out, Report opens sign-in.
5. At a pay and play venue, under the published prices, "Players report paying $95 an hour at peak times (median of 5, latest Dec 14)". For a week after a check-in there I can enter what one court hour cost and pick peak or off peak.
6. On NYC Parks courts, "Report a problem to NYC 311" opens the city's Park Maintenance Complaint page (`https://portal.311.nyc.gov/article/?kanumber=KA-01060`, which lists playing fields and courts; checked 2026-12-16). Paume sends nothing; the player files it on the city's site.

## Rules

| Rule | Tips | Nets and clay | Prices |
| --- | --- | --- | --- |
| Check-in | Own, verified, at this court row, last 7 days | Own, verified, at this court row, today (New York) | Own, verified, at this court row, last 7 days, one report per check-in |
| Gate | Social gate (18+, terms, username, not suspended) | Signed in, not suspended | Signed in, not suspended |
| Courts | Public, permit, pay and play only (`court_reports_ok`): never members clubs, schools, unknown access, or courts clients cannot read | Same | Pay and play only |
| Shown | Words and month; username only to signed-in viewers past the Social gate; from the check-in's friends release time; 60 days | Counts per answer, whole hours since the latest; 24 hours | Median per peak and off peak from 3+ players (each player's latest), count, latest day; 180 days |
| Limits | 5 an hour, 10 a day; one live tip per player per court | 20 an hour, 60 a day; one answer per kind per day | 10 a day |
| Retention | Purged 30 days after expiry or delete, unless a report is open | Purged after 2 days | Purged after a year |

Why tips wait for the release time: a tip names a player and a court. Showing it the moment it is written would say where that player is right now, which court rule 1 forbids. The release time is the one friends already use (New York midnight two days after the day played, and at least 24 hours after), so a stranger never learns more, or sooner, than a friend.

Why usernames only for Social viewers: usernames are found by exact name only, to slow scraping. A public tip list with names would hand them to anyone signed out. Signed-out visitors and minors see "A player"; Social viewers see names, rate limited (300 an hour, 2000 a day; past that the page loads without names).

Why conditions and prices skip the Social gate: they carry no text and no name, like ratings, which 13 to 17 year olds may give.

A tip, condition or price stops counting when its check-in stops being verified or is removed by a moderator. Tips from suspended or blocked (either way) players are hidden.

## Moderation

- Word filter (`blocked_terms`, `text_is_allowed`): a match stores the tip as `held` and files a `content_reports` row with no reporter ("word filter" in the inbox).
- Reports (`report_content` with kind `tip`): sexual, stalking, privacy, harassment, hate and child safety hold the tip at once; other reasons hold it once 2 different people reported it. Only a reporter who can see the tip triggers a hold.
- Inbox (`mod_reports`): the preview is the tip's words and court. Dismissing the last open report on a held tip puts it back; "Take it down" (`moderation_removals`, kind `tip`) removes it for good. Suspension hides all of the person's tips.
- Price gaps: once 3 players report, a median under 70% of the lowest published hourly court price or over 130% of the highest, or a venue with no published hourly price, files one open `price_gap` review item (`review_queue`, court and numbers, no player). Curated `court_prices` are never changed by players.

## Data model

Migration `supabase/migrations/20261228200000_court_reports.sql`. Tests `supabase/tests/court_reports_test.sql`.

| Table | Columns | Access |
| --- | --- | --- |
| `court_tips` | `user_id`, `court_id`, `checkin_id`, `body` (1 to 140, no control characters), `state` (live, held, deleted, removed, expired), `held_reason`, `created_at`, `shows_from`, `expires_at`, `deleted_at` | No client grants |
| `court_conditions` | `user_id`, `court_id`, `checkin_id`, `kind` (nets, clay), `value` (up, down; good, wet, rough), `reported_on`, `reported_at`; unique per player, court, kind and day | No client grants |
| `court_price_reports` | `user_id`, `court_id`, `checkin_id` (unique), `amount_cents` (500 to 50000), `peak`, `played_on`, `created_at` | No client grants |

All cascade from `auth.users`, `courts` and `checkins`. `content_reports.reporter_id` is now nullable (word filter holds). `review_kind` gains `price_gap`.

Functions: `court_reports(court)` (anon and authenticated: everything the page shows plus the caller's own part), `post_court_tip`, `delete_court_tip`, `report_court_condition`, `report_court_price` (authenticated), `purge_court_reports` (service role, daily pg_cron 04:47 UTC). Internal: `court_reports_ok`, `checkin_release_at`, `court_tip_visible`, `court_condition_summary`, `court_price_summary`, `clean_tip_text`.

## App

- `lib/courts/reports.ts`: parsing (every answer untrusted), copy (`conditionLine`, `tipByline`, `crowdPriceLine`, `myTipNote`), calls, `NYC_311_PARKS_URL`.
- `hooks/use-court-reports.ts`: one load per court and account; reloads on `checkins` and `court-summary` and after the player reports.
- `components/court/court-reports.tsx` ("From players here"), `components/court/crowd-prices.tsx` (inside "Who can play", under the price panel, no second frame), `components/court/report-311.tsx`.
- Analytics: `court_report_sent` with `kind` (`tip`, `nets`, `clay`, `price`) only, never the court, words or price.

## Not in v1

- Filing 311 reports from Paume or showing their status (the city's API needs an account per filer; later, with the Parks conservancies).
- Tips on a venue as a whole (each court row keeps its own; a Parks site and its bubble have different nets).
- Venue responses to tips.

## Security review changes (2026-12-16)

- A tip follows its author's activity choices: a hidden check-in or a muted court keeps the tip off the court page (`court_tip_visible`).
- One report for sexual content, stalking, privacy, harassment, hate or child safety holds a tip at once only when the reporter's account is at least 7 days old; younger accounts need a second reporter, so a new account cannot blank a court's tips.
- Only tip reports (word filter holds) may have no reporter.
