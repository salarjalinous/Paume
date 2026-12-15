# Decision log

Every architectural choice: decision, alternatives, why, reversibility. Newest first. Entries marked "inherited" were decided for Fuit and carried into the fork unchanged in substance.

## 2026-12-15 Visual direction: Chalk in light mode, Night session as dark mode (founder decision)

Decision: keep the Chalk sketchbook look (chalk paper, ink line drawings, EB Garamond court names, Hanken Grotesk UI, clay accent) and take the Night session palette (dark court green, chalk lines, ball yellow actions) as dark mode. Court drawings are built from Views, not SVG, so no new native module. The tab bar stays native. Alternatives: Baseline (hard-court blue, condensed sans), Ledger (clay paper, Caslon, double rules), Night session alone; all four mocked up in the design canvas linked from `docs/specs/ui-build.md`. Reversibility: high; tokens live in `constants/theme.ts`.

## 2026-12-14 Fork Fuit by copying, with new projects and keys

Decision: copy the Fuit repository (agent team, CI, docs layout, Expo app, Supabase schema patterns, Edge Functions, seed pipeline) into Paume and adapt it. Paume gets its own Supabase, Expo, Mapbox, and PostHog projects. Fuit's keys were removed from `eas.json`; public keys now live in EAS environment variables. Dropped: image embedder, Met seed, Theatrum exhibits, daily briefs, events feed, provenance, field notes, camera capture, offline photo queue. Alternatives: a shared backend with a `product` column (rejected by the project rules: fork, do not share a live backend); a monorepo with shared packages (more coupling than a solo founder needs now). Reversibility: high; shared code can be extracted later.

## 2026-12-14 A court is a site, not a single court surface (founder decision)

Decision: one `courts` row per site (a park's bank of courts, a club, an indoor center) with `court_count` and `surfaces[]`. Alternatives: one row per court (precise but no open source has it; check-ins cannot tell court 3 from court 4). Reversibility: medium; a `court_units` child table can be added later.

## 2026-12-14 Check-ins need no photo (founder decision)

Decision: a check-in is a geofenced, attested, server-scored tap. Optional court photos come later and never gate a check-in. Alternatives: Fuit's photo capture (slow on court, privacy cost of bystanders). Reversibility: high.

## 2026-12-14 Check-in scoring weights and thresholds

Decision: geofence 0.5, device 0.2, session 0.15, behavior 0.15; verified at 0.8, pending at 0.5; hard fails and caps in `docs/specs/checkin.md`. Without App Attest the best is pending, except allowlisted testers. Alternatives: Fuit's weights with an image signal (not applicable). Reversibility: high; constants in one file, tuned by the field test.

## 2026-12-14 Points: per court per day, new-court bonus, none at non-scoring courts (founder decision)

Decision: 10 points for the first scoring check-in at a court each day, at most 2 courts scoring a day, +25 for a court new to you. `court_scores_points` gives zero at private, closed, out-of-season, unreviewed, removed, or opted-out courts (Rule 4). One live check-in per player, court, and day. Alternatives: points per check-in (farmable). Reversibility: high.

## 2026-12-14 Season gate with month-day bounds

Decision: `season_open_md` and `season_close_md` as month-day numbers, both or neither, wrapping allowed; NYC Parks stored as 407 to 1118. Verified check-ins at closed or out-of-season courts count for the record, earn nothing, and go to the review queue. Alternatives: dated seasons per year (more accurate, needs a yearly job anyway). Reversibility: high.

## 2026-12-14 NYC Parks first, OpenStreetMap fills gaps, rows kept separate

Decision: Parks rows are authoritative; OSM sites within 150 m of a Parks site or tagged private are dropped; OSM rows keep `source_license = 'ODbL-1.0'` with no field-level merging, and the app credits OSM wherever its courts show. Alternatives: merging fields across sources (makes the whole table an ODbL derivative). Reversibility: high. ip-counsel to confirm ODbL obligations before launch.

## 2026-12-15 NYC Parks courts come from Athletic Facilities, not the 2011 tennis directory

Decision: seed Parks courts from NYC Open Data Athletic Facilities (`qnem-b8re`), active rows with primary sport tennis, one row per court with its polygon, surface and lights; park names and locations from Parks Properties (`enfh-gkve`). Courts in the same park within 120 m of each other form one site; a park with several groups gets north/south (or numbered) names. Alternatives: the "Directory of Tennis Courts" file (`DPR_Tennis_001.json`), which answers HTTP 405 to GitHub Actions and was last refreshed in 2011; scraping nycgovparks.org (fragile, no license). Reversibility: high, the seed is re-runnable and `source_id` is the park plus its first court id.

## 2026-12-14 Friends activity excludes clubs, schools, and muted courts

Decision: `friends_activity` shows only public, permit, and pay-and-play courts, never members clubs or schools (membership is member data), never courts a player muted, never hidden or removed check-ins; released at New York midnight two days later and at least 24 hours after; court and day only. Alternatives: Fuit's one-day delay by venue (too revealing for courts near home). Reversibility: high.

## 2026-12-14 Check-in analytics carry no court

Decision: `checkin_result` sends status, reason, points, and new-court only. `court_opened` carries the court type only (surface family, access, indoor), never the court id. Screen views send the route pattern (`court/[id]`, `rate/[checkinId]`), never the path with its values. The `before_send` scrubber drops court and check-in id keys and any of our property values that look like an id or a coordinate pair, as a second guard, and a test scans every event and screen name for them. Alternatives: Fuit's venue id on capture events; the court id on `court_opened` as browsing (the original version of this entry), dropped because the courts a player opens, often repeatedly, point at where they play. Reversibility: high.

Amended 2026-12-15: `court_opened` carried the court id and screen views carried the full path (`/court/<id>`); both now carry no id.

## 2026-12-14 Bundle identifier `app.paume.mobile` (proposed, founder decision)

Alternatives: `com.paume.app`. Reversibility: none after store release.

## 2026-12-15 Ratings and ranking data model (founder approved)

Decision: `court_ratings` (meters as validated jsonb, one per check-in, status counted, quarantined or removed) written only by `rate_court`; `court_rankings` plus `ranking_comparisons` written only by `save_ranking`; `court_scores` filled nightly by `compute_court_scores` (Bradley-Terry, last 12 months, latest answer per player and pair, one virtual win and loss against an average court). Alternatives: one row per meter (more rows, no gain at this size); scores from list positions instead of answers (loses ties and the answers players actually gave); Elo updated live (order dependent, easier to game). Why: Rule 3 is enforced in one function per write, and the aggregate is reproducible from raw answers. Reversibility: medium; tables are new and hold little data before launch.

## 2026-12-15 Court summary is a function readable signed out

Decision: `court_summary(court)` returns meters (3 ratings or more), wait and amenity counts, total ratings, the last rated day (New York date, only with 3 ratings), the score (10 players or more) and the caller's own rank, in one call. It is the one security definer function anon may call. Alternatives: a view over `court_ratings` (runs with the owner's rights anyway and cannot add the caller's rank), or signed-in only (hides public opinions from people browsing the map). Why: aggregates of public courts carry no personal data, and one round trip keeps the court page fast. Reversibility: high.

## 2026-12-15 Ratings drop meters that do not apply, and the server cannot tell night

Decision: `rate_court` refuses unknown meters or values but silently drops meters that do not apply to the court (lighting unless lit, wind and shade indoors, booking and value at free courts). Night is judged by the app from sunset; the server only requires a lit court for lighting. Alternatives: a server-side sunset check (more code for a low-risk meter). Reversibility: high.

## 2026-12-15 Tabs: Map, Ranked, Check in, Friends, Stadium (founder decision)

Decision: the map moves to the index route so the app opens on it; a new Ranked tab shows your list and players' top courts; Social is labeled Friends and Profile is labeled Stadium (routes unchanged). Home is retired: courts near you live on the map, friends' courts on Friends, streak and recent check-ins on Stadium. Alternatives: keep Home first (a dashboard that repeats other tabs). Reversibility: high.

## 2026-12-16 Founder phone builds go through TestFlight internal testing

Decision: the first iOS build is a production-profile EAS build with `--auto-submit`, run once from the founder's Mac so EAS can create the distribution certificate, provisioning profile and App Store Connect API key with the founder's Apple login. Later builds run from the manual "iOS build" GitHub workflow with `EXPO_TOKEN` and the key stored on EAS. `ios.config.usesNonExemptEncryption` is false (the app only uses HTTPS), so TestFlight does not ask about export compliance on each build. Alternatives: ad hoc internal distribution with the preview profile (needs every tester's device registered and a rebuild per new device); a development build with `expo start` (needs the Mac nearby). Why: one signing setup for TestFlight, beta testers and the App Store, and no per-device work. Reversibility: high.

## 2026-12-15 Winter catalog: curated indoor venues, Parks bubbles as their own rows, risky OSM courts hidden (D1 and D2, founder confirmed 2026-12-15)

Decision: (D1) indoor and winter-bubble venues come from a hand-curated, reviewed file, `seed/data/nyc-indoor.json` (`source_name = 'paume_curated'`), loaded with the same `(source_name, source_id)` upsert as the other sources: confirmed venues load `approved`, `open`, `indoor = true`, with their access and, for bubbles, a wrapping season (for example 1015 to 427); unconfirmed venues load `needs_review`. Each NYC Parks bubble is its own row beside the park's outdoor row, so in January the outdoor row is out of season and the bubble is in season, and in July the reverse. Facts come from the venue's own site or an NYC Parks page with the URL kept; coordinates only from OpenStreetMap or OSM Nominatim (never Google), so a row with coordinates carries `source_license = 'ODbL-1.0'` and a row with hand-entered facts only carries `'facts'`. Missing pins are geocoded in the seed workflow (one request a second, generic User-Agent) and load `needs_review` until a person checks them and commits the filled file from the artifact. (D2) OSM sites that are unnamed, school courts, private-looking (condo, co-op, NYCHA "Houses", hotel, rooftop and similar names, operators or tags), or duplicates of a Parks site (150 m) or a curated venue (60 m) load as `review_status = 'rejected'`, which RLS, `nearby_courts` and `isVisibleCourt` already hide; they stay in the review CSV so a person can rescue one. A re-seed applies the seed's review decision only to rows still `needs_review`, never over a person's `approved` or `rejected`. Alternatives: store bubbles as a season flip on the outdoor Parks row (one row would be indoor in winter and outdoor in summer, and ratings would mix both); a new `courts.hidden` column or an RLS rule on unnamed rows (a migration for something `rejected` already does); dropping risky OSM rows instead of rejecting them (a re-seed could not hide rows an earlier load put on the map). Why: launch day lands in the outdoor off-season and the catalog had no indoor courts; risky OSM rows break Rule 1 or show courts players cannot use. Reversibility: high; no schema change, curated rows can be edited or removed by id, and rejected OSM rows can be set back to `needs_review`. Founder scope (2026-12-15): the map shows public courts and courts open to the public for a price (pay and play, reservations, memberships); nothing closed to public use, such as homes or private property. Members clubs therefore stay on the map, and Rule 1 still keeps them out of friends activity.

## 2026-12-15 Legal and support pages as plain static HTML on GitHub Pages (proposed)

Decision: `site/` holds hand-written HTML and one stylesheet (no framework, no scripts, no cookies, no web fonts), one folder per page so `/privacy`, `/terms`, `/support`, and `/guidelines` work on any static host. `.github/workflows/site.yml` publishes it to GitHub Pages at `playpaume.com`; `scripts/check-site.sh` runs in CI. Alternatives: Netlify or Cloudflare Pages (free, work with a private repo, one more account); a small public repo holding only `site/` (free Pages, two repos to keep in step); a site generator (more moving parts for five pages). Why: smallest thing that gives Apple its privacy and support URLs, with no third parties to disclose. Caveat: Pages from a private repo needs GitHub Pro or higher. Reversibility: high, the files move to any static host unchanged.

## 2026-12-16 Court pages load courts by id through RLS

Decision: `courts_by_id(uuid[])` returns the `nearby_courts` columns (no distance) for up to 200 ids. It is SECURITY INVOKER, so the courts RLS policy hides private, removed, rejected and opted-out courts exactly as on the map. The app keeps one in-memory cache: `ensureCourts` fetches only ids it has not seen, shares in-flight requests and remembers ids the server has no public court for; `useCourts` and `useCourt` re-render when courts arrive. The court page shows a spinner, then the court, "not in the public catalog" only when the server answers with nothing, and a connection message when the request fails. The ranking modal never offers a court with no known name as an opponent; it searches over named courts and keeps the others in place. Alternatives: select from `courts` directly with PostgREST (works, but duplicates the column mapping and in-season logic the map already gets from SQL); a security definer function (bypasses RLS, needs its own filter and a grants review); persisting the cache on the device (stale court data, more to purge). Why: one source of truth for visibility and season, and every list that names a court can open it. Reversibility: high, a read-only function and a client cache.

## 2026-12-15 Keep court photos, live busyness and Google sign-in for launch (founder decision)

Decision: the Jan 10 launch includes (1) optional photos on a check-in, of the court or of the player at the court, (2) live "how many courts are free?" reports plus typical busyness, and (3) Google sign-in beside Sign in with Apple. In the founder's words: "I want to keep all those, time will not get tight, capturing a photo of the court/the user at the court is a big part of the fun / user experience." Specs: `docs/specs/photos.md`, `docs/specs/busyness.md`, `docs/specs/google-sign-in.md`; the dated plan with the critical path is `docs/specs/photos.md` section 14. Photos stay optional and never gate or score a check-in ("Check-ins need no photo" above still holds). Photos with people are never public; court-only photos reach an anonymous gallery only after screening and human review. Live busyness needs a verified check-in in the last 2 hours and sends no new location; members clubs and schools show none. The founder approved the photos and busyness data models as written on 2026-12-15. Alternatives: ship photos and live busyness after launch (the PRD's plan until today; smaller launch, but loses what the founder sees as the core fun); ship photos without the public gallery (kept as the first fallback if the schedule slips). Why: founder priority on the photo experience. Reversibility: high for the features (remote kill switches plus server flags in `app_flags`); medium for the data once players have shared photos.

## 2026-12-16 Court drawings and empty-state line drawings from ITF geometry, built with Views

Decision: every court in the app is laid out by `lib/courts/geometry.ts` from the ITF dimensions (23.77 m by 10.97 m, singles sidelines 1.37 m in, service lines 6.40 m from the net, center service line only between them, center marks, posts 0.914 m outside) and rendered by `CourtGlyph` as absolutely positioned Views snapped to the pixel grid, so strokes are even at every size. Empty and signed-out screens use a small set of line drawings in `components/illustrations/drawings.tsx` (four dashed courts still to play, two courts compared, a player at the center mark, half a net to scale, a ball) through one `EmptyState` component, in the drawing ink with at most one spot of color. Alternatives: `react-native-svg` (cleaner curves, but a native module and a new dev build three weeks before submission); bitmap or Lottie illustrations (heavier, off-palette in dark mode, not data driven); no drawings (the empty screens read as unfinished). Why: tennis players notice wrong court lines, and the sketchbook direction needs drawings that follow the theme in light and dark with no new dependency. Reversibility: high; the geometry is pure and tested, and the Views can be swapped for SVG paths later without changing callers.

## 2026-12-15 App icon: an EB Garamond P with the net in its counter (proposed)

Decision: the app icon, splash and favicons are a capital P in EB Garamond SemiBold (the face already used for court names; SIL Open Font License, which allows logos) whose stem is the net post, with a hand-drawn net hung in the lower counter and running off the right edge. Light: ink P, clay tape, on chalk paper #F6F3EC. Dark: chalk P, ball-yellow tape, on Night session green #0F1A15. Tinted: grayscale on black, as iOS expects. `ios.icon` is an object of light, dark and tinted 1024 PNGs (the `IOSIcons` type in Expo SDK 58), replacing the template's Icon Composer bundle `assets/expo.icon`, which is deleted. The splash plugin gets a `dark` image and background. Sources live in `docs/design/icon/` (glyph converted to outlines, no font needed) and `node scripts/render-icons.mjs` renders every PNG. Alternatives: a half court from above with one clay service box (most literal, but at 40 px it reads as a window or grid, and court diagrams are what other tennis apps use); a ball mark on a clay baseline (the most insider image, but at 40 px it is an orange square with a smudge). Both are kept in `docs/design/icon-concepts/`. Also considered: an Icon Composer `.icon` bundle for Liquid Glass layers (needs Icon Composer on a Mac to author and check; the PNG set is fully typed and iOS 26 still renders it). Why: one strong letterform survives home-screen and Settings sizes, the net makes it unmistakably tennis and points at jeu de paume, and the Garamond P ties the icon to the type in the app. Reversibility: high; swap the SVGs and rerun the script. A native icon or splash change needs a new build, not an OTA update.

## 2026-12-17 Busyness: where busyness_since and quarantine live, and what the readers count

Decision: four choices `docs/specs/busyness.md` leaves open, made in `supabase/migrations/20261217100000_busyness.sql`. (1) `busyness_since` is the single row of a `busyness_settings` table (a typed date, service role only, launch date 2027-01-10), because the photos migration's `app_flags` holds only booleans; fold it into a typed settings table when there is a second dated setting. (2) A player whose outliers in the last 14 days reach 3 is quarantined for 14 days from that moment, recorded as one `rate_events` row of kind `busyness_quarantine` (user and time only, deleted after 14 days by the daily purge). Reports themselves are purged at 14 days, so they cannot prove a quarantine that started 13 days ago. (3) `typical_checkins` and `typical_players` are counted when the court page asks, only over check-ins that fall in the stored cells (each already 5 or more players) and over the same window as the nightly run; `typical_weeks` is shorter than 8 while `busyness_since` is recent. (4) Signed-in calls to `court_busyness` that return live data are rate limited (`bump_rate('court_busyness', 300, 3000)`), since repeated live reads are how someone would track presence; signed-out calls get no live data and are not limited. Alternatives: a text value in `app_flags` (changes the photos table); a rolling "3 outliers in the last 14 days" quarantine (no marker, but it can end after a day); a quarantine column on profiles or longer report retention (both change approved data models); totals stored by the nightly job (a new column or table outside the approved model). Why: keeps to the approved tables and retention while doing what the spec asks. Reversibility: high; all four are function bodies or a one-row table.

## 2026-12-17 Photos migration: choices the spec left open

Decision: in `20261217000000_photos.sql`, (1) `app_flags.photos_enabled` and `gallery_enabled` ship off, and a missing flag reads as off; the founder turns photos on with `update public.app_flags set enabled = true where key = 'photos_enabled'` once `photo-process` is deployed. (2) A null `courts.photo_policy` at an `unknown` access court means `own_only`, like members clubs and schools. (3) Files to delete go through a service-only queue, `storage_sweep (bucket_id, name)`: gallery copies are queued whenever their row goes; originals when their row goes or the owner deletes a photo that is not held or under an open report. A moderation removal keeps the original files until a moderator decides, so evidence can be preserved (section 7); the owner can never read a removed photo's files. (4) `court_gallery` inserts are checked by a trigger for every writer, service role included: camera court photo, opted in, ready, `screen.face_count = 0`, taken within 3 hours of a verified check-in, nothing removed, a court that allows the gallery, a moderator in `approved_by`. Court, month and release time are derived, and a release time earlier than the friends release is pushed back. (5) A photo report hides the photo only when the reporter can see it right now (so ex-friends or strangers who know an id cannot take it down); the report is recorded either way, and a gallery id is stored as the photo id. (6) `review_queue` gains `photo_id` for `photo_held` and `photo_gallery` items. (7) Owners read their own photo rows without `screen`, `screened_at` or `created_at` ("never shown to anyone"). (8) `court_gallery()` is not rate limited, like `court_summary`, because signed-out callers have no id for `bump_rate`. (9) CI gets a minimal Storage stand-in in `scripts/test-db.sh` (`storage.buckets`, `storage.objects`, RLS on, hosted grants). Alternatives: flags on at deploy (photos would sit in `uploading` until the Edge Function exists); `photo_policy` default `allowed` for unknown access (unknown courts are often private-ish); a sweeper that scans removed photos (loses gallery paths once rows cascade, and cannot tell a legal hold); trusting the service role to check gallery eligibility (acceptance 7 would rest on one Edge Function). Why: safe defaults, and every public-content rule enforced in the database. Reversibility: high; flags are rows, the trigger and queue are additive.

## Inherited from Fuit

| Date | Decision | Notes for Paume |
| --- | --- | --- |
| 2026-12-13 | Expo SDK 58, dev builds, Expo Router | Unchanged |
| 2026-12-13 | Mapbox through `@rnmapbox/maps`, telemetry off | Unchanged |
| 2026-12-13 | Map query location coarsened to about 110 m | Unchanged |
| 2026-12-13 | Seed pipeline runs in GitHub Actions | Sandbox cannot reach Parks or Overpass |
| 2026-12-13 | Database migrations deploy through a manual workflow | Unchanged |
| 2026-12-13 | PostHog through `src/lib/analytics` with a location scrubber and a Social kill switch | Events rewritten for courts |
| 2026-12-13 | Agent team as in-repo Claude Code agents plus one standards skill | Art department replaced by courts and community |
| 2026-12-13 | Brand fonts bundled with `@expo-google-fonts` | Upright only for court names and the stamp |
| 2026-12-13 | Five native tabs | Capture tab became Check in |
| 2026-12-13 | Social ships at launch, friends only | Rules tightened above |
| 2026-12-14 | Sign in with Apple first, sessions in encrypted device storage | Unchanged |
| 2026-12-14 | Google sign-in through Supabase OAuth in the browser sheet | Redirect `paume://auth/callback` |
| 2026-12-14 | Social v1 safety core: closed tables, function-only access, one-way age band | Reported targets are users and check-ins |
| 2026-12-14 | Social age check with Apple's Declared Age Range, birth year fallback | Unchanged |
| 2026-12-14 | App Attest with an in-house verifier and the session nonce as the challenge | clientData is nonce plus sha256 of the signals |
| 2026-12-14 | Moderation: suspension flag, in-app inbox, Resend email alerts | Unchanged |
| 2026-12-14 | OTA updates from GitHub Actions on merge | Needs the new Expo project id |
