# Analytics: events and the launch dashboard

Status: v1.1, 2026-12-16 (launch events; the five declared events are now sent). Owner: growth-lead, reviewed by privacy-engineer. The code is the source of truth: `app/src/lib/analytics/events.ts` lists every event the app may send, and TypeScript refuses any other. This file, `docs/privacy/data-map.md` (Analytics and third parties) and the App Privacy label change together.

## Rules

1. **No coordinates, ever.** No latitude, longitude, address, geohash, or anything finer than the facts below. The `before_send` scrubber (`lib/analytics/scrub.ts`) drops location-like keys and any value that looks like an id or a coordinate pair, as a second guard.
2. **No court, ever.** No court id, venue id, court name, check-in id, hit code or invite code on any event. Check-in, save, hit and rating events carry no court and no borough. Where a question needs to know what kind of court, an event carries the court type (`court_opened`: surface family, access, indoor) or the venue kind (`rating_submitted`: outdoor, indoor or bubble), never which court.
3. **No words typed.** Search events carry the length of the query only: a park or neighborhood name is a place.
4. **No account id, no profile traits.** The app never identifies a user to PostHog (`identifyUser` was removed on 2026-12-16; `lib/__tests__/analytics.test.ts` checks it stays gone), so every event belongs to an anonymous install id. Retention and activation below are per install, not per person: a player on two phones counts twice, and a reinstall starts a new install.
5. **Screens are route patterns** (`court/[id]`, `guides/[id]`), never the filled path.
6. Every event is in the leak test (`lib/__tests__/analytics-leaks.test.ts`, typed so a new event must be added) and has a call-site test that runs the real screen or hook and checks the payload (`src/__tests__/support/analytics.ts` `expectNoPlace`).

7. **Adults only (founder decision 2026-12-17; New York Child Data Protection Act).** PostHog starts, and an event leaves the phone, only for an account known to be 18 or over, or signed out on a phone where no teen account has signed in (`lib/analytics/audience.ts`, set by `useAnalyticsAudience` in the root layout). A teen, an under-13 account, an account that has not answered its age, and the moments at launch before the account is read get nothing: `getAnalytics()` returns null and `before_send` drops every event, PostHog's own lifecycle events included. A teen account leaves a note on the phone that keeps analytics off signed out, until an adult account signs in. There are no server-side analytics sends. Tests: `lib/__tests__/analytics-age.test.tsx`.

PostHog settings that go with this (`lib/analytics/config.ts`): GeoIP off, session replay off, touch autocapture off, automatic screen capture off, person profiles only when identified. In the PostHog project settings, "Discard client IP data" must stay on.

## Events

Every event below is sent today.

| Event | Properties | Sent from | Answers |
| --- | --- | --- | --- |
| `Application Installed`, `Application Opened`, `Application Updated`, `Application Backgrounded` | PostHog's own (app version, build); no location (GeoIP off) | PostHog SDK lifecycle capture | Installs, activation start, retention |
| `$screen` | `$screen_name`: route pattern | `useScreenTracking` | Where people go |
| `onboarding_completed` | none | `app/choose-username.tsx` after the first username is saved (the screen is reachable only without one) | Sign-up completion |
| `permission_location_result` | `status` (`granted`, `denied`, `undetermined`), `purpose` (`nearby`: map or Home primer; `checkin`: check-in primer), `precise` (bool when granted: iOS Precise on or Android fine; null otherwise) | `hooks/use-map-center.ts` `request()` and `app/checkin.tsx` "Allow location", only after the system prompt answers, never on a silent read | How many allow location, and how many allow only approximate (which cannot check in) |
| `checkin_started` | none | `app/checkin.tsx` at the "I played here" tap, once a fresh fix is on hand | Check-in funnel step |
| `checkin_result` | `status` (`verified`, `pending`, `rejected`), `reason` (first reason code or null), `points`, `new_court` (bool) | `app/checkin.tsx` after the server answers | Activation, check-ins, rejection reasons |
| `streak_extended` | `weeks` (streak length after this check-in) | `app/checkin.tsx`, when a verified check-in is the first verified one of its week (`lib/streak/weekly.ts` `extendedStreak`, from the record loaded before the tap) | Do streaks keep people playing |
| `account_deleted` | none | `lib/auth/profile.ts` `deleteAccount`, after the server confirms and before sign-out | Deletions |
| `court_opened` | `surface` (family), `access`, `indoor` | `app/court/[id].tsx` | Browsing by court type |
| `hit_planned` | `spots` (1 to 3), `duration_min` | `lib/hits/api.ts` `createHit` | Hits planned |
| `hit_shared` | `from` (`planner`, `hit_page`), `completed` (bool: iOS says whether the sheet sent it; Android always true) | `app/hit/plan.tsx`, `app/h/[code].tsx` | Hits shared |
| `hit_answered` | `answer` (`in`, `out`) | `lib/hits/api.ts` `answerHit` | Hits joined (`answer = in`) |
| `invite_shared` | `method` (`link`, `qr`), `completed` (bool for `link`, null for `qr`) | `app/friends/invite.tsx` share sheet; `app/friends/qr.tsx` when the code is shown | Invite loop, step 1 |
| `invite_opened` | `signed_in` (bool) | `app/u/[code].tsx`, once per link opened | Invite loop, step 2 |
| `invite_redeemed` | none | `app/u/[code].tsx` after Add goes through | Invite loop, step 3 |
| `save_toggled` | `list` (`want_to_play`, `favorite`), `saved` (bool: on or off) | `hooks/use-saved-courts.ts` after the write lands | Saves |
| `session_logged` | `dated` (bool: a month was given, or "a while ago") | `hooks/use-logged-sessions.ts` after the write lands | Past courts added to records (`docs/specs/logged-sessions.md`) |
| `photo_added` | `kind` (`court`, `me`), `source` (`camera`, `library`), `result` (`ok`, `face_found`, `held_for_review`) | `app/photo/[checkinId].tsx` after the server files the photo | Do players add photos, and how often is one held (`docs/specs/photos.md`) |
| `stamp_shared` | none | `app/share-stamp.tsx` after the share sheet closes without an error (the OS does not say whether it was sent) | Stamp shares |
| `search_no_results` | `query_length` | `hooks/use-court-search.ts` when the server finds no court | Searches with zero results |
| `filter_used` | `filter` (`open`, `indoor`, `clay`, `hard`, `grass`, `lights`, `public`, `paid`, `members`), `on` (bool), `active` (filters on after the tap) | Map tab filter row | Filter use |
| `rating_submitted` | `kind` (`outdoor`, `indoor`, `bubble`), `answered` (questions answered) | `app/rate/[checkinId].tsx` after the server saves it | Ratings, ratings per check-in |
| `rank_compared` | `verdict` (`better`, `worse`, `same`), `asked` (question number in this ranking) | `app/rank/[courtId].tsx` | Rank comparisons |
| `guide_opened` | `guide` (`bubbles`, `cheapest-indoor`, `lights`, `clay`, and the editorial `permits`) | `app/guides/[id].tsx` | Which guide helps |
| `court_report_sent` | `kind` (`tip`, `nets`, `clay`, `price`) | `components/court/court-reports.tsx`, `components/court/crowd-prices.tsx` after the server accepts it | Do players leave tips and condition and price reports (`docs/specs/court-reports.md`) |

Why some things are left out: a save, a hit and a rating each tie a player to a court they care about or were at, which can reveal home courts (court rule 1), so even the borough stays out. The venue kind on `rating_submitted` is there because ratings v2 asks different questions by kind, and the question "do bubble players answer fewer questions" needs it; it names no court and NYC has dozens of venues of each kind.

## Launch dashboard (click-through checklist)

We cannot reach PostHog from the build agents, so the founder builds this once in the PostHog UI. Project: Paume (US cloud). Create a dashboard named **Paume launch**, then add each insight below with "Add insight". Unless a step says otherwise: date range "Last 30 days", interval "Day", test accounts filtered out (Settings, "Filter out internal and test users", add your own install by its person id).

### 1. Installs

- [ ] New insight, **Trends**. Series A: event `Application Installed`, "Total count". Display: line. Name it **Installs per day**. Save to Paume launch.

### 2. Activation: first check-in within 7 days

- [ ] New insight, **Funnels**. Step 1: `Application Installed`. Step 2: `checkin_result` with filter `status` equals `verified`. Conversion window: **7 days**. Counting: "Unique users". Step order: sequential. Name it **Activation: verified check-in within 7 days of install**. Save.
- [ ] Duplicate it, change step 2's filter to `status` is any of `verified`, `pending`. Name it **Activation: any accepted check-in within 7 days**. Save. (Pending check-ins become verified after review; this shows the ceiling.)

### 2a. Onboarding funnel

- [ ] New insight, **Funnels**. Step 1: `Application Installed`. Step 2: `onboarding_completed`. Step 3: `permission_location_result` with filter `status` equals `granted`. Step 4: `checkin_started`. Step 5: `checkin_result` with `status` equals `verified`. Conversion window: 14 days. Counting: "Unique users". Name it **Onboarding: install to verified check-in**. Save.
- [ ] New insight, **Trends**. Series: `permission_location_result`, breakdown by `status`, then by `precise`, filter `purpose` equals `checkin`. Display: bar (total value). Name it **Check-in location answers (precise or not)**. Save.
- [ ] New insight, **Trends**. Series A: `streak_extended`, property value "Average" of `weeks`. Series B: `account_deleted`, "Total count". Interval: Week. Name it **Streaks and deletions**. Save.

### 3. First check-in rate

- [ ] New insight, **Trends**. Series A: `checkin_result`, "Unique users", filter `status` equals `verified`. Series B: `Application Opened`, "Unique users". Formula: `A / B`. Interval: Week. Name it **Weekly share of active installs with a verified check-in**. Save.

### 4. Retention: week 1 and week 4

- [ ] New insight, **Retention**. Cohort-defining event: `Application Installed` ("first time"). Returning event: `Application Opened`. Period: **Week**, 6 periods. Name it **Return after install (weeks 1 to 5)**. Save. Read week 1 and week 4 from the table.
- [ ] Duplicate it, set the cohort-defining event to `checkin_result` with `status` equals `verified` ("first time") and the returning event to `checkin_result` with `status` equals `verified`. Name it **Players who check in again (weeks 1 to 5)**. Save.

### 5. Invite loop

- [ ] New insight, **Funnels**. Step 1: `invite_shared`. Step 2: `invite_opened`. Step 3: `invite_redeemed`. Conversion window: 14 days. Counting: "Totals" (the sharer and the opener are different installs, so a per-user funnel would read zero; this shows volume at each step). Name it **Invite loop: shared, opened, redeemed (volume)**. Save.
- [ ] New insight, **Trends**. Series: `invite_shared` broken down by `method`; `invite_opened` broken down by `signed_in`; `invite_redeemed`. Interval: Week. Name it **Invite loop by week**. Save.
- [ ] New insight, **Funnels**. Step 1: `invite_opened`. Step 2: `invite_redeemed`. Window 1 day, "Unique users". Name it **Invite opened to redeemed (same install)**. Save.

### 6. Hits

- [ ] New insight, **Trends**. Series A: `hit_planned`. Series B: `hit_shared` (breakdown `from`). Series C: `hit_answered` with filter `answer` equals `in`. Interval: Week. Name it **Hits: planned, shared, joined**. Save.

### 7. Saves

- [ ] New insight, **Trends**. Series: `save_toggled` with filter `saved` equals `true`, breakdown by `list`. Interval: Week. Name it **Courts saved by list**. Save.

### 8. Stamp shares

- [ ] New insight, **Trends**. Series A: `stamp_shared`, "Total count". Series B: `checkin_result` with `status` equals `verified`. Formula: `A / B`. Interval: Week. Name it **Stamp shares per verified check-in**. Save.

### 9. Search and filters

- [ ] New insight, **Trends**. Series: `search_no_results`, "Total count", breakdown by `query_length` (bins of 5 in "Breakdown options"). Name it **Searches with no results**. Save.
- [ ] New insight, **Trends**. Series: `filter_used` with `on` equals `true`, breakdown by `filter`. Display: bar (total value). Name it **Filters turned on**. Save.

### 10. Ratings and ranking

- [ ] New insight, **Trends**. Series A: `rating_submitted`. Series B: `checkin_result` with `status` equals `verified`. Formula: `A / B`. Interval: Week. Name it **Ratings per verified check-in**. Save.
- [ ] New insight, **Trends**. Series: `rating_submitted`, property value "Average" of `answered`, breakdown by `kind`. Name it **Questions answered per rating, by venue kind**. Save.
- [ ] New insight, **Trends**. Series: `rank_compared`, "Total count", breakdown by `verdict`. Interval: Week. Name it **Rank comparisons**. Save.

### 11. Winter guides

- [ ] New insight, **Trends**. Series: `guide_opened`, breakdown by `guide`. Display: bar (total value). Name it **Winter guides opened**. Save.

### Check before relying on it

- [ ] Open "Activity", pick any recent event, and confirm no property holds a coordinate, a court name, an id or a code. Report anything that does to privacy-engineer; it is a bug.
- [ ] Settings, Project: "Discard client IP data" on; GeoIP enrichment off.
