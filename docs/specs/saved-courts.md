# Saved courts: Want to play and Favorites

Founder decision 2026-12-16: "Lean on adding." Blind testers wanted to keep a list of courts to try and their favorites, which works on day one with zero other users.

## Goal

A player keeps two private lists: courts they want to play and courts they love. Both live in Stadium, and a court comes off "Want to play" by itself once they play there.

## User stories

1. On a court page I tap **Want to play** or **Favorite** (each toggles on its own) and can add a short note to myself, like "weekday mornings are quiet".
2. In Stadium I see **Want to play** (newest first) and **Favorites**, each court once even when its venue has two rows (a Parks site and its bubble).
3. When I check in at a court on Want to play, it leaves that list and shows under "Your courts" as played. If it is also a favorite, it stays a favorite.
4. Signed out, tapping Save opens sign-in.

## Data model

| Object | Columns | Rules |
| --- | --- | --- |
| `saved_courts` | `user_id` (default `auth.uid()`), `court_id`, `kind` (`favorite` or `want_to_play`), `note` (1 to 140 characters or null), `created_at` | Primary key (`user_id`, `court_id`, `kind`). Own rows only: select, insert, delete, and update of `note` (RLS plus column grants). Insert only for a court the player can see (not private, removed, rejected, or opted out). At most 500 rows per player (`saved_courts_cap`). `user_id` cascades from `auth.users` (account deletion); `court_id` cascades from `courts` |
| `saved_courts_mark_played` | Trigger on `checkins` after insert or update of `status` | When a check-in becomes verified, deletes the player's `want_to_play` rows for that court and every other row of its venue. Pending and rejected check-ins change nothing until confirmed |

Migration: `supabase/migrations/20261225100000_saved_courts.sql`. Tests: `supabase/tests/saved_courts_test.sql` (own-row RLS, hidden courts, note length, cap, check-in trigger, deletion cascade) and `grants_test.sql`.

A saved row always names a court row, never a venue: court ids are stable while `link_venues` can relink venues. The app treats a saved row as saving its whole venue: a court reads as saved when it or any row of its venue is saved, unsaving removes every row of the venue from that list, and Stadium lists a venue once.

## Privacy

A list of courts a player cares about can reveal their home courts (court rule 1), so:

- Private by default and, at launch, never shown to anyone else, friends included. No security definer function a client can call reads it, and `friends_activity` never touches it.
- Never in analytics with the court id. `save_toggled` (added 2026-12-16 for the launch dashboard) carries the list kind and whether the court went on or off, nothing else (`docs/analytics.md`).
- No location: the court id, the list, the note and the time saved. Deleted with the account.
- The note is private text, so it is not moderated; it is never shown to anyone but its author.

Data map: `docs/privacy/data-map.md` (Ratings and ranking). Public policy: `site/privacy/index.html#saved`.

## App

| Part | Where |
| --- | --- |
| Pure rules (venue matching, one entry per venue, toggles, notes) | `app/src/lib/saved/saved.ts` |
| Reads and writes | `app/src/lib/saved/api.ts` |
| Hook for any screen (Home can read `wantToPlay`) | `app/src/hooks/use-saved-courts.ts`: `useSavedCourts()` returns `status`, `wantToPlay`, `favorites`, `isSaved`, `noteFor`, `toggle`, `setNote` |
| Save control | `app/src/components/court/save-control.tsx`, on the court page under the status line: two flat blocks, filled when on, plus "Add a note" once saved, and "Only you see your saved courts." |
| Stadium sections | `app/src/components/saved/saved-sections.tsx`: "Want to play" (with a one-line explainer when empty) and "Favorites" (hidden when empty), 10 rows each |
| Refresh | Topic `saved` on the refresh bus. A save shows at once on the screen that made it and every other screen reloads; the hook also reloads on `checkins`, so a check-in moves the court to played |

## Map pins, one per venue

Shipped with this work: the map draws one pin per venue (`mapPins` and `courtsToGeoJSON(courts, venues)` in `app/src/lib/courts/geojson.ts`). The pin looks like the venue's row open today (surface, faint when nothing there earns points), counts the courts of every loaded row, and opens that row's sheet and court page, which shows the whole venue. A row picked from search highlights its venue's pin (`pinIdFor`).

Home shows "Want to play" after "Play this week": up to 3 saved courts open this week, newest saved first (`useSavedCourts`, `playableSaved` in `app/src/lib/home/plans.ts`). A saved Parks court whose bubble is up counts through the bubble.

## Later

- Sharing a list with friends would be a founder decision (court rule 1) and is out of scope at launch.
