# Paume product requirements (PRD)

Status: v1.0, 2026-12-14, written with the Fuit fork. Owner: Salar. Ship target: live in the iOS App Store on **January 10, 2027** (27 days from this draft). Android follows.

Anything marked **(founder decision)** is a proposal and needs sign-off before it is built (`AGENTS.md`).

## 1. Summary

Paume is "Beli for tennis courts": check in where you play, rate the court on what players care about, rank it against other courts, and see how busy it is. Every check-in is stamped **"[username] lusi hic, [date], [court]"** ("played here"), after the 1789 Tennis Court Oath, signed on a jeu de paume court: names, one court, one date.

Mission: help players find great courts, know how busy they are, and build a personal record of everywhere they have played.

| Decision | Choice |
| --- | --- |
| Platform at launch | iOS (Expo / React Native; Android-ready code) |
| Launch city | New York City |
| Catalog | NYC Parks open data, OpenStreetMap (ODbL), hand-entered indoor and pay-and-play venues |
| Backend | Supabase: Postgres + PostGIS, Auth, Edge Functions (new project, not Fuit's) |
| Map | Mapbox via `@rnmapbox/maps` |
| Verification | Geofence, App Attest, one-time sessions, mock-location and travel checks, server scoring |
| Analytics | PostHog with no location in events |
| MVP | Check-in, courts map, court pages, ratings, basic ranking, Stadium, streaks and points, friends-only Social, moderation, optional check-in photos, live and typical busyness, Google sign-in beside Apple (founder decision 2026-12-15) |
| Later | Venue responses, other cities, Android |

## 2. Problem

1. Finding a good court is word of mouth: surface condition, nets, lights, and waits are not written down anywhere reliable.
2. Busyness is the question every player asks and nobody can answer before leaving home.
3. Players have no record of where they have played, and no fun way to explore new courts.

## 3. Who it is for

| Segment | Need |
| --- | --- |
| NYC recreational players (launch) | Where to play tonight, how busy, is it any good |
| Travelers who pack a racket | A court near the hotel that is worth it |
| Club and league players | A record and friendly rivalry on courts played |

## 4. Goals and success metrics (first 30 days)

| Metric | Target |
| --- | --- |
| First check-in within 7 days of install | 40% |
| Ratings per verified check-in | 0.5 |
| D7 retention | 25% |
| False rejects in field test | under 5% |
| Location leaks, unmoderated public content | zero |

Non-goals: booking courts, coaching marketplaces, match-making with strangers, selling data.

## 5. Features

| Feature | Status | Spec |
| --- | --- | --- |
| Courts map and court pages | Built (fork) | `docs/specs/courts-catalog.md` |
| Check-in and stamp | Built (fork) | `docs/specs/checkin.md` |
| Streaks and points | Built (fork) | `docs/specs/checkin.md` section 5 |
| Stadium | Built (fork) | `docs/specs/app-structure.md` |
| Social, moderation, age gate | Built (fork) | `docs/specs/social-safety.md` |
| Ratings | Next | `docs/specs/ratings.md` |
| Ranking | Next | `docs/specs/ranking.md` |
| Busyness (live reports and typical) | Launch; data model needs founder approval | `docs/specs/busyness.md` |
| Court photos (court and "me at the court") | Launch; data model needs founder approval | `docs/specs/photos.md`. Optional, never required for a check-in; moderation first |
| Google sign-in | Built; provider off until the Google Cloud client exists | `docs/specs/google-sign-in.md` |

## 6. Rules

The five court rules and the location defaults in `AGENTS.md` are product requirements. Ratings are opinions with counts and recency; businesses respond, never remove.

## 7. Analytics

Every event and property, and the launch dashboard (installs, activation, week 1 and 4 retention, invite loop, hits, saves, stamp shares, zero-result searches, filters, ratings, rank comparisons, guides), are in `docs/analytics.md`. No coordinates ever; no court, venue, check-in, hit or invite id on any event; check-in, save, hit and rating events carry no court. The scrubber drops any location-like key. Opt-out in Account.

## 8. Build plan (dated)

### Milestones

| Date | Milestone | Gate |
| --- | --- | --- |
| Dec 14 | Fork merged: schema, functions, app shell, CI | CI green |
| Dec 17 | New Supabase, Expo, Mapbox, PostHog projects; DB deployed; first seed run | Courts load in staging |
| Dec 20 | Seeded NYC courts on Salar's iPhone, including 30+ indoor and year-round venues | Map shows real courts |
| Dec 24 | Ratings v1; offline check-in queue | Rating from a verified check-in works end to end |
| Dec 27 | TestFlight (internal plus NYC field testers); privacy and support pages live | 5-site field test starts |
| Dec 31 | Basic ranking; field-test thresholds tuned | False rejects under 5% |
| Jan 3 | Feature freeze, ship review, App Store submission | Ship review verdict "ship" |
| Jan 10 | iOS launch | Live in the App Store |

### Week one (Dec 14 to Dec 20): agent tasks

| # | Task | Owner | Inputs | Output and test | Depends on | Parallel |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Create projects and secrets (`docs/setup.md` batches 1 and 2) | Salar | setup.md | Keys in EAS and Actions | none | yes |
| 2 | Run the seed workflow; update `seed/test/fixtures/nycparks.json` from the raw artifact; fix the mapper if needed | court-data-researcher, backend-engineer | Actions artifact | Mapper tests on the real shape | 1 | after 1 |
| 3 | Hand list of NYC indoor and year-round courts plus `manual-courts.json` loader | court-data-researcher, backend-engineer | operator sites | 30+ rows with sources; loader tests | none | yes |
| 4 | Ratings migration, `rate_court`, summary view, SQL tests | backend-engineer | ratings spec, founder sign-off | db job green | founder decision 1 | yes |
| 5 | Rating sheet and court page meters | mobile-engineer, ux-designer | ratings spec | Jest tests | 4 for wiring | yes (UI first) |
| 6 | Mute a court from the court page | mobile-engineer | `muteCourt` | Jest test | none | yes |
| 7 | Offline check-in queue (24 h, pending at best) | mobile-engineer | checkin spec section 7 | Jest tests | none | yes |
| 8 | Privacy and support pages | copywriter, privacy-counsel | web-pages spec | Pages drafted | domain decision | yes |
| 9 | Brand pass: icon, splash, wordmark sketch | brand-designer | brand direction | Assets in `app/assets` | none | yes |
| 10 | Preview build on Salar's iPhone | release-engineer | 1 | Installed build | 1, 2 | no |

### Top five risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | January is off-season: NYC Parks outdoor courts are closed until April | Seed indoor, bubble, and pay-and-play venues; lead the launch story with them; recruit indoor-court testers so ratings exist on day one |
| 2 | Schedule: 27 days including holidays and App Review, now with photos, busyness and Google sign-in kept (2026-12-15) | Freeze Jan 3; plan and critical path in `docs/specs/photos.md` section 14; if behind, cut ranking polish, then the public photo gallery (photos stay private and friends-only), never photo moderation |
| 3 | Catalog quality (unconfirmed Parks schema, OSM surfaces and access) | First Actions run fixes fixtures; review CSV; unreviewed courts earn no points |
| 4 | Stalking through social or ratings | Delay, day only, mutes, no clubs or schools, 18+, blocks; threat model tests |
| 5 | Review bombing and spoofing | Verified check-in gate, limits, App Attest, server scoring, review queue |

## 9. Founder decisions needed this week

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Approve the data model: courts as sites, check-ins without photos, points rules, ratings table (`docs/specs/ratings.md`) | Approve as written |
| 2 | Bundle id `app.paume.mobile` | Approve (permanent once live) |
| 3 | Domain and support email | Decided 2026-12-15: `playpaume.com` (Porkbun), `hello@playpaume.com` on Google Workspace (paume.app was taken) |
| 4 | Members-only clubs on the map | Show as "Members and guests", never in friends activity, no points unless checked in as a member or guest |
| 5 | Har-Tru and OSM `clay`: record US bare `clay` as green clay | Approve; courts-lead reviews exceptions |
| 6 | Launch season policy: NYC Parks season stored Apr 7 to Nov 18 | Approve; yearly update task |

## 10. After launch

Venue accounts with public replies, other cities (the seed bbox is a parameter), Android with a Play closed test, linking Apple and Google sign-in on one account, photo hash matching. Live busyness, court photos and Google sign-in moved to launch on 2026-12-15.
