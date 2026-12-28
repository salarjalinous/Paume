# Personal data map

Status: draft 2026-12-15, written against `main` at the ratings and ranking merge (#11); rechecked 2026-12-16 against Batches 1 to 3 (saved courts, invites, hits, notifications, opening hours, launch analytics) and court reports (tips, nets and clay, crowd prices). Owner: privacy-engineer, reviewed by privacy-counsel. The public privacy policy (`site/privacy/index.html`) and the App Privacy label (`docs/store/app-store-listing.md` section 3) must match this file. Change all three together.

Risk review, not legal advice. Confirm with a licensed attorney before relying on it.

## How to read it

- **Read by:** who can read the data. "Owner (RLS)" means a row-level security policy limits reads to the signed-in owner. "Functions only" means clients have no table access and reach the data only through `security definer` functions that act as `auth.uid()`. "Service" means only the service role (Edge Functions, the SQL editor, scheduled jobs). Moderators read only through `mod_reports`.
- **Retention:** "account" means until in-app deletion (`delete-account` removes the auth user and rows cascade).
- **Label:** the App Store privacy category. "Not collected" means it never leaves the device or is not stored beyond the request.

## Account and profile

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Account id (uuid) | `auth.users.id`, every table's `user_id` | Owner; service | Account | User ID (linked, app functionality) |
| Apple account identifier (`sub`) | `auth.identities` (Supabase Auth) | Service | Account | User ID |
| Email address (Google sign-in; Apple only if Apple sends one, the app requests no scopes) | `auth.users.email`, `auth.identities.identity_data` | Service | Account | Email address (linked, app functionality) |
| Name and profile photo URL (Google sign-in) | `auth.users.raw_user_meta_data` | Service | Account | Name (linked, app functionality). Stored by Supabase Auth, never used or shown |
| Sign-in sessions: IP address, user agent, timestamps | `auth.sessions`, `auth.refresh_tokens`, `auth.audit_log_entries` | Service | Sessions: account. Audit log: not cleared on deletion (open question) | Not declared (security logs; confirm) |
| Username | `profiles.username` | Owner (RLS); approved friends and exact-name lookup through `friends_activity`, `my_connections`, `find_user`; anyone holding the player's invite link (`invite_preview`, after the Social gate); anyone holding a hit link the player hosts, signed in or not (`hit_preview`); the host and players who are in a hit the player joined (`hit_view`); moderators | Account | User ID / Other user content (linked) |
| Bio (optional, 160 chars, not yet editable in the app) | `profiles.bio` | Owner; moderators (`mod_reports` preview) | Account | Other user content (linked) |
| Analytics choice | `profiles.analytics_opt_out`; PostHog opt-out flag on device | Owner | Account | Not separately declared |
| Terms acceptance (time, version of the Terms of use and Privacy policy) | `profiles.terms_accepted_at`, `terms_version` | Owner (read); written only by `accept_terms` (current version only, never the age band): after each successful sign-in when the current version is missing, on the launch screen after a version change, or on the Friends gate for an older account | Account | Not separately declared |
| Age band (`under_13`, `13_17`, `18_plus`; never a birth date or year; a moderator can lower 18+ to 13 to 17) | `profiles.age_band` | Owner; social functions; moderators (under 18 or not, in `mod_reports`) | Account. `under_13` queues the account for deletion at once | Other data types (linked, app functionality). Confirm with platform-policy-reviewer |
| Suspension (time, reason) | `profiles.suspended_at`, `suspended_reason` | Owner row; moderators | Account | Not separately declared |
| Rate-limit events (kind, time) | `rate_events` | Service | Account (no purge job: open question) | Not declared (abuse prevention) |
| Encrypted session token | Device (AES key in the Keychain through `expo-secure-store`, ciphertext in AsyncStorage) | Device only | Until sign-out or uninstall | Not collected |
| Cached profile and local ranked list (court ids) in AsyncStorage; App Attest key id in the Keychain | Device | Device only | Until sign-out or uninstall | Not collected |

## Location and check-ins

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Map query point, rounded to 3 decimals (about 110 m) | Not stored; sent to `nearby_courts` | Function only | Request only | Coarse location (not linked, app functionality). Declared conservatively |
| Precise fix (point, accuracy) at check-in | `checkin_location` | Service only (no client grant). Used by `checkin_behavior` for impossible travel | `purge_after = checked_in_at + 30 days`; daily pg_cron job `purge_checkin_locations` at 04:17 UTC, so gone within 31 days | Precise location (linked, app functionality incl. fraud prevention) |
| Check-in: court, `checked_in_at`, `received_at`, `played_on`, status, score, reasons | `checkins` | Owner (RLS, columns without `signals`); friends see court and day only via `friends_activity`; moderators see the court name via `mod_reports` | Account. Rejected attempts kept too | Other user content / Product interaction (linked). Note: the exact time is kept, not only the day (open question) |
| Verification signals (score parts, session state, attest result, upload delay, accuracy in meters, candidate count, hinted court) | `checkins.signals` | Service only (column not granted) | Account | Other diagnostic data? Decide; treated here as part of the check-in, linked |
| Hidden-from-friends flag | `checkins.hide_from_activity` | Owner | Account | Not separately declared |
| Surface played (asked only at venues with more than one surface family) | `checkins.played_surface` | Owner (set through `set_checkin_surface`) | Account | Part of the check-in; not separately declared |
| Deleted check-in marker and prior status (row kept for abuse checks, hidden from the owner and friends) | `checkins.deleted_at`, `checkins.deleted_status` | Service only (columns not granted) | Account | Part of the check-in; not separately declared |
| Follow request context shown to the person asked: friends in common (count), month joined, released check-in count | computed by `follow_requests_context`, not stored | The person the request is waiting on | Not stored | Part of Friends; counts only, no courts or times |
| Check-in sessions (nonce, times) | `checkin_sessions` | Service | 1 day (`purge_checkin_locations`) | Not declared |
| Points | `points_ledger` | Owner (RLS) | Account | Product interaction (linked) |
| App Review check-ins: the reason `review_mode` on check-ins from accounts in `REVIEW_ACCOUNT_IDS` (review accounts only, never players) | `checkins.reasons`, `checkins.signals.review_mode` | Owner (own record only); left out of everything public and every reward (`checkin_counts`) | As any check-in | Part of the check-in |
| Daily operational counts (`apple_revoke_*`, `review_mode_checkin`): day, name, count. No account, token or court | `ops_counts` | Service only (no client grant) | Kept (counts only) | None: no user data |
| Review queue items (`pending_checkin`, `court_status`) | `review_queue` (checkin id, court id, score, reasons; no coordinates) | Service | `court_status` link cleared after 30 days; cascades on account deletion | Not separately declared |
| App Attest key (key id, public key, counter) | `device_attest_keys` | Service | Account | Device ID (linked, app functionality: fraud prevention). Confirm |

Court catalog facts (opening hours with their source URL and date checked, prices, seasons, surfaces, lights, access) describe venues, not people, and are not personal data. The app reads them by court id; nothing about the player is sent with that read beyond the session.

## Ratings and ranking

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Rating meters (numbers and choices, no text), court, check-in, time, status | `court_ratings` | Owner (RLS, without status); everyone else only aggregates through `court_summary` (12 months, a meter needs 3+, last day only with 3+) | Account | Other user content (linked, app functionality) |
| Rating burst review item | `review_queue` (`rating_burst`, court and count only) | Service | Until resolved | Not personal |
| Personal ranked list | `court_rankings` | Owner (RLS); `your_rank` in `court_summary` for the caller only | Account | Other user content (linked) |
| Pairwise answers | `ranking_comparisons` | Service; aggregated nightly into `court_scores` | Account. Aggregate uses last 12 months | Other user content (linked) |
| Court scores | `court_scores` (court, score, player count) | Everyone, only with 10+ players | Recomputed nightly | Not personal |
| Saved courts: court, list (`favorite` or `want_to_play`), note to self (140 chars), time saved | `saved_courts` | Owner (RLS) only. No friend and no function a client can call reads it, and analytics never see the court (a list of courts a player cares about can reveal home courts): `save_toggled` carries the list and on or off only. A verified check-in removes the court's want-to-play row (trigger) | Account; max 500 rows | Other user content (linked, app functionality) |
| Logged sessions: court, month played or "a while ago", note to self (140 chars), time logged; the court's venue filled by the server | `logged_sessions` | Owner (RLS) only. No friend and no function a client can call reads it; never in `friends_activity`, `friends_feed` or `court_friends`. No location. Separate from check-ins: no points, ratings, rankings, busyness, streak or goals read it. Analytics: `session_logged` carries only whether a month was given, never the court or the month | Account; max 1000 rows, 30 new a day | Other user content (linked, app functionality) |
| Hit log: per check-in, singles or doubles, score text (40 chars), notes (500 chars), up to 3 partners (friends who follow back, stored as account ids in `hit_log_partners`; or first names typed in, 30 chars each), saved and updated times | `hit_logs`, `hit_log_partners` | Owner only: `hit_logs` own rows (RLS select and delete); `hit_log_partners` has no client privilege and is read only through `my_hit_logs` (owner's own logs, partners as current usernames, friends blocked either way left out). The tagged friend never sees it and is never told; no friend reader, never in `friends_activity`, `friends_feed`, `court_friends`, `played_with` or analytics. No location, no time beyond the check-in it belongs to. Stadium's Played with and doubles counts, the year in review and the Court Passport are computed on the phone from the owner's own rows; nothing is stored for them | With the check-in; account deletion (owner) cascades; a partner's account deletion removes the tag; 60 saves an hour, 300 a day | Other user content (linked, app functionality) |

## Court reports (tips, conditions, prices; `docs/specs/court-reports.md`)

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Tip: words (140 chars), court, check-in, time written, state (live, held, deleted, removed, expired), release time, expiry | `court_tips` | Functions only. Everyone (signed out too) reads the words and the month through `court_reports`, from the check-in's friends release time, for 60 days, never at members clubs or schools; the username only for signed-in viewers past the Social gate (rate limited). The author sees their own tip and its state. Moderators see the words and court in `mod_reports`. Analytics: `court_report_sent` with `kind: 'tip'` only | Shown 60 days; deleted 30 days after expiry or the author's delete, unless a report is open (`purge_court_reports`, daily pg_cron 04:47 UTC); cascades on account deletion | Other user content (linked, app functionality) |
| Nets and clay reports: answer, court, check-in, time, New York day | `court_conditions` | Functions only. Everyone sees counts per answer and whole hours since the latest, for 24 hours, never who answered | Deleted after 2 days; cascades on account deletion | Other user content (linked, app functionality) |
| Price reports: cents for one court hour, peak or off peak, court, check-in, day played | `court_price_reports` | Functions only. Everyone sees the median per peak or off peak from 3+ players in 180 days, with the count and the latest day. A big gap from published prices (or no published hourly price) files a `price_gap` review item with the court and the numbers, no player | Deleted after a year; cascades on account deletion | Other user content (linked, app functionality) |
| Word filter hold | `content_reports` row with no reporter and `source = 'word_filter'`, target the tip | Moderators; emailed within 10 minutes (pg_cron) | As reports | Covered by reports row |

## Photos (built, switched off until the privacy policy covers them; `docs/specs/photos.md`)

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Photo of a court, or of the player at it: the picture only (place, time and phone details are stripped on the phone and again on the server, which draws a new file) | Bucket `court-photos` | Owner; friends from two days later, as copies whose file times show only the night (`photo_visible_to`); moderators. Links last an hour | Until the owner deletes it or the account; files go within 10 minutes. Uploads never finished: 1 hour | Photos or Videos (linked, app functionality) |
| Photo record: check-in, court, day, kind, camera or library, sharing choices, state, size, a tag of the screened files | `checkin_photos` | Functions only: owner (`my_photos`), friends (paths, kind and size), moderators | As the photo; a removed one 90 days | Covered by the row above |
| Court gallery: a copy of a court photo with no detected face, approved by a person, with the month and no name | `court_gallery`, bucket `court-gallery` | Everyone, signed out too. Never the player, the photo's id or the day | Until the owner turns it off or deletes the photo or account | Covered by the row above |
| Screening result: five likelihoods (adult, spoof, medical, violence, racy) and a number of faces. Never where a face is or who it is | `checkin_photos.screen` | Moderators | As the record | Not declared separately |
| Times of paid checks, with no link to a photo or player | `photo_screens` | Service | 2 days | Not personal |
| Photos a moderator removed, and photos of a deleted account that were held or reported (former account id, no username) | Bucket `court-evidence`, `photo_evidence` | Moderators | 90 days, or a year or more under a legal hold | Photos or Videos |
| Photo sent for screening (the picture, no account, court or place) | Google Cloud Vision | Google | Request only; Google's [data usage page](https://docs.cloud.google.com/vision/docs/data-usage) says online requests are processed in memory, not written to disk, and not used for training (read 2026-12-28) | Processor |

## Friends, safety, and moderation

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Follows (status, times, `via`: whether the request came from an invite link) | `follows` | Functions only (`my_connections`) | Account; declined rows kept to enforce the 30-day sticky decline | Other user content (linked) |
| Stamp share image (username, day, court name) | Made on the phone only when the player taps Share, in the app's cache; never uploaded by Paume | The player, and whoever they send it to | Until the system clears the cache | Not collected |
| Friend invite code (random, 12 characters, created_at) | `friend_invites` | Owner (own-row read RLS); anyone holding the link learns only the owner's username, through `invite_preview`, after the Social gate | Account; replaced on rotation, deleted with the account | Not separately declared (an identifier the user shares on purpose) |
| Blocks | `blocks` | Functions only (blocker sees own list) | Account | Other user content (linked) |
| Muted courts | `activity_court_mutes` | Owner (RLS) | Account | Other user content (linked) |
| Reports filed (reporter, source (`user` or `word_filter`), target (a user, check-in, photo, brief, tip or hit), reason (including `child_safety` and `privacy`), details up to 500 chars; for a hit, a server snapshot of the court, start time, host's username and the hit's note, up to 500 chars) | `content_reports` | Moderators (`mod_reports`); emailed to `MODERATION_EMAILS` through Resend after each report from the app and every 10 minutes (pg_cron) | Kept. When the reporter deletes their account the report stays with `reporter_id` null (counsel review 2026-12-16: evidence must outlive the reporter). Reports about a deleted user stay with `target_user_id` null (target id remains). A hit snapshot outlives the hit's purge | Other user content (linked) |
| Legal hold (account, reason up to 500 chars, moderator, report, created, keep until) | `legal_holds` | Moderators through `mod_reports` (hold end date only) and `mod_act`; service | Until `keep_until` (1 year from the hold by default; an attorney confirms), then removed when the account's deletion runs. While it runs the account cannot be deleted and the purges keep its tips, condition and price reports and hits | Not declared (legal obligation; confirm with privacy-counsel) |
| Deletion requests not finished (account, reason `user` or `under_13`, requested, last attempt, attempts) | `account_deletions` | Service only (delete-account) | Until the account is deleted (cascade) | Not declared |
| Moderator actions (note, moderator name) | `moderation_actions` | Service, moderators | Kept; `target_user_id` set null on deletion | Not declared |
| Removed content markers | `moderation_removals` | Service | Kept | Not personal once the check-in is gone |
| Moderator list | `moderators` | Service | Account | Not declared |

## Plan a hit

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Hit: court, the court's venue, start time, length, spots, level, note (140 chars), code, status | `hits` | Host and players who are in (RLS, `hit_view`); anyone with the code sees court, venue, borough, start, length, spots left, level, status and the host's username (`hit_preview`); never friends' activity or the court page; analytics see spots, length, where it was shared from and in or out, never the court, time or code | 30 days after the start (`purge_hits`, daily pg_cron), later while a report on it is open or an account in it is under a legal hold; link dead 24 hours after the start; cascades on the host's account deletion | Other user content (linked, app functionality) |
| Hit answers (in or out, times; when the host removed the player) | `hit_players` | The player (own row); host and players who are in see usernames of players who are in (`hit_view`); `played_with` names them on a later check-in at that court | With the hit; cascades on account deletion | Other user content (linked) |
| Hit calendar file (.ics: court name, borough, time, link) | Device cache | Device only, until the player adds it to a calendar | OS cache | Not collected |

## Notifications

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Expo push token, platform, created and last seen times | `push_tokens` (token is the key, so a token belongs to one account; signing in as someone else on the same phone moves it) | Owner (RLS: read and delete own rows); written only by `register_push_token` (own account, 10 tokens max, rate limited); service (`push-send`) | Until sign-out on that phone (the app deletes its row), Expo reports DeviceNotRegistered (deleted at once), or the account is deleted (cascade) | Device ID (linked, app functionality). Declared conservatively; confirm |
| Notification settings (a switch per kind, the weekly note asked time, quiet hours on or off; quiet window 10 PM to 8 AM New York) | `notification_prefs` | Owner (RLS, column grants: switches only) | Account | Not separately declared (settings) |
| Queued and sent notifications: kind, title, body, app route (`/friends`, `/home`, `/seasons`, `/permit`, `/h/<code>`, `/court/<id>`, `/rate/<check-in id>`), send time, status, attempts | `notification_outbox` | Service only (no client grant) | Title and body cleared once sent, skipped, expired or failed; the row is purged 30 days after it was queued (`purge_notifications`, daily pg_cron); cascades on account deletion | Other user content (linked): it names usernames, a public court and a planned time the recipient already shares |
| Expo push tickets (ticket id, token, outbox id) | `push_tickets` | Service only | Until the receipt is read (about 15 minutes), at most 1 day | Not separately declared |
| Planning notification switches (`court_alert`, `rate_nudge`, `streak_reminder`, `permit_reminder`, all default on) | `notification_prefs` | Owner (RLS, column grants) | Account | Not separately declared (settings) |
| Saved-court alert state: per court someone saved (or a row of its venue), its status, season today, listed hours and a digest of listed prices | `court_alert_state` | Service only (no client grant) | While the court is saved by anyone; deleted when nobody saves it | None: public catalog facts, no player data |
| Permit wallet: that the player holds an NYC Parks tennis season permit, its expiry date, the expiry the reminder was queued for. No permit number, photo or name | `permit_wallet` | Owner (RLS: own row; client writes the expiry only) | 60 days after expiry (`purge_permit_wallet`, daily pg_cron), on removal, or account deletion (cascade) | Other user content (linked, app functionality). Declared conservatively; confirm |
| Message in transit (token, title, body, route) | Expo Push Service, then Apple Push Notification service or Firebase Cloud Messaging | Expo, Apple, Google, to deliver it | Their terms (Expo keeps receipts 24 hours) | Covered by the rows above |

Never in a notification: a friend's check-in, a friend's location or court today, a coordinate. The rate nudge names the court of the player's own verified check-in from yesterday, sent only to that player the next morning; no check-in table has a notify trigger. The weekly note's "near where you play" means boroughs of the player's own verified check-ins in the last 180 days, read on the server and never stored. Analytics carry nothing from this section.

## Analytics and third parties

| Element | Stored in | Read by | Retention | Label |
| --- | --- | --- | --- | --- |
| Events, each listed with every property in `docs/analytics.md`: `onboarding_completed` (none; username saved), `permission_location_result` (status, which primer asked: nearby or check-in, precise or not; never a position), `court_opened` (surface family, access, indoor; no court id), `checkin_started` (none), `checkin_result` (status, first reason, points, new court; no court), `streak_extended` (weeks), `account_deleted` (none), `hit_planned` (spots, length), `hit_shared` (from planner or hit page, completed), `hit_answered` (in or out), `invite_shared` (link or QR, completed), `invite_opened` (signed in or not), `invite_redeemed`, `save_toggled` (list, on or off), `session_logged` (a month given or not), `stamp_shared`, `search_no_results` (query length only, never the words), `filter_used` (filter, on or off, how many on), `rating_submitted` (venue kind outdoor, indoor or bubble; questions answered), `rank_compared` (verdict, question number), `guide_opened` (guide id), `court_report_sent` (tip, nets, clay or price; never the court, words or price). All are sent. Screen views (route pattern), app lifecycle events. No event carries a coordinate, a court, venue, check-in, hit or invite id or code, a borough, words typed, or an account id or username | PostHog US cloud, project 817967 | Team | 1 year (PostHog free plan; not configurable) | Product interaction (declared linked, see note) |
| PostHog anonymous distinct id, device model, OS, app version, locale | PostHog | Team | 1 year | Device ID? Declared under Product interaction; confirm |
| IP address at PostHog | Discarded (project setting "Discard client IP data"); `disableGeoip: true` in `POSTHOG_OPTIONS` | Nobody | Not stored | Not collected |
| Map tile requests (viewport, IP, SDK and device details) | Mapbox | Mapbox | Mapbox's terms. Telemetry off (`setTelemetryEnabled(false)`) | Not declared by Paume (no location sent by Paume) |
| Court Google lookups (court name and location from our server; photo loads from the device with IP and device details) | Google Maps Platform (Places API) | Google | Nothing stored except the court's place ID; Google's terms for photo requests | Not declared by Paume (no user data sent by Paume) |
| Playing weather for the Home page (five fixed borough park points, never a player's location) | National Weather Service (api.weather.gov), called hourly by our server (`area-weather`); results in `area_weather`, readable by everyone | NWS sees only our server's requests | `area_weather` keeps the latest forecast per borough | Not declared by Paume (no user data sent; the app reads the table from our backend) |
| Update checks (IP, platform, runtime version, EAS client id) | Expo | Expo | Expo's terms | Not declared (confirm) |
| Moderator alert email | Resend, then moderators' inboxes | Moderators | Inbox retention | Covered by reports row |
| Support email | Google Workspace (`hello@playpaume.com`) | Team | As needed | Outside the app (mailto) |
| Website visits (IP, user agent) | GitHub Pages logs | GitHub | GitHub's terms | Not part of the app label |

Note on analytics linkage: no account id ever goes to PostHog. `identifyUser` was removed on 2026-12-16 (decision log), so every event belongs to PostHog's anonymous install id, and retention is per install. Screen names are route patterns from `useSegments` (`rate/[checkinId]`, never the filled path), and `safeScreenName` drops anything that looks like an id or a code. With no account id, no ids in events, and IP discarded, Product interaction could be declared Not linked; until privacy-counsel confirms, the label keeps it linked (conservative). Deleting an account does not reset the install id; the events stay anonymous and expire after a year.

## Deletion

`delete-account` sweeps the user's photo folder (bucket `court-photos`, listed in pages of 1000), deletes the auth user, then sweeps again. It never removes the original files of a photo that is held, has an open report or review item, or was removed by moderation: the cascade moves that row into `photo_evidence` (former owner id with no link to the account, court, day, kind, source, hold reasons, screening result, upload time, removal reason; no username, no location), read only by the service role and moderators, kept 90 days from the hold or at least 1 year under a moderator's legal hold, then purged daily with its files (`docs/specs/photos.md` section 4.6). Cascades remove: profile, check-ins, precise locations, points, sessions, attest keys, ratings, rankings, comparisons, saved courts, logged sessions, the permit wallet, hit logs (and tags of the user in others' hit logs), tips and nets, clay and price reports, push tokens, notification settings and queued notifications, follows (both sides), blocks (both sides), mutes, the invite code, hits the user hosts (with every answer to them) and the user's answers to other hits, rate events, review items tied to their check-ins. Reports the user filed stay, with the reporter cleared. `supabase/tests/account_deletion_test.sql` fails if any foreign key to `auth.users` or `profiles` would block deletion, or if a per-player column in `public` is not tied to the account (except `photo_evidence`, by design). The app sends `account_deleted` (no properties) from the install id after the server confirms, then signs out. Court summaries are computed live, so they update at once; `court_scores` update at the next nightly run. PostHog events are not deleted (anonymous). Backups: none on the Supabase free plan; 7 days of daily backups on Pro.

Sign in with Apple (founder approval 2026-12-16): for an account with an Apple identity, Settings, Delete account signs in with Apple once more and sends the fresh authorization code with the request. `delete-account` exchanges it at Apple (`/auth/token`, client secret signed with the Sign in with Apple key) and revokes the refresh token (`/auth/revoke`) before deleting, also when a legal hold delays the deletion. The code and tokens live only in that request: never stored, never logged. Missing secrets, a canceled sheet or an Apple error never block the deletion; the outcome is counted per day in `ops_counts` (`apple_revoke_*`, counts only, no account) and the app shows how to remove Paume in the Apple Account settings. Queued deletions run by pg_cron (holds that ended, under-13 answers) have no code and skip revocation.

Legal holds and the deletion queue (counsel review 2026-12-16): `delete-account` first records the request (`account_deletion_begin`). For an account under a legal hold it deletes nothing and answers that deletion completes after the hold; pg_cron asks it every 10 minutes to finish queued requests (a hold that ended, a run that failed halfway, an under-13 answer). `legal_holds.user_id` is the one foreign key that blocks deleting an account, by design (`supabase/tests/account_deletion_test.sql`). Check-in locations keep their 30-day purge even under a hold; keeping them longer would be a founder decision.

## Gaps to close (from this map)

1. Resolved 2026-12-16: screen names are route patterns (`useSegments`), and no account id goes to PostHog.
2. Resolved 2026-12-16: `checkins.checked_in_at` keeps the exact time; `AGENTS.md`, the check-in spec and the in-app location primer now say court, day and time remain after 30 days.
3. `rate_events` has no purge. Suggest deleting rows older than 2 days in `purge_checkin_locations`.
4. Resolved 2026-12-16: `set_age_band('under_13')` ends Social, queues the account for deletion, and the app deletes it and signs out ("Paume is for people 13 and over. We have deleted this account."); the queue finishes it if the app call fails.
5. Supabase `auth.audit_log_entries` keep IP addresses after deletion; confirm retention or clear them.
6. The analytics switch is per device; `profiles.analytics_opt_out` is written but never read back on sign-in.
7. Photos: built on 2026-12-28 and switched off (`app_flags.photos_enabled`). The privacy policy, terms and App Privacy label must cover them, with the founder's approval, before the switch goes on (`docs/specs/photos.md` section 18).
