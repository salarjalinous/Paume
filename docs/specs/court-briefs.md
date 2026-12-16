# Word on the court: weekly court briefs

Founder approved the data model and cadence on 2026-12-15. Full spec with cost tables: https://claude.ai/artifact/Uc65rzTwHHrqe4RHYE78ph

## Goal

Every court page in all five boroughs shows a short brief of what people say about the court online and on Paume, with its sources and the date it was researched. The run covers every court players can see (156 on 2026-12-15; the catalog's other rows are merged duplicates or hidden OSM sites, which get briefs once approved). The 10-court trial cost $0.026 a court, so the approved cadence costs well under the $38 a month estimated for 840 courts.

## Sources

- Allowed: NYC Parks pages and notices, venue and operator sites, news and local blogs, Reddit and tennis forums (summarized and linked, never copied, no usernames; Reddit pages show in search results and may be linked, but `web_fetch` blocks reddit.com, so briefs work from snippets), Paume rating and check-in counts.
- Never: Google (reviews, Maps), Yelp, Tripadvisor, Bounce. Blocked in the search and fetch tools, rejected by the run's checks, and by a check constraint on `court_briefs.sources`.
- Google's own review summary may later be shown live through `court-google`, never stored.

## Data model

Migration `20261222000000_court_briefs.sql`.

- `court_briefs`: one row per court per research date (New York), states `published`, `thin` ("Not much chatter yet"), `held` (never shown). Summary at most 500 characters; up to 8 https sources of kind `parks`, `venue`, `news`, `forum`, `paume`. Clients read non-held rows of courts they can read (RLS repeats the courts filter). Service role writes. Each court's newest brief is kept; older rows go after 12 weeks.
- `brief_runs`: counts, billed searches, tokens, cost, catalog leads. Service role only.
- Reports: `report_content('brief', id, reason)`; reason `inaccurate` is new. Privacy, harassment or hate holds the brief at once; otherwise 2 different reporters hold it. Venues can report, never delete (Rule 2).

## The run

`seed/src/briefs/run.ts`, scheduled by `.github/workflows/court-briefs.yml` every Monday 08:00 UTC.

1. Plan (`plan.ts`): courts with no brief first; then active courts (curated venue, last brief with 2 or more sources, or a verified check-in in 30 days); then the quiet group due this week (4 fixed groups by id, at least 21 days apart). Backfill does every visible court not done today.
2. Research (`research.ts`): Claude Haiku 5.5, web search (3 max) and fetch (3 max), results returned directly, answer through the strict `submit_brief` tool.
3. Check (`checks.ts`): every link was returned by that answer's own search or fetch; https; not blocked; summary short with no emails, phone numbers, usernames or handles; no person named (a capitalized first and last name pair that is not part of the court, venue, operator or address, and not a place or common word); nothing about getting in when closed (Rule 4). The prompt also forbids repeating claims that a business, its staff or any person committed a crime, fraud, discrimination, or a safety or health violation, or is closing or in financial trouble, unless an NYC Parks or other government page states it. Any failure saves `held` with only the reasons. Fewer than 2 sources and fewer than 3 Paume ratings is `thin`.
4. Write and record cost (`cost.ts`). The run stops when the month's cost would pass `BRIEF_MONTHLY_CAP_USD` (default $60, repo variable).

## Court page

`app/src/components/court/court-brief.tsx`, under Paume's ratings and above Google Maps. Summary, "Summarized by AI from N sources, researched Dec 15. May be wrong or out of date.", a Sources list linking out, "Not much chatter yet." for thin briefs, and "Report this brief". Never on the map.

## Acceptance

- Every visible court has a brief after the first backfill.
- No stored brief links to Google, Yelp or Tripadvisor, and every link was returned by the run's own search or fetch.
- Anon reads published and thin briefs of public courts only (`supabase/tests/court_briefs_test.sql`).
- Monthly cost stays under the cap, visible in `brief_runs`.
