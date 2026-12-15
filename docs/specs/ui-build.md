# UI build on the chosen direction

Status: v1 2026-12-15. Founder picked direction A Chalk in light mode with D Night session as dark mode. Update 2026-12-15 (founder decision): the app always opens light; Dark is no longer automatic but one of four themes the player picks in settings (Clay default, Grass, Hard court, Dark). See `docs/decisions.md`. Mockups: [Paume design directions](https://claude.ai/artifact/7ErBmQJ54xRvcd5eF3DRtT). Owner: design-lead (look), mobile-engineer (build).

## 1. Goal

Turn the six mockup screens (map, court page, check-in result, rating, pairwise ranking, Stadium) into the Expo app, in tasks small enough for one agent each, landing on the schedule: map on phone Dec 20, TestFlight Dec 27, ratings and ranking Dec 31, submit Jan 3.

## 2. Screens to routes

| Mockup | Route | Exists today | Change |
| --- | --- | --- | --- |
| Map | `(tabs)/index` | yes, map plus list | Search field, surface and "Free now" filters, court glyph markers, selected-court sheet with score, busyness and two actions |
| Court page | `court/[id]` | facts only | Court drawing, players' score with count and recency, busy now plus typical day, meters with counts, sticky Check in |
| Check-in result | `checkin` (modal) | stamp and result | Verified line, points, week marks, "how many courts were free?" quick report, Rate this court |
| Rating | `rate/[checkinId]` (new modal) | no | Wait choice, five meters, amenities, all optional |
| Pairwise ranking | `rank/[courtId]` (new modal) | no | Progress, two court cards, too close to call, skip, list so far |
| Stadium | `(tabs)/profile` | partial | Title, three figures, surfaces played, top courts, cities |

Tab bar stays native (`NativeTabs`, system look on iOS); only the tint follows the theme. Tabs, approved by the founder 2026-12-15: Map (the index route, so the app opens on it), Ranked, Check in, Friends, Stadium. Home's content moved to the map, Friends and Stadium.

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
