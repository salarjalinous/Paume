// Fills missing curated coordinates from OSM Nominatim, in GitHub Actions only (the dev
// sandbox cannot reach it). Usage policy: at most one request a second, a generic
// application User-Agent, no personal data; results are committed back to
// seed/data/nyc-indoor.json so each venue is geocoded once. Nominatim results are
// OpenStreetMap data, so a geocoded row's source_license becomes 'ODbL-1.0'.

import { inNyc, NYC_BBOX } from '../geo.ts';
import { type CuratedVenue, ODBL } from './map.ts';

export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
/** Nominatim allows one request a second; leave a margin. */
export const NOMINATIM_GAP_MS = 1100;

type Hit = { lat: string; lon: string; osm_type?: string; osm_id?: number; display_name?: string };

export function nominatimUrl(query: string): string {
  const [s, w, n, e] = NYC_BBOX;
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'us',
    viewbox: `${w},${n},${e},${s}`,
    bounded: '1',
  });
  return `${NOMINATIM_URL}?${params}`;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Returns the venues with coordinates filled where Nominatim found a match inside NYC,
 * the ids it filled (their pins need a person's look before they count as reviewed), and
 * the ids it could not place (skipped by the loader with a warning).
 */
export async function geocodeMissing(
  venues: CuratedVenue[],
  opts: { userAgent: string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> },
): Promise<{ venues: CuratedVenue[]; geocoded: string[]; failed: string[] }> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const geocoded: string[] = [];
  const failed: string[] = [];
  let first = true;
  const out: CuratedVenue[] = [];
  for (const v of venues) {
    if (v.latitude !== null && v.longitude !== null) {
      out.push(v);
      continue;
    }
    let placed: CuratedVenue | null = null;
    for (const query of v.geocode_queries.length ? v.geocode_queries : [v.address]) {
      if (!first) await sleep(NOMINATIM_GAP_MS);
      first = false;
      const res = await doFetch(nominatimUrl(query), { headers: { 'user-agent': opts.userAgent, accept: 'application/json' } });
      if (!res.ok) throw new Error(`Nominatim: HTTP ${res.status} for ${v.id}`);
      const hits = (await res.json()) as Hit[];
      const hit = hits[0];
      const lat = Number(hit?.lat);
      const lng = Number(hit?.lon);
      if (!hit || !inNyc(lat, lng)) continue;
      placed = {
        ...v,
        latitude: round6(lat),
        longitude: round6(lng),
        coordinate_source: 'nominatim',
        source_license: ODBL,
        geocode_match: { query, osm_type: hit.osm_type ?? '', osm_id: hit.osm_id ?? 0, display_name: hit.display_name ?? '' },
      };
      break;
    }
    if (placed) geocoded.push(v.id);
    else failed.push(v.id);
    out.push(placed ?? v);
  }
  return { venues: out, geocoded, failed };
}
