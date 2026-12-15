# App structure

Status: v2, 2026-12-15. Tabs renamed and reordered with the founder's OK (Map, Ranked, Check in, Friends, Stadium); Home retired, its parts live on the map, Friends and Stadium.

## Tabs

| Tab | Route | What it does |
| --- | --- | --- |
| Map | `(tabs)/index` | The app opens here. Map of courts drawn as small courts in their surface color, search, surface, lights and indoor filters, selected-court sheet (Check in here, Court page), list mode, data credit |
| Ranked | `(tabs)/ranked` | Your ranked list, best first, and players' top courts (score with 10 players or more, always beside the count) |
| Check in | `(tabs)/checkin` | Courts in range, "I played here" |
| Friends | `(tabs)/social` | Friends activity (court and day), find friends, requests; can be hidden by a PostHog flag |
| Stadium | `(tabs)/profile` | your figures (courts, boroughs, week streak), surfaces played drawn as courts, your top courts from your ranking, your courts by plays, points |

Pushed screens: `court/[id]`, `checkin` (modal), `checkins`, `sign-in`, `choose-username`, `account`, `friends/*`, `moderation`.

## Rules

- The Check in tab never prompts for location on open.
- The map works signed out and without location (falls back to New York).
- The check-in modal asks for precise location with its own primer.
- Every court row shows a surface marker: a line-drawn court in the surface color.

## Stadium

Built from verified check-ins only: number of courts, boroughs, surface families played (hard, clay, grass, carpet) and the ones still to play, and your courts by how often you play them.

## Next screens

Rating sheet after a check-in, comparison sheet for ranking, busyness on the court page, mute a court from friends activity (the function exists in `lib/social/api.ts`).
