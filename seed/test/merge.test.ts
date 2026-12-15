import assert from 'node:assert/strict';
import { test } from 'node:test';

import { csvCell } from '../src/csv.ts';
import { clusterByDistance, haversineM, inNyc } from '../src/geo.ts';
import { combine } from '../src/merge.ts';
import { courtRow, ewktPoint, refreshPatch } from '../src/rows.ts';
import { mapSurface, mergeSurfaces } from '../src/surface.ts';
import type { SeedCourt } from '../src/types.ts';

const court = (over: Partial<SeedCourt>): SeedCourt => ({
  sourceName: 'osm', sourceId: 'w1', sourceUrl: null, sourceLicense: 'ODbL-1.0', name: 'Courts',
  latitude: 40.72, longitude: -73.95, courtCount: 2, surfaces: ['hard'], indoor: null, lit: null,
  access: 'public', status: 'unknown', reviewStatus: 'needs_review', reviewReason: null,
  seasonOpenMd: null, seasonCloseMd: null, borough: null, address: null, sourceRecord: {},
  ...over,
});

test('NYC Parks wins; nearby OSM duplicates are hidden and private courts dropped', () => {
  const parks = [court({ sourceName: 'nyc_parks', sourceId: 'B058', latitude: 40.7212, longitude: -73.9513, reviewStatus: 'approved' })];
  const osm = [
    court({ sourceId: 'w1', latitude: 40.7213, longitude: -73.9515 }),
    court({ sourceId: 'w2', latitude: 40.80, longitude: -73.90 }),
    court({ sourceId: 'w3', latitude: 40.60, longitude: -74.10, access: 'private' }),
  ];
  const { courts, dropped, duplicates } = combine(parks, osm);
  assert.deepEqual(courts.map((c) => c.sourceId), ['B058', 'w1', 'w2']);
  assert.equal(dropped, 1);
  assert.equal(duplicates, 1);
  const w1 = courts.find((c) => c.sourceId === 'w1');
  assert.equal(w1?.reviewStatus, 'rejected');
  assert.match(w1?.reviewReason ?? '', /duplicate of nyc_parks\/B058/);
  assert.equal(courts.find((c) => c.sourceId === 'w2')?.reviewStatus, 'needs_review');
  assert.equal(courts[0].reviewStatus, 'approved', 'Parks rows are untouched');
});

test('OSM sites within 60 m of a curated venue are hidden, farther ones stay', () => {
  const curated = [court({ sourceName: 'paume_curated', sourceId: 'mprc', latitude: 40.76, longitude: -73.995, reviewStatus: 'approved' })];
  const osm = [
    // About 45 m north: the same building.
    court({ sourceId: 'w10', latitude: 40.7604, longitude: -73.995 }),
    // About 110 m north: a different place.
    court({ sourceId: 'w11', latitude: 40.761, longitude: -73.995 }),
  ];
  const { courts, duplicates } = combine([], osm, curated);
  assert.equal(duplicates, 1);
  assert.equal(courts.find((c) => c.sourceId === 'w10')?.reviewStatus, 'rejected');
  assert.equal(courts.find((c) => c.sourceId === 'w11')?.reviewStatus, 'needs_review');
  assert.equal(courts.find((c) => c.sourceId === 'mprc')?.reviewStatus, 'approved');
});

test('curated rows are never dropped or hidden near a Parks site (bubbles sit on Parks courts)', () => {
  const parks = [court({ sourceName: 'nyc_parks', sourceId: 'X001', latitude: 40.8, longitude: -73.93, reviewStatus: 'approved' })];
  const curated = [court({ sourceName: 'paume_curated', sourceId: 'bubble', latitude: 40.8, longitude: -73.93, reviewStatus: 'approved', indoor: true })];
  const { courts } = combine(parks, [], curated);
  assert.deepEqual(courts.map((c) => [c.sourceId, c.reviewStatus]), [['X001', 'approved'], ['bubble', 'approved']]);
});

test('rows refuse private courts, missing coordinates, licenses or half seasons', () => {
  assert.throws(() => courtRow(court({ access: 'private' })), /private/);
  assert.throws(() => courtRow(court({ latitude: NaN })), /coordinates/);
  assert.throws(() => courtRow(court({ sourceLicense: '' })), /license/);
  assert.throws(() => courtRow(court({ seasonOpenMd: 407 })), /half a season/);
  assert.equal(courtRow(court({})).location, 'SRID=4326;POINT(-73.95 40.72)');
  assert.equal(courtRow(court({ bookingUrl: 'https://example.org/book' })).booking_url, 'https://example.org/book');
  assert.equal(courtRow(court({})).operator, null);
  const full = courtRow(court({ websiteUrl: 'https://example.org', accessNote: 'Anyone can book.', accessCheckedOn: '2026-12-15' }));
  assert.equal(full.website_url, 'https://example.org');
  assert.equal(full.access_note, 'Anyone can book.');
  assert.equal(full.access_checked_on, '2026-12-15');
  assert.equal(courtRow(court({})).website_url, null);
});

test("a re-seed refreshes source fields and never undoes a person's decision", () => {
  const row = courtRow(court({ reviewStatus: 'rejected', bookingUrl: null, operator: 'Club' }));
  const keep = refreshPatch(row, 'approved');
  assert.equal('review_status' in keep, false, 'approved by a person stays approved');
  assert.equal('location' in keep, false);
  assert.equal('access' in keep || 'status' in keep || 'season_open_md' in keep, false);
  assert.equal('booking_url' in keep, false, "a null booking_url does not erase a person's entry");
  assert.equal(keep.operator, 'Club');
  assert.deepEqual(keep.surfaces, ['hard']);
  assert.equal('review_status' in refreshPatch(row, 'rejected'), false);
  const hide = refreshPatch(row, 'needs_review');
  assert.equal(hide.review_status, 'rejected', "an unreviewed row takes the seed's hide");
  assert.equal(hide.location, row.location);
  const approve = refreshPatch(courtRow(court({ reviewStatus: 'approved' })), 'needs_review');
  assert.equal(approve.review_status, 'approved');
  assert.equal('review_status' in refreshPatch(courtRow(court({})), 'needs_review'), false);
});

test('a re-seed applies the curated file as reviewed: access, status, season, and cleared fields', () => {
  const curated = court({
    sourceName: 'paume_curated', sourceId: 'club', access: 'pay_and_play', status: 'closed', reviewStatus: 'approved',
    seasonOpenMd: 1019, seasonCloseMd: 425, bookingUrl: null, operator: 'Club', websiteUrl: 'https://club.example.org', accessNote: null,
  });
  const patch = refreshPatch(courtRow(curated), 'approved');
  assert.equal(patch.access, 'pay_and_play');
  assert.equal(patch.status, 'closed');
  assert.equal(patch.season_open_md, 1019);
  assert.equal(patch.season_close_md, 425);
  assert.equal(patch.booking_url, null, 'a link removed from the file is cleared');
  assert.equal(patch.access_note, null);
  assert.equal(patch.website_url, 'https://club.example.org');
  assert.equal('review_status' in patch, false, 'review decisions still follow the general rule');

  // Parks and OSM rows keep a person's access, status and season decisions.
  const parks = refreshPatch(courtRow(court({ sourceName: 'nyc_parks', access: 'permit', websiteUrl: null, accessNote: 'Permit needed.' })), 'approved');
  assert.equal('access' in parks || 'status' in parks || 'season_open_md' in parks, false);
  assert.equal('website_url' in parks, false);
  assert.equal(parks.access_note, 'Permit needed.');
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
  assert.equal(inNyc(40.758, -73.9855), true);
  assert.equal(inNyc(40.9312, -73.8988), false, 'Yonkers is outside');
  assert.equal(inNyc(40.6, -73.6), false, 'Long Beach is outside');
  assert.equal(inNyc(NaN, -73.9), false);
});
