# Season calendar, permit wallet and the permit guide

Status: v1, 2026-12-16. Owner: backend-engineer (database, reminders), mobile-engineer (screens), growth-lead (guide copy), privacy-engineer (wallet). From the blind tester review of 2026-12-16: "Season calendar and permit wallet: permit expiry, 'permits on sale' in March, bubble up and down dates" and "Editorial guides where crowd data is thin: ... 'How NYC permits work'". Decision: `docs/decisions.md`, "Planning notifications". Notifications: `docs/specs/notifications.md` section 8.

## Screens

| Route | What | Entry points |
| --- | --- | --- |
| `seasons` | Season calendar: the NYC Parks outdoor season by Parks' rule (first Saturday in April to the Sunday before Thanksgiving; "Closed for the winter. The 2027 season runs Apr 3 to Nov 21, 2027."), links to the permit guide and the wallet; "Your saved courts", one per venue, open now first, with the catalog's open line; "Winter bubbles", one per venue, with "Up Oct 15 to Apr 30" and "Up now" or "Goes up Oct 15" | Settings ("Season calendar and permit"), the guides list, a `/seasons` notification route |
| `permit` | Permit wallet: whether you hold an NYC Parks season permit and when it runs out, chosen from the end of this season and the next (season permits are good until the end of the season they were bought for); the reminder line; what Paume keeps; a link to the guide; Remove | The calendar, the permit guide, Settings, the permit reminder |
| `guides/permits` | Editorial guide "How NYC permits work" (`lib/guides/permits.ts`) | The guides list, the calendar, the wallet |

`lib/seasons/parks.ts` computes the Parks season from the rule in New York calendar days. The catalog keeps storing the narrower April 7 to November 18 window (inside the season every year, a test checks it) so points never land on a closed day; the calendar names the real dates. `lib/seasons/calendar.ts` builds the saved and bubble rows from loaded courts (`useCourts`, `useGuideCourts`); private, removed and rejected courts are dropped again (Rule 1).

## Permit wallet data

`permit_wallet(user_id pk, permit 'nyc_parks_tennis_season', expires_on, reminded_for, created_at, updated_at)`.

| Rule | How |
| --- | --- |
| Minimal | The expiry date only. No permit number, no photo, no name; a test fails if a column is added |
| Own row | RLS select, insert, update and delete own row. Clients write `expires_on` (and `permit`) only; `reminded_for` is server state |
| Sane dates | A trigger accepts an expiry from 30 days ago to 2 years ahead (New York date) and re-arms the reminder when the date changes |
| Retention | Deleted 60 days after expiry (`purge_permit_wallet`, daily), on Remove, or with the account (cascade) |
| Reminder | One `permit_reminder`, 7 days before expiry at 9 AM New York (notifications section 8) |

## Permit guide facts (checked 2026-12-16)

Read on nycgovparks.org: `permits/tennis-permits` (season rule, prices, single play, where to buy, validity), `permits/tennis-permits/apply` (prices, IDNYC 10 percent, 2025 in-person sale dates and hours at the Arsenal and Paragon Sports, three weeks by mail, no refunds or transfers), `tennisreservation` (ten sites, $15 per court per hour, up to seven days ahead, permit still needed, single play online), `things-to-do/tennis`. The figures match `seed/src/prices.ts` (`NYC_PARKS_PERMIT_PRICES`). The apply page once says "first Sunday of April"; the help page and Tennis at NYC Parks say "first Saturday", which the guide uses. Re-check every February with the seed fees, and update `PERMIT_GUIDE_CHECKED_ON`.

## Analytics

`guide_opened` with `guide: 'permits'`. The calendar and the wallet send no new event; the wallet's date never leaves the account.

## Tests

`app/src/lib/__tests__/seasons-permits.test.ts` (season rule for 2025 to 2028 and the catalog window, the wallet's choices and lines, saved and bubble rows, guide facts and copy rules, notification routes and defaults), `app/src/__tests__/seasons-permits.test.tsx` (the three screens and the new switches), `supabase/tests/alerts_permits_test.sql` (wallet RLS, columns, trigger, reminder, purge, deletion).
