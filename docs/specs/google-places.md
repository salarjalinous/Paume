# Google Maps rating and photos on court pages

Founder approved 2026-12-15: live Google content on court pages, capped at $50 a month.

## Goal

A court with few Paume ratings still shows what it is like: its Google Maps rating with the review count and up to six photos. Paume players come first; Google fills in.

## User story

As a player looking at a court nobody on Paume has rated yet, I see its Google Maps rating and a few photos under "What players say", credited to Google and the photographers, and can open it in Google Maps.

## Behavior

1. The court page loads the Paume summary first. While the court has fewer than 10 Paume ratings and fewer than 10 ranking players (`wantsGoogle`), it calls the `court-google` Edge Function once for that page view. Otherwise it shows only a plain "Look it up on Google Maps" link (a free Maps URL, no API call).
2. `court-google` (POST `{ court_id }`) reads the court through `courts_by_id` (public courts only) and its `google_place_id`.
3. No place ID yet: Text Search, IDs Only field mask (`places.id`, free), `includedType: tennis_court` with `strictTypeFiltering`, inside a box about 280 m around the court; members clubs and pay-to-play venues also try `sports_club`. Never a park or anything else nearby, so a park's rating is never shown as the court's. A match is saved to `courts.google_place_id`, the only Google data Paume stores.
4. Place Details with `displayName,rating,userRatingCount,googleMapsUri,photos` (Enterprise SKU), then up to 6 Place Photos with `skipHttpRedirect=true` (Photos SKU). The function returns the rating (null with zero reviews), count, Maps link, and each photo's short-lived URL, size, authors and Maps link. `Cache-Control: private, no-store`.
5. No key, no match, quota exhausted or Google down: `{ place: null }` and the page shows the plain link.

## Google terms we follow

| Rule | How |
| --- | --- |
| No caching or storing Places content, place IDs excepted | Nothing stored but `google_place_id`; the app keeps results in memory for the page view only |
| Places content on a map must be on a Google map | Court page only; never on the Mapbox map or the map's court sheet (`google-place-section.test.tsx` checks the sheet and the map files) |
| Attribution | The official Google Maps logo, unmodified, light or dark, 16 to 19 dp tall (18), 10 dp clear on the top and sides and 5 dp below, accessibility label "Google Maps", at the top of the block, in its own background (`google-maps-logo.tsx`). Until the logo files from Google's attribution assets are added (the build sandbox could not download them), Google's allowed text fallback: "Google Maps" in Roboto 400, 14 sp (Dynamic Type capped at 16), #5E5E5E (white in dark mode), one line, never translated |
| Photo authors | Every author of every photo named under it, each linked to their profile |
| Link to Google Maps | Each photo and the block open the place's `googleMapsUri` |
| Separate from our content | Own background block, no Paume figures inside it, Paume ratings above it |

## Cost cap

Prices (Dec 2026, per 1,000 after the monthly free calls): Place Details Enterprise $20 (1,000 free), Place Photos $7 (1,000 free), Text Search IDs Only free. Each page view that shows Google costs one Details call and up to six Photos calls. The cap is enforced in our database, so it holds whatever the Google Cloud settings are: before each Details call the function takes from today's budget with `google_places_take` (table `google_places_usage`, counts per New York day only, service role only). Defaults: 38 Details and 228 Photos a day (`GOOGLE_DAILY_DETAILS`, `GOOGLE_DAILY_PHOTOS` secrets override them), about $46 in a 31-day month at worst (was 60 and 180 with three photos; founder asked for six photos on 2026-12-15 and fewer pages a day). When the day's budget is spent, court pages show the plain link until midnight. A $50 budget alert on the Google Cloud billing account is the backstop warning.

## Privacy

The server sends Google the court's name and location, never anything about the player. Photos load from Google's servers on the device, which see the player's IP address; the privacy policy and data map say so.

## Kill switch

Remove the `GOOGLE_PLACES_API_KEY` Edge Function secret: the function answers `{ place: null, disabled: true }` and no Google call is made.

## Acceptance

- `supabase/functions/court-google/handler_test.ts`: IDs-only search in a box, only the place ID saved, up to six photos, budget under $50, no key no calls, daily cap stops Details calls and trims photos, 429 quiet, private court 404.
- `supabase/tests/google_places_usage_test.sql`: the cap holds, clients cannot touch it.
- `app/src/lib/__tests__/google-places.test.ts` and `screens.test.tsx`: attribution, rating with count, author credit, no live call for well-rated courts.
