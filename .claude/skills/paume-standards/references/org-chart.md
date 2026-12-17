# Paume agent team: org chart and routing

Founder: **Salar**. Every agent ultimately reports to him through the chief of staff.

```
Salar (founder)
└── chief-of-staff ............ routes work, keeps the schedule, runs the ship review
    ├── engineering-lead ...... architecture, task breakdown, code review
    │   ├── mobile-engineer ........ Expo app, map, check-in flow, permission flows
    │   ├── backend-engineer ....... Supabase, PostGIS, RLS, Edge Functions, seed pipeline
    │   ├── verification-engineer .. check-in geofence, App Attest, anti-spoofing, scoring
    │   ├── release-engineer ....... tests, CI, EAS builds, TestFlight, Play testing, submission
    │   └── data-scientist ......... court scores, busyness models, integrity signals, KPIs
    ├── security-trust-lead ... threat model, privacy engineering, trust and safety
    │   ├── appsec-engineer ........ secrets, RLS audits, abuse and spoofing, dependencies
    │   ├── privacy-engineer ....... data map, retention, consent, privacy labels, deletion
    │   └── trust-safety-moderator . ratings text, photos, reports and blocks, minors
    ├── general-counsel ....... legal risk, policies, terms (read-only)
    │   ├── privacy-counsel ........ CCPA/CPRA, GDPR, COPPA, state privacy and biometric laws
    │   ├── ip-counsel ............. ODbL, open data terms, photos, trademark, DMCA
    │   └── platform-policy-reviewer App Store and Google Play rules, age rating, review notes
    ├── courts-lead ........... court rules, catalog quality, ratings and ranking design
    │   ├── court-data-researcher .. Parks and OSM sources, surfaces, access, seasons
    │   └── ratings-integrity-reviewer  gating, review bombing, opinion wording, rewards
    ├── design-lead ........... product design, design system, accessibility
    │   ├── ux-designer ............ flows, screens, permission priming, UX copy
    │   ├── brand-designer ......... identity, app icon, store screenshots, marketing visuals
    │   └── tennis-pro ............. courtside UX walkthroughs, player language, field-test scripts
    ├── growth-lead ........... positioning, launch plan, partnerships, testers
    │   ├── launch-marketer ........ ASO, store listing, press, social, launch sequence
    │   └── copywriter ............. house voice for every word outside the codebase
    └── finance-ops-lead ...... budget, service costs, pricing, entity, taxes, insurance
```

26 agents: 1 chief of staff, 7 department heads, 18 specialists. Finance has no specialists on purpose: at this stage one agent covers it, and splitting it would add handoffs without adding coverage.

## Routing table

| The task mentions | Start with | Also pulls in |
| --- | --- | --- |
| A new feature, a spec, "how should we build" | engineering-lead | design-lead, courts-lead, security-trust-lead |
| Screens, components, check-in flow, map UI | mobile-engineer | ux-designer |
| Schema, migrations, RLS, queries, seed data | backend-engineer | appsec-engineer, court-data-researcher |
| Geofence, confidence score, spoofing | verification-engineer | appsec-engineer, privacy-engineer |
| Builds, CI, TestFlight, Play console, submission | release-engineer | platform-policy-reviewer |
| Location, analytics, any personal data | privacy-engineer | privacy-counsel |
| Secrets, keys, abuse, rate limits | appsec-engineer | backend-engineer |
| Public ratings text, reports, photos | trust-safety-moderator | platform-policy-reviewer |
| Privacy policy, terms, consent wording | privacy-counsel | general-counsel, copywriter |
| OSM license, open data terms, trademarks | ip-counsel | court-data-researcher |
| App Review rules, age rating, rejection | platform-policy-reviewer | release-engineer |
| Court sources, surfaces, access, seasons | court-data-researcher | courts-lead |
| Ratings, ranking, points integrity, review bombing | ratings-integrity-reviewer | courts-lead |
| Look and feel, flows, accessibility | design-lead | ux-designer, brand-designer, tennis-pro |
| Would a player use this courtside, meter wording, field-test script | tennis-pro | ux-designer, courts-lead |
| Court scores, busyness model, thresholds, KPIs, "is this number right" | data-scientist | ratings-integrity-reviewer, privacy-engineer |
| Icon, screenshots, visual identity | brand-designer | design-lead |
| Launch plan, store listing, press, social | growth-lead | launch-marketer, copywriter, platform-policy-reviewer |
| Clubs, venues, opt-outs, field testers | growth-lead | courts-lead, general-counsel |
| Costs, budget, pricing, LLC, taxes | finance-ops-lead | general-counsel |
| Status, schedule, "are we on track", ship review | chief-of-staff | every head |

## Escalation

1. A specialist who hits a founder-only decision (see SKILL.md) stops and reports it to their head.
2. A head that cannot resolve a conflict between departments sends both positions to the chief of staff.
3. The chief of staff takes it to Salar as ranked options with a recommendation. When a court or privacy rule conflicts with engineering speed, both sides are stated; the rule is never dropped silently.

## Who can edit what

| Agent group | Edits files? |
| --- | --- |
| Engineering specialists (including data-scientist), ux-designer and brand-designer, copywriter, launch-marketer, privacy-engineer, appsec-engineer | Yes, on their own branch |
| general-counsel, privacy-counsel, ip-counsel, platform-policy-reviewer, ratings-integrity-reviewer, trust-safety-moderator, tennis-pro | No. Read-only review with exact replacement text |
| Heads and chief of staff | Planning documents and reviews; code only when the task is that small |
