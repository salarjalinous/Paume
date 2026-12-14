# Ship review

Run by `chief-of-staff` before any store submission, any public build (TestFlight external, Play testing), and any release that changes data handling. Each head signs off on its section. Verdict is **ship** or **fix first**; any blocker means fix first.

## 1. Engineering (engineering-lead, release-engineer)
- [ ] CI green on the release commit: `app`, `seed`, `db`, `functions`, `agents` jobs.
- [ ] Release build on a real iPhone; map, check-in, ratings, ranking, profile, and streaks walked end to end at a real court.
- [ ] Offline and no-permission states tested: location denied, approximate location, no network.
- [ ] Version and build numbers bumped; bundle ID matches the approved value.

## 2. Check-in verification (verification-engineer, appsec-engineer)
- [ ] Rejects mock location, impossible travel, out-of-session and replayed sessions, and bursts over the hourly cap.
- [ ] Scoring runs server-side; the client cannot award itself points or a verified status.
- [ ] Thresholds and false-reject rate documented from the field test at indoor and outdoor courts.

## 3. Security and privacy (security-trust-lead, privacy-engineer)
- [ ] No secrets in the bundle; service role key absent from app and repo; no Fuit keys anywhere.
- [ ] RLS and grants tests pass; other players' check-ins and private courts unreadable.
- [ ] Data map current; Apple privacy label matches it exactly.
- [ ] Precise fixes purged after 30 days; analytics carry no location.
- [ ] Friends activity is delayed, court and day only, and never shows members clubs, schools, muted courts, or hidden check-ins.
- [ ] In-app account deletion works.
- [ ] Report, block, and the 18+ gate work on every surface showing another user's content.

## 4. Legal and platform (general-counsel, privacy-counsel, ip-counsel, platform-policy-reviewer)
- [ ] Privacy policy and terms at stable URLs, linked in the app and listing.
- [ ] Age rating answered; COPPA posture implemented.
- [ ] Location purpose string specific and accurate.
- [ ] OpenStreetMap attribution visible wherever OSM courts show; ODbL obligations reviewed.
- [ ] App Review notes: demo account, how to test a check-in away from NYC, why location is needed.
- [ ] Listing makes no claim the app cannot back.

## 5. Courts and ratings (courts-lead, court-data-researcher, ratings-integrity-reviewer)
- [ ] Launch catalog reviewed: indoor and year-round NYC courts present; private courts absent; seasons right.
- [ ] No points at private, closed, or out-of-season courts.
- [ ] Ratings need a verified check-in; scores show counts and recency; businesses cannot remove ratings.
- [ ] Review-bomb detection on, with a human queue.

## 6. Design (design-lead)
- [ ] Permission priming precedes every OS prompt.
- [ ] Dynamic Type, VoiceOver labels on core flows, 4.5:1 text contrast.
- [ ] Store screenshots match the build.
- [ ] Screens checked against `references/design-taste.md`.

## 7. Growth and finance (growth-lead, finance-ops-lead)
- [ ] Launch plan dated; support email and website live.
- [ ] Monthly cost at 1k, 10k, 100k users estimated; billing alerts on every paid service.

## Output format

```
Verdict: ship | fix first
Blockers: <numbered, each with owner agent, file or setting, and the fix>
Fix soon: <numbered>
Notes: <numbered>
Checked and clean: <sections>
Days to Jan 10: <n>
```
