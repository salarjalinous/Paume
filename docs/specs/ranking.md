# Ranking

Status: data model approved by the founder 2026-12-15; built in `supabase/migrations/20261215010000_ranking.sql`. Owner: courts-lead (design), backend-engineer (build). Target: basic version Dec 31.

## 1. Goal

Like Beli: after a verified check-in at a court new to you, answer "better or worse than X?" a few times and the court slots into your personal ranked list. Aggregate court scores come from everyone's lists.

## 2. Personal list

Binary insertion: compare the new court with the middle of your list, then halve, at most `ceil(log2(n + 1))` questions (3 questions place a court among 7). Players can skip; a skipped court sits unranked. Ties are allowed ("about the same").

Data: `court_rankings (user_id, court_id, position, updated_at)` plus `ranking_comparisons (user_id, winner_court_id, loser_court_id, created_at)`. Only courts with a verified check-in can be ranked (Rule 3).

Editing (built in `20261228000000_rate_rank_polish.sql`): on Ranked, "Edit your list" moves a court up or down, places it again with head-to-head picks, or takes it off. `move_ranked_court(court, steps)` stores one pick against each court passed (only between public courts with the player's verified check-in); `remove_ranked_court(court)` withdraws every pick the player made about that court. Both keep the list contiguous and share `save_ranking`'s rate limit. Stadium's "Rank later" lists up to three courts with a verified check-in that are not ranked (one per venue), each opening the pairwise flow; "Not now" stops asking on that phone.

Lists stay private to their owner. Friends learn nothing about them: an aggregate count on the court page was built and removed before launch (2026-12-16 appsec review), because a count over the same friends named in "Friends who played here" can be differenced to reveal one friend's list.

## 3. Aggregate score

Bradley-Terry over all comparisons in the last 12 months, recomputed nightly, shown as a 0 to 10 score only with at least 10 players. It is labelled "Players' preference" and always reads "7.1 of 10 from head-to-head picks by N players", with a "How scores work" link (`app/scores.tsx`). On the court page it follows the condition meters. The players' top courts list grays out and labels courts closed or out of season today. Ranked lists by borough and surface. Members clubs appear only if the founder decides they belong on the map.

Thresholds:

| Players | Court page | Citywide list |
| --- | --- | --- |
| Under 10 | "Not enough ratings yet" | No |
| 10 to 24 | Score with "a new score" (`court_summary.score_new`) | No |
| 25 or more | Score | Yes, `top_courts(p_limit)` |

`top_courts` is a security invoker function, so the `court_scores` and `courts` policies still apply (public courts only). Comparisons by a player whose rating at either court is held for review (ratings.md section 4) are left out of the fit until a reviewer decides, so a burst moves neither the meters nor the score.

## 4. Tasks

1. Insertion logic as a pure function with tests (mobile-engineer).
2. Tables, write function, nightly job (backend-engineer).
3. Comparison sheet UI (ux-designer, mobile-engineer).
