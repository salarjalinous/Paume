import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { type CuratedFile, type CuratedVenue, mapCurated, venueErrors } from '../src/curated/map.ts';
import { DAYS, everyDay, hhmmMinutes, hoursErrors, NYC_PARKS_HOURS } from '../src/hours.ts';
import { mapParks } from '../src/nycparks/map.ts';
import { courtRow, refreshPatch } from '../src/rows.ts';
import type { SeedCourt } from '../src/types.ts';

const file = JSON.parse(await readFile(new URL('../data/nyc-indoor.json', import.meta.url), 'utf8')) as CuratedFile;

// The validator mirrors public.court_hours_valid ----------------------------------------

test('hhmmMinutes reads 00:00 to 24:00 and nothing else (mirrors public.hhmm_minutes)', () => {
  assert.equal(hhmmMinutes('00:00'), 0);
  assert.equal(hhmmMinutes('07:30'), 450);
  assert.equal(hhmmMinutes('23:59'), 1439);
  assert.equal(hhmmMinutes('24:00'), 1440);
  for (const bad of ['24:01', '25:00', '7:00', '07:60', '0700', '', null, 700]) assert.equal(hhmmMinutes(bad), null, String(bad));
});

test('valid hours pass: null, one day, split days, a day closed, past midnight on the next day', () => {
  assert.deepEqual(hoursErrors(null), []);
  assert.deepEqual(hoursErrors({ mon: [['07:00', '23:00']] }), []);
  assert.deepEqual(hoursErrors({ sat: [['08:00', '12:00'], ['13:00', '24:00']], sun: [['00:00', '01:00'], ['08:00', '22:00']] }), []);
  assert.deepEqual(hoursErrors({ mon: [], tue: [['06:00', '24:00']] }), []);
  assert.deepEqual(hoursErrors(everyDay('06:00', '24:00')), []);
});

test('invalid hours fail the way the database check would', () => {
  const bad: [unknown, RegExp][] = [
    [{}, /not be \{\}/],
    [[], /object or null/],
    ['07:00-23:00', /object or null/],
    [{ monday: [['07:00', '23:00']] }, /unknown day 'monday'/],
    [{ mon: ['07:00', '23:00'] }, /\[open, close\]/],
    [{ mon: [['07:00']] }, /\[open, close\]/],
    [{ mon: [['07:00', '23:00', '24:00']] }, /\[open, close\]/],
    [{ mon: [['7:00', '23:00']] }, /HH:MM/],
    [{ mon: [['22:00', '02:00']] }, /open before it closes/],
    [{ mon: [['08:00', '08:00']] }, /open before it closes/],
    [{ mon: [['00:00', '01:00'], ['02:00', '03:00'], ['04:00', '05:00'], ['06:00', '07:00'], ['08:00', '09:00']] }, /more than 4/],
    [{ mon: 'closed' }, /list of \[open, close\] pairs/],
  ];
  for (const [h, msg] of bad) {
    const errors = hoursErrors(h);
    assert.ok(errors.length > 0, `expected errors for ${JSON.stringify(h)}`);
    assert.match(errors.join('; '), msg, JSON.stringify(h));
  }
});

test('everyDay fills all seven days', () => {
  const h = everyDay('08:00', '22:00');
  assert.deepEqual(Object.keys(h), [...DAYS]);
  assert.deepEqual(h.sun, [['08:00', '22:00']]);
});

// The curated file -----------------------------------------------------------------------

const today = new Date().toISOString().slice(0, 10);

for (const venue of file.venues) {
  test(`hours for ${venue.id} are valid, sourced and dated, or null`, () => {
    assert.ok('hours' in venue, 'every venue states its hours, null when unknown');
    if (venue.hours == null) {
      assert.equal(venue.hours_source_url ?? null, null);
      assert.equal(venue.hours_checked_on ?? null, null);
      return;
    }
    assert.deepEqual(hoursErrors(venue.hours), []);
    assert.match(venue.hours_source_url ?? '', /^https:\/\//, 'hours source is https');
    assert.ok(!/google|yelp|bounce\.game|tripadvisor|classpass/i.test(venue.hours_source_url ?? ''), 'first-party source only');
    assert.match(venue.hours_checked_on ?? '', /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(venue.hours_checked_on! <= today, 'checked in the past');
    // Every listed venue opens every day of the week; a missing day would mean closed.
    assert.deepEqual(Object.keys(venue.hours).sort(), [...DAYS].sort(), 'all seven days listed');
  });
}

test('the closed venue and venues without published hours stay null', () => {
  const byId = new Map(file.venues.map((v) => [v.id, v]));
  for (const id of ['yorkville-tennis-club', 'sutton-east-tennis', 'sportime-randalls-island', 'alley-pond-tennis-center', 'mccarren-tennis-center']) {
    assert.equal(byId.get(id)?.hours, null, id);
  }
  assert.deepEqual(byId.get('cunningham-tennis-center')?.hours, everyDay('06:00', '24:00'));
});

const base: CuratedVenue = {
  id: 'test-club', name: 'Test Club', address: '1 Test Street, New York, NY', borough: 'Manhattan',
  latitude: 40.76, longitude: -73.99, coordinate_source: 'nominatim', geocode_queries: ['1 Test Street, New York'],
  indoor: true, surfaces: ['hard'], court_count: 4, access: 'pay_and_play', season_open_md: null, season_close_md: null,
  lit: true, operator: null, booking_url: 'https://example.org/book', website_url: null, access_note: null, prices: [],
  source_url: 'https://example.org', source_license: 'ODbL-1.0', confirmed: true, confirmed_on: '2026-12-15', notes: '',
};
const v = (over: Partial<CuratedVenue>): CuratedVenue => ({ ...base, ...over });
const sourced = { hours_source_url: 'https://example.org/hours', hours_checked_on: '2026-12-16' };

test('curated hours need a first-party https source and a past date, and only go with hours', () => {
  assert.deepEqual(venueErrors(v({ hours: everyDay('07:00', '23:00'), ...sourced }), '2026-12-16'), []);
  assert.deepEqual(venueErrors(v({}), '2026-12-16'), [], 'hours may be omitted');
  assert.match(venueErrors(v({ hours: everyDay('07:00', '23:00') }), '2026-12-16').join(), /hours_source_url/);
  assert.match(venueErrors(v({ hours: everyDay('07:00', '23:00'), ...sourced, hours_source_url: 'http://example.org' }), '2026-12-16').join(), /https/);
  assert.match(venueErrors(v({ hours: everyDay('07:00', '23:00'), ...sourced, hours_source_url: 'https://maps.google.com/x' }), '2026-12-16').join(), /Google/);
  assert.match(venueErrors(v({ hours: everyDay('07:00', '23:00'), ...sourced, hours_checked_on: '2026-12-17' }), '2026-12-16').join(), /hours_checked_on/);
  assert.match(venueErrors(v({ hours: null, ...sourced }), '2026-12-16').join(), /go with hours/);
  assert.match(venueErrors(v({ hours: { mon: [['23:00', '07:00']] }, ...sourced }), '2026-12-16').join(), /open before it closes/);
  assert.match(venueErrors(v({ hours: {}, ...sourced }), '2026-12-16').join(), /not be \{\}/);
});

test('mapCurated carries hours into the seed court and the source into source_record', () => {
  const hours = everyDay('06:00', '23:00');
  const [withHours] = mapCurated([v({ hours, ...sourced })]).courts;
  assert.deepEqual(withHours.hours, hours);
  assert.deepEqual(withHours.sourceRecord, {
    ...(withHours.sourceRecord as object),
    hours_source_url: 'https://example.org/hours',
    hours_checked_on: '2026-12-16',
  });
  const [without] = mapCurated([v({})]).courts;
  assert.equal(without.hours, null);
});

test('every curated venue with hours reaches the seed output', () => {
  const { courts } = mapCurated(file.venues);
  const expected = file.venues.filter((x) => x.hours != null && x.latitude != null).map((x) => x.id).sort();
  assert.deepEqual(courts.filter((c) => c.hours != null).map((c) => c.sourceId).sort(), expected);
  assert.ok(expected.length >= 10, 'most bookable venues publish hours');
});

// Parks rows ------------------------------------------------------------------------------

test('NYC Parks rows load with hours null: "8 a.m. to dusk" has no fixed close', async () => {
  assert.equal(NYC_PARKS_HOURS, null);
  const read = async (f: string) => JSON.parse(await readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
  const parks = mapParks(await read('nycparks-facilities.json'), await read('nycparks-properties.json'));
  assert.ok(parks.length > 0);
  for (const c of parks) assert.equal(c.hours, null, c.name);
});

// Rows and re-seeds -----------------------------------------------------------------------

const court = (over: Partial<SeedCourt>): SeedCourt => ({
  sourceName: 'paume_curated', sourceId: 'club', sourceUrl: null, sourceLicense: 'facts', name: 'Club',
  latitude: 40.72, longitude: -73.95, courtCount: 2, surfaces: ['hard'], indoor: true, lit: true,
  access: 'pay_and_play', status: 'open', reviewStatus: 'approved', reviewReason: null,
  seasonOpenMd: null, seasonCloseMd: null, borough: 'Manhattan', address: null, sourceRecord: {},
  ...over,
});

test('courtRow writes hours, null when the seed has none, and refuses invalid hours by court', () => {
  const hours = everyDay('07:00', '23:00');
  assert.deepEqual(courtRow(court({ hours })).hours, hours);
  assert.equal(courtRow(court({})).hours, null);
  assert.equal(courtRow(court({ hours: null })).hours, null);
  assert.throws(() => courtRow(court({ hours: {} })), /paume_curated\/club has invalid hours/);
  assert.throws(() => courtRow(court({ hours: { mon: [['22:00', '02:00']] } })), /open before it closes/);
});

test('a re-seed refreshes hours; null clears them only on curated rows', () => {
  const hours = everyDay('07:00', '23:00');
  assert.deepEqual(refreshPatch(courtRow(court({ hours })), 'approved').hours, hours);
  // The committed curated file is the reviewed record: null there clears the column.
  const curatedNull = refreshPatch(courtRow(court({ hours: null })), 'approved');
  assert.ok('hours' in curatedNull);
  assert.equal(curatedNull.hours, null);
  // A Parks or OSM row without hours keeps whatever a person entered.
  const parksNull = refreshPatch(courtRow(court({ sourceName: 'nyc_parks', access: 'permit', hours: null })), 'approved');
  assert.equal('hours' in parksNull, false);
  const parksSet = refreshPatch(courtRow(court({ sourceName: 'nyc_parks', access: 'permit', hours })), 'approved');
  assert.deepEqual(parksSet.hours, hours);
});
