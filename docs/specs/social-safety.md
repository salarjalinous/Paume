# Social and safety

Status: v1.2, 2026-12-16 (friends on courts and the grouped feed). v1.1 2026-12-16 (invite links added, founder decision 2026-12-16). v1 2026-12-14, ported from Fuit's approved Social v1 and adapted for courts. Owner: security-trust-lead.

## Rules

1. Friends only. Follows need approval; a decline is sticky for 30 days; blocks work both ways and end follows.
2. Friends see a check-in released at New York midnight two days after the day played, and at least 24 hours after, showing court and day only. Never a time, never a coordinate.
3. Never shown: members clubs and schools (club membership is member data), courts a player muted ("home courts", `activity_court_mutes`; muting any row of a venue mutes the whole venue), hidden check-ins, removed check-ins, suspended or blocked accounts. A player mutes or unmutes a court from the check-ins list (Stadium, "Your courts", See all), with a confirmation; every check-in at a muted court reads "Court muted for friends".
4. 18+ only: age band is one-way (Declared Age Range on iOS, birth year fallback); terms version `2026-12-14` accepted before any follow.
5. Usernames and bios pass a text filter; reserved names cover Paume, tours, federations, and NYC Parks.
6. Report any user or check-in; moderators get an in-app inbox and an email; suspension removes Social.
7. Rate limits on find, follow, activity, the feed, court friends, reports, username checks, invite links and invite rotation.

## Invite links

1. Each player has one invite code: 12 random characters (lowercase, no 0, 1, i, l or o) in `friend_invites`, made on first use. It says nothing about the player. The link is `https://playpaume.com/u/<code>`, shared from the share sheet (Friends tab, the requests screen, Stadium: "Invite a friend") or shown full screen as a QR code for someone standing nearby.
2. "Make a new link" rotates the code; the old link and QR code stop working at once. Requests already sent stay.
3. Opening a link: signed out, the invite screen says what Paume is and "Sign in to add your friend"; the code rides through sign-in and username setup (`next=invite`) and comes back. Then the Social gate (username, 18+, terms) as for any follow. Then the screen names the inviter and says, before the tap, that the inviter can follow back without another request and what friends see (court and day, two days later). One tap ("Add <name>") sends a follow request marked `invite_link`. Nothing is sent by opening alone.
4. The inviter sees it under Requests as "Opened your invite link", with "Approve and follow back": one tap approves the request and follows back, accepted at once because the invitee agreed on the invite screen. Plain requests by username keep Approve and Decline, and their follow back still needs approval.
5. Every rule above still holds: approval-only follows (the inviter approves), sticky declines (an invite does not reopen a decline under 30 days), blocks both ways (a blocked person's code answers nothing), 18+ and terms on both sides, suspension, delayed court-and-day activity, muted courts and hidden check-ins.
6. Unknown, rotated, own, blocked and ineligible codes all answer the same way: nothing. Lookups and redemptions share a cap (30 an hour, 100 a day); rotations 10 an hour, 30 a day.
7. Without the app, the link opens a static page on playpaume.com that says what Paume is and how to get it, the same page for every code.

## Friends on courts

Every read below goes through `checkin_visible_to_friend`, the same predicate as `friends_activity` and photos, so the rules above hold everywhere at once.

1. Court page, "Friends who played here" (`court_friends`): friends whose released check-ins include this court or another row of its venue, latest released day first, with how many days they played there. At most 5 names, then "and N more". Members clubs, schools and courts that are not public show nothing. Nothing shows when no friend played there.
2. Court page, "Friends rank it": only a number, "4 friends have it in their top 10", never names, lists or positions, and only once at least 3 friends do. A friend counts only once one of their check-ins at that court is released to the viewer, so a fresh ranking cannot reveal where they played today.
3. Friends tab feed (`friends_feed`): one line per friend and day, "ben played McCarren Park and Central Park, Dec 12" (a venue once, by its name), each court a link, the last 30 days, 20 at a time with "Show earlier". With nothing to show, the empty state links to the invite screen. Report and block stay on every line (one check-in that day reports it, several report the person).
4. Home keeps its short list from `friends_activity`.

## Functions (all `security definer`, signed-in user only)

`set_age_band`, `accept_terms`, `find_user`, `request_follow`, `respond_follow`, `end_follow`, `block_user`, `unblock_user`, `my_connections` (with `via`), `friends_activity`, `friends_feed`, `court_friends`, `report_content`, `report_user`, `my_invite_code`, `rotate_invite_code`, `invite_preview`, `redeem_invite`; moderators: `is_moderator`, `mod_reports`, `mod_act`. The tables themselves are closed to clients except own-row access to `activity_court_mutes` and own-row read of `friend_invites`.

## Before public ratings ship

Ratings text and business responses are public content: they need the same report, block, filter, and moderation paths, plus review-bomb detection (`docs/specs/ratings.md`).
