import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { mapParks, NYC_PARKS_SEASON, parseCount } from '../src/nycparks/map.ts';

const fixture = JSON.parse(await readFile(new URL('./fixtures/nycparks.json', import.meta.url), 'utf8'));
const courts = mapParks(fixture);

test('records without coordinates are skipped', () => {
  assert.equal(courts.length, 3);
});

test('outdoor Parks courts are approved permit courts with the conservative season', () => {
  const mc = courts.find((c) => c.name === 'McCarren Park');
  assert.ok(mc);
  assert.equal(mc.access, 'permit');
  assert.equal(mc.reviewStatus, 'approved');
  assert.equal(mc.status, 'open');
  assert.equal(mc.borough, 'Brooklyn');
  assert.equal(mc.courtCount, 7);
  assert.equal(mc.seasonOpenMd, NYC_PARKS_SEASON.open);
  assert.equal(mc.seasonCloseMd, NYC_PARKS_SEASON.close);
});

test('bare "clay" from NYC Parks is green clay (Har-Tru)', () => {
  const cp = courts.find((c) => c.name === 'Central Park Tennis Center');
  assert.deepEqual(cp?.surfaces, ['green_clay', 'hard']);
  assert.equal(cp?.courtCount, 26);
});

test('indoor courts play year round', () => {
  const bubble = courts.find((c) => c.name === 'Flushing Meadows Bubble');
  assert.equal(bubble?.indoor, true);
  assert.equal(bubble?.seasonOpenMd, null);
  assert.equal(bubble?.seasonCloseMd, null);
});

test('field names are read case-insensitively', () => {
  const [c] = mapParks([{ name: 'Lower', LAT: '40.7', LON: '-73.9', courts: '2' }]);
  assert.equal(c?.courtCount, 2);
});

test('count parsing', () => {
  assert.equal(parseCount('7'), 7);
  assert.equal(parseCount('26 (4 hard)'), 26);
  assert.equal(parseCount(null), null);
  assert.equal(parseCount('0'), null);
});
