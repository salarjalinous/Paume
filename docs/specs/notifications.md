# Push notifications

**Status: launch spec, 2026-12-16. Founder decision 2026-12-16 ("lean on adding") and the Batch 3 brief cover the data model in section 4.** Owner: backend-engineer (database, `push-send`), mobile-engineer (app), privacy-engineer (section 3). Migration: `supabase/migrations/20261226100000_push_notifications.sql`. Function: `supabase/functions/push-send`. Tests: `supabase/tests/notifications_test.sql`, `supabase/functions/push-send/handler_test.ts`, `app/src/lib/notifications/__tests__`, `app/src/components/notifications/__tests__`.

Needs the new binary cut on December 20 (`expo-notifications` is a native module, and iOS gains the push entitlement).

## 1. Goal

Tell players about the few things that need them now: a friend request, a hit someone joined or cancelled, a reminder before they play. Nothing else, and never anything that says where a friend is.

## 2. Kinds

| Kind | To | When | Text (example) | Opens | Default |
| --- | --- | --- | --- | --- | --- |
| `friend_request` | The person asked | A request is made, or re-made after the 30-day decline | "salar wants to be friends on Paume." | Friends (`/friends`) | On |
| `friend_accepted` | The requester; or the inviter, when the person they invited follows back | Accepted | "nadia accepted your friend request." / "nadia followed you back." | Friends | On |
| `hit_joined` | Host | A player says I'm in (first time only) | "nadia is in for McCarren Tennis Center, Sat, Jan 3 at 9:00 AM." | The hit (`/h/<code>`) | On |
| `hit_left` | Host | A player who was in says Can't make it (first time only) | "nadia can't make McCarren..., Sat, Jan 3 at 9:00 AM." | The hit | On |
| `hit_cancelled` | Every player who was in | The host cancels | "salar cancelled McCarren..., Sat, Jan 3 at 9:00 AM." | The hit | On |
| `hit_reminder` | Host and players in | 2 hours before (hits planned more than 2 hours ahead) | "McCarren Tennis Center at 9:00 AM. 3 players in, host included." | The hit | On |
| `weekly_open` | Players who turned it on | Fridays at 9 AM New York | "McCarren Tennis Center, Sutton East and Midtown Tennis are open this weekend." | The court (one) or Home (several) | **Off**, asked once |
| `court_alert` | Players who saved the court or another row of its venue | A reopening, new listed prices or new listed hours (section 8) | "The listed prices at McCarren Tennis Center changed. See what it costs now." | The court | On |
| `rate_nudge` | The player who checked in | 9 AM the morning after a verified, unrated check-in | "Rate yesterday's court?" (never the court on the lock screen) | The rate sheet (`/rate/<check-in id>`) | On |
| `streak_reminder` | Players with a streak of 2+ weeks and no check-in this week | Saturdays at 9 AM New York | "Your 5-week streak ends Sunday night. One match this weekend keeps it." | Home | On |
| `permit_reminder` | Players with a season permit in the permit wallet | 9 AM, 7 days before it runs out | "Your NYC Parks tennis permit runs out Sun, Nov 21." | The permit wallet (`/permit`) | On |

Never notified: a friend's check-in (friends' activity keeps its two-day delay), anything about a court a player is at right now, declines, blocks, ratings, points.

The weekly note lists up to 3 venues, one per venue: courts on the player's Want to play list first, then public, permit or pay-and-play courts with known weekend hours in boroughs where the player had a verified check-in in the last 180 days, busiest first. Each must be public, open, in season on Saturday or Sunday, and (when hours are known) open on Saturday or Sunday. A player with nothing open gets nothing.

## 3. Privacy (privacy-engineer)

| # | Rule |
| --- | --- |
| 1 | **No real-time location, ever.** No notification is triggered by a check-in or names where a friend is. The rate nudge (section 8) is queued by a morning job, the day after, and names the court of the player's own check-in to that player only. Hit notifications name a public court and a time that the people in that hit already share. A test checks the check-in tables have no notify trigger and that a check-in queues nothing. |
| 2 | **No coordinates.** "Near where you play" is the boroughs of the player's own verified check-ins, read on the server at send time and never stored. Messages carry a title, a body and an app route. |
| 3 | **Own rows only.** `push_tokens` and `notification_prefs` are readable only by their owner (RLS). The outbox and receipt tickets have no client grant. |
| 4 | **Short-lived text.** Title and body are cleared once a message is sent, skipped, expired or failed. Outbox rows are purged after 30 days, tickets after a day. |
| 5 | **Gone with the account and with sign-out.** Every table cascades from `auth.users`. Signing out deletes this phone's token. A token reported DeviceNotRegistered by Expo is deleted at once. |
| 6 | **Blocks.** A block either way stops every notification between the two players. |
| 6a | **Age (founder decision 2026-12-17).** `notification_wanted` sends streak reminders and every friend and hit notification only to an account whose band is `18_plus` (never to teens, or before the age is answered), and nothing to an under-13 account. Saved court changes, rate nudges, permit reminders and the weekly note stay for teens: they are about the player's own play and saved courts. The settings screen hides the switches that cannot apply (`kindGroupsFor`). |
| 7 | **Processors.** Expo Push Service receives the token and the message and passes them to Apple (APNs) or Google (FCM). No new paid service: Expo push is free. |

## 4. Data model

- `push_tokens(token pk, user_id, platform ios|android, created_at, last_seen)`. Written only by `register_push_token(token, platform)`: validates the Expo token shape, rate limited (30 an hour, 100 a day), takes a token over from another account (shared phone), keeps the 10 most recently seen per account, and makes the preferences row.
- `notification_prefs(user_id pk, friend_request, friend_accepted, hit_joined, hit_left, hit_cancelled, hit_reminder, weekly_open default false, weekly_prompted_at, quiet_hours default true, quiet_start 1320, quiet_end 480, updated_at)`. Clients insert and update the switches and `weekly_prompted_at`; quiet hour times are fixed for now. No row means the defaults.
- `notification_outbox(id, user_id, kind, title, body, url, dedupe_key unique, send_after, expires_at, status pending|sending|sent|skipped|expired|failed, attempts, claimed_at, sent_at, error, created_at)`. Service role only. `url` must be `/friends`, `/home`, `/h/<12 letters>` or `/court/<uuid>`.
- `push_tickets(ticket_id pk, token, outbox_id, created_at)`. Service role only.

## 5. Sending

1. **Queueing.** Triggers on `follows`, `hit_players` and `hits` (status) and two scheduled functions (`enqueue_hit_reminders` every 5 minutes, `enqueue_weekly_open` hourly on Fridays, acting from 9 AM to noon New York) call `notify_enqueue`. It does nothing when the kind is off, the player has no device, the two players are blocked, or the message would arrive after it expires; it never raises into the action that caused it. The dedupe key makes every event, rerun and toggle count once.
2. **Quiet hours.** `send_after` is the end of the player's quiet window (default 10 PM to 8 AM New York) when queued inside it. Hit messages expire at the hit's start, so a reminder for an 8 AM hit is dropped rather than sent late.
3. **Delivery.** pg_cron runs `request_push_send()` every minute; when something is due, it calls the `push-send` Edge Function through pg_net with the `x-cron-secret` header (Vault `push_cron_secret`, made by the migration). The function claims up to 500 message-device rows (`push_claim`, skip locked), posts them to `https://exp.host/--/api/v2/push/send` in batches of 100, and records the result (`push_record`): sent when any device accepted, retried a minute later on an Expo outage or `MessageRateExceeded` (3 attempts), failed otherwise. `DeviceNotRegistered` deletes the token.
4. **Receipts.** The same run reads receipts for tickets at least 15 minutes old from `https://exp.host/--/api/v2/push/getReceipts` (1000 ids a request) and deletes tokens whose receipt says `DeviceNotRegistered`. Tickets older than a day are dropped (Expo keeps receipts 24 hours).
5. **Security.** `push-send` is deployed without JWT verification and accepts only the Vault secret. If the founder turns on Expo's enhanced push security, set the function secret `EXPO_ACCESS_TOKEN`; the function then sends `Authorization: Bearer <token>`.

## 6. App

- **Permission primer** (`components/notifications/notification-primer.tsx`): inline, under a chalk line, only right after planning a hit (host), joining one (player in), or sharing a friend invite. It says what the player gets; every primer also says "Plus reminders about your own play, like your streak or rating yesterday's court. Turn any off in Settings." The OS prompt appears only after "Continue" (App Store 5.1.1(iv): the button says only that it goes on). "Not now" waits 7 days and stops after 3. Never at launch (`shouldOfferPrimer` accepts only those three reasons). When notifications are on and the weekly note has never been asked about, the same spot asks once: "Yes, on Fridays" or "No thanks" (both record `weekly_prompted_at`).
- **Settings, Notifications** (`app/notifications.tsx`, from Settings): a labeled switch per kind in three sections (Friends, Hits, Courts) and quiet hours. When the phone has notifications off for good it says so and opens the system settings; when never asked, it offers to turn them on. The switches live on the account, so they hold on every phone.
- **Registration** (`NotificationObserver` in the root layout): when a signed-in player already allowed notifications, refreshes this phone's token (`register_push_token`). It never prompts.
- **Routing**: a tap opens `/h/<code>`, `/friends`, `/court/<id>` or `/home` (`notificationHref`); anything else opens nothing. The app shows banners while open, without sound or badge.
- **Sign out** deletes this phone's token first.

## 7. Founder steps

1. Ship the December 20 binary (new native module and push entitlement).
2. Once, before or with that build, create the APNs key on a Mac: in `app/`, run `npx eas-cli@latest credentials --platform ios`, choose the `production` profile, then the Push Notifications option, and answer yes to "Setup Push Notifications for your project" and "Generating a new Apple Push Notifications service key" (Apple ID sign-in). The GitHub build runs `--non-interactive` and cannot create the key itself; running `npx eas-cli@latest build --platform ios --profile production` once on the Mac asks the same two questions.
3. Deploy the database (creates the tables, the Vault secret and four pg_cron jobs), then Deploy Edge Functions (adds `push-send`).
4. Optional: turn on enhanced push security in the Expo dashboard and add `EXPO_ACCESS_TOKEN` as a Supabase function secret.

## 8. Planning notifications (Batch 5)

From the blind tester review of 2026-12-16 ("Saved courts ... with alerts on price change, reopening date", "'Rate Court 16?' nudge the next morning", "Saturday streak reminder", "Season calendar and permit wallet"). Migration `supabase/migrations/20261228400000_alerts_permits.sql`; tests `supabase/tests/alerts_permits_test.sql`, `supabase/functions/push-send/handler_test.ts`, `app/src/__tests__/seasons-permits.test.tsx`, `app/src/lib/__tests__/seasons-permits.test.ts`. Decision: `docs/decisions.md`, "Planning notifications".

| Rule | How |
| --- | --- |
| Own switch | `notification_prefs.court_alert`, `rate_nudge`, `streak_reminder`, `permit_reminder`, all default on, in Settings, Notifications (Courts and Your play sections) |
| Quiet window | Never delivered from 9 PM to 8 AM New York, whatever the player's own quiet hours switch. Checked three times: `notify_enqueue_planned` sets `send_after` to 8 AM; `push_claim` moves due planning rows inside the window to 8 AM (`defer_planning_quiet`); `push-send` puts back any it claims inside the window (`push_defer`, no attempt spent) |
| Daily caps | Per player per New York day: `court_alert` 2, each other kind 1, and 3 planning messages in all. Over the cap the message is dropped, not delayed |
| Priority | Planning messages go to Expo at `normal` priority, the others `high` |
| Routes | `push-send` fails, without sending, any row whose route is not one the app opens (`ALLOWED_URL`, mirrored by `notificationHref`) |

1. **Saved-court alerts** (`enqueue_court_alerts`, hourly at :17). `court_alert_state` keeps, for every public court someone saved or that shares a venue with one, its status, whether it is in season today, its listed hours and an md5 of its listed prices (kind, unit, amounts; labels left out). Each run compares today with the last run: a reopening (closed or out of season before, open and in season now: "is open for the season" or "is open again"), new listed prices, or new listed hours (both runs must have them), in that order of importance, then records today. A first run for a court only records it, and a court nobody saves is forgotten. The message goes to every player who saved that court or another row of its venue, at most once per venue per 7 days. Private, removed, rejected and opted-out courts are never compared.
2. **Rate nudge** (`enqueue_rate_nudges`, hourly at :07, acting 9 AM to noon). For each player, their latest check-in from yesterday (New York) that is `verified` and that `rate_court` would still take: at most 47 hours old (so an hour is left), not marked outside hours and inside listed hours, not rated, no rating at that court in 7 days, a public court, the player not suspended. Pending and rejected check-ins never count. Expires when the 48-hour window closes. One per check-in. Title "Rate yesterday's court?", body "Ratings stay open for 48 hours after you play.": the court shows only in the app (`20261229100100_rate_nudge_copy.sql`, counsel review 2026-12-16).
3. **Saturday streak reminder** (`enqueue_streak_reminders`, hourly on Saturdays at :12, acting 9 AM to noon). Weeks run Monday to Sunday on `played_on`, as `lib/streak/weekly.ts` counts them. Players with a device, a streak of 2 or more consecutive weeks through last week, and no verified or pending check-in this week. Logged sessions never count.
4. **Permit reminder** (`enqueue_permit_reminders`, hourly at :27, acting 9 AM to noon). One message when the wallet's expiry is within 7 days, today included; `permit_wallet.reminded_for` records the expiry it was sent for, and saving a new date re-arms it.
