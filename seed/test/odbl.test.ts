import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exportable, ODBL, odblGeoJson, type OdblCourtRow } from '../src/odbl/geojson.ts';
import { USER_AGENT } from '../src/user-agent.ts';

const row = (over: Partial<OdblCourtRow> = {}): OdblCourtRow => ({
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Astoria Park Tennis Courts',
  source_name: 'osm',
  source_id: 'way/123',
  source_url: 'https://www.openstreetmap.org/way/123',
  source_license: ODBL,
  access: 'permit',
  status: 'open',
  review_status: 'approved',
  opted_out: false,
  surfaces: ['hard'],
  court_count: 14,
  indoor: false,
  lit: true,
  borough: 'Queens',
  address: null,
  season_open_md: 407,
  season_close_md: 1118,
  hours: null,
  venue_id: 'v1',
  ...over,
});

test('ODbL export: only OSM rows players can see, with corrections and venue links, sorted', () => {
  const rows = [
    row(),
    row({ id: '00000000-0000-4000-8000-000000000001', name: 'Corrected name', access: 'public', venue_id: null }),
    row({ id: 'a-parks', source_name: 'nyc_parks', source_license: 'NYC-Open-Data' }),
    row({ id: 'b-private', access: 'private' }),
    row({ id: 'c-opted', opted_out: true }),
    row({ id: 'd-removed', status: 'removed' }),
    row({ id: 'e-rejected', review_status: 'rejected' }),
    row({ id: 'f-no-pin' }),
  ];
  const pins = new Map(
    rows.filter((r) => r.id !== 'f-no-pin').map((r) => [r.id, { latitude: 40.7794123456, longitude: -73.9221987654 }]),
  );
  const venues = new Map([['v1', { id: 'v1', name: 'Astoria Park' }]]);
  const fc = odblGeoJson(rows, pins, venues, '2026-12-16');

  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.license, 'ODbL-1.0');
  assert.match(fc.attribution, /OpenStreetMap contributors/);
  assert.match(fc.attribution, /openstreetmap\.org\/copyright/);
  assert.deepEqual(fc.features.map((f) => f.id), ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']);
  const [first, second] = fc.features;
  assert.equal(first.properties.name, 'Corrected name');
  assert.equal(first.properties.access, 'public');
  assert.equal(first.properties.venue_name, null);
  assert.deepEqual(second.geometry, { type: 'Point', coordinates: [-73.922199, 40.779412] });
  assert.equal(second.properties.venue_id, 'v1');
  assert.equal(second.properties.venue_name, 'Astoria Park');
  assert.equal(second.properties.license, 'ODbL-1.0');
  assert.equal(second.properties.source_id, 'way/123');
  // Never player data.
  const text = JSON.stringify(fc);
  for (const word of ['checkin', 'rating', 'score', 'user', 'opted_out', 'review_status']) {
    assert.ok(!text.includes(word), word);
  }
});

test('exportable mirrors the client read filter', () => {
  assert.equal(exportable(row()), true);
  assert.equal(exportable(row({ source_license: 'CC-BY-4.0' })), false);
  assert.equal(exportable(row({ access: 'private' })), false);
  assert.equal(exportable(row({ opted_out: true })), false);
  assert.equal(exportable(row({ status: 'removed' })), false);
  assert.equal(exportable(row({ review_status: 'rejected' })), false);
  assert.equal(exportable(row({ review_status: 'needs_review' })), true);
});

test('catalog fetches name the app and its site, never a person (Nominatim usage policy)', () => {
  assert.match(USER_AGENT, /^paume-seed\/\d/);
  assert.match(USER_AGENT, /https:\/\/playpaume\.com/);
  assert.doesNotMatch(USER_AGENT, /@/);
});
