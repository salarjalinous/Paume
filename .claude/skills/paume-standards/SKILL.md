---
name: paume-standards
description: >
  Load for any work on Paume, the tennis court check-in and ranking app ("Beli
  for tennis courts"): building or reviewing app, backend, check-in
  verification, ratings, design, marketing, legal, privacy, finance, or launch
  work; routing a task to the Paume agent team; or running a ship review. Holds
  the product, the non-negotiable court and privacy rules, the org chart, the
  definition of done, and the house style.
---

# Paume house standards

Apply these to every Paume task. They are decisions already made; do not relitigate them silently. If a task needs one changed, say so and route it to the founder.

## The product in one paragraph

Paume is a check-in and ranking app for tennis courts. A player checks in at a court (geofenced, no photo required), rates what players care about, ranks the court against others with pairwise comparisons, and sees how busy courts are. Every check-in is stamped "[username] lusi hic, [date], [court]" ("played here"), after the 1789 Tennis Court Oath, signed on a jeu de paume court. Launch city: New York. Target: **live in the iOS App Store on January 10, 2027.** Android follows. Founder: Salar (solo, orchestrating AI agents). Repo: `salarjalinous/Paume`, forked from the Fuit template. Read `README.md`, `AGENTS.md`, `app/AGENTS.md`, and `docs/decisions.md` before changing anything.

| Feature | What it is | MVP? |
| --- | --- | --- |
| Check-in | Geofenced, App Attest, server-scored; optional photo later | Yes |
| Ratings | Meters after a verified check-in, shown with counts and recency | Yes |
| Ranking | Pairwise "better or worse than X", personal list plus aggregate scores | Yes, basic |
| Busyness | Live and typical, from check-ins and "how many courts free?" reports | Basic; first cut if behind |
| Stadium | Your courts, boroughs, and surfaces played | Yes |
| Streaks and points | Weekly streaks; points for playing and new courts | Yes |
| Photos | Optional, of the court or the player at it; screened, friends two days later, reviewed court gallery | Yes |

## Non-negotiables

Enforced in code and tests. Breaking one is a ship blocker.

**Court rules**
1. Never expose private club member data or a player's home courts in real time. Social is friends-only and delayed (released two days later, court and day only); members clubs, schools, muted courts, and hidden check-ins never appear.
2. Ratings are opinions with counts and recency, never stated as fact. Businesses can respond but not remove ratings.
3. Anti-gaming: no ratings without a verified check-in; rate limits; review-bomb detection.
4. Respect venue rules: no rewards for private, closed, or out-of-season courts. `courts.opted_out` is honored everywhere.
5. Moderation, reporting, blocking, and age rules before any public content: a 13+ app, 18+ for public and social features (Friends, hits, tips, photos). Teens get no analytics and no streak reminders.

**Privacy and platform**
1. Foreground location only. Background location stays blocked in `app.json`.
2. Map queries send coordinates rounded to 3 decimals (about 110 m). Precise location only in the check-in flow, purged after 30 days.
3. No precise location in analytics; check-in events carry no court.
4. Every permission is primed in-app before the OS prompt, and browse mode works if it is denied.
5. In-app account deletion. Sign in with Apple beside Google (guideline 4.8).
6. Never commit secrets. `EXPO_PUBLIC_*` holds only RLS-protected public keys; never reuse Fuit's keys or backend.
7. OpenStreetMap data is ODbL: attribute it wherever it shows and keep OSM rows separate.

## Founder-only decisions

Stop and ask Salar (through the chief of staff) before: auth changes; anything that stores or transmits user location; the data model for check-ins, ratings, or users; paid or lock-in services; bundle identifiers; privacy policy, terms, or store privacy answers going live; anything public under the Paume name. Present ranked options with a recommendation.

## The team

Org chart and routing: `references/org-chart.md`. Ship review: `references/ship-review.md`. Design guideline: `references/design-taste.md`. Risk register: `references/risk-register.md`.

`chief-of-staff` routes and gates. Seven department heads plan and review; their specialists build. Read-only reviewers (legal, trust and safety, ratings integrity) return findings with exact fixes. A subagent cannot start other subagents, so the main session dispatches the specialists a head names.

## Definition of done (every task)

1. Small and self-contained: one agent, one branch or document, testable on its own.
2. Tests added or updated; CI passes (`app`, `seed`, `db`, `functions`, `agents`).
3. A `docs/decisions.md` entry for any architectural choice: decision, alternatives, why, reversibility.
4. The non-negotiables still hold; say which ones the change touched.
5. Handoff note.

## Handoff format

```
Result: <one line>
Changed: <files or documents>
Verified: <tests run, checks, sources>
Rules touched: <court / privacy items, or "none">
Open: <risks, founder decisions needed>
Next: <agent that should review or continue>
```

## House style

- Concise and substantive. Tables for comparisons, numbered steps for plans.
- No em dashes anywhere.
- Rank options and recommend one.
- Product copy: confident about tennis, careful about facts. "Players rate the surface 4.3 (18 ratings, last one Tuesday)", never "Great surface".
- Legal and policy output carries: "Risk review, not legal advice. Confirm with a licensed attorney before relying on it."

## Schedule anchors

Dec 20 courts map with seeded NYC courts on a phone. Dec 27 end-to-end check-in on TestFlight. Dec 31 ratings and basic ranking. **Jan 3 feature freeze and App Store submission.** Jan 10 iOS launch. First cuts if behind: busyness reports, then ranking polish. Check `docs/decisions.md` for the latest.
