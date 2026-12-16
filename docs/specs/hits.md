# Plan a hit

**Status: launch spec, 2026-12-16. Founder decision 2026-12-16: "If the decision is to add (like an invite link for a court at a specific time) add it." That approval covers the data model in section 4.** Owner: backend-engineer (database), mobile-engineer (app), privacy-engineer (section 3), tennis-pro (levels and copy). Migration: `supabase/migrations/20261225300000_hits.sql`. Tests: `supabase/tests/hits_test.sql`, `app/src/lib/hits/__tests__`, `app/src/components/hits/__tests__`.

## 1. Goal

Get a game on the calendar. A player picks a court, a day and a time, and sends a link to the people they want to play with. Whoever opens it sees where and when, and taps I'm in or Can't make it.

## 2. User stories

1. "On the court page for the McCarren bubble I tap Plan a hit, pick Saturday at 9:00, 90 minutes, 1 other player, and send the link to my usual partner in Messages."
2. "My friend opens https://playpaume.com/h/Xq7k2mWp9rTa. The app shows Saturday 9:00 to 10:30 at McCarren Tennis Center, hosted by salar, 1 spot left. She taps I'm in."
3. "I open the hit from Stadium, see who is in, add it to my calendar, and get directions."
4. "After we play I check in, and under the stamp it says Played with nadia."
5. "Someone without the app opens the link in Safari and sees what Paume is and how to open the link."

## 3. Privacy (privacy-engineer)

A hit is the host's own choice to share one future time at one public court with the people who hold the link. Everything else stays as it was:

| # | Rule |
| --- | --- |
| 1 | **Never in friends activity.** `friends_activity` and every social read are unchanged; a test checks that no social or public court read touches the hits tables. |
| 2 | **Never on the court page publicly.** No court-level read lists hits. Nobody can browse hits at a court; a hit is reachable only through its code. |
| 3 | **Never in analytics with the court.** `hit_planned` carries the spots and duration, `hit_shared` where it was shared from and whether the sheet sent it, `hit_answered` the answer. No court id, no venue, no time, no code. Screen views are route patterns (`h/[code]`), never the code. |
| 4 | **The preview shows only what the host chose to share.** `hit_preview(code)`: court name, venue name, borough, start, duration, spots, spots left, level, status and the host's username. No player list, no note, no location beyond the public court. |
| 5 | **The host and players see more, nobody else.** The note and the list of who is in are visible only to the host and players who said I'm in (`hit_view`, RLS on the tables). |
| 6 | **Links expire.** A link stops working 24 hours after the start. Rows are deleted 30 days after the start (`purge_hits`, daily pg_cron), and at once with the account (cascade). The purge keeps a hit with an open report on it, or with an account under a legal hold as host or player, until the report closes or the hold ends. |
| 7 | **No new location data.** A hit stores a court and a time the host picked. The app sends no coordinates to plan, preview or join. |
| 8 | **Safety (Court Rule 5).** Hosting and joining need the 18+ gate and current terms (`require_social`). The note goes through the blocked-terms filter. A block either way hides the hit and refuses the join. Signed in, the link screen has one "Report or block" control: anyone not hosting can report or block the host, and the host and players who are in can also report or block the other players in (never themselves); with more than one person it asks who. Reports go through `report_hit(code, reason, username)` (target kind `hit`): the server records the court, the start, the host and the hit's own note in `content_reports.snapshot`, so moderators never rely on text the app sent, and the record outlives the purge. A hit can be reported for 7 days after it starts by its host and anyone who answered (also from the expired link screen), and by anyone while the link is live. A block either way also turns the blocked person's answer to an upcoming hit the other hosts to `out`, with no message to anyone. The host can remove a player (`remove_hit_player`): the player is not told, cannot say "I'm in" again (the hit reads as full), and gets no reminder (counsel review 2026-12-16). |

## 4. Data model

`hits`: `id`, `host_id` (auth user, cascade), `court_id` (cascade), `venue_id` (the court's venue at creation, set null), `starts_at` timestamptz, `duration_min` (30 to 240, in 30 minute steps), `spots` (1 to 3 players besides the host), `level` (null for any, or `newer`, `3.0`, `3.5`, `4.0`, `4.5`, `5.0+`, NTRP bands), `note` (1 to 140 characters, optional), `code` (12 characters from a 56 letter alphabet without look-alikes, unique, about 70 random bits from pgcrypto), `status` (`open`, `cancelled`), `created_at`, `cancelled_at`.

`hit_players`: `hit_id`, `user_id` (both cascade), `status` (`in`, `out`), `created_at`, `updated_at`. The host is not a row.

RLS: clients read `hits` as the host or a player who is in, and `hit_players` only as themselves (so the policies never recurse). No client writes; every change goes through a function.

## 5. Functions

| Function | Who | What |
| --- | --- | --- |
| `create_hit(court, starts_at, duration, spots, level, note)` | Signed in, 18+ | Courts anyone can play only (`court_is_public` and access public, permit or pay and play; never members clubs or schools, court rule 1); starts on the hour or half hour, after now and within 15 days (the app offers 14); 10 a day per host (`bump_rate`). Returns the code. |
| `hit_preview(code)` | Anyone | The preview in section 3, or null for an unknown, expired or blocked link, or a court that is no longer public. The only function anon may call. |
| `hit_view(code)` | Signed in | The preview plus `role` (`host`, `in`, `out` or null) and `joinable`; the host and players also get `note` and `players` (usernames, host first, without anyone blocked with the caller). |
| `join_hit(code)` | Signed in, 18+ | Until the hit ends. Refuses the host, a full or cancelled hit, and anyone blocked with the host or a player. 30 an hour. Locks the row so two players cannot take the last spot. |
| `leave_hit(code)` | Signed in | Records `out`. Not for the host. |
| `cancel_hit(code)` | Host | Status `cancelled`; the link says so until it expires. |
| `remove_hit_player(code, username)` | Host | Sets that player's answer to `out` with `hit_players.removed_at`; a queued reminder is deleted and the host gets no "dropped out" message. Unknown names change nothing. |
| `report_hit(code, reason, username)` | Signed in | Files a `hit` report on the host (default) or a named player, with the server's snapshot of the hit. 7 days after the start for the host and anyone who answered; while the link is live for anyone. Answers the same either way. Shares the 20 a day report cap. |
| `my_hits()` | Signed in | Hits you host or are in that have not ended, soonest first, 20 at most (Stadium). |
| `played_with(checkin)` | Signed in | For your own verified or pending check-in at the hit's court or venue, from 30 minutes before the start to 4 hours after the end: the other players' usernames. |

## 6. App

- **Entry points.** "Plan a hit" on the court page (`components/hits/plan-hit-entry.tsx`) and on Home, beside the small Check in entry under the lists. Home also shows an "Upcoming" line for your next hit above Play this week (`hooks/use-next-hit.ts`). Without a court it opens the planner with a court picker (your courts, then search).
- **Planner** (`app/hit/plan.tsx`): the next 14 days, 30 minute steps inside the court's hours when `courts.hours` is known (else 7:00 to 22:00), 60, 90 or 120 minutes, 1 to 3 players, an optional level and note. It warns, without blocking, when the court is closed or out of season that day ("Outdoor courts are closed for the season that day. Pick the bubble or another court.") or shut at that hour.
- **Share.** After creating, the system share sheet with "Hit at McCarren Park, Sat Dec 19, 9:00 to 10:30 am. I'm in? https://playpaume.com/h/<code>", and Add to calendar, which writes an `.ics` file to the cache and opens it in the system preview (Calendar's Add on iPhone).
- **Link screen** (`app/h/[code].tsx`): the preview, I'm in and Can't make it (sign in first when signed out), who is in (host and players), the note, Directions, Add to calendar, Share again, Cancel (host). States: loading, dead link, cancelled, full, over.
- **Stadium** lists upcoming hits.
- **After the hit**, the check-in result shows "Played with nadia and sam". No extra points.

## 7. Web fallback

`site/h/index.html` reads the code from the path (`/h/<code>`, through `404.html`, which sends `/h/...` there) or `?code=`. playpaume.com has no public Supabase config, so it does not call `hit_preview`: it explains Paume and how to open the link in the app. The share task adds the AASA for `/h/*`, after which the app opens these links directly.

## 8. Tennis notes (tennis-pro)

- Rec players in the US describe level in NTRP: 3.0 rallies, 3.5 plays points with some consistency, 4.0 has reliable strokes and plays league doubles, 4.5 and up hit with pace and spin. "Newer player" covers anyone under 3.0 without the jargon. The picker labels levels "3.5 (self-rated, NTRP scale)" with one line "Not a USTA rating." under it (counsel review 2026-12-16).
- The planner (under "Plan and share the link") and every hit page say: "Anyone with this link sees when and where you will play. Send it only to people you know. Meet at the court, and report anyone who makes you feel unsafe."
- 90 minutes is the common booking at NYC bubbles; 60 and 120 are offered too.
- Up to 3 others covers singles (1) and doubles (3).

## 9. Not in this version

Push reminders, recurring hits, a waitlist, chat, paying for the court, and a public list of open hits at a court (that would publish where people will be, so it needs its own privacy review).
