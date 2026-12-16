// Hand-curated venues (seed/data/nyc-indoor.json) to Paume courts.
//
// Facts come from each venue's own site or an NYC Parks page, entered by hand with the
// URL kept. Coordinates come only from OpenStreetMap or OSM Nominatim, never Google
// (its terms forbid storing anything but place ids); a row with OSM coordinates carries
// source_license 'ODbL-1.0', a row whose facts and coordinates are all hand-entered
// carries 'facts'. Rows stay separate from NYC Parks and OSM rows (no field merging).
//
// NYC Parks winter bubbles are their own rows (indoor, seasonal), separate from the
// outdoor Parks rows at the same park: outdoor rows stay out of season in winter, the
// bubble rows are in season (docs/decisions.md, winter catalog entry). Since 2026-12-16 the
// two rows are one venue for players (courts.venue_id, linked by link_venues after load);
// `parks_site` names the Parks site a bubble belongs to.

import { inNyc } from '../geo.ts';
import { type CourtHours, hoursErrors } from '../hours.ts';
import { MAX_ACCESS_NOTE, priceListErrors } from '../prices.ts';
import { isGoogleUrl, isHttpsUrl, isWebUrl } from '../urls.ts';
import type { CourtAccess, CourtSurface, SeedCourt, SeedPrice } from '../types.ts';

export const CURATED_SOURCE = 'paume_curated';
export const FACTS_LICENSE = 'facts';
export const ODBL = 'ODbL-1.0';

export const BOROUGHS = ['Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island'] as const;
const SURFACES: CourtSurface[] = ['hard', 'clay', 'green_clay', 'grass', 'artificial_grass', 'carpet', 'other', 'unknown'];
/** Curated venues are places a player can book; private and school courts never belong here. */
const ACCESS: CourtAccess[] = ['public', 'permit', 'pay_and_play', 'members', 'unknown'];
const COORDINATE_SOURCES = ['osm', 'nominatim'] as const;

export type CoordinateSource = (typeof COORDINATE_SOURCES)[number];

export type CuratedVenue = {
  id: string;
  name: string;
  address: string;
  borough: string;
  /**
   * The NYC Parks site this venue shares, by its Parks name ("Queensboro Oval"), when the
   * venue is a bubble or concession over Parks courts. link_venues joins the two rows into
   * one venue (docs/specs/courts-catalog.md section 5). Omitted or null otherwise.
   */
  parks_site?: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinate_source: CoordinateSource | null;
  /** Free-text queries for OSM Nominatim, tried in order when coordinates are null. */
  geocode_queries: string[];
  /** What Nominatim matched, kept so a reviewer can check the pin. */
  geocode_match?: { query: string; osm_type: string; osm_id: number; display_name: string };
  indoor: boolean;
  surfaces: CourtSurface[];
  court_count: number | null;
  access: CourtAccess;
  season_open_md: number | null;
  season_close_md: number | null;
  lit: boolean | null;
  operator: string | null;
  booking_url: string | null;
  /** The venue's own homepage (https). */
  website_url: string | null;
  /** One or two sentences for players: who can book, open or reserved courts, how far ahead. */
  access_note: string | null;
  /** Published prices, each with the page it was read on (docs/specs/court-access.md). */
  prices: SeedPrice[];
  /**
   * Weekly opening hours, New York time (src/hours.ts), as posted on `hours_source_url` on
   * `hours_checked_on`. Null when the venue publishes none or the page is not clear: a wrong
   * close time would cost real players their points. Omitted means null.
   */
  hours?: CourtHours | null;
  hours_source_url?: string | null;
  hours_checked_on?: string | null;
  /** 'closed' for a venue shut for now (renovation); omitted means open. */
  status?: 'open' | 'closed';
  source_url: string;
  source_license: string;
  /** Name, address, indoor play and access confirmed on the venue's site or an NYC Parks page. */
  confirmed: boolean;
  confirmed_on: string;
  notes: string;
};

export type CuratedFile = { about: string; venues: CuratedVenue[] };

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isMonthDay(md: unknown): md is number {
  if (typeof md !== 'number' || !Number.isInteger(md)) return false;
  const m = Math.floor(md / 100);
  const d = md % 100;
  return m >= 1 && m <= 12 && d >= 1 && d <= DAYS_IN_MONTH[m - 1];
}

export { isGoogleUrl };

/** Every problem with one venue, as readable strings. Empty when the venue is valid. */
export function venueErrors(v: CuratedVenue, today = new Date().toISOString().slice(0, 10)): string[] {
  const e: string[] = [];
  const req = (ok: boolean, msg: string) => {
    if (!ok) e.push(msg);
  };
  req(typeof v.id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.id), 'id must be a lowercase slug');
  req(typeof v.name === 'string' && v.name.trim().length >= 1 && v.name.length <= 120, 'name must be 1 to 120 characters');
  req(typeof v.address === 'string' && v.address.trim().length > 5, 'address is required');
  req((BOROUGHS as readonly string[]).includes(v.borough), `borough must be one of ${BOROUGHS.join(', ')}`);
  req(
    v.parks_site == null || (typeof v.parks_site === 'string' && v.parks_site.trim().length >= 1 && v.parks_site.length <= 120),
    'parks_site must be null or a NYC Parks site name of 1 to 120 characters',
  );
  req(v.indoor === true, 'curated venues are indoor or seasonal bubbles (indoor true)');
  req(Array.isArray(v.surfaces) && v.surfaces.length > 0 && v.surfaces.every((s) => SURFACES.includes(s)), 'surfaces must be valid court_surface values');
  req(!(v.surfaces?.includes('unknown') && v.surfaces.length > 1), "'unknown' cannot sit beside a known surface");
  req(v.court_count === null || (Number.isInteger(v.court_count) && v.court_count >= 1 && v.court_count <= 200), 'court_count must be null or 1 to 200');
  req(ACCESS.includes(v.access), `access must be one of ${ACCESS.join(', ')} (never private or school)`);
  req(!(v.confirmed && v.access === 'unknown'), 'a confirmed venue needs a confirmed access');
  req((v.season_open_md === null) === (v.season_close_md === null), 'season needs both open and close, or neither');
  if (v.season_open_md !== null) req(isMonthDay(v.season_open_md), 'season_open_md must be a real month-day (e.g. 1015)');
  if (v.season_close_md !== null) req(isMonthDay(v.season_close_md), 'season_close_md must be a real month-day (e.g. 427)');
  req(v.lit === null || typeof v.lit === 'boolean', 'lit must be true, false or null');
  req(isWebUrl(v.source_url), 'source_url must be a URL');
  req(v.booking_url === null || isWebUrl(v.booking_url), 'booking_url must be a URL or null');
  req(v.website_url === null || isHttpsUrl(v.website_url), 'website_url must be an https URL or null');
  for (const u of [v.source_url, v.booking_url, v.website_url]) if (typeof u === 'string') req(!isGoogleUrl(u), `Google URL not allowed: ${u}`);
  req(
    v.access_note === null ||
      (typeof v.access_note === 'string' && v.access_note.trim().length > 0 && v.access_note.length <= MAX_ACCESS_NOTE && !v.access_note.includes('\u2014')),
    `access_note must be null or 1 to ${MAX_ACCESS_NOTE} characters, no em dashes`,
  );
  req(v.status === undefined || v.status === 'open' || v.status === 'closed', "status must be 'open' or 'closed' when set");
  for (const err of priceListErrors(v.prices, today)) e.push(err);
  for (const err of hoursErrors(v.hours ?? null)) e.push(err);
  if (v.hours != null) {
    req(isHttpsUrl(v.hours_source_url) && !isGoogleUrl(v.hours_source_url!), 'hours need an https hours_source_url (not Google)');
    req(
      typeof v.hours_checked_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.hours_checked_on) && v.hours_checked_on <= today,
      'hours need hours_checked_on, a past ISO date',
    );
  } else {
    req(v.hours_source_url == null && v.hours_checked_on == null, 'hours_source_url and hours_checked_on go with hours');
  }
  req(typeof v.confirmed === 'boolean', 'confirmed must be true or false');
  req(typeof v.confirmed_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.confirmed_on) && v.confirmed_on <= today, 'confirmed_on must be a past ISO date');
  req(typeof v.notes === 'string', 'notes must be a string');
  req(Array.isArray(v.geocode_queries) && v.geocode_queries.every((q) => typeof q === 'string' && q.trim().length > 0), 'geocode_queries must be strings');

  const hasLat = v.latitude !== null;
  const hasLng = v.longitude !== null;
  req(hasLat === hasLng, 'latitude and longitude must both be set or both be null');
  if (hasLat && hasLng) {
    req(inNyc(v.latitude!, v.longitude!), 'coordinates must be inside New York City');
    req(v.coordinate_source !== null && COORDINATE_SOURCES.includes(v.coordinate_source), 'coordinates need coordinate_source osm or nominatim');
  } else {
    req(v.coordinate_source === null, 'coordinate_source must be null without coordinates');
    req(v.geocode_queries?.length > 0, 'a venue without coordinates needs geocode_queries');
  }
  // License follows how the row was built: OSM-derived coordinates make it ODbL.
  const expected = v.coordinate_source ? ODBL : FACTS_LICENSE;
  req(v.source_license === expected, `source_license must be '${expected}' for coordinate_source ${v.coordinate_source ?? 'null'}`);
  return e;
}

/** Errors for the whole file, prefixed by venue id; duplicate ids included. */
export function fileErrors(file: CuratedFile, today?: string): string[] {
  const out: string[] = [];
  if (!Array.isArray(file?.venues)) return ['venues must be an array'];
  const seen = new Set<string>();
  for (const v of file.venues) {
    if (seen.has(v.id)) out.push(`${v.id}: duplicate id`);
    seen.add(v.id);
    for (const err of venueErrors(v, today)) out.push(`${v.id ?? '?'}: ${err}`);
  }
  return out;
}

/**
 * Venues to seed courts. Confirmed venues load approved and open; unconfirmed ones, and
 * any whose pin was geocoded in this run and not yet committed, load needs_review (shown
 * with a note, no points). Venues without coordinates are skipped and reported.
 */
export function mapCurated(
  venues: CuratedVenue[],
  opts: { pendingPins?: ReadonlySet<string> } = {},
): { courts: SeedCourt[]; skipped: string[] } {
  const courts: SeedCourt[] = [];
  const skipped: string[] = [];
  for (const v of venues) {
    const errors = venueErrors(v);
    if (errors.length) throw new Error(`curated venue ${v.id}: ${errors.join('; ')}`);
    if (v.latitude === null || v.longitude === null) {
      skipped.push(v.id);
      continue;
    }
    const pendingPin = opts.pendingPins?.has(v.id) ?? false;
    const reasons = [
      v.confirmed ? null : `unconfirmed: ${v.notes}`,
      pendingPin ? 'pin geocoded in CI: check it and commit it to seed/data/nyc-indoor.json' : null,
    ].filter(Boolean);
    courts.push({
      sourceName: CURATED_SOURCE,
      sourceId: v.id,
      sourceUrl: v.source_url,
      sourceLicense: v.source_license,
      name: v.name,
      latitude: v.latitude,
      longitude: v.longitude,
      courtCount: v.court_count,
      surfaces: v.surfaces,
      indoor: true,
      lit: v.lit,
      access: v.access,
      status: v.status ?? 'open',
      reviewStatus: reasons.length ? 'needs_review' : 'approved',
      reviewReason: reasons.length ? reasons.join('; ') : null,
      seasonOpenMd: v.season_open_md,
      seasonCloseMd: v.season_close_md,
      borough: v.borough,
      address: v.address,
      bookingUrl: v.booking_url,
      operator: v.operator,
      websiteUrl: v.website_url,
      accessNote: v.access_note,
      accessCheckedOn: v.confirmed_on,
      prices: v.prices,
      hours: v.hours ?? null,
      sourceRecord: {
        confirmed: v.confirmed,
        confirmed_on: v.confirmed_on,
        coordinate_source: v.coordinate_source,
        geocode_match: v.geocode_match ?? null,
        notes: v.notes,
        // Where and when the hours were read; courts.hours holds the hours themselves.
        hours_source_url: v.hours_source_url ?? null,
        hours_checked_on: v.hours_checked_on ?? null,
        // Read by link_venues (supabase/migrations/20261224100000_venues.sql).
        parks_site: v.parks_site ?? null,
      },
    });
  }
  return { courts, skipped };
}
