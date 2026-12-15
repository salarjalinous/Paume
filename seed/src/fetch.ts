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
import { FACILITIES_URL, type FacilityRecord, mapParks, PROPERTIES_URL, type PropertyRecord, TENNIS_WHERE } from './nycparks/map.ts';
import { mapOsmSites, type OsmElement, overpassQuery } from './osm/map.ts';
import type { SeedCourt } from './types.ts';

/** New York City: south, west, north, east. */
export const NYC_BBOX: [number, number, number, number] = [40.4774, -74.2591, 40.9176, -73.7004];
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
// Overpass asks clients to identify themselves; keep it generic.
const UA = 'paume-seed/1.0 (court catalog import)';

const args = new Set(process.argv.slice(2));

async function getJson<T>(base: string, params: Record<string, string>, label: string): Promise<T> {
  const url = `${base}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' } });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

async function fetchParks(): Promise<SeedCourt[]> {
  const facilities = await getJson<FacilityRecord[]>(FACILITIES_URL, {
    $select: 'gispropnum,system,surface_type,field_lighted,borough,multipolygon',
    $where: TENNIS_WHERE,
    $limit: '5000',
  }, 'NYC Parks facilities');
  const parks = [...new Set(facilities.map((f) => f.gispropnum).filter((p): p is string => !!p))];
  const properties = parks.length === 0 ? [] : await getJson<PropertyRecord[]>(PROPERTIES_URL, {
    $select: 'gispropnum,signname,location',
    $where: `gispropnum in (${parks.map((p) => `'${p.replace(/'/g, "''")}'`).join(',')})`,
    $limit: '5000',
  }, 'NYC Parks properties');
  // Keep the raw files so the fixtures can be refreshed from a real run.
  await mkdir('out/raw', { recursive: true });
  await writeFile('out/raw/nycparks-facilities.json', JSON.stringify(facilities));
  await writeFile('out/raw/nycparks-properties.json', JSON.stringify(properties));
  const courts = mapParks(facilities, properties);
  if (facilities.length > 0 && courts.length === 0) {
    throw new Error(`NYC Parks: ${facilities.length} courts but no sites mapped. Keys of the first: ${Object.keys(facilities[0]).join(', ')}`);
  }
  const courtTotal = courts.reduce((n, c) => n + (c.courtCount ?? 0), 0);
  console.log(`NYC Parks: ${facilities.length} court rows, ${courtTotal} placed into ${courts.length} sites in ${parks.length} parks`);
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
