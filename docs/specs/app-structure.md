# App structure

Status: v3, 2026-12-15. Tabs renamed and reordered with the founder's OK (Map, Ranked, Check in, Friends, Stadium). Update, pending founder confirmation: Home replaces Check in as the first tab (Home, Map, Ranked, Friends, Stadium) and the app opens on it; see `docs/decisions.md` and `docs/specs/ui-build.md` section 2a.

## Tabs

| Tab | Route | What it does |
| --- | --- | --- |
| Home | `(tabs)/home` | The app opens here (`+native-intent.tsx`). At a court, a Check in block naming it leads. Signed in with a hit coming up (`my_hits`, not cancelled, not over), one "Upcoming" line for the next one sits above the list and opens it. Then "Play this week": up to 6 venues near you that are open and in season (indoor and bubbles first in winter, members clubs last), each with distance, facts, access, the cheapest price as plain text, the open line, ratings with counts when there are enough, and a Book link; "See all on the map" opens the list with Open today on. Signed in, "Want to play" follows: up to 3 of your saved courts open this week (a saved Parks court counts through its bubble), hidden when none are. Then the small entries: Check in (away from a court) and Plan a hit (`components/hits/plan-hit-entry.tsx`, the planner with a court picker). Then "Winter guides" (four lists built from the live catalog, `docs/specs/guides.md`), then briefs (weather by borough, sunset, season, streak), friends' activity and your last stamp. Full spec: `docs/specs/ui-build.md` section 2a |
| Map | `(tabs)/index` | Opens with a view and filters from route params (`view=list`, `filter=open`), as Home's "See all on the map" does. Map of courts drawn as small courts in their surface color, search by court, park, neighborhood or borough (typos allowed), filters (open today, indoor, surfaces, lights, public, pay to play, clubs) answered by the server across 10 km with the nearest match named when none is near, list rows with an open line and a source label, a "Winter guides" link at the top of the list, selected-court sheet (Check in here, Court page), list mode, data credit |
| Ranked | `(tabs)/ranked` | Your ranked list, best first, and players' top courts (score with 10 players or more, always beside the count) |
| Friends | `(tabs)/social` | Friends activity (court and day), find friends, requests; can be hidden by a PostHog flag |
| Stadium | `(tabs)/profile` | your figures (courts, boroughs, week streak); before the first check-in, "Next up" (a court open this week and how check-in works); surfaces played drawn as courts; NYC goals; the Court Passport (`passport`); "Played with" and doubles counts and "Your <year>" (`year`) from the private hit log (`docs/specs/hit-log.md`); your top courts from your ranking, your courts by plays, points |

Pushed screens: `court/[id]`, `checkin` (modal), `checkins`, `sign-in`, `choose-username`, `terms-update` (modal, asked once at launch after a terms version change, `docs/specs/auth.md`), `account`, `friends/*` (including `friends/invite` and the full-screen `friends/qr`), `moderation`, `share-stamp` (modal), `u/[code]` (friend invite), `c/[id]` (redirects to `court/[id]`), `guides/index` and `guides/[id]` (winter guides and the editorial `guides/permits`), `seasons` (season calendar) and `permit` (permit wallet, `docs/specs/seasons-permits.md`).

## Links

Universal links on playpaume.com (`app.json` `associatedDomains`, `site/.well-known/apple-app-site-association`), and the same paths on the `paume://` scheme. Parsing and building: `lib/share/links.ts`.

| Link | Opens | Owner |
| --- | --- | --- |
| `https://playpaume.com/u/<code>` | Friend invite (`u/[code]`), see `docs/specs/social-safety.md` "Invite links" | share |
| `https://playpaume.com/c/<court id>` | The court page (`c/[id]` redirects to `court/[id]`; private or unknown courts say "not in the public catalog") | share |
| `https://playpaume.com/h/<code>` | A planned hit | hits |

Without the app, each path opens a static page on playpaume.com that says what Paume is (the same page for every code or id). A link carries a random code or a public court id, never a username or a location. Analytics name these screens by route pattern and drop the code. New associated domains need a new binary, and the file must be live on playpaume.com before testing (check `https://app-site-association.cdn-apple.com/a/v1/playpaume.com`, Apple's cached copy).

## Share

- Friend invite: "Invite a friend" on the Friends tab, the requests screen and Stadium opens `friends/invite`: the link, Share link (the system share sheet with one line saying what Paume is), Show QR code (full screen, black on white), Make a new link.
- Hit log: "Add to your hit log" on a check-in's result and "Add hit log" or "Edit hit log" on each check-in in the list open `hit-log/[checkinId]` (private notes; `docs/specs/hit-log.md`).
- Year: "Your <year>" on Stadium opens `year`, which shares a counts-only card the same way as the stamp (below).
- Stamp: "Share stamp" on a verified check-in's result, and "Share your last stamp" on Stadium, open `share-stamp`, which shows the exact image first: the existing stamp (still), the wordmark and playpaume.com. Only Share makes the image (`react-native-view-shot`) and opens the share sheet (`expo-sharing`). It holds the username, the day and the court's public name, never a time or a location, and pending check-ins have none.

## Rules

- Home never prompts for location on open; its primer's "Use my location" asks.
- The map works signed out and without location (falls back to New York).
- The check-in modal asks for precise location with its own primer.
- Every court row shows a surface marker: a line-drawn court in the surface color.
- Every stack screen sits above the tabs (root `unstable_settings.anchor = '(tabs)'`), so a deep link such as `paume://court/<id>` opens with Back leading to the tabs.
- A court page for a court the app has not loaded fetches it by id (`courts_by_id`) and shows a spinner, then the page. A failed fetch says so and offers Try again; "not in the public catalog" is only for a court the server answered without (private, removed, unknown).
- Data stays fresh though native tabs stay mounted (`lib/data/refresh.ts`): a check-in refreshes your record and the court summary, a rating the court summary, a rank your list and the court summary, a username the profile, and sign-in or sign-out everything. Home, Map, Stadium, Ranked, the check-ins list and the court page also reload data older than 30 seconds when they come back into view, and the whole app does on returning to the foreground. Location is read again then too (never watched; a move under 50 m keeps the old center).
- Signed out, nothing personal shows: Stadium, Ranked's own list and the court page's "You rank it" are gated on the session, and sign-out clears this phone's profile and ranking copies.
- Sign-in and username setup carry `next`. With `next=invite` (and the code), finishing either goes back to the friend invite. With `next=checkin` (and the court hint), finishing either goes straight back to the check-in; a signed-in player without a username who taps Check in is sent to username setup this way. Stadium's "Choose a username" title and Settings both open username setup.
- "lusi hic" is glossed in plain words where a new player first meets it: under the stamp on the check-in result, and on Stadium ("Latin for “played here”").

## Stadium

Built from verified check-ins only: number of courts, boroughs, surface families played (hard, clay, grass, carpet) and the ones still to play, NYC goals, and your courts by how often you play them.

Next up: signed in with no check-ins yet, under the empty state, one venue to play this week (the first of Home's "Play this week" order near the player: open to anyone before members clubs, indoor and bubbles first in winter, then nearest; near Central Park and labelled so when location is off) and "How check-in works" in two sentences. With nothing open near, it offers the map with Open today on. It reads location only if already allowed, never prompts, and sends the point rounded to 3 decimals (`loadHomeCourts`). Component: `components/goals/next-up.tsx`.

## Goals

NYC goals give a player something to work toward with nobody else on the app (founder ask 2026-12-16). Computed on the phone (`lib/goals/goals.ts`, `computeGoals`) from the player's own verified check-ins; pending check-ins never count, and a venue counts once (a Parks site and its winter bubble are one place).

| Goal | Done when | Progress shown |
| --- | --- | --- |
| All five boroughs | Check-ins in Manhattan, Brooklyn, Queens, the Bronx and Staten Island | n of 5, the boroughs left |
| Every surface | Hard, clay (red or green), grass (natural or artificial), and carpet or any indoor court | n of 4, the families left |
| Ten venues | 10 different venues | n of 10 |
| Three bubbles in one winter | 3 different bubble venues (an indoor row with a season) in one winter, October 1 to April 30 in New York dates | this winter's count; bubbles across two winters never add up |
| A night session | An outdoor court with lights, checked in before sunrise or after sunset (sunset in central New York; indoor courts are always lit, so they do not count) | Done or Not yet |
| A Parks permit court | A court whose access is `permit` | Done or Not yet |
| A members club, as a guest | A court whose access is `members` | Done or Not yet |

Display: Stadium's "NYC goals" section, one quiet row per goal (title, one line on what is left, the count), a line-drawn tick when done (`GoalTick`, views at chalk-line weight), no badges or wall. On the check-in result, when a verified check-in completes a goal, one line in the stamp's voice ("All five boroughs. lusi hic, everywhere."), shown once the record reloads with that check-in. Goals earn no points (the server's points rules are unchanged and know nothing of goals), are shown to nobody else, and never reach analytics. The check-in record now reads `indoor`, `lit`, `access` and `season_open_md` from the court with each check-in (public catalog columns, no location).

## Next screens

Rating sheet after a check-in, comparison sheet for ranking, busyness on the court page, mute a court from friends activity (built: the check-ins list, `app/checkins.tsx`).
