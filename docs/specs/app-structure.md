# App structure

Status: v3, 2026-12-15. Tabs renamed and reordered with the founder's OK (Map, Ranked, Check in, Friends, Stadium). Update, pending founder confirmation: Home replaces Check in as the first tab (Home, Map, Ranked, Friends, Stadium) and the app opens on it; see `docs/decisions.md` and `docs/specs/ui-build.md` section 2a.

## Tabs

| Tab | Route | What it does |
| --- | --- | --- |
| Home | `(tabs)/home` | The app opens here (`+native-intent.tsx`). Check in button with the court in range, the nearest open courts with facts, condition, ratings with counts and typical busyness, briefs (weather by borough, sunset, season, streak), friends' activity and your last stamp |
| Map | `(tabs)/index` | Map of courts drawn as small courts in their surface color, search by court, park, neighborhood or borough (typos allowed), filters (open today, indoor, surfaces, lights, public, pay to play, clubs) answered by the server across 10 km with the nearest match named when none is near, list rows with an open line and a source label, selected-court sheet (Check in here, Court page), list mode, data credit |
| Ranked | `(tabs)/ranked` | Your ranked list, best first, and players' top courts (score with 10 players or more, always beside the count) |
| Friends | `(tabs)/social` | Friends activity (court and day), find friends, requests; can be hidden by a PostHog flag |
| Stadium | `(tabs)/profile` | your figures (courts, boroughs, week streak), surfaces played drawn as courts, your top courts from your ranking, your courts by plays, points |

Pushed screens: `court/[id]`, `checkin` (modal), `checkins`, `sign-in`, `choose-username`, `account`, `friends/*`, `moderation`.

## Rules

- Home never prompts for location on open; its primer's "Use my location" asks.
- The map works signed out and without location (falls back to New York).
- The check-in modal asks for precise location with its own primer.
- Every court row shows a surface marker: a line-drawn court in the surface color.

## Stadium

Built from verified check-ins only: number of courts, boroughs, surface families played (hard, clay, grass, carpet) and the ones still to play, and your courts by how often you play them.

## Next screens

Rating sheet after a check-in, comparison sheet for ranking, busyness on the court page, mute a court from friends activity (the function exists in `lib/social/api.ts`).
