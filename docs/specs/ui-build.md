# UI build on the chosen direction

Status: v1 2026-12-15. Founder picked direction A Chalk in light mode with D Night session as dark mode. Update 2026-12-15 (founder decision): the app always opens light; Dark is no longer automatic but one of four themes the player picks in settings (Clay default, Grass, Hard court, Dark). See `docs/decisions.md`. Mockups: [Paume design directions](https://claude.ai/artifact/7ErBmQJ54xRvcd5eF3DRtT). Owner: design-lead (look), mobile-engineer (build).

## 1. Goal

Turn the six mockup screens (map, court page, check-in result, rating, pairwise ranking, Stadium) into the Expo app, in tasks small enough for one agent each, landing on the schedule: map on phone Dec 20, TestFlight Dec 27, ratings and ranking Dec 31, submit Jan 3.

## 2. Screens to routes

| Mockup | Route | Exists today | Change |
| --- | --- | --- | --- |
| Map | `(tabs)/index` | yes, map plus list | Search field, surface and "Free now" filters, court glyph markers, selected-court sheet with score, busyness and two actions |
| Court page | `court/[id]` | facts only | Court drawing, Save (Want to play, Favorite), players' score with count and recency, busy now plus typical day, meters with counts, From players here (nets and clay today, tips; `court-reports.md`), what players paid at pay and play venues, Report a problem to NYC 311 on Parks courts, sticky Check in |
| Check-in result | `checkin` (modal) | stamp and result | Verified line, points, week marks, "how many courts were free?" quick report, Rate this court |
| Rating | `rate/[checkinId]` (new modal) | no | Wait choice, five meters, amenities, all optional |
| Pairwise ranking | `rank/[courtId]` (new modal) | no | Progress, two court cards, too close to call, skip, list so far |
| Stadium | `(tabs)/profile` | partial | Title, three figures, Next up before the first check-in, surfaces played, NYC goals (docs/specs/app-structure.md, Goals), top courts, cities, logged courts with "Courts played: N checked in, M logged" and "Add a court you've played" (docs/specs/logged-sessions.md), Want to play and Favorites (docs/specs/saved-courts.md) |

Tab bar stays native (`NativeTabs`, system look on iOS); only the tint follows the theme. Tabs, approved by the founder 2026-12-15: Map (the index route, so the app opens on it), Ranked, Check in, Friends, Stadium. Update 2026-12-15, pending founder confirmation: Home replaces Check in and comes first (Home, Map, Ranked, Friends, Stadium), and the app opens on it (section 2a). The arrangement lives in `TAB_ORDER` in `components/app-tabs.tsx`.

### 2a. Home (`(tabs)/home`, first tab)

The founder asked for a landing page with activity and the closest courts with their ratings and conditions. Since 2026-12-16 it leads with "Play this week" (`docs/decisions.md`, Home leads with Play this week): the blind testers valued "where can I actually play, and what does it cost" most, and in a January launch the NYC Parks outdoor courts are closed until April 7. One column, top to bottom, chalk lines between sections, labels and hairlines, no cards or pills:

| Block | Shows | From |
| --- | --- | --- |
| Title | Today's date ("Tuesday, December 15") | the phone |
| At a court only: Check in | "You're at" and the court's name (display face), the primary Check in button, "No photo needed." Shown when a court is within 150 m of the coarse fix; it names the row a check-in would record (`pickInRange`: the venue, then its row open today) and passes it as the hint | `nearby_courts`, `courtsInRange`, `pickInRange`, `openCheckin` |
| Upcoming (signed in, a hit coming up) | One line: "Upcoming", the time ("Sat, Dec 19, 9:00 to 10:30 am") and the place; opens the hit. Reloads on focus. With it above, Play this week opens with a chalk line | `my_hits`, `nextHit` |
| Play this week | Up to 6 venues (`PLAY_LIMIT`, the brief allows 5 to 8) that are open and in season, one per venue (`collapseByVenue`). Order (`playOrder`): courts anyone can use before members clubs; in the indoor season (NYC Parks outdoor season off in New York time, before Apr 7 or after Nov 18) indoor courts and bubbles before outdoor ones; open before hours not confirmed; then nearest. Closed and out-of-season courts are never listed, only counted: "3 courts within 0.4 mi are closed or out of season, so they are not listed". Per venue: court drawing, name (venue name for a twin), distance, "6 hard courts, indoor" in a heavier line, access in plain words, the price line, the open line ("Open today, year round"; for a twin venue "Outdoor closed until Apr 7, bubble open now"), players' score and surface meter with counts when over the thresholds, typical busyness, and a Book link under the row when the venue has one. Then "See all on the map", which opens the Map tab's list with Open today on (`/?view=list&filter=open`), and the OSM credit when an OSM row is listed. Without location: courts near Central Park, labelled, with a primer and "Use my location"; no distances. Outside New York: "Paume covers New York City for now", the city's courts with no distances, and no Light or Season brief | `nearby_courts` (10 km, point rounded to 3 decimals), `court_venues`, `court_prices` (by court id, one request), `court_summary` or `venue_summary`, `court_busyness` |
| Want to play (signed in) | Up to 3 saved courts that are open and in season this week, newest saved first (`playableSaved`, `lib/home/plans.ts`); a saved Parks court whose bubble is up counts through the bubble, named for the venue; a note when more are open; hidden when none are | `useSavedCourts`, `courts_by_id`, `court_venues` |
| Entries | A chalk line; away from a court, "On court? Check in there. No photo needed." and a Check in text button; then Plan a hit with one line on what it does (`PlanHitEntry`, the planner with a court picker) | `openCheckin`, `planHitHref` |
| Before you play | Weather for the nearest court's borough with a plain wind line ("Wind 14 mph, gusts 25: expect a tough toss outdoors"), hidden without a row or when over 3 hours old; sunset at the nearest court and how many open courts above are indoor or lit; off-season only, when NYC Parks outdoor courts reopen and how many indoor and bubble venues within the loaded radius are open; the weekly streak line (signed in) | `area_weather` by borough name, `sunTimes`, loaded courts, `streakLine` |
| Activity | Signed in: up to 3 friends' check-ins from `friends_activity` (court and day only) and a link to Friends, only when the Friends tab is on and its gate is passed; then your last stamp, linking to your check-ins. Signed out: an invitation to sign in | `friends_activity`, `useMyRecord` |

The price line (`cheapestPriceLine`, `lib/home/prices.ts`) is plain text; only the court page frames prices, with their source and check date. It is the cheapest price any player can pay: the lowest court-time or single-play price per hour or visit ("From $36 an hour" when there are several or a range, "$15 a visit" for one), else "Permit $100 a season", else "Membership from $350 a month", else "Prices not published yet" at a pay-and-play venue. Members, senior, junior, student and member's-guest rates never set it. A free public court shows no price line: its access line already says "Public and free". The Book link (`bookLink`) is the venue's booking page, else the reservation page of its court-time price (NYC Parks online reservations); a members club that sells no court time to non-members gets none on Home.

Nothing on Home depends on other players existing: every venue line comes from the catalog and the venue's own prices, and ratings, busyness and friends' check-ins only add lines when there are any.

Every row is one tappable element with a spoken label; each Book link says which venue ("Book a court at Sutton East"). Tests: `app/src/__tests__/home.test.tsx`, `app/src/__tests__/venues-home.test.tsx`, `app/src/lib/__tests__/home.test.ts`, `app/src/lib/__tests__/play-this-week.test.ts`. Screenshots (fixture data): `design/home/` in the project files.

## 3. Tokens

Extend `constants/theme.ts`, keep the contrast tests in `lib/__tests__/theme.test.ts` green and add the new pairs.

| Token | Light (A Chalk) | Dark (D Night) |
| --- | --- | --- |
| background | #F6F3EC | #0F1A15 |
| backgroundElement | #ECE7DC | #1A2A22 |
| text | #1E2320 | #EEF0E8 |
| textSecondary | #555B55 | #A6B1A5 |
| accent | #A4471F | #D9E14B |
| onAccent | #F6F3EC | #0F1A15 |
| rule | #DCD5C7 | #24372D |
| meterEmpty | #DED7C9 | #26392F |
| radius | 10 | 14 |
| display font | EB Garamond 500 | EB Garamond 500 (dark keeps the brand serif; Schibsted Grotesk only if the founder picks D alone) |

Themes in settings: Clay uses the Light column; Grass and Hard court use the Light column with accent #36622F (6.43:1 on background) and #2F5D8A (6.21:1); Dark uses the Dark column. The phone's appearance setting is ignored.

Surface colors stay as markers (clay, green clay, grass, hard, carpet), with brighter dark-mode variants from the mockup. The Grass and Hard court themes are the one place a surface hue becomes the accent.

## 4. Shared components (no new native dependencies)

Court drawings are built from Views with borders, not SVG, so no new native module and no new dev build is needed.

| Component | File | Props | Test |
| --- | --- | --- | --- |
| CourtGlyph | `components/court/court-glyph.tsx` | surface, size (marker, row, card, hero), orientation, dashed | renders lines in the surface color; dashed for "not yet" |
| ScoreFigure | `components/court/score-figure.tsx` | score, n, lastRatedAt, minN | hides the number below minN; always shows count and recency (Rule 2) |
| MeterBar | `components/ratings/meter-bar.tsx` | value, max, mode (read or input), labels | input mode is a radio group with accessible labels |
| BusyTicks | `components/busyness/busy-ticks.tsx` | free, total | text says "About N of M courts free"; ticks hidden from screen readers |
| BusyHistogram | `components/busyness/busy-histogram.tsx` | hours, now | shows nothing under the k threshold |
| ChoiceRow | `components/ui/choice-row.tsx` | options, value, onChange | flat blocks, radius token, never pill shaped |
| CourtSheet | `components/map/court-sheet.tsx` | court, summary | two actions: Check in here, Court page |

## 5. Tasks

Each task: one branch, one PR, Jest tests, CI green. "Parallel" means it can start now without the others.

| # | Task | Files | Depends on | Parallel |
| --- | --- | --- | --- | --- |
| U1 | Tokens: add onAccent, rule, meterEmpty, radius; Night dark palette; contrast tests | `constants/theme.ts`, theme test | none | yes |
| U2 | Ranking insertion as a pure function (binary insertion, ties, skip). Done in this PR | `lib/ranking/insertion.ts` + test | none | done |
| U3 | Rating meters as data: labels, ends, when each is asked (lighting at night, value if paid), validation. Done in this PR | `lib/ratings/meters.ts` + test | none | done |
| U4 | CourtGlyph | see section 4 | U1 | yes |
| U5 | ScoreFigure, MeterBar, ChoiceRow | see section 4 | U1 | yes |
| U6 | BusyTicks, BusyHistogram with k threshold | see section 4 | U1 | yes |
| U7 | Map screen: filters, glyph markers, CourtSheet | `(tabs)/index`, `components/map/*` | U4, U5, U6 | after U4 to U6 |
| U8 | Court page redesign | `court/[id]` | U4, U5, U6 | after U4 to U6 |
| U9 | Check-in result: quick free-courts report, Rate this court | `components/checkin/result-view.tsx` | U5 | after U5 |
| U10 | Rating modal (UI on local state, wired to `rate_court` once the ratings migration lands) | `rate/[checkinId]` | U3, U5 | after U3, U5 |
| U11 | Ranking modal (UI on local state, wired once ranking tables land) | `rank/[courtId]` | U2, U4 | after U2, U4 |
| U12 | Stadium redesign | `(tabs)/profile` | U4 | after U4 |
| U13 | Tab order change and Ranked tab (done 2026-12-15) | `components/app-tabs.tsx`, `(tabs)/ranked` | founder OK | yes |

Backend tasks already in the PRD (ratings migration, ranking tables, busyness reports) need founder decision 1 (data model) before they start.

## 6. Acceptance

1. Every screen matches the mockup within the platform's native controls, in each of the four themes.
2. Text contrast tests pass for every new token pair.
3. Scores always show "from N players" and recency; no score below the minimum count.
4. No court, coordinate, or rating content in analytics events beyond the existing allowlist.
5. VoiceOver reads each screen in order; every icon-only button has a label.
