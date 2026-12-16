import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { mapParks, mapParksSurface, NYC_PARKS_SEASON, polygonCenter } from '../src/nycparks/map.ts';
import {
  NYC_PARKS_ACCESS_NOTE,
  NYC_PARKS_PERMIT_PRICES,
  NYC_PARKS_PRICES,
  NYC_PARKS_RESERVATION_ACCESS_NOTE,
} from '../src/prices.ts';

const read = async (f: string) => JSON.parse(await readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const courts = mapParks(await read('nycparks-facilities.json'), await read('nycparks-properties.json'));
const byName = (n: string) => courts.find((c) => c.name === n);

test('courts without geometry are skipped and neighbours become one site', () => {
  assert.equal(courts.length, 5);
  assert.equal(courts.some((c) => c.name.startsWith('McCarren')), false);
});

test('a park\'s adjacent courts form one approved permit site with the conservative season', () => {
  const c = byName('Crocheron Park');
  assert.ok(c);
  assert.equal(c.courtCount, 3);
  assert.equal(c.access, 'permit');
  assert.equal(c.reviewStatus, 'approved');
  assert.equal(c.status, 'open');
  assert.equal(c.indoor, false);
  assert.equal(c.lit, true);
  assert.equal(c.borough, 'Queens');
  assert.equal(c.seasonOpenMd, NYC_PARKS_SEASON.open);
  assert.equal(c.seasonCloseMd, NYC_PARKS_SEASON.close);
  assert.equal(c.sourceId, 'Q012:Q012-ZN03-TENNIS-3');
  assert.equal(c.sourceUrl, 'https://www.nycgovparks.org/parks/q012');
  assert.match(c.address ?? '', /Cross Island/);
});

test('every Parks site says who runs it, the permit rules and the citywide fees', () => {
  for (const c of courts) {
    assert.equal(c.operator, 'NYC Parks');
    assert.match(c.accessNote ?? '', /^Each player needs a Parks permit/);
    assert.match(c.accessCheckedOn ?? '', /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('only parks on the Parks reservation list offer "Reserve a court online"', () => {
  // Central Park and Riverside Park take reservations; Crocheron Park does not.
  for (const c of courts.filter((x) => /^(Central|Riverside) Park/.test(x.name))) {
    assert.deepEqual(c.prices, NYC_PARKS_PRICES, c.name);
    assert.equal(c.accessNote, NYC_PARKS_RESERVATION_ACCESS_NOTE);
  }
  const crocheron = byName('Crocheron Park');
  assert.deepEqual(crocheron?.prices, NYC_PARKS_PERMIT_PRICES);
  assert.equal(crocheron?.accessNote, NYC_PARKS_ACCESS_NOTE);
  assert.ok(!crocheron?.prices?.some((p) => p.kind === 'court_time'));
});

test('Parks clay is green clay (Har-Tru) and mixed sites list both surfaces', () => {
  const c = byName('Central Park');
  assert.deepEqual(c?.surfaces, ['green_clay', 'hard']);
  assert.equal(c?.courtCount, 4);
  assert.equal(c?.lit, false);
});

test('separate court groups in one park get north and south names', () => {
  const north = byName('Riverside Park, north courts');
  const south = byName('Riverside Park, south courts');
  assert.deepEqual(north?.surfaces, ['hard']);
  assert.equal(north?.lit, true);
  assert.deepEqual(south?.surfaces, ['green_clay']);
  assert.notEqual(north?.sourceId, south?.sourceId);
});

test('a park missing from Parks Properties goes to review', () => {
  const c = byName('NYC Parks X999');
  assert.equal(c?.reviewStatus, 'needs_review');
  assert.equal(c?.borough, 'Bronx');
  assert.deepEqual(c?.surfaces, ['unknown']);
});

test('surface mapping', () => {
  assert.equal(mapParksSurface('Clay'), 'green_clay');
  assert.equal(mapParksSurface('Hard Top'), 'hard');
  assert.equal(mapParksSurface('Mondo'), 'hard');
  assert.equal(mapParksSurface('Natural'), 'grass');
  assert.equal(mapParksSurface(undefined), 'unknown');
});

test('polygon center ignores the closing vertex', () => {
  assert.equal(polygonCenter(undefined), null);
  const d = polygonCenter({ type: 'MultiPolygon', coordinates: [[[[-74, 40], [-73.998, 40], [-73.998, 40.002], [-74, 40.002], [-74, 40]]]] });
  assert.ok(d && Math.abs(d.lat - 40.001) < 1e-9 && Math.abs(d.lng + 73.999) < 1e-9);
});
