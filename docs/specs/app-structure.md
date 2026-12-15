# App structure

Status: v1, 2026-12-14. Ported from Fuit's five-tab shell.

## Tabs

| Tab | Route | What it does |
| --- | --- | --- |
| Home | `(tabs)/index` | Streak, courts near you, friends played, your recent check-ins |
| Explore | `(tabs)/explore` | Map of courts drawn as small courts in their surface color, search, surface, lights and indoor filters, selected-court sheet (Check in here, Court page), list mode, data credit |
| Check in | `(tabs)/checkin` | Courts in range, "I played here" |
| Social | `(tabs)/social` | Friends activity (court and day), find friends, requests; can be hidden by a PostHog flag |
| Profile | `(tabs)/profile` | Stadium: your figures (courts, boroughs, week streak), surfaces played drawn as courts, your top courts from your ranking, your courts by plays, points |

Pushed screens: `court/[id]`, `checkin` (modal), `checkins`, `sign-in`, `choose-username`, `account`, `friends/*`, `moderation`.

## Rules

- Home and the Check in tab never prompt for location on open; only "Use my location" does.
- Explore works signed out and without location (falls back to New York).
- The check-in modal asks for precise location with its own primer.
- Every court row shows a surface marker: a line-drawn court in the surface color.

## Stadium

Built from verified check-ins only: number of courts, boroughs, surface families played (hard, clay, grass, carpet) and the ones still to play, and your courts by how often you play them.

## Next screens

Rating sheet after a check-in, comparison sheet for ranking, busyness on the court page, mute a court from friends activity (the function exists in `lib/social/api.ts`).
