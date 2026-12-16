# Winter guides

Status: v1, 2026-12-16. Owner: growth-lead (story and copy), mobile-engineer (build). Decision: `docs/decisions.md`, "Winter guides built from the live catalog".

## Why

January is off-season: NYC Parks outdoor courts are closed until April 7, so the courts people can play are bubbles, indoor clubs and pay-and-play venues. New players ask the same few questions: where are the bubbles, what is the cheapest indoor hour, where can I play after work, where is the clay. A guide answers each one from the catalog, so it is right the day it opens and every day after. Nothing is hand-typed: when the seed or a curator changes a court, its season or its prices, the guides change with it.

## Where

- Home: a "Winter guides" section right under "Play this week" (after the small Check in entry), with the four guides as rows and See all.
- Map tab, list mode: a "Winter guides" link at the top of the list (not while searching).
- `guides/index`: the four guides, each with a live line ("4 bubbles open or opening soon").
- `guides/[id]`: one guide. Ids: `bubbles`, `cheapest-indoor`, `lights`, `clay`. Unknown ids say "This guide is not available."

## Data

One read per 15 minutes per session (`hooks/use-guides.ts`): `courts` with `court_prices` and `venues(name)` embedded, filtered to rows that are indoor, lit, or clay (`lib/guides/api.ts`). Every column read is already granted to `anon` and `authenticated`; the courts RLS policy returns public rows only (never private, opted-out, removed or rejected), `court_prices` repeats it, and the app drops private rows again (Rule 1). No location column is read: guides never measure distance, so nothing about the player is sent. No new table or function. Without a backend the sample catalog stands in, labeled as examples.

Guides are built on render (`lib/guides/guides.ts`), so "open now" means now in New York, whatever the phone's zone. One entry per venue, named by the venue, linking to the row that qualified.

| Guide | Lists | Open line | Price |
| --- | --- | --- | --- |
| Bubbles open this winter, by borough | Bubbles (indoor rows with a season), not closed, in season today or opening within 45 days. Grouped Manhattan, Brooklyn, Queens, The Bronx, Staten Island, then others | "Open today, season ends Apr 15" or "Opens for the winter Jan 5" | Cheapest way in (`cheapestPriceLine`) |
| The cheapest indoor hour | Indoor rows (bubbles too), not closed and in season, with a published hourly court-time or permit price open to anyone (member, senior, junior, student and guest rates left out). Lowest first, 10 venues | Catalog open line | "$40 an hour, off-peak", plus the date prices were last checked under the list |
| Courts with lights | Outdoor rows with lights and every indoor row, open and in season. A row that lists its hours must be open this minute | "Open now, until 11:00 pm" from hours, else the catalog line | Cheapest way in |
| Clay in New York | Every red or green clay row: open first, then closed for the season | "Closed for the season, reopens Apr 7" | Cheapest way in |

When a section is empty it says why from the data, for example "No outdoor court with lights is open now. 42 outdoor places with lights are closed for the season, the first reopening Apr 7." OpenStreetMap rows carry the ODbL credit under the list.

## Copy

Intros are in the house voice (copywriter rules): plain, warm, exact, no hype words, no em dashes, no periods in titles. Prices are facts with their source and date; no guide calls a court good or bad. Tests check every guide's copy for dashes, title periods and hype words.

## Analytics

`guide_opened` with the guide id only (`docs/analytics.md`). Rows in a guide are court page links; the court page's own `court_opened` carries the court type, never the court.

## Tests

`lib/__tests__/guides.test.ts` (selectors: bubble season and the 45-day window, cheapest hour with restricted rates, lights with listed hours and past-midnight intervals, clay, empty lines, copy, the catalog read and its filter), `src/__tests__/screens.test.tsx` "winter guides" (Home section under Play this week, a guide opening with its intro and courts and linking to the court page, the map list link, an unknown guide).

## Editorial guides

Where the catalog cannot answer a question, a guide is written text instead of a list: `lib/guides/permits.ts` holds "How NYC permits work" (id `permits`). `guides/[id]` renders an editorial guide's sections (prices in unframed panel rows), a link to the permit wallet, and, under a chalk line, "Checked <date> on the NYC Parks pages below" with each source as a link. Every fact is read on nycgovparks.org and dated (`docs/specs/seasons-permits.md`). It is listed on `guides/index` under the winter guides, beside the season calendar; Home's winter guides section is unchanged.
