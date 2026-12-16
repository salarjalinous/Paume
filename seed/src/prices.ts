// Published prices and access rules (docs/specs/court-access.md).
//
// Every price is a fact read on a first-party page (the venue, its operator, its own booking
// system, or NYC Parks), stored with that page and the date it was read. Nothing from Google,
// Yelp or other directories. The seed is the only writer of court_prices: a load replaces a
// court's prices with the seed's list.

import type { PriceKind, PriceUnit, SeedPrice } from './types.ts';
import { isGoogleUrl, isHttpsUrl } from './urls.ts';

export const PRICE_KINDS: readonly PriceKind[] = ['permit', 'court_time', 'contract', 'membership', 'initiation', 'guest_fee', 'other'];
export const PRICE_UNITS: readonly PriceUnit[] = ['hour', 'visit', 'month', 'season', 'year', 'one_time'];
/** Matches the court_prices position check; a court page shows far fewer. */
export const MAX_PRICES = 12;
export const MAX_ACCESS_NOTE = 280;

const isIsoDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const hasEmDash = (s: string) => s.includes('\u2014');

/** Every problem with one price, as readable strings. Empty when it is valid. */
export function priceErrors(p: SeedPrice, today = new Date().toISOString().slice(0, 10)): string[] {
  const e: string[] = [];
  const req = (ok: boolean, msg: string) => {
    if (!ok) e.push(msg);
  };
  req(PRICE_KINDS.includes(p.kind), `kind must be one of ${PRICE_KINDS.join(', ')}`);
  req(PRICE_UNITS.includes(p.unit), `unit must be one of ${PRICE_UNITS.join(', ')}`);
  req(typeof p.label === 'string' && p.label.trim().length >= 1 && p.label.length <= 80, 'label must be 1 to 80 characters');
  req(Number.isInteger(p.amount_cents) && p.amount_cents >= 0 && p.amount_cents <= 100_000_000, 'amount_cents must be whole cents');
  req(p.max_cents === null || (Number.isInteger(p.max_cents) && p.max_cents > p.amount_cents), 'max_cents must be null or above amount_cents');
  req(p.note === null || (typeof p.note === 'string' && p.note.trim().length >= 1 && p.note.length <= 200), 'note must be null or 1 to 200 characters');
  req(p.url == null || isHttpsUrl(p.url), 'url must be an https URL or null');
  req(isHttpsUrl(p.source_url), 'source_url must be an https URL');
  for (const u of [p.url, p.source_url]) if (typeof u === 'string') req(!isGoogleUrl(u), `Google URL not allowed: ${u}`);
  req(isIsoDate(p.checked_on) && p.checked_on <= today, 'checked_on must be a past ISO date');
  for (const t of [p.label, p.note]) if (typeof t === 'string') req(!hasEmDash(t), 'no em dashes in copy');
  return e;
}

/** Errors for a court's whole list, prefixed by position. */
export function priceListErrors(prices: SeedPrice[], today?: string): string[] {
  if (!Array.isArray(prices)) return ['prices must be an array'];
  const out = prices.length > MAX_PRICES ? [`at most ${MAX_PRICES} prices`] : [];
  prices.forEach((p, i) => {
    for (const err of priceErrors(p, today)) out.push(`price ${i}: ${err}`);
  });
  return out;
}

/** Rows for court_prices, in display order. Throws on an invalid price. */
export function priceRows(courtId: string, prices: SeedPrice[]) {
  const errors = priceListErrors(prices);
  if (errors.length) throw new Error(`prices for court ${courtId}: ${errors.join('; ')}`);
  return prices.map((p, position) => ({
    court_id: courtId,
    position,
    kind: p.kind,
    label: p.label,
    amount_cents: p.amount_cents,
    max_cents: p.max_cents,
    unit: p.unit,
    note: p.note,
    url: p.url ?? null,
    source_url: p.source_url,
    checked_on: p.checked_on,
  }));
}

export type PriceRow = ReturnType<typeof priceRows>[number];

/**
 * What a load writes to court_prices: the courts whose prices it replaces (every seeded
 * court that carries a price list, even an empty one) and the new rows. Courts without a
 * list (OSM rows) keep whatever they have. `ids` maps "source_name/source_id" to court id.
 */
export function pricePlan(
  courts: ReadonlyArray<{ sourceName: string; sourceId: string; prices?: SeedPrice[] }>,
  ids: ReadonlyMap<string, string>,
): { replace: string[]; rows: PriceRow[]; missing: string[] } {
  const replace: string[] = [];
  const rows: PriceRow[] = [];
  const missing: string[] = [];
  for (const c of courts) {
    if (c.prices === undefined) continue;
    const key = `${c.sourceName}/${c.sourceId}`;
    const id = ids.get(key);
    if (!id) {
      missing.push(key);
      continue;
    }
    replace.push(id);
    rows.push(...priceRows(id, c.prices));
  }
  return { replace, rows, missing };
}

// NYC Parks -----------------------------------------------------------------------------

/** Official fee schedule: Rules of the City of New York, Title 56, section 2-09. */
export const NYC_PARKS_FEES_URL = 'https://www.nycgovparks.org/rules/section-2-09';
export const NYC_PARKS_PERMIT_URL = 'https://www.nycgovparks.org/permits/tennis-permits/apply';
export const NYC_PARKS_RESERVE_URL = 'https://www.nycgovparks.org/tennisreservation';
export const NYC_PARKS_FEES_CHECKED_ON = '2026-12-15';

const parks = (p: Omit<SeedPrice, 'source_url' | 'checked_on'>): SeedPrice => ({
  ...p,
  source_url: NYC_PARKS_FEES_URL,
  checked_on: NYC_PARKS_FEES_CHECKED_ON,
});

/** Permit fees, the same at every NYC Parks outdoor court. */
export const NYC_PARKS_PERMIT_PRICES: SeedPrice[] = [
  parks({ kind: 'permit', label: 'Season permit, adults 18 to 61', amount_cents: 10_000, max_cents: null, unit: 'season', note: '$90 with IDNYC', url: NYC_PARKS_PERMIT_URL }),
  parks({ kind: 'permit', label: 'Season permit, seniors 62 and up', amount_cents: 2_000, max_cents: null, unit: 'season', note: null, url: NYC_PARKS_PERMIT_URL }),
  parks({ kind: 'permit', label: 'Season permit, under 18', amount_cents: 1_000, max_cents: null, unit: 'season', note: null, url: NYC_PARKS_PERMIT_URL }),
  parks({ kind: 'permit', label: 'Single play permit', amount_cents: 1_500, max_cents: null, unit: 'visit', note: 'One hour of singles or two hours of doubles', url: null }),
];

/** The online reservation fee, listed only at the parks that take reservations. */
export const NYC_PARKS_RESERVATION_PRICE: SeedPrice = parks({
  kind: 'court_time',
  label: 'Reserve a court online',
  amount_cents: 1_500,
  max_cents: null,
  unit: 'hour',
  note: 'Per court, up to 7 days ahead, never the same day; one reservation a day. Every player still needs a permit.',
  url: NYC_PARKS_RESERVE_URL,
});

/**
 * Tennis fees at a Parks site that takes reservations. A permit is needed from the first
 * Saturday in April to the Sunday before Thanksgiving; each player needs one.
 */
export const NYC_PARKS_PRICES: SeedPrice[] = [...NYC_PARKS_PERMIT_PRICES, NYC_PARKS_RESERVATION_PRICE];

/**
 * The parks NYC Parks lists for online tennis reservations, as read on
 * NYC_PARKS_RESERVE_URL on NYC_PARKS_RESERVATIONS_CHECKED_ON (Riverside Park has two
 * reservation sites, 96th and 119th Streets). Compared as letters only, so "Randall's
 * Island Park" and "Randalls Island Park" match. Re-check each February with the fees.
 */
export const NYC_PARKS_RESERVATIONS_CHECKED_ON = '2026-12-16';
export const NYC_PARKS_RESERVATION_PARKS: readonly string[] = [
  'Alley Pond Park',
  'Central Park',
  'Cunningham Park',
  'East River Park',
  'John V. Lindsay East River Park',
  'McCarren Park',
  'Mill Pond Park',
  'Queensboro Oval',
  "Randall's Island Park",
  "Randall's Island",
  'Riverside Park',
];

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const RESERVATION_KEYS = new Set(NYC_PARKS_RESERVATION_PARKS.map(letters));

/** True when the park (its Parks sign name) takes online tennis reservations. */
export function takesParksReservations(parkName: string | null | undefined): boolean {
  return !!parkName && RESERVATION_KEYS.has(letters(parkName));
}

/** Prices for one Parks site: permits everywhere, the reservation fee only where it applies. */
export function nycParksPrices(parkName: string | null | undefined): SeedPrice[] {
  return takesParksReservations(parkName) ? NYC_PARKS_PRICES : NYC_PARKS_PERMIT_PRICES;
}

export const NYC_PARKS_OPERATOR = 'NYC Parks';
const PERMIT_RULE =
  'Each player needs a Parks permit, season or single play, from early April to the Sunday before Thanksgiving. ';
/** Parks that take no reservations. */
export const NYC_PARKS_ACCESS_NOTE =
  PERMIT_RULE + 'Courts here are first come, first served; this park does not take online reservations.';
/** Parks that take online reservations. */
export const NYC_PARKS_RESERVATION_ACCESS_NOTE =
  PERMIT_RULE +
  'This park takes online reservations: a player with a reservation for that hour goes first, others play first come, first served.';

export function nycParksAccessNote(parkName: string | null | undefined): string {
  return takesParksReservations(parkName) ? NYC_PARKS_RESERVATION_ACCESS_NOTE : NYC_PARKS_ACCESS_NOTE;
}
