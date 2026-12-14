# Threat model: location, social, and ratings

Status: v1, 2026-12-14, adapted from Fuit's S9 review. Owner: security-trust-lead.

## Assets and actors

| Asset | Why it matters |
| --- | --- |
| Where a player is now, and where they usually play | Stalking; home courts are near home |
| Club membership | Private member data (Rule 1) |
| Ratings integrity | Venues, rivals, and bots |
| Points and streaks | Spoofing to farm |
| Accounts | Takeover, impersonation |

Actors: stalkers and ex-partners, review bombers, competing venues, spoofers, scrapers.

## Threats ranked (likelihood x impact)

| # | Threat | L x I | Mitigation in this repo |
| --- | --- | --- | --- |
| 1 | Friend infers where you are now | M x H | Two-day release, day only, no times; hide any check-in |
| 2 | Friend learns your home court | M x H | Muted courts never show; clubs and schools never show |
| 3 | Stranger finds you | M x H | Exact-username search only, rate limited; follows need approval; blocks both ways |
| 4 | Precise location leak | L x H | Fixes only in `checkin_location`, service role only, purged at 30 days; map queries coarsened |
| 5 | Spoofed check-ins farm points | H x M | Mock flag, App Attest, sessions, impossible travel, hourly caps, server scoring |
| 6 | Review bombing | M x M | Verified check-in gate and limits (ratings spec) |
| 7 | Minors in Social | M x H | 18+ one-way age band |
| 8 | Abuse via usernames and bios | M x M | Text filter, reserved names, reports, suspension |

## Must hold before submission

1. Grants test passes: no client-callable security definer function outside the allowlist.
2. `friends_activity` tests: delay, blocks, mutes, clubs and schools, hidden and removed.
3. Analytics scrubber drops location keys; check-in events carry no court.
