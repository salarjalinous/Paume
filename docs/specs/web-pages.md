# Web pages on the Paume domain

Status: plan; domain and hosting are founder decisions. Owner: growth-lead (copy), privacy-counsel (policy review), release-engineer (hosting).

## Goal

Apple requires a privacy policy URL and a support URL before external TestFlight and submission. Target: live by Dec 26, ahead of the Dec 27 TestFlight milestone. Domain: `playpaume.com` (pages at `/privacy`, `/terms`, `/guidelines`, plus a support page).

## Pages

| Path | Contents | Required by |
| --- | --- | --- |
| `/privacy` | Account id from Apple or Google; check-ins; coarse map location; precise check-in location kept 30 days, then court and day only; friends see check-ins two days later, court and day, never clubs, schools, or muted courts; PostHog analytics with no location and IP discarded; retention; deletion; 18+ for Social; US state rights; no sale or sharing for ads | Apple 5.1.1 |
| `/support` | Contact, FAQ (check-in failed, precise location, delete account), report a wrong court, venue opt-out | App Store Connect |
| `/delete-account` | In-app steps plus an email path | Google Play later |
| `/terms` | Terms, community rules, ratings as opinions, business responses | Before public ratings |
| `/` | Name, the Tennis Court Oath line, App Store badge, OpenStreetMap credit | Nice to have |
| `/u/` | Friend invite fallback: what Paume is, App Store and TestFlight wording (placeholders until launch), "open the link again" after installing. The same page for every code; `404.html` sends `/u/<code>` here | Share loop (2026-12-16) |
| `/c/` | Court link fallback, the same way for `/c/<id>` | Share loop (2026-12-16) |
| `/.well-known/apple-app-site-association` | Universal links for `/u/*`, `/c/*`, `/h/*` (JSON, no extension, uploaded with `include-hidden-files`) | iOS universal links |

## Hosting

Plain static HTML in `site/`, deployed by Netlify's free tier (recommended) or GitHub Pages on a paid plan. Keep DNS where the mail records live.

## Tasks

1. copywriter + privacy-counsel: draft `/privacy` and `/support`.
2. release-engineer: connect hosting, DNS, HTTPS.
3. privacy-engineer: App Store privacy label matching the policy.
