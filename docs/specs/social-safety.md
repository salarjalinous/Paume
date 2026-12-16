# Social and safety

Status: v1, 2026-12-14, ported from Fuit's approved Social v1 and adapted for courts. Owner: security-trust-lead.

## Rules

1. Friends only. Follows need approval; a decline is sticky for 30 days; blocks work both ways and end follows.
2. Friends see a check-in released at New York midnight two days after the day played, and at least 24 hours after, showing court and day only. Never a time, never a coordinate.
3. Never shown: members clubs and schools (club membership is member data), courts a player muted ("home courts", `activity_court_mutes`), hidden check-ins, removed check-ins, suspended or blocked accounts. A player mutes or unmutes a court from the check-ins list (Stadium, "Your courts", See all), with a confirmation; every check-in at a muted court reads "Court muted for friends".
4. 18+ only: age band is one-way (Declared Age Range on iOS, birth year fallback); terms version `2026-12-14` accepted before any follow.
5. Usernames and bios pass a text filter; reserved names cover Paume, tours, federations, and NYC Parks.
6. Report any user or check-in; moderators get an in-app inbox and an email; suspension removes Social.
7. Rate limits on find, follow, activity, reports, and username checks.

## Functions (all `security definer`, signed-in user only)

`set_age_band`, `accept_terms`, `find_user`, `request_follow`, `respond_follow`, `end_follow`, `block_user`, `unblock_user`, `my_connections`, `friends_activity`, `report_content`, `report_user`; moderators: `is_moderator`, `mod_reports`, `mod_act`. The tables themselves are closed to clients except own-row access to `activity_court_mutes`.

## Before public ratings ship

Ratings text and business responses are public content: they need the same report, block, filter, and moderation paths, plus review-bomb detection (`docs/specs/ratings.md`).
