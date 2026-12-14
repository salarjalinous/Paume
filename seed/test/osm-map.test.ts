import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { mapAccess, mapOsmSites, overpassQuery } from '../src/osm/map.ts';

const fixture = JSON.parse(await readFile(new URL('./fixtures/overpass.json', import.meta.url), 'utf8'));
const sites = mapOsmSites(fixture.elements);
const byId = (id: string) => sites.find((s) => s.sourceId === id);

test('pitches close together become one site with a court count', () => {
  const mc = byId('w101');
  assert.ok(mc);
  assert.equal(mc.name, 'McCarren Park Tennis Courts');
  assert.equal(mc.courtCount, 3);
  assert.deepEqual(mc.surfaces, ['hard']);
  assert.equal(mc.lit, true);
  assert.equal(mc.access, 'public');
});

test('non-tennis pitches are ignored', () => {
  assert.equal(byId('w501'), undefined);
});

test('every OSM site needs review and carries the ODbL license', () => {
  for (const s of sites) {
    assert.equal(s.reviewStatus, 'needs_review');
    assert.equal(s.sourceLicense, 'ODbL-1.0');
  }
});

test('access mapping is conservative', () => {
  assert.equal(byId('w201')?.access, 'private');
  assert.equal(byId('w301')?.access, 'unknown');
  assert.equal(byId('w301')?.name, 'Tennis courts');
  assert.match(byId('w301')?.reviewReason ?? '', /access not tagged/);
  assert.equal(byId('n601')?.access, 'school');
  assert.equal(mapAccess({ access: 'no' }), 'private');
  assert.equal(mapAccess({ access: 'members' }), 'members');
});

test('a sports centre uses its declared court count and indoor flag', () => {
  const club = byId('w401');
  assert.equal(club?.courtCount, 8);
  assert.equal(club?.indoor, true);
  assert.equal(club?.access, 'pay_and_play');
});

test('the Overpass query is bounded and asks for centers', () => {
  const q = overpassQuery([40.4, -74.3, 40.9, -73.7]);
  assert.match(q, /\(40\.4,-74\.3,40\.9,-73\.7\)/);
  assert.match(q, /out center tags/);
});
