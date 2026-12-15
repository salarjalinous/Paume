# Ranking

Status: data model approved by the founder 2026-12-15; built in `supabase/migrations/20261215010000_ranking.sql`. Owner: courts-lead (design), backend-engineer (build). Target: basic version Dec 31.

## 1. Goal

Like Beli: after a verified check-in at a court new to you, answer "better or worse than X?" a few times and the court slots into your personal ranked list. Aggregate court scores come from everyone's lists.

## 2. Personal list

Binary insertion: compare the new court with the middle of your list, then halve, at most `ceil(log2(n + 1))` questions (3 questions place a court among 7). Players can skip; a skipped court sits unranked. Ties are allowed ("about the same").

Data: `court_rankings (user_id, court_id, position, updated_at)` plus `ranking_comparisons (user_id, winner_court_id, loser_court_id, created_at)`. Only courts with a verified check-in can be ranked (Rule 3).

## 3. Aggregate score

Bradley-Terry over all comparisons in the last 12 months, recomputed nightly, shown as a 0 to 10 score only with at least 10 players. Always beside "from N players". Ranked lists by borough and surface. Members clubs appear only if the founder decides they belong on the map.

## 4. Tasks

1. Insertion logic as a pure function with tests (mobile-engineer).
2. Tables, write function, nightly job (backend-engineer).
3. Comparison sheet UI (ux-designer, mobile-engineer).
