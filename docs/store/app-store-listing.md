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

## 3. App Privacy label (draft, must match `docs/privacy/data-map.md`)

Updated 2026-12-16 from the data map, for saved courts, friend invites, hits and push notifications. Answers for App Store Connect, "Data Used to Track You": none. Risk review, not legal advice; privacy-counsel and general-counsel review is pending before these answers go live.

| Data type | Collected | Linked to user | Purpose | Notes |
| --- | --- | --- | --- | --- |
| Precise location | Yes | Yes | App functionality (check-in verification, fraud prevention) | Check-in only, deleted after 30 days |
| Coarse location | Yes | No | App functionality (nearby courts) | Rounded to about 110 m, not stored. Declared conservatively |
| Email address | Yes | Yes | App functionality (account) | Google sign-in only; Apple sign-in requests no email |
| Name | Yes | Yes | App functionality (account) | Google sign-in stores it in Supabase Auth; never shown or used |
| User ID | Yes | Yes | App functionality | Account id and username. The username is shown to anyone who opens the player's invite link or a hit link they host |
| Device ID | Yes | Yes | App functionality (fraud prevention, notifications) | App Attest key id; Expo push token when notifications are allowed (declared conservatively; confirm) |
| Other user content | Yes | Yes | App functionality | Ratings, rankings, check-ins, follows, blocks, mutes, reports; saved courts and their private notes; hits (court, time, length, spots, level, note) and answers to them; the friend invite code; notification settings and queued notifications; tips (public with username and month), nets, clay and price reports; the permit wallet (a season permit expiry date only); private hit logs (partners, singles or doubles, score, notes) |
| Product interaction | Yes, unless opted out | Yes (conservative) | Analytics (PostHog, no location) | Screen paths no longer carry ids and no account id goes to PostHog (anonymous install id only), so this may be answered Not linked once privacy-counsel confirms. Events carry no court, hit or invite code, borough or words typed |
| Other data types | Yes | Yes | App functionality | Age band for the 18+ Friends gate (never a birth date) |
| Diagnostics (crash, performance) | No | | | No crash or performance SDK in the app |
| Contacts, photos, health, financial, browsing, search history, purchases, sensitive info | No | | | |

Not collected, for the record:

- Stamp share image: made on the phone only when the player taps Share, never uploaded by Paume.
- Hit calendar file (.ics): written to the phone's cache and opened in the system preview; Paume does not read the calendar.
- Court catalog facts (opening hours, prices, seasons): about venues, not people.
- Push message contents in transit through Expo, Apple and Google: covered by the Device ID and Other user content rows; Expo, Apple and Google act as service providers. Third-party SDK data (Expo push) is declared under the same rows, since App Store answers cover SDK collection too.

No tracking. No data sold. Privacy policy URL: https://playpaume.com/privacy. Support URL: https://playpaume.com/support.

## 4. Age rating

Social and hits are 18+ inside the app (`require_social` for following, creating and joining hits); user-generated content with moderation. User text: hit notes (140 characters, word filter, seen only by the host and players who are in), saved-court notes (private to the player), usernames and bios (word filter). Report and block from a hit link reach the host and, for the host and players in, every other player; reports from a hit carry its note to moderators. Expected rating 12+ or higher depending on the UGC questions; confirm with platform-policy-reviewer.

## 5. App Review notes

- Demo account with Social enabled and sample check-ins.
- How to test a check-in outside NYC: the demo account is in `TRUSTED_TESTER_IDS`, and any court within 100 m works; or follow the attached screen recording.
- Location is used only while the app is open, to show nearby courts and confirm a check-in.
- Account deletion: Profile > settings > Delete account. It also deletes saved courts, the invite code, hits the player hosts and their answers to others' hits, push tokens and notification settings (`supabase/tests/account_deletion_test.sql`).
- Notifications are asked for only after planning or joining a hit or sharing an invite, never at launch, after an in-app primer; every kind can be switched off in Settings, Notifications.
- Hit and invite links (playpaume.com/h/ and /u/) open in the app; to test, plan a hit from any public court page and open the shared link on a second device or account.

## Open questions for Salar

1. App name and subtitle wording.
2. Domain and support email.
