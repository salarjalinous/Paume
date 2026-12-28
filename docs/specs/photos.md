# Court photos

**Status: built and switched off (2026-12-28).** The founder approved the data model on 2026-12-15 and on 2026-12-28 confirmed that the app launches with photos and that Google Cloud Vision screens them. Section 13 records what was approved, section 17 what the security reviews changed, and section 18 what must be true before photos go on. Owner: engineering-lead (build), security-trust-lead (moderation and privacy sign-off).

Risk review, not legal advice. Confirm with a licensed attorney before relying on it.

## 1. Goal

A player who just checked in can add a photo of the court, or of themselves at the court, in two taps. It is never required: a check-in stays a geofenced tap (`docs/decisions.md`, "Check-ins need no photo"). Court-only photos can become an anonymous public gallery on the court page after review. Photos with people stay with the player and, if they choose, their friends, on the same delayed schedule as friends activity.

## 2. User stories

1. "I check in at the Central Park bubble, tap Add a photo, flip to the front camera, and get a shot of me with the courts behind. It sits on my check-in in Stadium, and two days later my friends see it beside 'salar lusi hic'."
2. "I take a photo of the new surface at Riverside and leave Share to the court's gallery on. A few days later it shows on the court page as 'A player, December 2026'. My name is never on it."
3. "I see a photo on a friend's check-in that shows me without asking. I tap Report, choose I'm in this photo, and it disappears for everyone while a moderator looks."
4. "I pick a photo from my library for yesterday's check-in. It shows on my record marked From your library and never goes to the public gallery."
5. "At a club whose rules ban photography, the photo button is replaced by 'This venue asks players not to take photos.'"

## 3. Decisions and the perspectives behind them

| # | Decision | Driven by |
| --- | --- | --- |
| 1 | Two kinds, picked by the button the player taps: **Court** (rear camera) and **Me at the court** (front camera, can flip). At most one of each per check-in | ux, trust-safety |
| 2 | **Court photos** may go to a public gallery, only if: taken with the camera in Paume, on a verified check-in, within 3 hours of it, no face detected, passed screening, approved by a person, and the court is public, permit or pay and play with `photo_policy = 'allowed'` | trust-safety-moderator ("never publish a face without review"), verification-engineer (presence) |
| 3 | **Gallery photos are anonymous** (no username, no exact day: month and year only) and released no earlier than the check-in's friends release time (New York midnight two days later, at least 24 hours). A named, dated public photo would tell anyone where a player plays, which breaks Court Rule 1 | privacy-engineer |
| 4 | **Photos with people are never public.** They are private to the player, and shown to friends only through the same visibility as the check-in in `friends_activity` (accepted follow, two-day release, court and day only, no members clubs or schools, no muted courts, no hidden or removed check-ins, blocks both ways). One SQL predicate decides both, so they cannot drift | privacy-engineer, trust-safety-moderator |
| 5 | "Friends can see this" is **on by default** for both kinds, shown as a switch on the photo sheet. Sharing with friends is the point of the "me" photo (founder, 2026-12-15) and friends already see the check-in itself; the switch and the hidden-check-in toggle both turn it off | product, privacy-engineer accepted with the two-day delay |
| 6 | "Share to the court's gallery" is **on by default for camera court photos only**, labelled "Anonymous, after review". It is off and disabled for library photos and "me" photos | privacy-engineer (no person, no name, month only), verification-engineer |
| 7 | **Library photos are allowed** for the player's own record and friends, marked "From your library", attachable within 48 hours of the check-in. They never reach the gallery, because a library photo proves nothing about presence | verification-engineer |
| 8 | **Photos never change a check-in's score, status or points**, and earn nothing themselves. The `source` field is claimed by the client, so it is a label, not proof; a person reviews every gallery photo anyway | verification-engineer, ratings-integrity (no farming) |
| 9 | Photos need the **18+ age band**, accepted terms, and no suspension (`social_eligible`), even for private photos at launch | trust-safety-moderator ("Minors: public content 18+ until a reviewed teen policy exists"), privacy-engineer (COPPA) |
| 10 | Metadata is stripped **on device and again on the server**; no capture time, location, or device data is kept from the file | privacy-engineer |
| 11 | Every photo is **screened automatically** (nudity, violence, faces) before anyone but its owner can see it; flagged photos wait for a person | trust-safety-moderator, App Store guideline 1.2 |

Argued alternative to decision 4: letting "me" photos go public with consent would fill galleries faster, but a public face plus a court is exactly the real-time location exposure Court Rule 1 forbids, and minors in the background cannot be screened reliably. Rejected for launch.

## 4. Data model (founder approved 2026-12-15)

### 4.1 New types and columns

```sql
create type public.photo_kind as enum ('court', 'me');
create type public.photo_source as enum ('camera', 'library');
create type public.photo_state as enum (
  'uploading',   -- row created, files not yet processed
  'screening',   -- files uploaded, server strip and screen running
  'ready',       -- passed screening; visible to the owner and, if shared, to friends
  'held',        -- screening unsure or auto-hidden by a report; owner only until a person decides
  'removed'      -- removed by moderation or failed screening (confirmed); files deleted
);
create type public.court_photo_policy as enum ('allowed', 'own_only', 'forbidden');

alter table public.courts add column photo_policy public.court_photo_policy;
-- null means default by access: public, permit, pay_and_play -> allowed; members, school -> own_only.
-- Curated rows set 'forbidden' when the venue's own site bans photography (source URL kept).
```

`review_kind` gains `photo_held` and `photo_gallery`. `content_reports.target_kind` gains `photo`; `content_reports.reason` gains `privacy` ("I'm in this photo or it shows someone without consent") and `child_safety`. `moderation_removals.target_kind` gains `photo`.

A small `app_flags (key text primary key, enabled boolean not null)` table, written by the service role only, read inside functions: `photos_enabled`, `gallery_enabled`. This is the server side of the kill switch; the PostHog flag only hides buttons.

### 4.2 `checkin_photos`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | Also the file name |
| `user_id` | uuid not null, references `auth.users` on delete cascade | Owner |
| `checkin_id` | uuid not null, references `checkins` on delete cascade | Must be the owner's, verified or pending |
| `court_id` | uuid not null, references `courts` | Copied from the check-in by `start_photo`, never from the client |
| `played_on` | date not null | Copied from the check-in |
| `kind` | `photo_kind` not null | unique (`checkin_id`, `kind`) |
| `source` | `photo_source` not null | Client claim |
| `share_friends` | boolean not null default true | Player's switch |
| `gallery_opt_in` | boolean not null default false | Forced false unless kind court and source camera |
| `state` | `photo_state` not null default 'uploading' | |
| `full_path`, `thumb_path` | text not null unique | Object names in bucket `court-photos`: `<user_id>/<id>-full.jpg`, `<user_id>/<id>-thumb.jpg` |
| `width`, `height`, `bytes` | integer | Set by the server after processing; `bytes <= 2097152` |
| `screen` | jsonb | SafeSearch likelihoods and `face_count` only. Never face boxes, landmarks or any face template |
| `screened_at` | timestamptz | |
| `gallery_state` | text not null default 'none' check in ('none', 'queued', 'approved', 'rejected') | |
| `created_at` | timestamptz not null default now() | Used for limits and windows; never shown to anyone |
| `removed_at`, `removed_reason` | timestamptz, text | Set by moderation |
| `friends_full_path`, `friends_thumb_path` | text not null unique | Friends copies in `court-photos`: `<user_id>/<id>-friends-full.jpg`, `-friends-thumb.jpg`. Added by `20261218000000_photo_evidence_release.sql` (S3) |
| `released_at` | timestamptz | When `mark_photo_released` checked both friends copies; never shown to clients |

RLS: owner can `select` their own rows (all columns except `screen`). No client `insert`, `update` or `delete`: writes go through the functions in section 5. Moderators read through `mod_reports` and a new `mod_photos`.

### 4.3 `court_gallery`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | Random, unrelated to the photo id or the user |
| `photo_id` | uuid not null unique, references `checkin_photos` on delete cascade | Never returned to clients |
| `court_id` | uuid not null references `courts` | |
| `month` | date not null | First of the month of `played_on` |
| `release_at` | timestamptz not null | Same release rule as friends activity |
| `full_path`, `thumb_path` | text not null | Object names in bucket `court-gallery`: `<court_id>/<id>-full.jpg`, `<court_id>/<id>-thumb.jpg` (no user id in the path) |
| `width`, `height` | integer | |
| `approved_by` | uuid references `moderators` | |
| `approved_at` | timestamptz not null | |
| `copied_at` | timestamptz | When `mark_gallery_copied` checked the monthly batch copies (S3); nothing shows before it |

No client access to the table. Readable only through `court_gallery(p_court_id)`.

### 4.4 Storage

| Bucket | Public | Limits | Path | Read | Write |
| --- | --- | --- | --- | --- | --- |
| `court-photos` | no | 2 MB, `image/jpeg` only | Originals `<user_id>/<photo_id>-full.jpg`, `-thumb.jpg`; friends copies `<user_id>/<photo_id>-friends-full.jpg`, `-friends-thumb.jpg` (flat, so the `delete-account` sweep of `<user_id>/` finds every file) | `select` policy: `public.can_view_photo_object(name)`. Originals: owner (unless removed) and moderators. Friends copies: once released, a viewer for whom the photo is visible (section 4.5). Evidence originals not yet moved: moderators only | `insert` policy: first folder is `auth.uid()` and `public.photo_upload_allowed(name)` (an `uploading` row of the caller's, under 15 minutes old, whose id matches the file name). No client `update` or `delete` |
| `court-gallery` | no | 1 MB, `image/jpeg` | `<court_id>/<gallery_id>-full.jpg`, `-thumb.jpg` | `select` for anon and authenticated when `public.gallery_object_visible(name)` (approved, released, batch copy checked, not removed, `gallery_enabled`) | Service role only, in the monthly batch |
| `court-evidence` | no | 2 MB, `image/jpeg` | The original's own path | `select` for moderators only | Service role only. photo-sweeper moves the originals of photos a moderator removed, and of `photo_evidence`, here |

**A takedown reaches links already made.** A signed-in client chooses how long its signed link lasts, and Storage serves it without asking the database again. So taking a photo down means taking the file away from its path: within 10 minutes the originals move to `court-evidence` (`photo_vault_due`, `mark_photo_vaulted`, which refuses until both files are there at the same size) and are deleted from `court-photos`. Friends copies are deleted as soon as a photo is held, removed or unshared, and are never kept for a legal hold. An upload link also outlives its photo, by up to two hours, so `sweep_stray_files` deletes any file in `court-photos` that no current photo uses.

**Files carry no hour (S3).** Hosted Storage shows `created_at`, `updated_at`, `last_accessed_at` and metadata through `list()`, and `Last-Modified` on download. So friends never read an original: photo-sweeper writes the friends copies only between 00:00 and 03:00 New York time on or after the check-in's friends release, and gallery copies only on the 8th of each month for earlier months. `mark_photo_released` and `mark_gallery_copied` read the objects' timestamps from `storage.objects` and refuse a copy written outside its window, before the release, or (gallery) in the photo's own month. A friend learns only a day they already see; a gallery viewer only the batch, never more than the month shown.

Signed URLs last 1 hour. Private buckets with signed URLs, not a public bucket, so a takedown works within the hour instead of waiting on a CDN cache. Supabase image transformations are a Pro plan feature billed per image, so `photo-process` makes the thumbnail and none are needed.

Sizes: full image 1600 px on the long edge, JPEG quality 0.8 (about 250 to 500 KB); thumbnail 400 px, quality 0.7 (about 30 to 60 KB). The free plan's 1 GB of file storage holds about 2,000 photos; the 5 GB monthly egress allows about 100,000 thumbnail views or 12,000 full views. Both point at Pro ($25 a month: 100 GB storage, 250 GB egress) within the first month if photos take off.

### 4.5 One visibility predicate

`public.checkin_visible_to_friend(k checkins, viewer uuid)` is extracted from `friends_activity` (accepted follow, `social_eligible` both sides, not blocked either way, verified, not hidden, not removed, court not muted by its owner, released, `court_is_public`, access in public, permit, pay and play). `friends_activity` is rewritten to call it, with its existing tests unchanged. Then:

`photo_visible_to(p checkin_photos, viewer)` = owner, or (`state = 'ready'` and `share_friends` and not in `moderation_removals` and `checkin_visible_to_friend(checkin, viewer)` and `photos_enabled`).

A SQL test asserts, over every fixture, that a friend can see a photo only if they can see its check-in.

### 4.6 `photo_evidence` (S2, founder approved 2026-12-15)

When a `checkin_photos` row is deleted (in practice, by account deletion) while the photo is held, has an open report, has an open `photo_held` review item, or is in `moderation_removals`, a `before delete` trigger keeps it here, and photo-sweeper moves its two original files to `court-evidence`.

| Column | Notes |
| --- | --- |
| `photo_id` uuid pk | The original id, so `content_reports` and `moderation_removals` still point at it |
| `former_user_id` uuid | No foreign key and no username: only groups one account's items |
| `court_id`, `played_on`, `kind`, `source`, `state_at_hold`, `hold_reasons` (held, reported, review, removed), `screen`, `uploaded_at`, `removed_at`, `removed_reason` | What a moderator or a CyberTipline report needs. No location, no check-in time |
| `full_path`, `thumb_path`, `vaulted_at` | The originals, and when they moved to `court-evidence` under the same names |
| `alerted_at` | When moderators were emailed about it |
| `held_at`, `keep_until` (default 90 days), `legal_hold_at`, `legal_hold_by` | Retention |

Read by the service role, and by moderators through `mod_photo_evidence()` (it says which bucket) and the storage policies. No client table privilege. Retention: 90 days from the hold (the appeal window in section 9 item 6); `mod_evidence_decide(id, 'legal_hold')` keeps it at least 1 year from then (18 U.S.C. 2258A(h), 1 year since the REPORT Act of 2024) and cannot be released early; `mod_evidence_decide(id, 'release')` ends an ordinary hold at once. `purge_photo_evidence()` runs daily (pg_cron) and queues the files of expired rows. general-counsel confirms the periods.

## 5. API contract

All SQL functions are `security definer`, `set search_path = ''`, signed-in only unless noted, and rate limited with `bump_rate`.

| Call | Who | Does |
| --- | --- | --- |
| `start_photo(p_checkin_id uuid, p_kind photo_kind, p_source photo_source, p_share_friends boolean, p_gallery boolean)` returns `{ photo_id, full_path, thumb_path }` | Owner | Checks: `photos_enabled`; `social_eligible(me)`; the check-in is the caller's and verified or pending; camera within 3 hours of `checked_in_at` (6 hours for "me" photos, so a post-match selfie fits), library within 48 hours; court `photo_policy` not `forbidden`; no photo of this kind on the check-in yet (one the player deleted, or an upload that failed, frees the slot unless a moderator needs it); `bump_rate('photo', 6, 12)`. Forces `p_gallery` false unless kind court and source camera and the court allows gallery. Inserts the `uploading` row |
| `photo_options(p_checkin_ids uuid[])` | Owner | What each check-in can still take: camera and library per kind, gallery, or the venue's rule. The buttons show only this |
| Storage upload of the full image | Owner | Under the path returned, `upsert: false`. The server makes the thumbnail |
| `POST /functions/v1/photo-process` `{ photo_id }` | Owner (JWT) | Edge Function, service role inside. Section 6 steps 4 to 7. Returns `{ state, gallery_state, note }` where `note` is a fixed code (`face_found`, `held_for_review`, `ok`) |
| `my_photos(p_checkin_ids uuid[])` | Owner | Own photos with state, kind, source, switches |
| `set_photo_sharing(p_photo_id, p_share_friends boolean, p_gallery boolean)` | Owner | Can always turn either off; can turn gallery on only if still eligible. Turning gallery off after approval deletes the gallery row and files |
| `delete_photo(p_photo_id)` | Owner | Marks `removed` with reason `owner`, deletes gallery row, enqueues files for the sweeper |
| `friends_photos(p_checkin_ids uuid[])` | Friend | Returns `photo_id, checkin_id, kind, thumb_path, full_path, width, height` for photos where `photo_visible_to` holds and the friends copies are released; the paths are the copies. The app then calls `createSignedUrls`, which the storage policy checks again |
| `court_gallery(p_court_id uuid, p_limit int default 30)` | anon and authenticated | `gallery_id, month, thumb_path, full_path, width, height`, newest month first. Nothing else |
| `report_content('photo', p_photo_id, reason, details)` | Signed in | Existing function, extended. Gallery reports take the `gallery_id` and map it to the photo inside the function. Reasons `sexual`, `child_safety`, `privacy` hide the photo at once (`held`); any other reason hides it after 2 distinct reporters |
| `mod_photos()`, `mod_photo_decide(p_photo_id, p_action, p_note)` | Moderators | Held, reported and gallery photos, child safety first. Actions `approve_gallery`, `reject_gallery`, `release` (refused for a file never processed, or changed since), `discard` (never processed; no mark against the player), `remove`, `remove_and_suspend`, `remove_and_hold` (child safety: suspends and keeps everything a year) |
| `photo_process_begin`, `_undo`, `_reject`, `_finish` | Service role | The only path from an upload to a photo friends can see. `begin` says go once per upload and counts paid checks (`photo_screens`, 200 in 24 hours); `finish` decides, and without a complete clean result a photo is held |
| `photo-sweeper` | pg_cron every 10 minutes through pg_net | Writes friends copies (`photo_releases_due`, `mark_photo_released`) and monthly gallery copies (`gallery_copies_due`, `mark_gallery_copied`); deletes `storage_sweep` files, never an evidence path; holds `screening` rows stuck over 10 minutes for a person; deletes `uploading` rows over 1 hour old with their files. Contract in section 16 and the header of `20261218000000_photo_evidence_release.sql` |
| `mod_photo_evidence()`, `mod_evidence_decide(p_photo_id, p_action, p_note)` | Moderators | Evidence of deleted accounts; actions `legal_hold`, `release` |
| `account_evidence_paths(p_user_id)`, `purge_photo_evidence()` | Service role | Paths `delete-account` keeps; daily purge |

Error codes the app maps to copy: `photos_off`, `not_eligible` (age or terms), `window_closed`, `venue_forbids`, `already_has_photo`, `rate_limited`, `no_checkin`, `no_photo`, `not_gallery_eligible`, and from `photo-process` `bad_photo` (422), `file_missing` (409) and `try_again` (503).

## 6. Flow

1. **Entry points.** The check-in result shows "Add a photo" under the stamp (two buttons: Court, Me at the court). The player's own check-in in Stadium shows the same until the window closes. Signed-out and under-18 players never see the buttons.
2. **Capture.** `expo-image-picker`: `launchCameraAsync` (rear for court, front for me) or `launchImageLibraryAsync` (system PHPicker, no library permission needed). The camera permission is primed in-app first (Privacy item 4); if denied, library still works and the check-in is unaffected.
3. **On device.** `expo-image-manipulator` resizes to 1600 px and re-encodes JPEG. `cleanJpeg` (`app/src/lib/photos/clean-jpeg.ts`) then copies only what draws the picture, so no Exif, XMP, IPTC, comment or trailing data leaves the phone.
4. **Server redraw.** `photo-process` runs the same `cleanJpeg` (a test keeps the two files identical), decodes the picture once, and writes two new files from those pixels over the uploads: the full image and a 400 px thumbnail. Nothing of the uploaded file is ever shown. A file with a second scan is refused, because some programs would show a different picture from the one that was screened.
5. **Screen.** Google Cloud Vision `images:annotate` with `SAFE_SEARCH_DETECTION` and `FACE_DETECTION` on the redrawn full image. Stored: the five SafeSearch likelihoods and `face_count`. `file_tag` records which files were screened; a file that changes afterwards is never copied for friends or the gallery, and the photo goes to a person.
6. **Decide.**
   - `adult`, `violence` or `racy` at LIKELY or above: `held`, review item, owner sees "Only you can see this until we've had a look."
   - Any of them at POSSIBLE: `held` likewise.
   - Otherwise `ready`.
   - Court photo with `face_count > 0`: still `ready` for the owner and friends, but `gallery_opt_in` is cleared and the owner sees "We spotted a person, so this stays off the public gallery."
   - Gallery candidate passing everything: `gallery_state = 'queued'`, review item `photo_gallery`.
7. **Gallery approval.** A moderator approves: the service inserts `court_gallery` with `release_at` and a new random id. photo-sweeper writes both files to `court-gallery` in the next monthly batch (the 8th, New York, for photos from earlier months) and marks the row copied. The gallery shows it after that.
8. **If screening is down** (Vision error or no key), photos go to `held`, never to `ready`. The owner still sees their photo.

## 7. Moderation

| Item | Rule |
| --- | --- |
| Automated screening | Every photo, before anyone but the owner sees it (section 6). Satisfies guideline 1.2's "method for filtering objectionable material" |
| Human review | Every gallery photo before release. Every `held` photo. Every photo report |
| Queue | Reuse the social safety stack: `content_reports`, `mod_reports`, `mod_act`, `moderation_removals`, the in-app moderation screen (`app/src/app/moderation.tsx`, new Photos tab) and the Resend alert email for reports and held photos |
| Report | A Report action on every photo anyone but its owner can see: friend photos and gallery photos. Signed-out gallery viewers are asked to sign in, with `hello@playpaume.com` shown as the alternative |
| Block | Blocking already removes check-ins both ways; photos follow through the shared predicate. Gallery photos are anonymous, so there is no one to block |
| Takedown SLA | Reports for `sexual`, `child_safety`, `privacy`: hidden at once by the system, decided within 24 hours. Other reports: decided within 24 hours. Gallery approvals: within 48 hours (they cannot release sooner anyway) |
| Apparent child sexual abuse material | Do not delete on sight. Restrict access, preserve, and report to the NCMEC CyberTipline as US law requires of providers with actual knowledge; then remove from view and suspend the account. general-counsel to write the moderator playbook step before external beta. Hash matching (for example Microsoft PhotoDNA, free for qualifying services, needs an application) is a post-launch task |
| Repeat offenders | A second confirmed photo removal suspends the account, from the Photos tab or a report (`photos_on_removal`) |
| Deleted accounts | Photos kept as evidence are listed under the queue, emailed once, and decided: let go, or kept a year |
| Holiday coverage | Dec 23 to Jan 10 is beta, review and launch over the holidays. Salar plus one backup moderator in `moderators`, with the alert email on both phones |

## 8. People in photos, minors, and venue rules

1. **Other people in "me" photos.** The photo sheet says "Only include people who are happy to be in it." The `privacy` report reason lets anyone in the photo who is a friend of the poster get it hidden at once. People who are not on Paume never see it (friends only).
2. **Minors in the background.** The gallery takes no photo with a detected face, and a person checks every gallery photo for people the detector missed, so no child appears publicly. Friends-only photos can still show a child in the background; `child_safety` reports hide at once. Face detection does not estimate age, and we do not want it to.
3. **Under 13 and 13 to 17.** Photos need `18_plus`. `profiles.age_band = 'under_13'` today is stored and ignored (data map gap 4). Recommendation for launch: an `under_13` band blocks sign-in features and queues the account for deletion within 7 days; this closes the gap for photos too. Founder decision (touches the users data model).
4. **Venue rules.** `courts.photo_policy`: `forbidden` hides the buttons and shows "This venue asks players not to take photos"; `own_only` keeps photos to the player and friends (members clubs and schools never reach friends anyway, so in practice the player only); `allowed` permits the gallery. court-data-researcher records `forbidden` from venue sites in `seed/data/nyc-indoor.json`. Courts that opt out (`opted_out`) are not visible at all.

## 9. Privacy, label, and permissions

1. **Data map** (`docs/privacy/data-map.md`, new "Photos" section): `checkin_photos` rows (owner RLS; friends via predicate; moderators), `court-photos` files (same), `court_gallery` rows and files (everyone, anonymous, month only), Vision screening results (service and moderators), Google Cloud Vision as a processor (request only; privacy-counsel to confirm Google's Vision data terms say images are not kept or used for training).
2. **App Privacy label**: add **Photos or Videos**: collected, linked to the user, not used for tracking, purpose App functionality. Today the listing (`docs/store/app-store-listing.md` section 3) says photos are not collected; change it with the data map and the policy together.
3. **Privacy policy** (`site/privacy/index.html`): what photos we keep, who sees each kind, the gallery is anonymous, screening by Google, deletion. Founder approval before it goes live.
4. **Permissions** (`app.json`, `expo-image-picker` plugin): `cameraPermission`: "Paume uses the camera when you choose to take a photo of the court or of yourself at a check-in."; `photosPermission`: "Paume shows your photo library only when you choose a photo to add to a check-in."; `microphonePermission: false`. No video.
5. **Analytics**: `photo_added` with `kind`, `source`, `result` only. No court, no check-in id, no photo id. Added to the scrubber test.
6. **Retention**: live photos until the owner deletes them or the account; files of a photo its owner deleted go within 10 minutes; a photo a moderator removed is kept in `court-evidence`, for moderators only, 90 days for appeals and then deleted (except a legal hold under section 7); orphaned uploads deleted after 1 hour; evidence of a deleted account (section 4.6) 90 days, or at least 1 year under a legal hold; backups 7 days on Pro.
7. **Account deletion**: `delete-account` asks `account_evidence_paths(user_id)`, lists `court-photos/<user_id>/` in pages of 1000, and removes every file except those paths, then deletes the auth user and sweeps once more. The cascade moves held, reported and removed photos into `photo_evidence` (section 4.6) and queues their friends copies; every other row goes and its files are queued too. Gallery rows cascade and the database queues their `court-gallery` files in `storage_sweep`, which photo-sweeper removes.

## 10. App Store

| Guideline | How we meet it |
| --- | --- |
| 1.2 User-generated content | Filter before display (screening), report on every photo surface, block users, published contact (`/support`), timely action (24 hours), 18+ gate, terms that forbid objectionable content (terms addendum gains a photos clause) |
| 5.1.1 Data collection | Camera primed with a purpose string; library through PHPicker; photos optional; deletion in app |
| 2.1 Completeness | Reviewer notes explain where photos appear and that friends see them two days later; a demo account with a friend and released photos |
| Age rating | Update the questionnaire for user-generated content; platform-policy-reviewer to confirm the resulting rating before Jan 3 |

## 11. Edge cases

| Case | Behavior |
| --- | --- |
| Check-in still pending | Photo allowed; friends see nothing until the check-in is verified (predicate); not gallery eligible |
| Check-in later rejected or removed | Photo hidden from friends by the predicate; gallery row deleted by trigger |
| Check-in hidden from friends | Photos hidden too |
| Court muted by its owner | Photos at that court never reach friends |
| App killed mid-upload | `uploading` row swept after 1 hour; the player can try again (the unique kind slot frees when the row is deleted) |
| Offline | Photo sheet says "Add it later from Stadium" (no offline photo queue at launch; Fuit's was dropped) |
| Face in a court photo | Stays private and friends-only; told why |
| Venue changes to forbidden later | New photos blocked; existing gallery photos of that court removed by a one-off moderator action |
| Player deletes account | Section 9 item 7 |
| Screenshot of another app or a photo of a screen | Library: labelled. Camera: a person reviews gallery photos |
| Same photo uploaded to many check-ins | Rate limit and one per kind per check-in; moderators can remove |
| Signed-out viewer | Sees the gallery, cannot see friend photos, must sign in to report |

## 12. Acceptance criteria

1. A check-in never waits for, asks for, or depends on a photo. `verify-checkin` code and tests are unchanged.
2. A friend sees a photo if and only if they see its check-in in `friends_activity`; SQL test over all fixtures.
3. No client can read another player's `court-photos` object without the predicate; storage policy tests as anon, owner, stranger, friend before release, friend after release, blocked friend, muted court, members club.
4. Every uploaded file on the server has no APP1 to APP15 or COM segments; Edge Function test with GPS-tagged fixtures. Device helper refuses tagged files; Jest test.
5. No photo is visible to anyone but its owner before screening passes, and with screening down nothing passes.
6. No gallery photo has a username, user id, photo id, or exact day in any response or path.
7. Gallery photos only come from camera court photos on verified check-ins within 3 hours, with no face, after a moderator approval, at courts whose policy is allowed, after `release_at`.
8. `sexual`, `child_safety` and `privacy` reports hide the photo before the report call returns.
9. Deleting the account removes every photo row and file of that user in both buckets, except photos that are held, have an open report or review item, or were removed by moderation: those rows move to `photo_evidence` (no username, no link to the account, moderators and service role only, 90 days or a 1 year legal hold) and their original files stay. SQL test (`photos_test.sql`) and Edge Function test (skip and paging past 1000 files).
10. Under-18, unaccepted-terms, and suspended accounts cannot start a photo.
11. Analytics events carry no court, check-in or photo id (existing leak test extended).
12. Data map, privacy policy and App Privacy label updated together and approved by Salar.
13. `photo-process` builds the thumbnail on the server from the screened full image and overwrites the client's thumbnail before anything is visible, so friends and the gallery never see an unscreened file; Edge Function test with a mismatched client thumbnail.
14. No file a friend or gallery viewer can read reveals more than the day (friends) or the month (gallery): friends read only copies written between 00:00 and 03:00 New York time on or after the friends release, never an original; gallery viewers read only copies from the monthly batch on the 8th; the database refuses to release a copy whose timestamps break this. SQL tests: a friend cannot read an original, no copy is released before release, gallery reads only batch copies.

## 13. Founder approvals

Approved as written by the founder on 2026-12-15, all eight lines, together with the busyness data model (`docs/specs/busyness.md` section 4).

1. Add a `checkin_photos` table: one row per photo with owner, check-in, court, day, kind (court or me), source (camera or library), the two sharing switches, the screening result and the moderation state; owners read their own rows and nobody else reads the table directly.
2. Store photo files in a private `court-photos` bucket under the owner's id, readable only by the owner, moderators, and friends who can already see that check-in in friends activity, through links that expire after 1 hour.
3. Add a `court_gallery` table and a private `court-gallery` bucket holding anonymous copies of approved court-only photos, shown to everyone (signed in or not) with the month and year only, after a person approves them and no sooner than friends would see the check-in.
4. Photos with people are never public; friends see them only if the player leaves "Friends can see this" on, which is the default.
5. Send every photo to Google Cloud Vision for nudity and face screening, at no cost up to 1,000 photos a month and about $3 per 1,000 photos after that (section 15).
6. Add `courts.photo_policy` (allowed, own only, forbidden), defaulting to own only at members clubs and schools.
7. Only 18+ players with accepted terms can add photos, and an under-13 age band leads to account deletion within 7 days.
8. Add `photo` to reports and removals, and add the report reasons "I'm in this photo" and "child safety".

Later the same day the founder approved both security fixes from section 17 ("Yes, both fixes"): S2, keep held, reported and removed photos in a locked evidence hold after account deletion (section 4.6), and S3, friends and gallery viewers read only files written at release time (section 4.4).

## 14. Dated plan for all three launch features

Anchors: phone build Dec 20, TestFlight external beta Dec 23 to 27, freeze and submit Jan 3, launch Jan 10. "CP" marks the critical path. Native modules cannot ship over the air, so anything native must be in the build that goes to external beta.

| Date | # | Task | Owner | Inputs | Output and tests | Depends on | Parallel |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Dec 15 | 1 | **CP** Founder answers section 13 here and section 9 of `busyness.md` | Salar | These specs | Yes or no per line | none | yes |
| Dec 15 | 2 | Google Cloud project, consent screen, Web client, brand verification submitted (`google-sign-in.md` section 3) | Salar | Steps | Client id and secret pasted in Supabase | none | yes |
| Dec 16 | 3 | **CP** Native deps: add `expo-image-picker` and `expo-image-manipulator`, plugin strings, primer screen stub; verify `npx expo-doctor` and a local prebuild | mobile-engineer | Section 9 item 4 | `app.json`, `package.json`; Jest test for the primer | none (no data model) | yes |
| Dec 16 | 4 | Enable Google provider in Supabase, staging sign-in test on device, decide Google kill switch flag | backend-engineer, Salar | Task 2 | Staging sign-in works; `hide-google-signin` flag test | 2 | yes |
| Dec 16 to 17 | 5 | **CP** Photos migration: types, columns, `checkin_photos`, `court_gallery`, `app_flags`, buckets and storage policies, predicate refactor of `friends_activity`, `start_photo`, `my_photos`, `set_photo_sharing`, `delete_photo`, `friends_photos`, `court_gallery`, report and removal extensions | backend-engineer | Sections 4 and 5 | Migration; `supabase/tests/photos_test.sql` (acceptance 2, 3, 6, 7, 8, 10); `social_test.sql` still green | 1 | yes (with 6) |
| Dec 16 to 17 | 6 | Busyness migration and functions (`busyness.md` tasks B1, B2) | backend-engineer (second agent) | busyness.md | Migration plus SQL tests | 1 | yes (with 5) |
| Dec 17 to 18 | 7 | **CP** `photo-process` Edge Function: strip, Vision screen, decide; `photo-sweeper`; `delete-account` gallery sweep | backend-engineer | Sections 5, 6, 9.7 | Deno tests with GPS fixtures and a mocked Vision; delete test | 5; Vision key from task 8 for staging | after 5 |
| Dec 17 | 8 | Separate Google Cloud project for Vision with billing, $10 budget alert, 200 requests a day quota, API key restricted to Vision; key in function secrets | Salar | Section 15 | `GOOGLE_VISION_API_KEY` set | 1 (approval of item 5) | yes |
| Dec 17 to 19 | 9 | **CP** Photo sheet: capture, resize, `assertCleanJpeg`, upload, result notes; own photos on the check-in result and in Stadium | mobile-engineer, ux-designer | Sections 2, 6 | Jest: helper with fixtures, sheet states, error copy | 3, 5 | yes (UI first against mocks) |
| Dec 18 to 19 | 10 | Busyness UI (`busyness.md` B3, B4) | mobile-engineer (second agent) | busyness.md | Jest | 6 | yes |
| Dec 19 | 11 | Freeze the native surface for the phone build: every native module needed for launch is in | release-engineer | 3 | Build config | 3 | no |
| **Dec 20** | 12 | **CP** Phone build through TestFlight internal (photos camera, busyness, Google) | release-engineer | 11 | Installed build on Salar's iPhone | 11 | no |
| Dec 20 to 21 | 13 | **CP** Friend photos on Friends, gallery on the court page, Report on both, moderation Photos tab | mobile-engineer | Sections 5, 7 | Jest: report flow, gallery empty state, moderator actions | 5, 9 | yes |
| Dec 21 | 14 | Data map, privacy policy draft, App Privacy label draft, terms photos clause, CSAM playbook step | privacy-engineer, privacy-counsel, general-counsel | Section 9 | Docs PR | 1 | yes |
| Dec 21 | 15 | Pre-review: trust-safety-moderator, privacy-engineer, ratings-integrity-reviewer (busyness), platform-policy-reviewer (1.2, 4.8, age rating) | read-only reviewers | PRs 5 to 14 | Findings with fixes | 5 to 14 | yes |
| Dec 22 | 16 | **CP** External TestFlight build submitted for Beta App Review; Google consent screen published (not Testing) | release-engineer, Salar | 12 to 15 | Build in review | 13, 15, 2 | no |
| Dec 23 to 27 | 17 | **CP** External beta: photo, gallery, report, busyness and Google flows on real devices; moderator SLA drill (a report on Dec 24 and Dec 26 handled within 24 hours) | verification-engineer, Salar | Beta build | Bug list; SLA log | 16 | no |
| Dec 27 to 30 | 18 | Fix pass; kill switches tested (`hide-photos`, `hide-photo-gallery`, `hide-busyness-live`, `hide-google-signin` plus `app_flags`) | mobile-engineer, backend-engineer | 17 | Green CI; switches verified on device | 17 | yes |
| Dec 30 | 19 | **CP** Privacy policy and label approved by Salar and published; reviewer demo account with released friend photos | Salar, privacy-counsel | 14 | Live `/privacy`; App Store Connect answers saved | 14, 17 | no |
| Dec 31 | 20 | Ratings and basic ranking milestone (unchanged) | as planned | | | | |
| Jan 2 | 21 | **CP** Ship review | chief-of-staff | All | Verdict | 18, 19 | no |
| **Jan 3** | 22 | **CP** Freeze and submit | release-engineer | 21 | Submitted | 21 | no |
| Jan 3 to 10 | 23 | App Review; moderators on call; gallery stays off (`gallery_enabled` false) until the first 20 queued photos are reviewed | Salar | | | | |
| **Jan 10** | 24 | Launch | | | | | |

Critical path: founder approval (Dec 15) to photos migration (Dec 17) to `photo-process` and photo sheet (Dec 19) with native deps already in the Dec 20 build, to friend photos, gallery and moderation tab (Dec 21), to the external beta build (Dec 22), to the beta and SLA drill (Dec 27), to the privacy policy and label (Dec 30), to submission (Jan 3).

What is honestly at risk:

1. **Photos are the biggest and riskiest of the three.** Five agent tasks on the critical path with two days of slack, a new public-content surface, a new paid processor, and the holidays. If anything slips past Dec 22, the external beta tests photos for less than the full window. Fallback, in order: ship with the gallery off (`gallery_enabled` false; private and friend photos only), then ship with library pick off. Do not ship photos without screening, report and moderation; that is a guideline 1.2 rejection and a ship blocker.
2. **Moderation over the holidays.** One founder, a 24-hour SLA, Dec 24 to Jan 1. A missed report during App Review or the first week is the most likely way photos hurt the launch. Needs a named backup moderator before Dec 23.
3. **Busyness will look empty in January.** Outdoor NYC Parks courts are closed until April, live reports are limited to walk-on courts, and typical busyness needs 5 distinct players per hour cell. It ships, but with honest empty states; it is cheap to build and not on the critical path.
4. **Google brand verification and publishing** depend on Google's review over the holidays (usually 2 to 3 business days). Without it the consent screen names the Supabase project domain. Fallback: the `hide-google-signin` flag hides the button on iOS (Apple sign-in remains, guideline 4.8 is still met); Android needs Google, but Android is after launch.
5. **App Review** may ask about UGC moderation or the age rating; reviewer notes and the demo account are tasks 16 and 19.

## 15. Costs and irreversible choices

| Item | Cost | Reversible? | Recommendation |
| --- | --- | --- | --- |
| Google Cloud Vision (SafeSearch plus Face detection) | First 1,000 images a month free per feature, then $1.50 per 1,000 per feature, so about $3 per 1,000 photos. At 3,000 photos a month: about $6. Needs a billing account | Yes, the screening call is one function | **Recommended.** Separate project from the OAuth project so sign-in never depends on billing; $10 budget alert and a daily quota cap |
| Alternatives considered | AWS Rekognition (about $1 per 1,000 images per API, new AWS account); OpenAI moderation (free, images supported, no face detection, another vendor receives user photos); human review of every photo with no automation (free, but a solo founder over the holidays and weaker for guideline 1.2) | | Ranked 2, 4, 3 |
| Supabase Storage | Free plan: 1 GB files, 5 GB egress. Pro: $25 a month with 100 GB and 250 GB egress | Yes | Expect to move to Pro in January; Pro also brings the 7 days of backups the data map assumes |
| Supabase image transformations | Not used (thumbnails on device) | | Avoids a per-image charge |
| Data model | New tables are additive | Medium: once players have photos and friends have seen them, changing who can see what needs a migration and a notice | Approve before task 5 |

## 16. Tasks (agent-sized)

The dated table in section 14 is the order. Each task below is self-contained for an agent with no memory of this conversation.

| # | Task | Files | Tests | Parallel |
| --- | --- | --- | --- | --- |
| P1 | Photos migration (section 4, 5 SQL functions) | `supabase/migrations/20261217000000_photos.sql` | `supabase/tests/photos_test.sql`; `social_test.sql`, `grants_test.sql` updated | with B1 |
| P2 | `photo-process` and `photo-sweeper` Edge Functions; `_shared/jpeg.ts` segment stripper | `supabase/functions/photo-process/`, `supabase/functions/photo-sweeper/`, `supabase/functions/_shared/jpeg.ts` | Deno tests with GPS and XMP fixtures, mocked Vision responses for each decision branch | after P1 |
| P2a | `photo-sweeper` release-time copies (S3), per the contract below | `supabase/functions/photo-sweeper/` | Deno tests: copies written as fresh uploads (never Storage `copy()` or `move()`), existing copy removed first, mark called after both uploads, both copies removed on `copy_outside_window`, `copy_before_release` or a false mark, nothing written outside the windows, evidence paths never removed | done (2026-12-28) |
| P12 | Evidence hold and release-time files (S2, S3) | `supabase/migrations/20261218000000_photo_evidence_release.sql`, `supabase/functions/delete-account/` | `photos_test.sql`, `grants_test.sql`, delete-account handler tests | done |
| P3 | `delete-account` gallery sweep | `supabase/functions/delete-account/` | handler test: gallery paths removed before user deletion | after P1 |
| P4 | Native deps and permission primer | `app/app.json`, `app/package.json`, `app/src/components/photos/camera-primer.tsx` | Jest | done |
| P5 | Photo sheet and own photos (also fixes the dead `next === 'camera'` route left from Fuit in `sign-in.tsx` and `choose-username.tsx`) | `app/src/lib/photos/`, `app/src/components/photo-sheet.tsx`, `app/src/app/checkin.tsx`, Stadium | Jest: `assertCleanJpeg`, upload client, sheet states | after P4 |
| P6 | Friend photos, court gallery, report actions | `app/src/app/friends/`, `app/src/app/court/[id].tsx` | Jest | after P1 (mocks first) |
| P7 | Moderation Photos tab | `app/src/app/moderation.tsx`, `app/src/lib/moderation/` | Jest | after P1 |
| P8 | Kill switches `hide-photos`, `hide-photo-gallery` | `app/src/lib/flags/` | Jest, like `social.test.ts` | yes |
| P9 | Data map, policy, label, terms clause | `docs/privacy/data-map.md`, `site/privacy/index.html`, `docs/store/app-store-listing.md`, `docs/legal/` | `scripts/check-site.sh` | yes |
| P10 | `photo_policy` for curated venues | `seed/data/nyc-indoor.json`, loader | seed tests | yes |
| P11 | Reviews: trust-safety-moderator, privacy-engineer, platform-policy-reviewer | read-only | findings | after P1 to P7 |

**photo-sweeper contract (S3, S2).** Service role, pg_cron every 10 minutes. Built 2026-12-28: `supabase/functions/photo-sweeper/`, driven by `20270101000000_photo_sweeper.sql`.

1. Friends copies: `photo_releases_due(limit)` returns `photo_id, source_full, source_thumb, copy_full, copy_thumb`, only between 00:00 and 03:00 New York time and in random order. For each: download both originals, remove any object at the copy names, upload the bytes as new objects (`upsert: false`, `image/jpeg`), then `mark_photo_released(photo_id)`. On `copy_outside_window` or `copy_before_release`, or a `false` result, remove both copies; the next window retries.
2. Gallery copies: `gallery_copies_due(limit)` returns `gallery_id, source_full, source_thumb, dest_full, dest_thumb`, only on the 8th in New York. Same steps into `court-gallery`, then `mark_gallery_copied(gallery_id)`.
3. Deletions: remove each `storage_sweep` object, then its row; `photo_sweep_due` leaves out a `court-photos` name that `photo_evidence` holds, whose photo has a hold reason, or whose owner is on a legal hold; it becomes due when that ends.
4. Never use Storage `copy()` or `move()` for copies: they may carry the source's timestamps or metadata.
5. In the database, before each run (`photo_housekeeping`): `uploading` rows over 1 hour old are deleted; rows still in `screening` 25 minutes after they were created (the 15-minute upload window plus 10) go to `held` with a `photo_held` item, never to `ready`. So `photo-process` must only move a photo on while its state is still `screening`.

## 17. Security review follow-ups (2026-12-15)

appsec-engineer reviewed PRs 29 and 30 together: no blockers to merging, because photos and the gallery ship switched off (`app_flags`) and typical busyness counts nothing before `busyness_since`. These must be done before `photos_enabled` is turned on or the external beta starts.

| # | Finding | Fix | Owner | When |
| --- | --- | --- | --- | --- |
| S1 | The client uploads its own thumbnail and only the full image is screened | Acceptance 13: server-built thumbnail in `photo-process` | backend-engineer (task 7) | before photos on |
| S2 | Deleting an account cascades away held, reported or removed photos and their files, losing evidence section 7 says to keep | Done (founder approved 2026-12-15): a `before delete` trigger moves those rows to `photo_evidence` (section 4.6: no foreign key to the account, no username, moderators and service role only, 90 days or a 1 year legal hold, daily purge); their originals stay in place and `delete-account` skips `account_evidence_paths` and pages its listing; acceptance 9 | backend-engineer | done |
| S3 | Hosted Storage returns object timestamps and `Last-Modified`, which reveal the hour played to friends and roughly the day for gallery copies (Rule 1) | Done in the database (founder approved 2026-12-15): friends read only copies written 00:00 to 03:00 New York on or after the release, never originals; the gallery reads only copies from a monthly batch on the 8th; the mark functions refuse copies whose timestamps break this (section 4.4, acceptance 14). photo-sweeper writes them (task P2a, built 2026-12-28); check one real copy's timestamps on hosted Storage | backend-engineer, privacy-engineer | code done; the hosted check before photos on |
| S4 | Typical busyness used a denylist for court access, so unknown-access courts counted | Done in PR 29: allowlist public, permit, pay and play, with a test | backend-engineer | done |
| S5 | Gallery files are only removed by the `storage_sweep` worker, which does not exist yet; `delete-account` lists 1000 files with no paging | Paging done with S2; `photo-sweeper` built 2026-12-28 | backend-engineer (task 7) | done |
| S6 | Polling `courts_live` and exact typical counts can narrow a friend's hour | Round counts or show reports as a range | backend-engineer, privacy-engineer | before beta |
| S7 | A quarantined reporter can see their report did not count | Return `live` as it was before the insert | backend-engineer | before beta |
| S8 | Any signed-in account can take a gallery photo down with one privacy report | Consider requiring `social_eligible` to report | trust-safety-moderator | before launch |
| S9 | `gallery_entry_visible` does not hide suspended owners | Add the check | backend-engineer | before photos on |
| S10 | Signed-out `court_busyness` calls are not rate limited | Edge or IP throttling | backend-engineer | before launch |
| S11 | Signed URLs must last 1 hour or less | Test it when the app code lands (task 9) | mobile-engineer | task 9 |

## 18. Before photos go on (2026-12-28)

appsec-engineer reviewed the build on 2026-12-28 and again after the fixes. Two findings had to be fixed first: a JPEG with two scans could show friends a picture Google never saw, and a long-lived link kept working after a takedown. Both are fixed, with nine smaller ones, and tested against a local Supabase with the hosted Storage release line: a one-year link and a file put back through an old upload link both stop working after the next sweep.

| # | Check | Who |
| --- | --- | --- |
| 1 | `GOOGLE_VISION_API_KEY` is set, and a test photo comes back `ready` with a screening result | Claude, once the founder adds the key |
| 2 | On hosted Storage: a friends copy's timestamps are inside the window, and a link made before a takedown fails after the next sweep | Claude |
| 3 | A real iPhone photo from the camera and one from the library look right (color, rotation) and process in time | Founder's phone |
| 4 | Privacy policy, terms and App Privacy label say photos (section 9), approved by Salar | Founder |
| 5 | A second person is in `moderators` | Founder |

Then `update public.app_flags set enabled = true where key = 'photos_enabled';`. Turn on `gallery_enabled` later, after about 20 queued gallery photos have been reviewed: the first batch copies on February 8 either way.
