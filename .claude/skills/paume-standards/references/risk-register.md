# Launch risk register

Owner agents keep their rows current. The chief of staff reviews this list weekly and in every ship review. "L x I" is likelihood x impact (H/M/L) for the January 10 launch.

| # | Risk | L x I | Owner | Mitigation |
| --- | --- | --- | --- | --- |
| 1 | January launch in NYC off-season: Parks outdoor courts closed until April, so few real check-ins | H x H | courts-lead | Seed indoor, bubble, and pay-and-play venues by hand; lead the launch story with them; points still work there |
| 2 | Schedule slip past the Jan 3 freeze (holiday App Review times) | H x H | chief-of-staff | TestFlight by Dec 27; submit Jan 3; busyness reports and ranking polish are the first cuts |
| 3 | Catalog quality: NYC Parks schema unconfirmed, OSM surfaces and access wrong | M x H | court-data-researcher | First Actions run updates fixtures; review CSV; `needs_review` courts earn no points |
| 4 | Stalking: friends activity or ratings reveal where someone plays, or a home court | M x H | privacy-engineer | Two-day delay, court and day only, muted courts, no clubs or schools, blocks both ways |
| 5 | Review bombing or fake ratings from competitors and clubs | M x M | ratings-integrity-reviewer | Verified check-in gate, rate limits, burst detection, human queue |
| 6 | App Store rejection over UGC, location purpose, deletion, or Sign in with Apple | M x H | platform-policy-reviewer | Pre-submission audit; report, block, filter on every surface |
| 7 | ODbL share-alike reaches the courts table if OSM data is mixed in | M x M | ip-counsel | Keep OSM rows separate with license; attribution in app; be ready to publish the derived courts table |
| 8 | Location spoofing and farmed points | H x M | verification-engineer | Mock-location checks, App Attest, server scoring, hourly caps, impossible travel |
| 9 | Geofence too strict at big sites (honest check-ins pending) or too loose between neighbors | H x M | verification-engineer | Field test; per-court geofence; pending and review queue instead of hard reject |
| 10 | Points awarded at private or closed courts (trespass incentive) | L x H | ratings-integrity-reviewer | `court_scores_points` in the database plus tests |
| 11 | Paid service costs spike (maps, database) | M x M | finance-ops-lead | Billing alerts and hard caps |
| 12 | Secret leaked into the bundle or repo, or Fuit keys reused | L x H | appsec-engineer | Fresh Paume projects; only public keys in `EXPO_PUBLIC_*` |
| 13 | Trademark conflict over "Paume" | L x M | ip-counsel | Knockout search before launch |
