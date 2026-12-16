import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_PRICES, NYC_PARKS_ACCESS_NOTE, NYC_PARKS_FEES_URL, NYC_PARKS_PRICES, NYC_PARKS_RESERVATION_ACCESS_NOTE,
  nycParksPrices, takesParksReservations, NYC_PARKS_PERMIT_PRICES, priceErrors, priceListErrors, pricePlan, priceRows,
} from '../src/prices.ts';
import type { SeedPrice } from '../src/types.ts';

const ok: SeedPrice = {
  kind: 'court_time', label: 'Non-members, prime time', amount_cents: 7900, max_cents: 26300, unit: 'hour',
  note: 'Sept to May', url: null, source_url: 'https://example.org/rates', checked_on: '2026-12-15',
};
const p = (over: Partial<SeedPrice>): SeedPrice => ({ ...ok, ...over });
const has = (over: Partial<SeedPrice>, re: RegExp) =>
  assert.ok(priceErrors(p(over), '2026-12-15').some((e) => re.test(e)), `expected ${re} for ${JSON.stringify(over)}`);

test('a price needs a real amount, a known kind and unit, and an https source read in the past', () => {
  assert.deepEqual(priceErrors(ok, '2026-12-15'), []);
  assert.deepEqual(priceErrors(p({ max_cents: null, note: null }), '2026-12-15'), []);
  has({ kind: 'donation' as never }, /kind/);
  has({ unit: 'week' as never }, /unit/);
  has({ amount_cents: 79.5 }, /whole cents/);
  has({ amount_cents: -1 }, /whole cents/);
  has({ max_cents: 7900 }, /above amount_cents/);
  has({ max_cents: 100 }, /above amount_cents/);
  has({ label: '' }, /label/);
  has({ label: 'x'.repeat(81) }, /label/);
  has({ note: '' }, /note/);
  has({ note: 'n'.repeat(201) }, /note/);
  has({ source_url: 'http://example.org/rates' }, /source_url/);
  has({ source_url: 'https://www.google.com/maps/place/x' }, /Google/);
  has({ url: 'https://maps.app.goo.gl/abc' }, /Google/);
  has({ url: 'ftp://example.org' }, /url must be/);
  has({ checked_on: '2027-01-01' }, /past ISO date/);
  has({ checked_on: 'yesterday' }, /past ISO date/);
  has({ label: 'Members \u2014 prime' }, /em dash/);
});

test('a list is capped and errors name the position', () => {
  assert.deepEqual(priceListErrors([ok, p({ max_cents: 1 })], '2026-12-15'), ['price 1: max_cents must be null or above amount_cents']);
  assert.match(priceListErrors(Array.from({ length: MAX_PRICES + 1 }, () => ok), '2026-12-15')[0], /at most/);
  assert.deepEqual(priceListErrors(undefined as never), ['prices must be an array']);
});

test('rows keep display order, the source and the date, and refuse a bad price', () => {
  const rows = priceRows('court-1', [ok, p({ kind: 'membership', unit: 'year', max_cents: null, url: 'https://example.org/join' })]);
  assert.deepEqual(rows.map((r) => [r.court_id, r.position, r.kind]), [['court-1', 0, 'court_time'], ['court-1', 1, 'membership']]);
  assert.equal(rows[0].source_url, 'https://example.org/rates');
  assert.equal(rows[0].checked_on, '2026-12-15');
  assert.equal(rows[0].url, null);
  assert.equal(rows[1].url, 'https://example.org/join');
  assert.throws(() => priceRows('court-1', [p({ source_url: 'http://x.org' })]), /court-1/);
});

test('a load replaces prices only for courts that carry a list, even an empty one', () => {
  const ids = new Map([['nyc_parks/Q1', 'id-q1'], ['paume_curated/club', 'id-club'], ['osm/w1', 'id-w1']]);
  const plan = pricePlan(
    [
      { sourceName: 'nyc_parks', sourceId: 'Q1', prices: [ok, ok] },
      { sourceName: 'paume_curated', sourceId: 'club', prices: [] },
      { sourceName: 'osm', sourceId: 'w1' },
      { sourceName: 'paume_curated', sourceId: 'new-venue', prices: [ok] },
    ],
    ids,
  );
  assert.deepEqual(plan.replace, ['id-q1', 'id-club'], 'the empty list clears old prices; OSM is left alone');
  assert.equal(plan.rows.length, 2);
  assert.ok(plan.rows.every((r) => r.court_id === 'id-q1'));
  assert.deepEqual(plan.missing, ['paume_curated/new-venue']);
});

test('NYC Parks fees match the section 2-09 schedule and are valid', () => {
  assert.deepEqual(priceListErrors(NYC_PARKS_PRICES), []);
  const cents = Object.fromEntries(NYC_PARKS_PRICES.map((x) => [x.label, [x.amount_cents, x.unit]]));
  assert.deepEqual(cents['Season permit, adults 18 to 61'], [10000, 'season']);
  assert.deepEqual(cents['Season permit, seniors 62 and up'], [2000, 'season']);
  assert.deepEqual(cents['Season permit, under 18'], [1000, 'season']);
  assert.deepEqual(cents['Single play permit'], [1500, 'visit']);
  assert.deepEqual(cents['Reserve a court online'], [1500, 'hour']);
  assert.ok(NYC_PARKS_PRICES.every((x) => x.source_url === NYC_PARKS_FEES_URL && x.source_url.startsWith('https://www.nycgovparks.org/')));
  for (const note of [NYC_PARKS_ACCESS_NOTE, NYC_PARKS_RESERVATION_ACCESS_NOTE]) {
    assert.ok(note.length <= 280 && !note.includes('\u2014'));
  }
});

test('the reservation fee shows only at the parks NYC Parks lists for reservations', () => {
  for (const park of ['Central Park', 'Riverside Park', 'McCarren Park', 'Randalls Island Park', "Randall's Island Park", 'Queensboro Oval', 'Alley Pond Park', 'Cunningham Park', 'Mill Pond Park', 'East River Park']) {
    assert.equal(takesParksReservations(park), true, park);
    assert.ok(nycParksPrices(park).some((p) => p.kind === 'court_time'), park);
  }
  for (const park of ['Fort Greene Park', 'Prospect Park', 'Flushing Meadows Corona Park', 'Grand Central Parkway Extension', 'Central Park South', null]) {
    assert.equal(takesParksReservations(park), false, String(park));
    assert.deepEqual(nycParksPrices(park), NYC_PARKS_PERMIT_PRICES);
  }
});
