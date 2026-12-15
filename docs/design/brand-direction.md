# Brand direction (default until the founder supplies one)

## The idea

Paume comes from jeu de paume, the original tennis, and the 1789 Tennis Court Oath, signed on a paume court in Versailles: names, one court, one date. Every check-in repeats that gesture: "[username] lusi hic, [date], [court]" ("I played here").

## Look

A player's sketchbook. Line drawings of courts from above, nets, balls, chalk lines, clay. Flat chalk-white paper by default, a dark court-at-night ground when the player picks the Dark theme in settings (founder decision 2026-12-15: the app opens light whatever the phone is set to).

## Color

| Role | Color |
| --- | --- |
| Clay (accent, stamp ink) | clay orange |
| Grass | grass green |
| Hard court | hard-court blue |
| Paper | chalk white |
| Rare highlight | ball yellow, used sparingly |

Exact values and contrast tests live in `app/src/constants/theme.ts` and `app/src/lib/__tests__/theme.test.ts`.

## Type

Kept from the Fuit template for now: EB Garamond for court names and the stamp (upright only), Hanken Grotesk for UI. A brand-designer task can revisit.

## Guardrails

The design taste list in `.claude/skills/paume-standards/references/design-taste.md`: no pills, gradients, eyebrows, ALL CAPS subtitles, mono decoration, italics-heavy type, Instrument Serif, negative tracking, bordered boxes everywhere, or periods in titles.

## Open for later

Wordmark, illustrations for empty states, store screenshots. The app icon is done: an EB Garamond P with a net in its counter, sources in `docs/design/icon/` (see `docs/decisions.md`).
