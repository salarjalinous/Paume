import assert from 'node:assert/strict';
import { test } from 'node:test';

import { csvCell } from '../src/csv.ts';
import { clusterByDistance, haversineM } from '../src/geo.ts';
import { combine } from '../src/merge.ts';
import { courtRow, ewktPoint } from '../src/rows.ts';
import { mapSurface, mergeSurfaces } from '../src/surface.ts';
import type { SeedCourt } from '../src/types.ts';

const court = (over: Partial<SeedCourt>): SeedCourt => ({
  sourceName: 'osm', sourceId: 'w1', sourceUrl: null, sourceLicense: 'ODbL-1.0', name: 'Courts',
  latitude: 40.72, longitude: -73.95, courtCount: 2, surfaces: ['hard'], indoor: null, lit: null,
  access: 'public', status: 'unknown', reviewStatus: 'needs_review', reviewReason: null,
  seasonOpenMd: null, seasonCloseMd: null, borough: null, address: null, sourceRecord: {},
  ...over,
});

test('NYC Parks wins; nearby OSM duplicates and private courts are dropped', () => {
  const parks = [court({ sourceName: 'nyc_parks', sourceId: 'B058', latitude: 40.7212, longitude: -73.9513 })];
  const osm = [
    court({ sourceId: 'w1', latitude: 40.7213, longitude: -73.9515 }),
    court({ sourceId: 'w2', latitude: 40.80, longitude: -73.90 }),
    court({ sourceId: 'w3', latitude: 40.60, longitude: -74.10, access: 'private' }),
  ];
  const { courts, dropped } = combine(parks, osm);
  assert.deepEqual(courts.map((c) => c.sourceId), ['B058', 'w2']);
  assert.equal(dropped, 2);
});

test('rows refuse private courts, missing coordinates, licenses or half seasons', () => {
  assert.throws(() => courtRow(court({ access: 'private' })), /private/);
  assert.throws(() => courtRow(court({ latitude: NaN })), /coordinates/);
  assert.throws(() => courtRow(court({ sourceLicense: '' })), /license/);
  assert.throws(() => courtRow(court({ seasonOpenMd: 407 })), /half a season/);
  assert.equal(courtRow(court({})).location, 'SRID=4326;POINT(-73.95 40.72)');
});

test('surface mapping', () => {
  assert.equal(mapSurface('Har-Tru'), 'green_clay');
  assert.equal(mapSurface('clay'), 'clay');
  assert.equal(mapSurface('clay', { bareClayIsGreen: true }), 'green_clay');
  assert.equal(mapSurface('red clay', { bareClayIsGreen: true }), 'clay');
  assert.equal(mapSurface('asphalt'), 'hard');
  assert.equal(mapSurface('artificial_turf'), 'artificial_grass');
  assert.equal(mapSurface('grass'), 'grass');
  assert.equal(mapSurface(''), 'unknown');
  assert.deepEqual(mergeSurfaces(['unknown', 'hard', 'clay', 'hard']), ['clay', 'hard']);
  assert.deepEqual(mergeSurfaces(['unknown']), ['unknown']);
});

test('geo helpers', () => {
  assert.ok(Math.abs(haversineM(40.72, -73.95, 40.73, -73.95) - 1112) < 5);
  const groups = clusterByDistance([{ lat: 40.72, lng: -73.95 }, { lat: 40.7203, lng: -73.95 }, { lat: 40.8, lng: -73.9 }], 45);
  assert.deepEqual(groups, [[0, 1], [2]]);
  assert.equal(ewktPoint(40.7, -73.9), 'SRID=4326;POINT(-73.9 40.7)');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});
