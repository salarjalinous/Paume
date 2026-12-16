import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { geocodeMissing, NOMINATIM_GAP_MS, nominatimUrl } from '../src/curated/geocode.ts';
import {
  BOROUGHS, type CuratedFile, type CuratedVenue, CURATED_SOURCE, fileErrors, isGoogleUrl, isMonthDay, mapCurated, venueErrors,
} from '../src/curated/map.ts';
import { inNyc } from '../src/geo.ts';

const file = JSON.parse(await readFile(new URL('../data/nyc-indoor.json', import.meta.url), 'utf8')) as CuratedFile;
const venues = file.venues;

/** Mirrors public.court_in_season (month * 100 + day, wrapping allowed). */
const inSeason = (open: number | null, close: number | null, md: number) =>
  open === null || close === null ? true : open <= close ? md >= open && md <= close : md >= open || md <= close;

const base: CuratedVenue = {
  id: 'test-club', name: 'Test Club', address: '1 Test Street, New York, NY', borough: 'Manhattan',
  latitude: 40.76, longitude: -73.99, coordinate_source: 'nominatim', geocode_queries: ['1 Test Street, New York'],
  indoor: true, surfaces: ['hard'], court_count: 4, access: 'pay_and_play', season_open_md: null, season_close_md: null,
  lit: true, operator: null, booking_url: 'https://example.org/book', website_url: null, access_note: null, prices: [],
  source_url: 'https://example.org', source_license: 'ODbL-1.0', confirmed: true, confirmed_on: '2026-12-15', notes: '',
};
const v = (over: Partial<CuratedVenue>): CuratedVenue => ({ ...base, ...over });

// Every curated row, one test each -------------------------------------------------

test('the curated file is valid as a whole (no errors, unique ids)', () => {
  assert.deepEqual(fileErrors(file), []);
  assert.equal(new Set(venues.map((x) => x.id)).size, venues.length);
});

for (const venue of venues) {
  test(`curated venue ${venue.id}`, () => {
    assert.deepEqual(venueErrors(venue), [], 'venueErrors');
    // Required fields and enums, spelled out so a failure names the field.
    assert.ok(venue.name && venue.address, 'name and address');
    assert.ok((BOROUGHS as readonly string[]).includes(venue.borough), 'borough');
    assert.equal(venue.indoor, true, 'indoor');
    assert.notEqual(venue.access, 'private', 'never private (Rule 1)');
    assert.notEqual(venue.access, 'school');
    assert.equal(venue.season_open_md === null, venue.season_close_md === null, 'season pair');
    if (venue.season_open_md !== null) {
      assert.ok(isMonthDay(venue.season_open_md) && isMonthDay(venue.season_close_md), 'season month-days');
      assert.ok(inSeason(venue.season_open_md, venue.season_close_md, 110), 'a seasonal bubble is open on launch day, Jan 10');
      assert.ok(!inSeason(venue.season_open_md, venue.season_close_md, 715), 'a seasonal bubble is not in season in July');
    }
    if (venue.latitude !== null) assert.ok(inNyc(venue.latitude, venue.longitude!), 'coordinates inside NYC');
    assert.ok(!isGoogleUrl(venue.source_url), 'no Google source');
    if (venue.booking_url) assert.ok(!isGoogleUrl(venue.booking_url), 'no Google booking link');
    assert.equal(venue.source_license, venue.coordinate_source ? 'ODbL-1.0' : 'facts', 'license matches how coordinates were obtained');
    if (!venue.confirmed) assert.match(venue.notes, /^Unconfirmed/, 'unconfirmed rows say why');
    // Prices are first-party facts with a source and a date (docs/specs/court-access.md).
    for (const price of venue.prices) {
      assert.ok(price.source_url.startsWith('https://'), 'price source is https');
      assert.ok(!/yelp|bounce\.game|classpass|tripadvisor/i.test(price.source_url), 'no third-party price sources');
      assert.ok(price.checked_on <= new Date().toISOString().slice(0, 10), 'price checked in the past');
    }
  });
}

test('at least 15 venues are confirmed, and every borough has one', () => {
  const confirmed = venues.filter((x) => x.confirmed);
  assert.ok(confirmed.length >= 15, `${confirmed.length} confirmed`);
  for (const b of BOROUGHS) assert.ok(venues.some((x) => x.borough === b), `no venue in ${b}`);
});

test('NYC Parks winter bubbles are their own seasonal rows (D1)', () => {
  const bubbles = ['alley-pond-tennis-center', 'cunningham-tennis-center', 'mccarren-tennis-center', 'prospect-park-tennis-center',
    'cary-leeds-center', 'stadium-tennis-center', 'sutton-east-tennis', 'matchpoint-bensonhurst'];
  for (const id of bubbles) {
    const b = venues.find((x) => x.id === id);
    assert.ok(b, `${id} missing`);
    assert.ok(b.season_open_md !== null && b.season_open_md >= 1001, `${id} opens in the fall`);
    assert.ok(b.season_close_md !== null && b.season_close_md <= 531, `${id} closes in the spring`);
  }
});

test('NYC Parks bubbles and concessions name their Parks site, so they link into one venue', () => {
  const sites: Record<string, string> = {
    'alley-pond-tennis-center': 'Alley Athletic Playground',
    'cunningham-tennis-center': 'Cunningham Park',
    'mccarren-tennis-center': 'McCarren Park',
    'prospect-park-tennis-center': 'Parade Ground',
    'cary-leeds-center': 'Crotona Park',
    'stadium-tennis-center': 'Mill Pond Park',
    'sutton-east-tennis': 'Queensboro Oval',
    'sportime-randalls-island': "Randall's Island Park",
    'matchpoint-bensonhurst': 'Bensonhurst Park',
  };
  for (const [id, site] of Object.entries(sites)) assert.equal(venues.find((x) => x.id === id)?.parks_site, site, id);
  // Venues that are not on Parks land name none.
  for (const x of venues) if (!(x.id in sites)) assert.ok(x.parks_site == null, `${x.id} names a Parks site`);
});

// Validation catches bad rows ------------------------------------------------------

test('validation rejects bad rows', () => {
  assert.deepEqual(venueErrors(base), []);
  const has = (over: Partial<CuratedVenue>, re: RegExp) => assert.ok(venueErrors(v(over)).some((e) => re.test(e)), `expected ${re}`);
  has({ source_url: 'https://www.google.com/maps/place/x' }, /Google/);
  has({ booking_url: 'https://maps.app.goo.gl/abc' }, /Google/);
  has({ latitude: 40.95, longitude: -73.9 }, /inside New York City/);
  has({ latitude: null }, /both be set/);
  has({ season_open_md: 1015 }, /both open and close/);
  has({ season_open_md: 230, season_close_md: 427 }, /real month-day/);
  has({ access: 'private' }, /never private/);
  has({ access: 'school' }, /never private or school/);
  has({ access: 'unknown' }, /confirmed access/);
  has({ indoor: false }, /indoor true/);
  has({ surfaces: ['hard', 'unknown'] }, /unknown/);
  has({ surfaces: ['dirt' as never] }, /surfaces/);
  has({ borough: 'Yonkers' }, /borough/);
  has({ source_license: 'facts' }, /ODbL-1.0/);
  has({ latitude: null, longitude: null, coordinate_source: null, source_license: 'ODbL-1.0' }, /'facts'/);
  has({ latitude: null, longitude: null, coordinate_source: null, source_license: 'facts', geocode_queries: [] }, /geocode_queries/);
  has({ confirmed_on: '2099-01-01' }, /past ISO date/);
  has({ court_count: 0 }, /court_count/);
  has({ website_url: 'http://example.org' }, /website_url/);
  has({ website_url: 'https://www.google.com/maps/place/x' }, /Google/);
  has({ access_note: '' }, /access_note/);
  has({ access_note: 'a'.repeat(281) }, /access_note/);
  has({ access_note: 'Members \u2014 only' }, /access_note/);
  has({ status: 'removed' as never }, /status/);
  has({ prices: [{ kind: 'court_time', label: 'x', amount_cents: 100, max_cents: null, unit: 'hour', note: null, source_url: 'http://x.org', checked_on: '2026-12-15' }] }, /price 0: source_url/);
  has({ prices: undefined as never }, /prices must be an array/);
  has({ parks_site: '' }, /parks_site/);
  has({ parks_site: 'x'.repeat(121) }, /parks_site/);
  assert.deepEqual(venueErrors(v({ parks_site: 'McCarren Park' })), []);
  assert.deepEqual(venueErrors(v({ access: 'unknown', confirmed: false })), []);
  assert.deepEqual(fileErrors({ about: '', venues: [base, base] }), ['test-club: duplicate id']);
  assert.equal(isGoogleUrl('https://goodtennis.example.org'), false);
  assert.equal(isMonthDay(229), true);
  assert.equal(isMonthDay(1301), false);
});

// Mapping to seed courts -----------------------------------------------------------

test('confirmed venues load approved, open, indoor, with season and booking link', () => {
  const { courts, skipped } = mapCurated([v({ season_open_md: 1015, season_close_md: 427, operator: 'Op' })]);
  assert.deepEqual(skipped, []);
  const c = courts[0];
  assert.equal(c.sourceName, CURATED_SOURCE);
  assert.equal(c.sourceId, 'test-club');
  assert.equal(c.reviewStatus, 'approved');
  assert.equal(c.reviewReason, null);
  assert.equal(c.status, 'open');
  assert.equal(c.indoor, true);
  assert.equal(c.access, 'pay_and_play');
  assert.equal(c.seasonOpenMd, 1015);
  assert.equal(c.seasonCloseMd, 427);
  assert.equal(c.sourceLicense, 'ODbL-1.0');
  assert.equal(c.bookingUrl, 'https://example.org/book');
  assert.equal(c.operator, 'Op');
  assert.deepEqual(c.prices, []);
  assert.equal(c.accessCheckedOn, '2026-12-15');
});

test('access details and prices travel with the venue, and a closed venue loads closed', () => {
  const price = { kind: 'membership' as const, label: 'Adult membership', amount_cents: 68500, max_cents: null, unit: 'year' as const, note: null, source_url: 'https://example.org/rates', checked_on: '2026-12-15' };
  const { courts } = mapCurated([v({ website_url: 'https://example.org', access_note: 'Members only.', prices: [price], status: 'closed' })]);
  assert.equal(courts[0].websiteUrl, 'https://example.org');
  assert.equal(courts[0].accessNote, 'Members only.');
  assert.deepEqual(courts[0].prices, [price]);
  assert.equal(courts[0].status, 'closed');
});

test('the Parks site travels in the source record for link_venues', () => {
  const { courts } = mapCurated([v({ parks_site: 'Queensboro Oval' }), v({ id: 'plain' })]);
  assert.equal((courts[0].sourceRecord as { parks_site: string | null }).parks_site, 'Queensboro Oval');
  assert.equal((courts[1].sourceRecord as { parks_site: string | null }).parks_site, null);
});

test('unconfirmed venues and uncommitted CI pins load needs_review; venues without coordinates are skipped', () => {
  const noPin = v({ id: 'no-pin', latitude: null, longitude: null, coordinate_source: null, source_license: 'facts' });
  const { courts, skipped } = mapCurated(
    [v({ id: 'unsure', confirmed: false, access: 'unknown', notes: 'Unconfirmed: no terms' }), v({ id: 'ci-pin' }), noPin],
    { pendingPins: new Set(['ci-pin']) },
  );
  assert.deepEqual(skipped, ['no-pin']);
  assert.deepEqual(courts.map((c) => [c.sourceId, c.reviewStatus]), [['unsure', 'needs_review'], ['ci-pin', 'needs_review']]);
  assert.match(courts[0].reviewReason ?? '', /unconfirmed/);
  assert.match(courts[1].reviewReason ?? '', /pin geocoded in CI/);
  assert.throws(() => mapCurated([v({ access: 'private' })]), /never private/);
});

test('the committed file maps without throwing; rows with null coordinates are skipped', () => {
  const { courts, skipped } = mapCurated(venues);
  assert.equal(courts.length + skipped.length, venues.length);
  for (const c of courts) assert.ok(c.reviewStatus === 'approved' || c.reviewStatus === 'needs_review');
});

// Geocoding (Nominatim, CI only) ---------------------------------------------------

test('geocoding fills pins from Nominatim politely and marks them ODbL', async () => {
  const calls: Array<{ url: string; ua: string }> = [];
  const sleeps: number[] = [];
  const answers: Record<string, unknown[]> = {
    'Far Place': [{ lat: '40.95', lon: '-73.90', osm_type: 'way', osm_id: 1, display_name: 'Yonkers' }],
    '1 Test Street, New York': [{ lat: '40.7612345678', lon: '-73.9912345678', osm_type: 'way', osm_id: 42, display_name: 'Test Club, Manhattan' }],
  };
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    const q = new URL(url).searchParams.get('q') ?? '';
    calls.push({ url, ua: (init?.headers as Record<string, string>)['user-agent'] });
    return new Response(JSON.stringify(answers[q] ?? []), { status: 200 });
  }) as typeof fetch;
  const missing = { latitude: null, longitude: null, coordinate_source: null, source_license: 'facts' } as const;
  const input = [
    v({ id: 'placed' }),
    v({ id: 'needs-pin', ...missing, geocode_queries: ['Far Place', '1 Test Street, New York'] }),
    v({ id: 'nowhere', ...missing, geocode_queries: ['Nowhere'] }),
  ];
  const r = await geocodeMissing(input, { userAgent: 'paume-seed/1.0', fetch: fakeFetch, sleep: async (ms) => void sleeps.push(ms) });
  assert.deepEqual(r.geocoded, ['needs-pin']);
  assert.deepEqual(r.failed, ['nowhere']);
  assert.equal(calls.length, 3, 'no request for a venue that already has a pin');
  assert.ok(calls.every((c) => c.ua === 'paume-seed/1.0'));
  assert.deepEqual(sleeps, [NOMINATIM_GAP_MS, NOMINATIM_GAP_MS], 'one request a second at most');
  const placed = r.venues.find((x) => x.id === 'needs-pin')!;
  assert.equal(placed.latitude, 40.761235);
  assert.equal(placed.longitude, -73.991235);
  assert.equal(placed.coordinate_source, 'nominatim');
  assert.equal(placed.source_license, 'ODbL-1.0');
  assert.equal(placed.geocode_match?.osm_id, 42);
  assert.deepEqual(venueErrors(placed), [], 'a geocoded venue is a valid row to commit');
  assert.equal(r.venues.find((x) => x.id === 'nowhere')?.latitude, null);
});

test('the Nominatim query is bounded to NYC and carries no personal data', () => {
  const u = new URL(nominatimUrl('450 West 43rd Street, New York'));
  assert.equal(u.host, 'nominatim.openstreetmap.org');
  assert.equal(u.searchParams.get('bounded'), '1');
  assert.equal(u.searchParams.get('viewbox'), '-74.2591,40.9176,-73.7004,40.4774');
  assert.equal(u.searchParams.get('limit'), '1');
  assert.deepEqual([...u.searchParams.keys()].sort(), ['bounded', 'countrycodes', 'format', 'limit', 'q', 'viewbox']);
});
