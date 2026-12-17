# Working on Paume

Read `README.md` for layout and `docs/decisions.md` before changing architecture. App-specific Expo guidance is in `app/AGENTS.md`. The agent team and house standards are in `.claude/` (see `docs/team.md`).

## Rules for every change

1. Keep tasks small and testable. Every change ships with tests and passes CI (`app`, `seed`, `db`, `functions`, `agents`).
2. Add a `docs/decisions.md` entry for any architectural choice: decision, alternatives, why, reversibility.
3. Ask the founder before changing: auth, anything that stores or transmits user location, the data model for check-ins, ratings, or users, third-party services that cost money or lock us in, bundle identifiers.
4. Never commit secrets. `EXPO_PUBLIC_*` values ship inside the app, so only RLS-protected public keys go there. The Supabase service role key lives only in GitHub Actions secrets. Never reuse Fuit's projects or keys.
5. No em dashes in code, docs, or copy.

## Court rules (non-negotiable, enforced in code and tests)

1. Never expose private club member data or a player's home courts in real time. Social is friends-only and delayed: `friends_activity` releases a check-in at New York midnight two days later (and at least 24 hours after), court and day only, and never shows members clubs, schools, muted courts, or hidden check-ins.
2. Ratings are opinions with counts and recency, never stated as fact. Businesses can respond but not remove ratings.
3. Anti-gaming: no ratings without a verified check-in; rate limits; review-bomb detection. Scores are computed server side.
4. Respect venue rules: no points at private, closed, or out-of-season courts (`court_scores_points`). Private courts are never readable by clients (RLS), and the app filters again. Courts can opt out (`courts.opted_out`).
5. Moderation, reporting, blocking, and age rules before any public content: a 13+ app, 18+ for public and social features (Friends, hits, tips, photos). Teens get no analytics and no streak reminders.

## Location privacy defaults

- Foreground ("while using") location only. Background location is blocked in `app.json`.
- Map queries send a coordinate rounded to 3 decimals (about 110 m).
- Precise location is sent only by the check-in flow, kept in `checkin_location` for 30 days, then purged; only court, day and time remain.
- Analytics never carry coordinates, and check-in events never carry the court.

## Data licenses

OpenStreetMap rows keep `source_license = 'ODbL-1.0'` and stay separate from other sources. Show the OSM credit wherever they appear. From Google, only place IDs may be stored.
