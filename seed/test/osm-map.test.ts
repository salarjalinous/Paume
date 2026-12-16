import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { firstOk, hideReason, mapAccess, mapOsmSites, OVERPASS_URLS, overpassQuery } from '../src/osm/map.ts';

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

test('no OSM site is approved on import and every one carries the ODbL license', () => {
  for (const s of sites) {
    assert.ok(['needs_review', 'rejected'].includes(s.reviewStatus));
    assert.equal(s.sourceLicense, 'ODbL-1.0');
  }
  assert.equal(byId('w101')?.reviewStatus, 'needs_review');
  assert.equal(byId('w401')?.reviewStatus, 'needs_review');
});

test('unnamed, school and private-looking sites are hidden from players (D2)', () => {
  assert.equal(byId('w301')?.reviewStatus, 'rejected');
  assert.match(byId('w301')?.reviewReason ?? '', /hidden: no name/);
  assert.equal(byId('n601')?.reviewStatus, 'rejected');
  assert.equal(hideReason(null, 'public', [{}]), 'hidden: no name');
  assert.equal(hideReason('Brooklyn Tech Courts', 'school', [{}]), 'hidden: school courts');
  assert.equal(hideReason('P.S. 166 Courts', 'unknown', [{}]), 'hidden: school courts');
  assert.equal(hideReason('JHS 22 Tennis', 'unknown', [{}]), 'hidden: school courts');
  assert.equal(hideReason('Riverbay Condominium Courts', 'unknown', [{}]), 'hidden: looks private');
  assert.equal(hideReason('Tennis courts', 'unknown', [{ operator: 'New York City Housing Authority' }]), 'hidden: looks private');
  assert.equal(hideReason('Smith Houses Tennis', 'public', [{}]), 'hidden: looks private');
  assert.equal(hideReason('Courts', 'unknown', [{ location: 'rooftop' }]), 'hidden: rooftop, looks private');
  assert.equal(hideReason('McCarren Park Tennis Courts', 'public', [{}]), null);
  assert.equal(hideReason('Midwood Tennis Club', 'members', [{}]), null, 'a named members club stays visible for review');
  assert.equal(hideReason('Pass 5 Courts', 'public', [{}]), null);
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

test('Overpass falls back to the next instance on a failure or an error', async () => {
  assert.equal(OVERPASS_URLS[0], 'https://overpass-api.de/api/interpreter');
  const seen: string[] = [];
  const res = await firstOk(
    ['https://a.test/x', 'https://b.test/x', 'https://c.test/x'],
    async (url) => {
      seen.push(url);
      if (url.includes('a.test')) return new Response('', { status: 502 });
      if (url.includes('b.test')) throw new Error('reset');
      return new Response('{}', { status: 200 });
    },
    () => {},
  );
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ['https://a.test/x', 'https://b.test/x', 'https://c.test/x']);
  const last = await firstOk(['https://a.test/x'], async () => new Response('', { status: 504 }), () => {});
  assert.equal(last.status, 504);
});
