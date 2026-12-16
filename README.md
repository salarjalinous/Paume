# Paume

A check-in and ranking app for tennis courts, "Beli for tennis courts." Every check-in is a statement after the 1789 Tennis Court Oath, signed on a jeu de paume court: "[username] lusi hic, [date], [court]" ("played here").

Ship target: January 10, 2027 (iOS). Launch city: New York. Forked from the Fuit template (code copied, nothing shared at runtime).

## Layout

| Path | What it is |
| --- | --- |
| `app/` | Expo (React Native) app, TypeScript, Expo Router. iOS first; Android from the same code later. |
| `supabase/migrations/` | Postgres + PostGIS schema: courts catalog, profiles, check-ins and points, social safety. Applied in filename order. |
| `supabase/tests/` | Plain SQL tests for RLS, grants, check-in rules, social and moderation. |
| `supabase/functions/` | Deno Edge Functions: `checkin-session`, `verify-checkin`, `register-attest`, `report-alert`, `delete-account`, `court-google`, `area-weather`. |
| `seed/` | Courts seed pipeline (Node 22, TypeScript): NYC Parks, curated indoor venues (`seed/data`), and OpenStreetMap. Runs in GitHub Actions. |
| `docs/PRD.md` | Product requirements and the build plan to Jan 10. |
| `docs/decisions.md` | Decision log. Every architectural choice gets an entry. |
| `docs/specs/` | Feature specs: check-in, courts catalog, social safety, app structure, and the next features (ratings, ranking, busyness). |
| `docs/setup.md` | Accounts and keys the founder creates. |
| `docs/privacy/data-map.md` | Every personal data element: where it lives, who reads it, retention, privacy label. |
| `site/` | playpaume.com: privacy, terms, support, guidelines, share link pages (`/u/`, `/c/`) and the universal links file (`.well-known/apple-app-site-association`). Plain HTML, published to GitHub Pages by `.github/workflows/site.yml`, checked by `scripts/check-site.sh`. |
| `.claude/` | The agent team and the `paume-standards` skill (see `docs/team.md`). |

## Quick start

```bash
cd app && npm install && npm test        # unit tests
npx expo start                           # needs a development build on a device (see docs/setup.md)
```

Without Supabase or Mapbox keys the app runs on a small bundled sample of NYC courts and shows a list instead of the map.

## Checks

| Check | Command |
| --- | --- |
| App lint, types, tests | `cd app && npm run lint && npm run typecheck && npm test` |
| Seed types, tests | `cd seed && npm run typecheck && npm test` |
| Database | `DATABASE_URL=... scripts/test-db.sh` (empty Postgres 16 + PostGIS) |
| Edge Functions | `cd supabase/functions && deno fmt --check && deno lint && deno check */index.ts && deno test` |
| Agent team | `node scripts/check-agents.mjs && node --test scripts/check-agents.test.mjs` |

CI runs all five on every pull request.

## Data credits

Court locations come from NYC Parks open data and from OpenStreetMap, © OpenStreetMap contributors, available under the Open Database License (ODbL). The app shows this credit wherever OSM-derived courts appear.
