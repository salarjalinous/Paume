/**
 * Fetches NYC tennis courts from NYC Parks and OpenStreetMap (Overpass), combines them,
 * and writes out/courts.ndjson plus out/courts-review.csv (every record a person should
 * look at before it can earn points). Runs in GitHub Actions; the dev sandbox cannot
 * reach either host.
 * Usage: node src/fetch.ts [--parks-only] [--osm-only]
 */
import { mkdir, writeFile } from 'node:fs/promises';

import { csvCell } from './csv.ts';
import { combine } from './merge.ts';
import { mapParks } from './nycparks/map.ts';
import { mapOsmSites, type OsmElement, overpassQuery } from './osm/map.ts';
import type { SeedCourt } from './types.ts';

/** New York City: south, west, north, east. */
export const NYC_BBOX: [number, number, number, number] = [40.4774, -74.2591, 40.9176, -73.7004];
const PARKS_URL = 'https://www.nycgovparks.org/bigapps/DPR_Tennis_001.json';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
// Overpass asks clients to identify themselves; keep it generic.
const UA = 'paume-seed/1.0 (court catalog import)';

const args = new Set(process.argv.slice(2));

async function fetchParks(): Promise<SeedCourt[]> {
  const res = await fetch(PARKS_URL, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`NYC Parks: HTTP ${res.status}`);
  const json = await res.json();
  // Keep the raw file: the Parks schema was not confirmed from the sandbox, so the first
  // run's artifact is what test/fixtures/nycparks.json should be updated from.
  await mkdir('out/raw', { recursive: true });
  await writeFile('out/raw/nycparks.json', JSON.stringify(json));
  const courts = mapParks(json);
  const total = Array.isArray(json) ? json.length : 0;
  if (total > 0 && courts.length === 0) {
    throw new Error(`NYC Parks: ${total} records but none mapped. Keys of the first: ${Object.keys(json[0]).join(', ')}`);
  }
  console.log(`NYC Parks: ${courts.length} of ${total} records mapped`);
  return courts;
}

async function fetchOsm(): Promise<SeedCourt[]> {
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
    body: new URLSearchParams({ data: overpassQuery(NYC_BBOX) }),
  });
  if (!res.ok) throw new Error(`Overpass: HTTP ${res.status}`);
  const json = (await res.json()) as { elements: OsmElement[] };
  const sites = mapOsmSites(json.elements);
  console.log(`OSM: ${json.elements.length} elements, ${sites.length} sites`);
  return sites;
}

const parks = args.has('--osm-only') ? [] : await fetchParks();
const osm = args.has('--parks-only') ? [] : await fetchOsm();
const { courts, dropped } = combine(parks, osm);
console.log(`combined: ${courts.length} courts (${dropped} OSM sites dropped as duplicates or private)`);

await mkdir('out', { recursive: true });
await writeFile('out/courts.ndjson', courts.map((c) => JSON.stringify(c)).join('\n') + '\n');
const review = courts.filter((c) => c.reviewStatus === 'needs_review');
await writeFile(
  'out/courts-review.csv',
  ['source,source_id,name,access,surfaces,courts,reason,url']
    .concat(review.map((c) =>
      [c.sourceName, c.sourceId, c.name, c.access, c.surfaces.join('|'), String(c.courtCount ?? ''), c.reviewReason, c.sourceUrl]
        .map(csvCell).join(',')
    ))
    .join('\n') + '\n',
);
console.log(`review list: ${review.length} courts`);
