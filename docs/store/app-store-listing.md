# App Store listing (draft)

Status: draft 2026-12-14, legal copy updated 2026-12-16 from counsel's review. Owner: launch-marketer, reviewed by platform-policy-reviewer and general-counsel. Every claim must be true of the submitted build.

## 1. Listing text

**Name (30):** Paume: Tennis Courts

**Subtitle (30):** Check in, rate, rank courts

**Promotional text (170):** Find a court, see what players say about it, and keep a record of every court you play. Lusi hic: I played here.

**Description:**

Paume is a record of every tennis court you play.

Check in when you are on court. One tap, and a photo only if you want one. Each check-in is stamped with your username, the date, and the court, after the 1789 Tennis Court Oath, signed on a real tennis court.

Find courts on a map of New York, colored by surface, with access, lights, and season.

Build your Stadium: the courts, boroughs, and surfaces you have played, and the ones still ahead.

Keep a weekly streak and earn points for playing and for new courts.

Follow friends if you want (18 and over). They see the court and the day, two days later. Never the time, never club or school courts, never courts you mute.

Add a photo of the court, or of you there (18 and over). Friends see it two days later, and nothing in it says where or when it was taken.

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
| Coarse location | Yes | No | App functionality (nearby courts) | Rounded to about 110 m, not stored. Mapbox map tile requests and Google photo loads on court pages also reach those companies with the device's IP address, which can show a rough area. Declared conservatively |
| Email address | Yes | Yes | App functionality (account) | Google sign-in only; Apple sign-in requests no email |
| Name | Yes | Yes | App functionality (account) | Google sign-in stores it in Supabase Auth; never shown or used |
| User ID | Yes | Yes | App functionality | Account id and username. The username is shown to anyone who opens the player's invite link or a hit link they host |
| Device ID | Yes | Yes | App functionality (fraud prevention, notifications); Analytics | App Attest key id and Expo push token (when notifications are allowed): App functionality. PostHog anonymous install id and the Expo update id sent when the app checks for an update: Analytics (counsel, 2026-12-16). Declared conservatively |
| Other user content | Yes | Yes | App functionality | Ratings, rankings, check-ins, follows, blocks, mutes, reports; saved courts and their private notes; hits (court, time, length, spots, level, note) and answers to them; the friend invite code; notification settings and queued notifications; tips (public with username and month), nets, clay and price reports; the permit wallet (a season permit expiry date only); private hit logs (partners, singles or doubles, score, notes, first names typed for other people); courts added without checking in (court, month, private note) |
| Product interaction | Yes, unless opted out | Yes (conservative) | Analytics (PostHog, no location) | Screen paths no longer carry ids and no account id goes to PostHog (anonymous install id only), so this may be answered Not linked once privacy-counsel confirms. Events carry no court, hit or invite code, borough or words typed |
| Other data types | Yes | Yes | App functionality | Age band for the 18+ Friends gate (never a birth date) |
| Diagnostics (crash, performance) | No | | | No crash or performance SDK in the app |
| Photos or videos | Yes | Yes | App functionality | Optional photos of a court, or of the player there, added to a check-in. Place, time and phone details are removed on the phone and on the server. Checked by Google Cloud Vision (picture only, not stored by Google). No video |
| Contacts, health, financial, browsing, search history, purchases, sensitive info | No | | | |

Not collected, for the record:

- Stamp share image: made on the phone only when the player taps Share, never uploaded by Paume.
- Hit calendar file (.ics): written to the phone's cache and opened in the system preview; Paume does not read the calendar.
- Court catalog facts (opening hours, prices, seasons): about venues, not people.
- Push message contents in transit through Expo, Apple and Google: covered by the Device ID and Other user content rows; Expo, Apple and Google act as service providers. Third-party SDK data (Expo push) is declared under the same rows, since App Store answers cover SDK collection too.

No tracking. No data sold. Privacy policy URL: https://playpaume.com/privacy. Support URL: https://playpaume.com/support.

## 4. Age rating

Apple replaced the 4+, 9+, 12+ and 17+ tiers in 2025. The current tiers are 4+, 9+, 13+, 16+ and 18+, and the questionnaire now asks about in-app controls, capabilities (user-generated content, messaging and chat) and age assurance ([Apple Developer news](https://developer.apple.com/news/?id=ks775ehf), [App Store Connect Help: age ratings](https://developer.apple.com/help/app-store-connect/reference/age-ratings), checked 2026-12-16). "12+" no longer exists.

Rating: **13+** (founder decision 2026-12-17 00:03Z: keep 13+, adults-only social). Questionnaire answers counsel gave on 2026-12-16 for 13+:

| Question | Answer | Why |
| --- | --- | --- |
| User-generated content | Yes | Tips, usernames, bios, hit notes, photos |
| Messaging and chat | Yes | Hit notes and friend requests reach other people (declared conservatively) |
| Social features | Yes | Friends, invite links, hits, friends' photos |
| Social media | No (founder confirms) | Checked 2026-12-28; see "The social media answer" below |
| Shared location | Yes | Friends see the court and day of a check-in, two days later; hit links name a court and time |
| Age assurance | Yes | The age is asked once at sign-up: Declared Age Range on iOS 26 or later, birth year elsewhere. Under 13 deletes the account; Friends, hits, tips and photos need 18 and over (`require_social`) |
| Advertising | No | No ads, no ad SDK |
| Gambling (simulated or real) | None | |

### The social media answer

Apple has asked since September 2026 ([news](https://developer.apple.com/news/?id=tlur8uvi)). Its [definition](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/): redistributing, amplifying or interacting with user content through a social feed or similar discovery method that visibly spreads it to many users, for example feeds with views, likes, comments and shares. Being public is not the test; public content is the User-generated content question, which is Yes. What players see:

| Content | From people they don't know? | In a feed? | Can they react or pass it on in the app? |
| --- | --- | --- | --- |
| Tips (words, month; username for Friends users) | Yes, public | No, on that court's page only | No, report or block only |
| Court gallery photos (month, no name) | Yes, public | No, on that court's page only | No, report only |
| Ratings, court scores, nets, clay and prices | Yes, but only as totals | No | No |
| Hit and invite links | Only if someone sends the link | No | A hit can be joined |
| Friends' check-ins and photos | No, approved people only | Yes | No, report or block only |

The only feed reaches approved friends, and the public content has no feed and no reactions, so No fits the wording. It is a judgment, not a certainty: Apple gives no ruling on public court pages or friends-only feeds. If App Review disagrees, change the answer to Yes, disabled for under 13 (under-13 accounts are deleted, and the Declared Age Range API is called on iOS 26 or later). Either way the rating is 13+. Yes adds a Social Media label to the store page and counts Paume as Social Media in Screen Time for people 13 and over. Likes, comments, reshares, or a feed of strangers' tips or photos would make the answer Yes.

Safeguards behind the answers: a word filter on usernames, bios, tips and hit notes; an automatic check on every photo before anyone else sees it, and a person's approval before a court's gallery; report and block on people, tips, photos, check-ins and hits; a moderator queue with email alerts. Saved-court notes and hit logs are private to the player.

Decided 2026-12-17: the app stays 13+ with an age question at sign-up (California AB 1043 and Texas SB 2420 age signal), and 18+ for Friends, hits, tips and photos. For teens (13 to 17): no analytics (New York Child Data Protection Act) and no streak reminders (Connecticut). The whole-app 18+ option was declined; choosing it later means changing the rating to 18+ and re-answering the questionnaire (`docs/decisions.md`, 2026-12-17).

## 5. App Review notes (draft)

Paste into App Store Connect, Review Notes, once the bracketed items are decided. The demo account is still a pending founder decision; do not submit with brackets left in. The review check-in path was approved on 2026-12-16 (`docs/specs/checkin.md` section 4.3): before submitting, add the demo account's user id to the `REVIEW_ACCOUNT_IDS` function secret (`supabase secrets set REVIEW_ACCOUNT_IDS=<user id>`), and never add a player.

> Thank you for reviewing Paume, a check-in and rating app for tennis courts in New York.
>
> Demo account: [pending founder decision: demo account details, with Friends turned on and sample check-ins].
>
> Checking in: a check-in confirms the player is within about 100 meters of a court, so for players it works only on court in New York.
>
> Checking in from outside New York: the demo account is set up for App Review, so it can check in from anywhere. Open any court that is open today (in winter, an indoor or bubble court, for example one listed as a tennis center or bubble), tap Check in, and allow location while using the app. The check-in is verified at the court you tapped and shows the stamp. It still needs a location fix. Review check-ins earn no points and stay out of ratings, rankings, busyness, friends' activity and streaks, so rating a court is not available from them; rating opens only after a verified check-in made at the court.
>
> Without an account: the map, court pages, ratings, guides and hit links can all be browsed without signing in. Signing in (Sign in with Apple or Google) is needed only to check in, rate, save courts or use Friends.
>
> Location: asked for only while the app is in use, after an in-app explanation, never in the background. Browsing the map sends a point rounded to 3 decimals (about 110 m), which is not stored. A check-in sends the precise location once to confirm the player is at the court; that location is deleted after 30 days, and the check-in keeps the court, date and time. If location is denied, browsing still works.
>
> User content: tips, usernames, bios and hit notes pass a word filter, and a match holds the content for a moderator. People, tips, photos and hits can be reported and blocked from the menu beside them (on a hit screen, the host or a player). New reports are emailed to moderators, and we aim to review reports within 24 hours, with safety, stalking and anyone under 18 first. The community guidelines are at https://playpaume.com/guidelines.
>
> Age: the app is for 13 and over and asks the age once, right after the first sign-in, through Declared Age Range on iOS 26 or later and a birth year elsewhere. An account under 13 is deleted. Friends, planning or joining a hit, leaving tips and adding photos need 18 and over; for players 13 to 17 the Friends tab is hidden, analytics are off and no streak reminders are sent.
>
> Delete account: Stadium, then the settings button, then Delete account. Deletion is immediate. For an account that signed in with Apple, the app asks to sign in with Apple once more and then revokes Paume's Sign in with Apple tokens with Apple (Sign in with Apple REST API, revoke tokens), so Paume also leaves the person's Apple Account. If that step is canceled or Apple does not confirm it, the account is still deleted and the app explains how to remove Paume in the Apple Account settings.
>
> Notifications: asked for only after planning or joining a hit or sending a friend invite, never at launch, after an in-app explanation. Every kind can be turned off in Settings, Notifications. Planning reminders never arrive between 9 PM and 8 AM New York time.
>
> Links: playpaume.com/h/ (hit), /u/ (friend invite) and /c/ (court) links open in the app through universal links.
>
> Google content: some court pages show Google Maps ratings and photos, credited to Google where they appear. They are fetched live and not stored; only Google place IDs are kept.
>
> AI content: "Word on the court" on a court page is an automated summary of public pages, labelled as such, with its sources linked.
>
> Photos: optional, for players 18 and over who accepted the community terms. After a check-in, tap Add a photo to add one of the court or of yourself there. The camera is asked for only then, after an in-app explanation, and the library uses the system picker. Every photo is checked automatically (Google Cloud Vision) before anyone else can see it; one the check is unsure about stays private until a moderator decides. Friends see a photo two days after the player played, in Friends. A court's public gallery takes only photos of the court, without names, each approved by a person, and new ones join once a month, so galleries are empty at launch. Any photo can be reported from the photo itself, a report about privacy, sexual content or a child hides a friend's photo at once, and blocking hides photos both ways. Players can delete their photos at any time.
>
> Contact: hello@playpaume.com

Keep "Beli" out of the name, subtitle, description, promotional text and keywords (trademark).

## Open questions for Salar

1. App name and subtitle wording.
2. Domain and support email.
