/**
 * Fetches NYC tennis courts from NYC Parks and OpenStreetMap (Overpass), adds the curated
 * indoor and bubble venues (seed/data/nyc-indoor.json), combines them, and writes
 * out/courts.ndjson plus out/courts-review.csv (every record a person should look at:
 * needs_review rows, and rejected rows in case one was hidden by mistake). Curated venues
 * without coordinates are geocoded with OSM Nominatim and the filled file is written to
 * out/nyc-indoor.json, to check and commit. Runs in GitHub Actions; the dev sandbox cannot
 * reach these hosts.
 * Usage: node src/fetch.ts [--parks-only] [--osm-only] [--curated-only] [--no-geocode]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';

import { csvCell } from './csv.ts';
import { geocodeMissing } from './curated/geocode.ts';
import { type CuratedFile, fileErrors, mapCurated } from './curated/map.ts';
import { haversineM, NYC_BBOX } from './geo.ts';
import { combine } from './merge.ts';
import { FACILITIES_URL, type FacilityRecord, mapParks, PROPERTIES_URL, type PropertyRecord, TENNIS_WHERE } from './nycparks/map.ts';
import { firstOk, mapOsmSites, OVERPASS_URLS, type OsmElement, overpassQuery } from './osm/map.ts';
import type { SeedCourt } from './types.ts';
import { USER_AGENT } from './user-agent.ts';

// Overpass and Nominatim ask clients to identify themselves: app name and site, no person.
const UA = USER_AGENT;

const args = new Set(process.argv.slice(2));

// NYC Open Data and Overpass return the odd 502/503/504; retry those twice, slowly.
async function fetchRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok || attempt === 3 || ![429, 502, 503, 504].includes(res.status)) return res;
    console.warn(`HTTP ${res.status} from ${new URL(url).host}, retrying in ${attempt * 20} s`);
    await new Promise((r) => setTimeout(r, attempt * 20_000));
  }
}

async function getJson<T>(base: string, params: Record<string, string>, label: string): Promise<T> {
  const url = `${base}?${new URLSearchParams(params)}`;
  const res = await fetchRetry(url, { headers: { 'user-agent': UA, accept: 'application/json' } });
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
  const body = overpassQuery(NYC_BBOX);
  const res = await firstOk(OVERPASS_URLS, (url) =>
    fetchRetry(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
      body: new URLSearchParams({ data: body }),
    }),
  );
  if (!res.ok) throw new Error(`Overpass: HTTP ${res.status}`);
  const json = (await res.json()) as { elements: OsmElement[] };
  const sites = mapOsmSites(json.elements);
  console.log(`OSM: ${json.elements.length} elements, ${sites.length} sites`);
  return sites;
}

async function loadCurated(): Promise<SeedCourt[]> {
  const file = JSON.parse(await readFile(new URL('../data/nyc-indoor.json', import.meta.url), 'utf8')) as CuratedFile;
  const errors = fileErrors(file);
  if (errors.length) throw new Error(`seed/data/nyc-indoor.json is invalid:\n${errors.join('\n')}`);
  let venues = file.venues;
  let pending = new Set<string>();
  if (!args.has('--no-geocode') && venues.some((v) => v.latitude === null)) {
    const r = await geocodeMissing(venues, { userAgent: UA });
    venues = r.venues;
    pending = new Set(r.geocoded);
    await mkdir('out', { recursive: true });
    await writeFile('out/nyc-indoor.json', JSON.stringify({ ...file, venues }, null, 2) + '\n');
    console.log(`curated: geocoded ${r.geocoded.length} venues (check the pins, then commit out/nyc-indoor.json to seed/data/)`);
    if (r.failed.length) console.warn(`curated: no geocode match for ${r.failed.join(', ')}`);
    // One line per new pin so a reviewer can check it from the run log (venue locations only).
    for (const v of r.venues) {
      if (!r.geocoded.includes(v.id)) continue;
      const m = v.geocode_match;
      console.log(`curated pin: ${v.id} ${v.latitude},${v.longitude} via "${m?.query}" -> ${m?.display_name}`);
    }
  }
  const { courts, skipped } = mapCurated(venues, { pendingPins: pending });
  if (skipped.length) console.warn(`curated: skipped ${skipped.length} venues without coordinates: ${skipped.join(', ')}`);
  console.log(`curated: ${courts.length} venues (${courts.filter((c) => c.reviewStatus === 'approved').length} approved, ${courts.filter((c) => c.hours != null).length} with opening hours)`);
  return courts;
}

const only = (flag: string) => !['--parks-only', '--osm-only', '--curated-only'].some((f) => f !== flag && args.has(f));
const parks = only('--parks-only') ? await fetchParks() : [];
const osm = only('--osm-only') ? await fetchOsm() : [];
const curated = only('--curated-only') ? await loadCurated() : [];
const { courts, dropped, duplicates } = combine(parks, osm, curated);
const hidden = courts.filter((c) => c.reviewStatus === 'rejected').length;
console.log(`combined: ${courts.length} courts (${dropped} private OSM sites dropped; ${duplicates} OSM duplicates and ${hidden - duplicates} risky OSM sites hidden as rejected)`);

// For each curated venue, the nearest other tennis sites within 1 km, so a reviewer can
// check or move a geocoded pin from the run log (venue and court locations only).
for (const v of courts.filter((c) => c.sourceName === 'paume_curated')) {
  const near = courts
    .filter((c) => c.sourceName !== 'paume_curated')
    .map((c) => ({ c, d: haversineM(v.latitude, v.longitude, c.latitude, c.longitude) }))
    .filter((x) => x.d <= 1000)
    .sort((a, b) => a.d - b.d)
    .slice(0, 4);
  for (const { c, d } of near) {
    console.log(`curated near: ${v.sourceId} <- ${c.sourceName}:${c.sourceId} "${c.name ?? ''}" ${c.latitude},${c.longitude} ${Math.round(d)} m`);
  }
}

await mkdir('out', { recursive: true });
await writeFile('out/courts.ndjson', courts.map((c) => JSON.stringify(c)).join('\n') + '\n');
const review = courts.filter((c) => c.reviewStatus !== 'approved');
const pin = (c: SeedCourt) => `https://www.openstreetmap.org/?mlat=${c.latitude}&mlon=${c.longitude}#map=19/${c.latitude}/${c.longitude}`;
await writeFile(
  'out/courts-review.csv',
  ['source,source_id,review_status,name,access,surfaces,courts,reason,url,pin']
    .concat(review.map((c) =>
      [c.sourceName, c.sourceId, c.reviewStatus, c.name, c.access, c.surfaces.join('|'), String(c.courtCount ?? ''), c.reviewReason, c.sourceUrl, pin(c)]
        .map(csvCell).join(',')
    ))
    .join('\n') + '\n',
);
console.log(`review list: ${review.length} courts (${hidden} of them hidden as rejected)`);
