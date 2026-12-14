# App Store listing (draft)

Status: draft 2026-12-14. Owner: launch-marketer, reviewed by platform-policy-reviewer and general-counsel. Every claim must be true of the submitted build.

## 1. Listing text

**Name (30):** Paume: Tennis Courts

**Subtitle (30):** Check in, rate, rank courts

**Promotional text (170):** Find a court, see what players say about it, and keep a record of every court you play. Lusi hic: I played here.

**Description:**

Paume is a record of every tennis court you play.

Check in when you are on court. No photo, one tap. Each check-in is stamped with your name, the date, and the court, after the 1789 Tennis Court Oath, signed on a real tennis court.

Find courts on a map of New York, colored by surface, with access, lights, and season.

Build your Stadium: the courts, boroughs, and surfaces you have played, and the ones still ahead.

Keep a weekly streak and earn points for playing and for new courts.

Follow friends if you want. They see the court and the day, two days later. Never the time, never club or school courts, never courts you mute.

Private by design: location is used only while the app is open, precise location only to confirm a check-in and deleted after 30 days.

Court data from NYC Parks and © OpenStreetMap contributors (ODbL).

(Add ratings and ranking lines only once they ship in the submitted build.)

**Keywords (100):** tennis,courts,court finder,nyc tennis,check in,clay,hard court,tennis map,tennis log



**Category:** Sports. Secondary: Health and Fitness.

## 2. Screenshots

1. Map of courts colored by surface. 2. The lusi hic stamp after a check-in. 3. Court page. 4. Stadium on Profile. 5. Friends activity with the privacy line.

## 3. App Privacy label (draft, must match the data map)

| Data | Linked to user | Purpose |
| --- | --- | --- |
| Precise location | Yes | App functionality (check-in verification), deleted after 30 days |
| Coarse location | No | App functionality (nearby courts) |
| User ID, name (username) | Yes | App functionality |
| Product interaction | Yes, unless opted out | Analytics (PostHog, no location) |

No tracking. No data sold.

## 4. Age rating

Social is 18+ inside the app; user-generated content with moderation. Expected rating 12+ or higher depending on the UGC questions; confirm with platform-policy-reviewer.

## 5. App Review notes

- Demo account with Social enabled and sample check-ins.
- How to test a check-in outside NYC: the demo account is in `TRUSTED_TESTER_IDS`, and any court within 100 m works; or follow the attached screen recording.
- Location is used only while the app is open, to show nearby courts and confirm a check-in.
- Account deletion: Profile > settings > Delete account.

## Open questions for Salar

1. App name and subtitle wording.
2. Domain and support email.
