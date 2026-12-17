# Social and safety

Status: v1.6, 2026-12-16 (terms recorded at sign-in; the gate asks the age and reminds of the rules). v1.5, 2026-12-16 (counsel review: word filter list, reserved name patterns, child safety reports, legal holds, the deletion queue, under-13 deletion, "Mark under 18", hit removal and reports, brief takedowns). v1.4, 2026-12-16 (tips on court pages: reports, holds, blocks; `court-reports.md`). v1.3, 2026-12-16 (one gate for age and terms at the first social action; follow request context; deleted check-ins). v1.2, 2026-12-16 (friends on courts and the grouped feed). v1.1 2026-12-16 (invite links added, founder decision 2026-12-16). v1 2026-12-14, ported from Fuit's approved Social v1 and adapted for courts. Owner: security-trust-lead.

## Rules

1. Friends only. Follows need approval; a decline is sticky for 30 days; blocks work both ways and end follows.
2. Friends see a check-in released at New York midnight two days after the day played, and at least 24 hours after, showing court and day only. Never a time, never a coordinate.
3. Never shown: members clubs and schools (club membership is member data), courts a player muted ("home courts", `activity_court_mutes`; muting any row of a venue mutes the whole venue), hidden check-ins, removed check-ins, suspended or blocked accounts. A player mutes or unmutes a court from the check-ins list (Stadium, "Your courts", See all), with a confirmation; every check-in at a muted court reads "Court muted for friends".
4. 18+ only: age band is one-way (Declared Age Range on iOS, birth year fallback); the current terms version (`current_terms_version`, now `2026-12-14`) accepted before any follow. Since 2026-12-16 the terms are recorded at sign-in (`docs/specs/auth.md`), so the one screen (`friends/gate`), opened by the first social action (invite, follow, hit, or an invite or hit link), not when the Friends tab opens, asks the age and shows the community rules as a reminder; it asks for agreement only for an account without the current version. The tab explains Friends and offers Invite and Find before it; nothing social loads until the gate passes. The age band is saved first and the terms only for 18 and over; the server enforces both (`social_eligible`).
5. Usernames, bios, hit notes and tips pass a word filter: a seeded list of severe terms only (slurs, explicit sexual terms, child exploitation terms; `blocked_terms`, migration `20261229000000_word_filter.sql`), matched as whole words, after common character swaps (0 for o, 3 for e, @ for a and so on), and for a few unambiguous terms anywhere inside a word. A match refuses a username, bio or hit note and holds a tip for a moderator. Trust and safety adds terms in the table without a migration. Reserved names: the exact list (Paume, tours, federations, NYC Parks), plus any name containing paume, official, support, admin, moderator or nycparks, and usta at the start or after a digit or underscore (so Mustafa, Gustavo and Augusta stay free; "admin" ignores "badminton"). `username_available` says no to both before saving.
6. Report any user, check-in, tip, hit, brief, or a court's ratings as a whole; moderators get an in-app inbox and an email; suspension removes Social and hides the person's tips. Reasons for people, check-ins and hits: involves someone under 18 (`child_safety`), threats, harassment or bullying, following me or sharing where I am, names or exposes a person (`privacy`), hate, sexual content, impersonation, spam, something else. Tips add "wrong or out of date". Reports survive the reporter's account deletion (reporter set null); `content_reports.source` says `user` or `word_filter`, and only the word filter files without a reporter, only on a tip (insert trigger).
7. A follow request shows who is asking, in counts only (`follow_requests_context`): friends in common (accepted follows either way), the month they joined, and how many check-ins friends could see by now (verified, not hidden, past the two day delay, so the count never moves while someone plays). Never their courts, boroughs, days or times, and never who the mutual friends are. Blocked requesters are left out.
8. A check-in its owner deletes leaves every friend view at once (it is no longer `verified`).
9. Rate limits on find, follow, activity, the feed, court friends, reports, username checks, invite links and invite rotation, tips, condition and price reports, and usernames on court reports.

## Invite links

1. Each player has one invite code: 12 random characters (lowercase, no 0, 1, i, l or o) in `friend_invites`, made on first use. It says nothing about the player. The link is `https://playpaume.com/u/<code>`, shared from the share sheet (Friends tab, the requests screen, Stadium: "Invite a friend") or shown full screen as a QR code for someone standing nearby.
2. "Make a new link" rotates the code; the old link and QR code stop working at once. Requests already sent stay.
3. Opening a link: signed out, the invite screen says what Paume is and "Sign in to add your friend"; the code rides through sign-in and username setup (`next=invite`) and comes back. Then the Social gate (username, 18+, terms) as for any follow. Then the screen names the inviter and says, before the tap, that the inviter can follow back without another request and what friends see (court and day, two days later). One tap ("Add <name>") sends a follow request marked `invite_link`. Nothing is sent by opening alone. Once the inviter's name shows, "Report or block" (App Store 1.2) opens the same sheet as everywhere else, the report marked "From an invite link."; a block reloads the link, which then answers nothing.
4. The inviter sees it under Requests as "Opened your invite link", with "Approve and follow back": one tap approves the request and follows back, accepted at once because the invitee agreed on the invite screen. Plain requests by username keep Approve and Decline, and their follow back still needs approval.
5. Every rule above still holds: approval-only follows (the inviter approves), sticky declines (an invite does not reopen a decline under 30 days), blocks both ways (a blocked person's code answers nothing), 18+ and terms on both sides, suspension, delayed court-and-day activity, muted courts and hidden check-ins.
6. Unknown, rotated, own, blocked and ineligible codes all answer the same way: nothing. Lookups and redemptions share a cap (30 an hour, 100 a day); rotations 10 an hour, 30 a day.
7. Without the app, the link opens a static page on playpaume.com that says what Paume is and how to get it, the same page for every code.

## Friends on courts

Every read below goes through `checkin_visible_to_friend`, the same predicate as `friends_activity` and photos, so the rules above hold everywhere at once.

1. Court page, "Friends who played here" (`court_friends`): friends whose released check-ins include this court or another row of its venue, latest released day first, with how many days they played there. At most 5 names, then "and N more". Members clubs, schools and courts that are not public show nothing. Nothing shows when no friend played there.
2. Rankings stay private: the court page says nothing about friends' ranked lists (see `ranking.md`).
3. Friends tab feed (`friends_feed`): one line per friend and day, "ben played McCarren Park and Central Park, Dec 12" (a venue once, by its name), each court a link, the last 30 days, 20 at a time with "Show earlier". With nothing to show, the empty state links to the invite screen. Report and block stay on every line (one check-in that day reports it, several report the person).
4. Home keeps its short list from `friends_activity`.

## Tips (public content, `docs/specs/court-reports.md`)

1. Only players past the Social gate (18+, current terms, username, not suspended) leave tips, from their own verified check-in at that court in the last 7 days; one live tip per player per court; 140 characters, one line.
2. Tips show with the month and, only to signed-in viewers past the Social gate, the username (others see "A player"), so usernames cannot be collected signed out; the username read is rate limited (300 an hour, 2000 a day, after which the page loads without names). A tip shows no sooner than its check-in would reach friends (rule 2 above), never at members clubs or schools, and never from a blocked person either way, a suspended account, or a check-in that is no longer verified.
3. The word filter holds a matching tip instead of refusing it: the tip waits as `held`, and a report with no reporter and `source = 'word_filter'` ("the word filter" in the inbox) files it for a moderator.
4. Reports: sexual, stalking, privacy, harassment, hate and child safety hold a tip at once (from an account at least 7 days old); any other reason holds it once 2 different people reported it. Dismissing the last open report on a held tip puts it back; "Take it down" removes it for good (the author sees "A moderator took this down"). Authors can delete their tip; the row stays hidden until the purge so an open report can still be reviewed.
5. Nets, clay and price reports carry no text and never name anyone, so they need a verified check-in but not the Social gate (like ratings).

## Moderation inbox and actions

1. Order: child safety first, then stalking, then harassment, hate, sexual and privacy, then the rest, oldest first within each (`report_urgency` in `mod_reports` and the alert email; `sortInbox` in the app). Each row says who reported it (a username, "the word filter", or "a deleted account"), whether the account is under 18, on hold (until when) or suspended.
2. Actions: dismiss; take it down (check-ins, photos, tips, briefs, hits); suspend or lift; Mark under 18; Hold account. Every action leaves a `moderation_actions` row with the moderator's username.
3. Briefs: one report for inaccurate, privacy, harassment, hate, sexual or child safety holds a brief at once (the safer of the options counsel gave); other reasons hold it from 2 people. Dismissing the last open report puts a brief held by reports back as it was (`court_briefs.report_hold_from`); a brief the research run held stays held. Taking a brief down holds it for good.
4. Hits: a report records the server's own snapshot of the hit (court, start, host, note) for the preview. Taking a hit down cancels it.
5. report-alert runs every 10 minutes from pg_cron (`request_report_alert`), as well as after each report from the app, so word filter holds reach moderators by email too.

## Holds, minors and deletion

Risk review, not legal advice; an attorney confirms the periods (`docs/decisions.md`).

1. Hold account (`mod_act` `hold_account`): a `legal_holds` row (account, reason, moderator, report, `keep_until`), 1 year from now by default (18 USC 2258A(h) preservation after a CyberTipline report); acting again extends it and nothing shortens it. Moderators only, through functions. While it runs: delete-account records the request and answers "This account is on hold, so it cannot be deleted yet. We saved your request, and the account will be deleted when the hold ends."; the foreign key refuses a delete from anywhere else; the daily purges keep the account's tips, nets, clay and price reports, and hits it hosts or answered. The account is not told about the hold beyond that message. Check-in locations keep their 30-day purge (changing that is a founder decision).
2. Deletion queue (`account_deletions`): every delete-account request is recorded first. pg_cron asks delete-account every 10 minutes (`request_account_deletions`, `x-cron-secret`) to finish requests that a hold delayed (once it ends), that failed halfway, or that come from an under-13 answer.
3. Mark under 18 (`mod_act` `mark_under_18`): age band `13_17` (an under-13 band is never raised), and `end_minor_social`: follows end, answers to upcoming hits turn to `out`, upcoming hits the account hosts are cancelled, and tips stop showing (they need an 18+ author). The same runs when a player answers 13 to 17 themselves.
4. Under 13: `set_age_band('under_13')` runs the same and queues the account for deletion. The app calls delete-account at once, signs out and says "Paume is for people 13 and over. We have deleted this account." If the call fails, the queue finishes within minutes.
5. Blocks also take the blocked person out of upcoming hits either one hosts. Hosts can remove a player (`docs/specs/hits.md`).

## Teens (13 to 17)

Founder decision 2026-12-17: a 13+ app, 18+ for public and social features (`docs/decisions.md`). The age is asked once at sign-up (`docs/specs/auth.md`, Age). Every rule below is enforced on the server; the app also hides what does not apply (`lib/age/band.ts` `useIsMinor`).

| Feature | Teen | Server | App |
| --- | --- | --- | --- |
| Friends, follow requests, find, friends' activity, court friends | No | `require_social` / `social_eligible` | Friends tab hidden (`components/app-tabs.tsx`) |
| Invite links (code, rotate, preview, redeem) | No | `require_social` (`rotate_invite_code` since `20261231000000`) | invite screens show "18 and over" |
| Hits (plan, join, see a hit link) | No | `require_social`; `hit_view` and `hit_preview` return nothing to a signed-in teen | Plan a hit hidden; the hit link says "Hits are for players 18 and over" |
| Tips | No | `post_court_tip` needs `require_social`; teen tips never show (`court_tip_visible`) | a line says tips are for 18 and over |
| Nets, clay and price reports | Yes | no username, players counted, prices from 3 players | as for adults |
| Check-ins, ratings, rankings, Stadium, saved courts, permit wallet, passport, year in review | Yes | unchanged | unchanged |
| Hit log | Yes, first names only | tagged partners need `require_social` | friend picker hidden |
| Analytics | Off | no server-side sends exist | `lib/analytics/audience.ts` |
| Streak reminders, friend and hit pushes | Off | `notification_wanted` | switches hidden |
| Saved court changes, rate nudges, permit reminders, weekly note | Yes | unchanged | unchanged |

An account that has not answered its age (`age_band` null) is treated as not adult for social, analytics and streak reminders, and for hit links: signed in, it sees nothing until it answers (the app asks the age first).

## Functions (all `security definer`, signed-in user only)

`set_age_band`, `accept_terms`, `find_user`, `request_follow`, `respond_follow`, `end_follow`, `block_user`, `unblock_user`, `my_connections` (with `via`), `follow_requests_context`, `friends_activity`, `friends_feed`, `court_friends`, `report_content`, `report_user`, `post_court_tip`, `delete_court_tip`, `report_court_condition`, `report_court_price`, `court_reports` (also signed out), `my_invite_code`, `rotate_invite_code`, `invite_preview`, `redeem_invite`, `report_hit`, `remove_hit_player`; moderators: `is_moderator`, `mod_reports`, `mod_act` (dismiss, remove_content, suspend, unsuspend, mark_under_18, hold_account). Service role only: `account_deletion_begin`, `account_deletions_due`, `cron_secret_ok`, `claim_report_alerts`, `release_report_alerts`. The tables themselves are closed to clients except own-row access to `activity_court_mutes` and own-row read of `friend_invites`.

## Before public ratings ship

Ratings text and business responses are public content: they need the same report, block, filter, and moderation paths, plus review-bomb detection (`docs/specs/ratings.md`).
